use crate::bootstrap_owner;
use crate::domain::commerce::{AccessoryIntake, DeviceIntake, IdentifierInput, SettlementInput};
use crate::domain::fulfillment::{
    FulfillmentCreate, FulfillmentLineWrite, FulfillmentTransition, create, list_for_sale, preview,
    transition,
};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::returns::{
    SaleReturnAccessory, SaleReturnDevice, SaleReturnRequest, post_sale_return,
};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::warranty::{
    ClaimPatch, ClaimWrite, PolicyWrite, create_claim, create_policy, patch_claim,
};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, wait_until_ready};
use sqlx::postgres::PgPoolOptions;

async fn wait_for_backend_lock(pool: &sqlx::PgPool, backend_pid: i32) {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let waiting: bool = sqlx::query_scalar(
            "SELECT COALESCE(wait_event_type = 'Lock', FALSE)
             FROM pg_stat_activity WHERE pid = $1",
        )
        .bind(backend_pid)
        .fetch_optional(pool)
        .await
        .expect("backend wait state")
        .unwrap_or(false);
        if waiting {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "backend {backend_pid} did not wait on the expected lock"
        );
        tokio::task::yield_now().await;
    }
}

async fn single_backend_pool(database_url: &str) -> (sqlx::PgPool, i32) {
    let pool = PgPoolOptions::new()
        .min_connections(1)
        .max_connections(1)
        .connect(database_url)
        .await
        .expect("single-backend pool");
    let pid = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&pool)
        .await
        .expect("backend pid");
    (pool, pid)
}

fn on_account(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

async fn posting_counts(pool: &sqlx::PgPool) -> (i64, i64, i64, i64) {
    sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM documents),
                (SELECT COUNT(*) FROM journals),
                (SELECT COUNT(*) FROM stock_cost_events),
                (SELECT COUNT(*) FROM idempotency_keys)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn posted_fulfillment_and_after_sales_are_versioned_capped_and_nonfinancial() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "fulfillment_owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='fulfillment_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (id,name,starts_on,ends_on,status,created_by_user_id)
         VALUES ('fulfillment-period','Fulfillment period','1900-01-01','2200-12-31','open',
                 (SELECT id FROM users WHERE username='fulfillment_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('fulfillment-customer','Fulfillment Customer',TRUE,FALSE,TRUE),
                ('fulfillment-supplier','Fulfillment Supplier',FALSE,TRUE,TRUE);
         INSERT INTO catalog_base_units (id,name,symbol,is_active)
         VALUES ('fulfillment-unit','Piece','pc',TRUE);
         INSERT INTO products (id,name,is_active) VALUES ('fulfillment-product','Fulfillment Product',TRUE);
         INSERT INTO variants (id,product_id,sku,name,tracking_mode,condition_default,required_identifier_kind,is_active,base_unit_id,base_selling_price)
         VALUES ('fulfillment-variant','fulfillment-product','FF-1','Fulfillment Item','quantity','new',NULL,TRUE,'fulfillment-unit',10.00),
                ('fulfillment-device-variant','fulfillment-product','FF-D1','Fulfillment Device','serialized','new','imei',TRUE,NULL,100.00);
         INSERT INTO services (id,name,is_active,base_selling_price)
         VALUES ('fulfillment-service','Screen setup',TRUE,5.00);",
    )
    .execute(&pool)
    .await
    .unwrap();
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "fulfillment-stock".into(),
            period_id: "fulfillment-period".into(),
            party_id: "fulfillment-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![DeviceIntake {
                variant_id: "fulfillment-device-variant".into(),
                condition: "new".into(),
                unit_cost: "50.00".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: "990000000000001".into(),
                    manufacturer_scope: None,
                }],
                notes: None,
            }]),
            accessories: Some(vec![AccessoryIntake {
                variant_id: "fulfillment-variant".into(),
                quantity: "3".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("56.00"),
        },
    )
    .await
    .unwrap();
    let device_id: String =
        sqlx::query_scalar("SELECT id FROM devices WHERE variant_id='fulfillment-device-variant'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let policy = create_policy(
        &pool,
        &actor_id,
        PolicyWrite {
            name: "Original coverage".into(),
            duration_days: Some(30),
            coverage_text: Some("Original sale coverage snapshot".into()),
        },
    )
    .await
    .unwrap();
    let sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "fulfillment-sale".into(),
            period_id: "fulfillment-period".into(),
            party_id: Some("fulfillment-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: Some(policy.id),
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![
                SaleLineInput {
                    kind: "device".into(),
                    device_id: Some(device_id.clone()),
                    variant_id: None,
                    service_id: None,
                    quantity: Some("1".into()),
                    unit_price: "100.00".into(),
                    pack_version_id: None,

                    line_amount_override: None,
                    discount_amount: None,
                    discount_percent: None,
                    options: None,
                    note: None,
                },
                SaleLineInput {
                    kind: "accessory".into(),
                    device_id: None,
                    variant_id: Some("fulfillment-variant".into()),
                    service_id: None,
                    quantity: Some("2".into()),
                    unit_price: "10.00".into(),
                    pack_version_id: None,

                    line_amount_override: None,
                    discount_amount: None,
                    discount_percent: None,
                    options: None,
                    note: None,
                },
                SaleLineInput {
                    kind: "service".into(),
                    device_id: None,
                    variant_id: None,
                    service_id: Some("fulfillment-service".into()),
                    quantity: Some("1".into()),
                    unit_price: "5.00".into(),
                    pack_version_id: None,

                    line_amount_override: None,
                    discount_amount: None,
                    discount_percent: None,
                    options: None,
                    note: None,
                },
            ],
            settlements: on_account("125.00"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .unwrap();
    let second_sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "fulfillment-second-sale".into(),
            period_id: "fulfillment-period".into(),
            party_id: Some("fulfillment-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![
                SaleLineInput {
                    kind: "service".into(),
                    device_id: None,
                    variant_id: None,
                    service_id: Some("fulfillment-service".into()),
                    quantity: Some("1".into()),
                    unit_price: "5.00".into(),
                    pack_version_id: None,

                    line_amount_override: None,
                    discount_amount: None,
                    discount_percent: None,
                    options: None,
                    note: None,
                },
                SaleLineInput {
                    kind: "accessory".into(),
                    device_id: None,
                    variant_id: Some("fulfillment-variant".into()),
                    service_id: None,
                    quantity: Some("1".into()),
                    unit_price: "10.00".into(),
                    pack_version_id: None,

                    line_amount_override: None,
                    discount_amount: None,
                    discount_percent: None,
                    options: None,
                    note: None,
                },
            ],
            settlements: on_account("15.00"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .unwrap();
    // PERF-2: opening the view reads one snapshot without locking the sale,
    // so it answers while a posting holds the sale row.
    let mut posting = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM documents WHERE id=$1 FOR UPDATE")
        .bind(&sale.id)
        .execute(&mut *posting)
        .await
        .unwrap();
    let workspace = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        list_for_sale(&pool, &sale.id),
    )
    .await
    .expect("the view waited behind the sale row lock")
    .unwrap();
    posting.rollback().await.unwrap();
    assert_eq!(workspace.sale_status, "posted");
    assert!(!workspace.delivery_enabled);
    assert_eq!(workspace.eligible_lines.len(), 3);
    let device_line = workspace
        .eligible_lines
        .iter()
        .find(|line| line.line_kind == "device")
        .unwrap();
    let accessory_line = workspace
        .eligible_lines
        .iter()
        .find(|line| line.line_kind == "accessory")
        .unwrap();
    let service_line = workspace
        .eligible_lines
        .iter()
        .find(|line| line.line_kind == "service")
        .unwrap();
    let blocked_delivery = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "delivery-disabled".into(),
            mode: "delivery".into(),
            address: Some("Saved address".into()),
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: device_line.line_no,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .expect_err("disabled delivery must fail closed");
    assert_eq!(blocked_delivery.status.as_u16(), 409);
    sqlx::query("UPDATE shop_settings SET capability_delivery=TRUE WHERE id=1")
        .execute(&pool)
        .await
        .unwrap();
    let before_operational = posting_counts(&pool).await;
    let pickup_write = FulfillmentCreate {
        idempotency_key: "pickup-create".into(),
        mode: "pickup".into(),
        address: None,
        notes: Some("Counter pickup".into()),
        lines: vec![FulfillmentLineWrite {
            line_no: accessory_line.line_no,
            quantity: "1".into(),
        }],
    };
    let first_pool = pool.clone();
    let first_actor = actor_id.clone();
    let first_sale_id = sale.id.clone();
    let first_write = pickup_write.clone();
    let first_create = tokio::spawn(async move {
        create(&first_pool, &first_actor, &first_sale_id, first_write).await
    });
    let second_pool = pool.clone();
    let second_actor = actor_id.clone();
    let second_sale_id = sale.id.clone();
    let second_create = tokio::spawn(async move {
        create(&second_pool, &second_actor, &second_sale_id, pickup_write).await
    });
    let pickup = first_create.await.unwrap().unwrap();
    let replay = second_create.await.unwrap().unwrap();
    assert_eq!(replay.id, pickup.id);
    let cross_sale_replay = create(
        &pool,
        &actor_id,
        &second_sale.id,
        FulfillmentCreate {
            idempotency_key: "pickup-create".into(),
            mode: "pickup".into(),
            address: None,
            notes: Some("Counter pickup".into()),
            lines: vec![FulfillmentLineWrite {
                line_no: 2,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .expect_err("a create key cannot replay against another sale");
    assert_eq!(cross_sale_replay.status.as_u16(), 409);
    let mismatch = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "pickup-create".into(),
            mode: "pickup".into(),
            address: None,
            notes: Some("Different payload".into()),
            lines: vec![FulfillmentLineWrite {
                line_no: accessory_line.line_no,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .expect_err("same key with changed payload must fail");
    assert_eq!(mismatch.status.as_u16(), 409);
    let fractional_device = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "fractional-device".into(),
            mode: "delivery".into(),
            address: Some("Customer address saved at creation".into()),
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: device_line.line_no,
                quantity: "0.5000".into(),
            }],
        },
    )
    .await
    .expect_err("serialized devices cannot be split across fulfillment records");
    assert_eq!(fractional_device.status.as_u16(), 400);
    let delivery = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "device-delivery".into(),
            mode: "delivery".into(),
            address: Some("Customer address saved at creation".into()),
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: device_line.line_no,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(delivery.lines[0].identity.imeis, vec!["990000000000001"]);
    let service = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "service-completion".into(),
            mode: "immediate_service".into(),
            address: None,
            notes: Some("Immediate setup only; not a repair".into()),
            lines: vec![FulfillmentLineWrite {
                line_no: service_line.line_no,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .unwrap();
    let second_service = create(
        &pool,
        &actor_id,
        &second_sale.id,
        FulfillmentCreate {
            idempotency_key: "second-sale-service".into(),
            mode: "immediate_service".into(),
            address: None,
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: 1,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .unwrap();
    let pending_return_overlap = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "pending-return-overlap".into(),
            mode: "pickup".into(),
            address: None,
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: accessory_line.line_no,
                quantity: "0.5000".into(),
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(posting_counts(&pool).await, before_operational);
    let first_pool = pool.clone();
    let first_actor = actor_id.clone();
    let first_id = pickup.id.clone();
    let first = tokio::spawn(async move {
        transition(
            &first_pool,
            &first_actor,
            &first_id,
            FulfillmentTransition {
                idempotency_key: "pickup-ready-a".into(),
                expected_version: 1,
                status: "ready".into(),
                note: None,
            },
        )
        .await
    });
    let second_pool = pool.clone();
    let second_actor = actor_id.clone();
    let second_id = pickup.id.clone();
    let second = tokio::spawn(async move {
        transition(
            &second_pool,
            &second_actor,
            &second_id,
            FulfillmentTransition {
                idempotency_key: "pickup-ready-b".into(),
                expected_version: 1,
                status: "ready".into(),
                note: None,
            },
        )
        .await
    });
    let outcomes = [first.await.unwrap(), second.await.unwrap()];
    assert_eq!(outcomes.iter().filter(|result| result.is_ok()).count(), 1);
    assert_eq!(
        outcomes
            .iter()
            .filter(|result| result.as_ref().err().map(|error| error.status.as_u16()) == Some(409))
            .count(),
        1
    );
    let ready = list_for_sale(&pool, &sale.id)
        .await
        .unwrap()
        .records
        .into_iter()
        .find(|record| record.id == pickup.id)
        .unwrap();
    let collected = transition(
        &pool,
        &actor_id,
        &pickup.id,
        FulfillmentTransition {
            idempotency_key: "pickup-collected".into(),
            expected_version: ready.version,
            status: "collected".into(),
            note: Some("Collected at counter".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(collected.status, "collected");
    let invalid = transition(
        &pool,
        &actor_id,
        &delivery.id,
        FulfillmentTransition {
            idempotency_key: "delivery-invalid".into(),
            expected_version: 1,
            status: "delivered".into(),
            note: None,
        },
    )
    .await
    .expect_err("delivery cannot skip ready/out-for-delivery");
    assert_eq!(invalid.status.as_u16(), 409);
    let service_transition = FulfillmentTransition {
        idempotency_key: "service-completed".into(),
        expected_version: 1,
        status: "completed".into(),
        note: None,
    };
    let first_pool = pool.clone();
    let first_actor = actor_id.clone();
    let first_service_id = service.id.clone();
    let first_transition = service_transition.clone();
    let first_completion = tokio::spawn(async move {
        transition(
            &first_pool,
            &first_actor,
            &first_service_id,
            first_transition,
        )
        .await
    });
    let second_pool = pool.clone();
    let second_actor = actor_id.clone();
    let second_service_id = service.id.clone();
    let second_completion = tokio::spawn(async move {
        transition(
            &second_pool,
            &second_actor,
            &second_service_id,
            service_transition,
        )
        .await
    });
    let completed = first_completion.await.unwrap().unwrap();
    let replayed_completion = second_completion.await.unwrap().unwrap();
    assert_eq!(completed.status, "completed");
    assert_eq!(replayed_completion.id, completed.id);
    assert_eq!(replayed_completion.version, completed.version);
    assert_eq!(posting_counts(&pool).await, before_operational);
    let local_preview = preview(&pool, &delivery.id).await.unwrap();
    assert!(!local_preview.external_sending);
    assert!(
        local_preview
            .notification_body
            .contains("has not been sent")
    );

    let warranty_id: String =
        sqlx::query_scalar("SELECT id FROM device_warranties WHERE sale_document_id=$1")
            .bind(&sale.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    let claim = create_claim(
        &pool,
        &actor_id,
        ClaimWrite {
            warranty_id,
            notes: Some("Display issue".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(claim.sale_document_id.as_deref(), Some(sale.id.as_str()));
    assert_eq!(claim.device_id, device_id);
    assert_eq!(claim.coverage_text, "Original sale coverage snapshot");
    assert_eq!(claim.events.len(), 1);
    let noted = patch_claim(
        &pool,
        &actor_id,
        &claim.id,
        ClaimPatch {
            expected_version: Some(1),
            status: Some("noted".into()),
            notes: Some("Inspected without repair workflow".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(noted.version, 2);
    assert_eq!(noted.events.len(), 2);
    let stale = patch_claim(
        &pool,
        &actor_id,
        &claim.id,
        ClaimPatch {
            expected_version: Some(1),
            status: Some("closed".into()),
            notes: None,
        },
    )
    .await
    .expect_err("stale claim version");
    assert_eq!(stale.status.as_u16(), 409);

    let before_blocked_reversal = posting_counts(&pool).await;
    let blocked_reversal = reverse_document(
        &pool,
        &actor_id,
        &second_sale.id,
        ReverseRequest {
            idempotency_key: "active-fulfillment-reversal".into(),
            period_id: "fulfillment-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("active operational fulfillment must block reversal");
    assert_eq!(blocked_reversal.status.as_u16(), 409);
    assert_eq!(posting_counts(&pool).await, before_blocked_reversal);
    transition(
        &pool,
        &actor_id,
        &second_service.id,
        FulfillmentTransition {
            idempotency_key: "cancel-before-reversal".into(),
            expected_version: 1,
            status: "cancelled".into(),
            note: None,
        },
    )
    .await
    .unwrap();
    reverse_document(
        &pool,
        &actor_id,
        &second_sale.id,
        ReverseRequest {
            idempotency_key: "cancelled-fulfillment-reversal".into(),
            period_id: "fulfillment-period".into(),
            memo: None,
        },
    )
    .await
    .unwrap();
    let reversed_history = list_for_sale(&pool, &second_sale.id).await.unwrap();
    assert_eq!(reversed_history.sale_status, "reversed");
    assert_eq!(reversed_history.records[0].status, "cancelled");
    let reversed_create = create(
        &pool,
        &actor_id,
        &second_sale.id,
        FulfillmentCreate {
            idempotency_key: "reversed-sale-create".into(),
            mode: "pickup".into(),
            address: None,
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: 2,
                quantity: "1".into(),
            }],
        },
    )
    .await
    .expect_err("reversed sales cannot create fulfillment");
    assert_eq!(reversed_create.status.as_u16(), 400);

    let mut location_blocker = pool.begin().await.expect("location blocker");
    crate::domain::locations::lock_location_state(&mut location_blocker)
        .await
        .unwrap();
    let (return_pool, return_pid) = single_backend_pool(&postgres.url).await;
    let return_actor = actor_id.clone();
    let return_sale_id = sale.id.clone();
    let return_device_id = device_id.clone();
    let queued_return = tokio::spawn(async move {
        post_sale_return(
            &return_pool,
            &return_actor,
            SaleReturnRequest {
                idempotency_key: "fulfillment-return".into(),
                period_id: "fulfillment-period".into(),
                original_sale_id: return_sale_id,
                memo: None,
                devices: Some(vec![SaleReturnDevice {
                    device_id: return_device_id,
                }]),
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: "fulfillment-variant".into(),
                    quantity: "1".into(),
                    options_key: None,
                }]),
                services: None,
                settlements: on_account("110.00"),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, return_pid).await;
    let (transition_pool, transition_pid) = single_backend_pool(&postgres.url).await;
    let transition_actor = actor_id.clone();
    let transition_delivery_id = delivery.id.clone();
    let queued_transition = tokio::spawn(async move {
        transition(
            &transition_pool,
            &transition_actor,
            &transition_delivery_id,
            FulfillmentTransition {
                idempotency_key: "delivery-ready-after-return".into(),
                expected_version: 1,
                status: "ready".into(),
                note: None,
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, transition_pid).await;
    location_blocker.commit().await.unwrap();
    queued_return
        .await
        .expect("return task")
        .expect("return queued first must post");
    let returned_device_progress = queued_transition
        .await
        .expect("transition task")
        .expect_err("returned device cannot progress to ready");
    assert_eq!(returned_device_progress.status.as_u16(), 409);
    let after_return = list_for_sale(&pool, &sale.id).await.unwrap();
    let accessory_after = after_return
        .eligible_lines
        .iter()
        .find(|line| line.line_kind == "accessory")
        .unwrap();
    assert_eq!(accessory_after.returned_quantity, "1.0000");
    assert_eq!(accessory_after.assigned_quantity, "1.5000");
    assert_eq!(accessory_after.remaining_quantity, "0.0000");
    let returned_quantity_progress = transition(
        &pool,
        &actor_id,
        &pending_return_overlap.id,
        FulfillmentTransition {
            idempotency_key: "quantity-ready-after-return".into(),
            expected_version: 1,
            status: "ready".into(),
            note: None,
        },
    )
    .await
    .expect_err("returned quantity cannot progress an excessive pending record");
    assert_eq!(returned_quantity_progress.status.as_u16(), 409);
    let cancelled_returned_device = transition(
        &pool,
        &actor_id,
        &delivery.id,
        FulfillmentTransition {
            idempotency_key: "cancel-returned-device".into(),
            expected_version: 1,
            status: "cancelled".into(),
            note: Some("Returned before handoff".into()),
        },
    )
    .await
    .expect("returned pending records remain cancellable");
    assert_eq!(cancelled_returned_device.status, "cancelled");
    let over = create(
        &pool,
        &actor_id,
        &sale.id,
        FulfillmentCreate {
            idempotency_key: "after-return-over".into(),
            mode: "pickup".into(),
            address: None,
            notes: None,
            lines: vec![FulfillmentLineWrite {
                line_no: accessory_line.line_no,
                quantity: "0.1000".into(),
            }],
        },
    )
    .await
    .expect_err("returns reduce future fulfillment capacity");
    assert_eq!(over.status.as_u16(), 409);
}

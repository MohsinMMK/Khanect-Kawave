use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::commerce::{AccessoryIntake, DeviceIntake, IdentifierInput, SettlementInput};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::reservations::{
    self, ExtendRequest, ReleaseRequest, ReserveLineRequest, ReserveRequest,
};
use crate::domain::returns::{PurchaseReturnRequest, post_purchase_return, post_sale_return};
use crate::domain::returns::{SaleReturnAccessory, SaleReturnRequest};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::sales_work::{
    SalesWorkAccept, SalesWorkCreate, SalesWorkFulfillmentLine, SalesWorkFulfillmentRequest,
    SalesWorkLineWrite, SalesWorkTransition, accept_sales_work, cancel_sales_work,
    create_sales_work, fulfill_sales_work, get_sales_work,
};
use crate::domain::transfers::{CreateTransfer, TransferAction, dispatch_transfer};
use crate::domain::{adjustments, lots, stocktakes, transfers};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
    wait_until_ready,
};

async fn login(router: axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router,
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn post(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    user: &SessionCookies,
) -> axum::response::Response {
    send(
        router,
        json_request(Method::POST, path, body, Some(user), true),
    )
    .await
}

fn on_account(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

fn accessory_line(variant: &str, quantity: &str, price: &str) -> SalesWorkLineWrite {
    SalesWorkLineWrite {
        id: None,
        kind: "accessory".into(),
        device_id: None,
        variant_id: Some(variant.into()),
        service_id: None,
        quantity: Some(quantity.into()),
        unit_price: price.into(),
        pack_version_id: None,
    }
}

async fn accept_order(
    pool: &sqlx::PgPool,
    actor: &str,
    key: &str,
    lines: Vec<SalesWorkLineWrite>,
) -> crate::domain::sales_work::SalesWorkView {
    let draft = create_sales_work(
        pool,
        actor,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: key.into(),
            kind: "sales_order".into(),
            party_id: Some("rsv-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines,
        },
    )
    .await
    .expect("draft order");
    let fresh = get_sales_work(pool, &draft.id).await.unwrap();
    accept_sales_work(
        pool,
        actor,
        &fresh.id,
        SalesWorkAccept {
            expected_version: fresh.version,
            revalidation_token: fresh.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("accept order")
}

fn direct_sale(key: &str, variant: &str, quantity: &str, price: &str, total: &str) -> SaleRequest {
    SaleRequest {
        charges: None,
        service: None,
        customer_reference: None,
        customer_notes: None,
        idempotency_key: key.into(),
        period_id: "rsv-period".into(),
        party_id: Some("rsv-customer".into()),
        memo: None,
        discount_amount: None,
        warranty_policy_id: None,
        credit_override_reason: None,
        manual_discount_reason: None,
        promotion_preview_token: None,
        lines: vec![SaleLineInput {
            kind: "accessory".into(),
            device_id: None,
            variant_id: Some(variant.into()),
            service_id: None,
            quantity: Some(quantity.into()),
            unit_price: price.into(),
            pack_version_id: None,
            line_amount_override: None,
            discount_amount: None,
            discount_percent: None,
            options: None,
            note: None,
        }],
        settlements: on_account(total),
        due_on: None,
        payment_terms_days: None,
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn sales_order_reservations_hold_atp_consume_expire_and_release() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
             id,name,starts_on,ends_on,status,created_by_user_id
         ) VALUES ('rsv-period','Reserve period','1900-01-01','2200-12-31','open',
                   (SELECT id FROM users WHERE username='rsv_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('rsv-customer','Reserve Customer',TRUE,FALSE,TRUE),
                ('rsv-supplier','Reserve Supplier',FALSE,TRUE,TRUE);
         INSERT INTO catalog_base_units (id,name,symbol,is_active)
         VALUES ('rsv-unit','Piece','pc',TRUE);
         INSERT INTO products (id,name,is_active)
         VALUES ('rsv-product','Reserve Product',TRUE);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('rsv-variant','rsv-product','RSV-1','Reserve Item',
                   'quantity','new',NULL,TRUE,'rsv-unit',10.00);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('rsv-device-variant','rsv-product','RSV-DEVICE-1',
                   'Reserve Device','serialized','new','imei',TRUE,NULL,100.00);
         INSERT INTO services (id,name,is_active,base_selling_price)
         VALUES ('rsv-service','Reserve Service',TRUE,5.00);
         INSERT INTO inventory_locations (id,code,name)
         VALUES ('rsv-branch','RSVBR','Reserve branch');",
    )
    .execute(&pool)
    .await
    .unwrap();
    let stock_purchase = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-variant".into(),
                quantity: "20".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("40.00"),
        },
    )
    .await
    .expect("stock purchase");
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-device-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![DeviceIntake {
                variant_id: "rsv-device-variant".into(),
                condition: "new".into(),
                unit_cost: "3.00".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: "999990000000001".into(),
                    manufacturer_scope: None,
                }],
                notes: None,
            }]),
            accessories: None,
            settlements: on_account("3.00"),
        },
    )
    .await
    .expect("device stock purchase");

    // Optional reserve on an accepted order; services can never be held.
    let order_a = accept_order(
        &pool,
        &actor_id,
        "rsv-order-a",
        vec![accessory_line("rsv-variant", "5", "10.00")],
    )
    .await;
    assert_eq!(order_a.status, "accepted");
    let line_a = order_a.lines[0].id.clone();
    let future = (chrono::Utc::now() + chrono::Duration::days(30)).to_rfc3339();
    let holds_a = reservations::reserve(
        &pool,
        &actor_id,
        &order_a.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-a".into(),
            location_id: None,
            expires_at: Some(future.clone()),
            lines: vec![ReserveLineRequest {
                work_line_id: line_a.clone(),
                quantity: Some("3".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("reserve 3 for order A");
    assert_eq!(holds_a.len(), 1);
    assert_eq!(holds_a[0].status, "active");
    assert_eq!(holds_a[0].quantity, "3.0000");
    assert!(holds_a[0].expires_at.is_some());

    let service_order = accept_order(
        &pool,
        &actor_id,
        "rsv-order-service",
        vec![SalesWorkLineWrite {
            id: None,
            kind: "service".into(),
            device_id: None,
            variant_id: None,
            service_id: Some("rsv-service".into()),
            quantity: Some("1".into()),
            unit_price: "5.00".into(),
            pack_version_id: None,
        }],
    )
    .await;
    let service_rejection = reservations::reserve(
        &pool,
        &actor_id,
        &service_order.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-service".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: service_order.lines[0].id.clone(),
                quantity: Some("1".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect_err("services cannot be reserved");
    assert_eq!(service_rejection.status.as_u16(), 400);

    // ATP: 20 on hand minus 3 held = 17 sellable to anyone else.
    let oversell = post_sale(
        &pool,
        &actor_id,
        true,
        direct_sale(
            "rsv-direct-oversell",
            "rsv-variant",
            "18",
            "10.00",
            "180.00",
        ),
    )
    .await
    .expect_err("direct sale must respect holds");
    assert_eq!(oversell.status.as_u16(), 409);
    post_sale(
        &pool,
        &actor_id,
        true,
        direct_sale("rsv-direct-ok", "rsv-variant", "2", "10.00", "20.00"),
    )
    .await
    .expect("direct sale inside ATP");

    // Transfers respect holds at source.
    let main: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
    let transfer = transfers::create_transfer(
        &pool,
        &actor_id,
        CreateTransfer {
            source_location_id: main.clone(),
            dest_location_id: "rsv-branch".into(),
            note: None,
            idempotency_key: Some("rsv-transfer".into()),
            lines: vec![transfers::TransferLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "16".into(),
            }],
        },
    )
    .await
    .expect("draft transfer");
    let blocked_dispatch = dispatch_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-dispatch-blocked".into(),
            lines: None,
        },
    )
    .await
    .expect_err("dispatch must respect holds");
    assert_eq!(blocked_dispatch.status.as_u16(), 409);

    // Negative adjustments respect holds.
    let blocked_adjust = adjustments::post_standalone_adjustment(
        &pool,
        &actor_id,
        adjustments::StandaloneAdjustmentRequest {
            idempotency_key: "rsv-adjust-blocked".into(),
            period_id: "rsv-period".into(),
            location_id: None,
            reason_code: "damage".into(),
            note: None,
            lines: vec![adjustments::AdjustmentLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity_change: "-16".into(),
                unit_cost: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
                shortage_lots: None,
            }],
        },
    )
    .await
    .expect_err("negative adjustment must respect holds");
    assert_eq!(blocked_adjust.status.as_u16(), 409);

    // Supplier returns respect holds: only 15 of the original 20 remain
    // returnable after the direct sale of 2, and ATP is 18 - 3 = 15.
    let blocked_return = post_purchase_return(
        &pool,
        &actor_id,
        PurchaseReturnRequest {
            idempotency_key: "rsv-purchase-return-blocked".into(),
            period_id: "rsv-period".into(),
            original_purchase_id: stock_purchase.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "rsv-variant".into(),
                quantity: "16".into(),
                options_key: None,
            }]),
            settlements: on_account("32.00"),
        },
    )
    .await
    .expect_err("supplier return must respect holds");
    assert_eq!(blocked_return.status.as_u16(), 409);

    // All-or-fail: one unsatisfiable line holds nothing.
    let order_b = accept_order(
        &pool,
        &actor_id,
        "rsv-order-b",
        vec![accessory_line("rsv-variant", "4", "10.00")],
    )
    .await;
    let line_b = order_b.lines[0].id.clone();
    let all_or_fail = reservations::reserve(
        &pool,
        &actor_id,
        &order_b.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-b-fail".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line_b.clone(),
                quantity: Some("99".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect_err("unsatisfiable reserve must fail atomically");
    assert_eq!(all_or_fail.status.as_u16(), 409);
    let holds_b = reservations::list_reservations(&pool, &order_b.id)
        .await
        .unwrap();
    assert!(holds_b.is_empty());

    // Idempotent replay returns the same holds.
    let replay = reservations::reserve(
        &pool,
        &actor_id,
        &order_a.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-a".into(),
            location_id: None,
            expires_at: Some(future.clone()),
            lines: vec![ReserveLineRequest {
                work_line_id: line_a.clone(),
                quantity: Some("3".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("idempotent replay");
    assert_eq!(replay.len(), 1);

    // Partial fulfillment consumes holds atomically; remainder stays held.
    let fresh_a = get_sales_work(&pool, &order_a.id).await.unwrap();
    let first = fulfill_sales_work(
        &pool,
        &actor_id,
        &fresh_a.id,
        SalesWorkFulfillmentRequest {
            idempotency_key: "rsv-fulfill-a1".into(),
            expected_version: fresh_a.version,
            period_id: "rsv-period".into(),
            memo: None,
            credit_override_reason: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: line_a.clone(),
                quantity: "2".into(),
            }],
            settlements: on_account("20.00"),
        },
    )
    .await
    .expect("partial fulfillment");
    assert_eq!(first.work_item.status, "partially_fulfilled");
    let after_first = reservations::list_reservations(&pool, &order_a.id)
        .await
        .unwrap();
    let active_after_first: rust_decimal::Decimal = after_first
        .iter()
        .filter(|r| r.status == "active")
        .map(|r| r.quantity.parse::<rust_decimal::Decimal>().unwrap())
        .sum();
    assert_eq!(active_after_first, rust_decimal::Decimal::ONE);
    assert!(
        after_first.iter().any(|r| r.status == "consumed"),
        "fulfillment must consume holds"
    );

    // Reasoned manual release/extend; empty reasons are rejected.
    let reasonless = reservations::release_reservation(
        &pool,
        &actor_id,
        &after_first
            .iter()
            .find(|r| r.status == "active")
            .unwrap()
            .id,
        ReleaseRequest {
            reason: "  ".into(),
        },
    )
    .await
    .expect_err("release needs a reason");
    assert_eq!(reasonless.status.as_u16(), 400);
    let released = reservations::release_reservation(
        &pool,
        &actor_id,
        &after_first
            .iter()
            .find(|r| r.status == "active")
            .unwrap()
            .id,
        ReleaseRequest {
            reason: "customer deferred pickup".into(),
        },
    )
    .await
    .expect("reasoned release");
    assert_eq!(released.status, "released");

    // Final fulfillment of the last unit posts against ATP (no hold left).
    let fresh_a2 = get_sales_work(&pool, &order_a.id).await.unwrap();
    let second = fulfill_sales_work(
        &pool,
        &actor_id,
        &fresh_a2.id,
        SalesWorkFulfillmentRequest {
            idempotency_key: "rsv-fulfill-a2".into(),
            expected_version: fresh_a2.version,
            period_id: "rsv-period".into(),
            memo: None,
            credit_override_reason: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: line_a.clone(),
                quantity: "3".into(),
            }],
            settlements: on_account("30.00"),
        },
    )
    .await
    .expect("final fulfillment");
    assert_eq!(second.work_item.status, "fulfilled");

    // Sale returns never reopen order demand or reservations.
    let returned = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "rsv-sale-return".into(),
            period_id: "rsv-period".into(),
            original_sale_id: second.document.id.clone(),
            memo: None,
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "rsv-variant".into(),
                quantity: "1".into(),
                options_key: None,
            }]),
            services: None,
            settlements: on_account("10.00"),
        },
    )
    .await
    .expect("sale return posts");
    let _ = returned;
    let still_fulfilled = get_sales_work(&pool, &order_a.id).await.unwrap();
    assert_eq!(still_fulfilled.status, "fulfilled");

    // Device holds: exact IDs at source; other sales are blocked.
    let device_id: String = sqlx::query_scalar("SELECT id FROM devices WHERE location_id = $1")
        .bind(&main)
        .fetch_one(&pool)
        .await
        .unwrap();
    let device_order = accept_order(
        &pool,
        &actor_id,
        "rsv-order-device",
        vec![SalesWorkLineWrite {
            id: None,
            kind: "device".into(),
            device_id: Some(device_id.clone()),
            variant_id: None,
            service_id: None,
            quantity: None,
            unit_price: "100.00".into(),
            pack_version_id: None,
        }],
    )
    .await;
    let device_line = device_order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &device_order.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-device".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: device_line.clone(),
                quantity: None,
                device_id: Some(device_id.clone()),
            }],
        },
    )
    .await
    .expect("device hold");
    let blocked_device_sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "rsv-direct-device-blocked".into(),
            period_id: "rsv-period".into(),
            party_id: None,
            memo: None,
            discount_amount: None,
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "device".into(),
                device_id: Some(device_id.clone()),
                variant_id: None,
                service_id: None,
                quantity: None,
                unit_price: "100.00".into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: vec![SettlementInput {
                method: "cash".into(),
                amount: "100.00".into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect_err("held device must be blocked");
    assert_eq!(blocked_device_sale.status.as_u16(), 409);
    let fresh_device = get_sales_work(&pool, &device_order.id).await.unwrap();
    fulfill_sales_work(
        &pool,
        &actor_id,
        &fresh_device.id,
        SalesWorkFulfillmentRequest {
            idempotency_key: "rsv-fulfill-device".into(),
            expected_version: fresh_device.version,
            period_id: "rsv-period".into(),
            memo: None,
            credit_override_reason: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: device_line.clone(),
                quantity: "1".into(),
            }],
            settlements: on_account("100.00"),
        },
    )
    .await
    .expect("device fulfillment consumes its hold");
    let device_holds = reservations::list_reservations(&pool, &device_order.id)
        .await
        .unwrap();
    assert_eq!(device_holds[0].status, "consumed");

    // Extend moves the deadline with a mandatory reason.
    let order_d = accept_order(
        &pool,
        &actor_id,
        "rsv-order-d",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line_d = order_d.lines[0].id.clone();
    let holds_d = reservations::reserve(
        &pool,
        &actor_id,
        &order_d.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-d".into(),
            location_id: None,
            expires_at: Some(future.clone()),
            lines: vec![ReserveLineRequest {
                work_line_id: line_d.clone(),
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("reserve for extend");
    let extended = reservations::extend_reservation(
        &pool,
        &actor_id,
        &holds_d[0].id,
        ExtendRequest {
            reason: "customer asked for another week".into(),
            expires_at: Some((chrono::Utc::now() + chrono::Duration::days(60)).to_rfc3339()),
        },
    )
    .await
    .expect("reasoned extend");
    assert!(extended.expires_at.is_some());
    assert_ne!(extended.expires_at, holds_d[0].expires_at);

    // Expiry frees ATP at the instant; the sweep only marks + audits.
    let order_e = accept_order(
        &pool,
        &actor_id,
        "rsv-order-e",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line_e = order_e.lines[0].id.clone();
    let soon = (chrono::Utc::now() + chrono::Duration::seconds(2)).to_rfc3339();
    reservations::reserve(
        &pool,
        &actor_id,
        &order_e.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-e".into(),
            location_id: None,
            expires_at: Some(soon),
            lines: vec![ReserveLineRequest {
                work_line_id: line_e.clone(),
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("short-lived hold");
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    // Expired hold no longer blocks even before the sweep runs.
    let atp: rust_decimal::Decimal = {
        let mut tx = pool.begin().await.unwrap();
        reservations::available_to_promise(&mut tx, "rsv-variant", &main)
            .await
            .unwrap()
    };
    let (on_hand, _, _): (
        rust_decimal::Decimal,
        rust_decimal::Decimal,
        rust_decimal::Decimal,
    ) = {
        let mut tx = pool.begin().await.unwrap();
        crate::domain::stock::accessory_on_hand(&mut tx, "rsv-variant", &main)
            .await
            .unwrap()
    };
    // Active holds: order D (2). Order E's 2 expired by instant, so ATP
    // excludes them even though the sweep has not marked them yet.
    assert_eq!(atp, on_hand - rust_decimal::Decimal::from(2));
    let swept = reservations::sweep_expired(&pool, &actor_id).await.unwrap();
    assert!(swept >= 1);
    let swept_again = reservations::sweep_expired(&pool, &actor_id).await.unwrap();
    assert_eq!(swept_again, 0);
    let expired_rows = reservations::list_reservations(&pool, &order_e.id)
        .await
        .unwrap();
    assert_eq!(expired_rows[0].status, "expired");
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events
         WHERE action = 'sales_work.reservation_expire'
           AND entity_id = $1",
    )
    .bind(&order_e.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(audit_count >= 1);

    // Cancelling an eligible order releases only that order's holds.
    let order_f = accept_order(
        &pool,
        &actor_id,
        "rsv-order-f",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line_f = order_f.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order_f.id,
        ReserveRequest {
            idempotency_key: "rsv-hold-f".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line_f.clone(),
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("reserve for cancel");
    let fresh_f = get_sales_work(&pool, &order_f.id).await.unwrap();
    cancel_sales_work(
        &pool,
        &actor_id,
        &fresh_f.id,
        SalesWorkTransition {
            expected_version: fresh_f.version,
        },
    )
    .await
    .expect("cancel releases holds");
    let after_cancel = reservations::list_reservations(&pool, &order_f.id)
        .await
        .unwrap();
    assert_eq!(after_cancel[0].status, "released");
    // Order D's hold is untouched by order F's cancellation.
    let holds_d_after = reservations::list_reservations(&pool, &order_d.id)
        .await
        .unwrap();
    assert_eq!(holds_d_after[0].status, "active");

    // HTTP role boundary: cashier cannot reserve/release/extend/sweep, but
    // keeps existing order-cancellation authority (which releases only its
    // own order's holds).
    let owner_session = login(router.clone(), "rsv_owner", "correct-horse-battery").await;
    let created = json_body(
        post(
            router.clone(),
            "/api/users",
            serde_json::json!({
                "username": "rsv_cashier",
                "password": "cashier-pass-1",
                "role": "cashier"
            }),
            &owner_session,
        )
        .await,
    )
    .await;
    assert!(created["id"].is_string());
    let cashier = login(router.clone(), "rsv_cashier", "cashier-pass-1").await;
    let cashier_order = json_body(
        post(
            router.clone(),
            "/api/sales-work",
            serde_json::json!({
                "idempotency_key": "rsv-http-order",
                "kind": "sales_order",
                "party_id": "rsv-customer",
                "lines": [{
                    "kind": "accessory",
                    "variant_id": "rsv-variant",
                    "quantity": "1",
                    "unit_price": "10.00"
                }]
            }),
            &cashier,
        )
        .await,
    )
    .await;
    let cashier_order_id = cashier_order["id"].as_str().unwrap().to_string();
    let cashier_reserve = post(
        router.clone(),
        &format!("/api/sales-work/{cashier_order_id}/reservations"),
        serde_json::json!({
            "idempotency_key": "rsv-http-hold",
            "lines": [{
                "work_line_id": cashier_order["lines"][0]["id"].as_str().unwrap(),
                "quantity": "1"
            }]
        }),
        &cashier,
    )
    .await;
    assert_eq!(cashier_reserve.status(), StatusCode::FORBIDDEN);
    let cashier_release = post(
        router.clone(),
        &format!(
            "/api/sales-work/reservations/{}/release",
            holds_d_after[0].id
        ),
        serde_json::json!({"reason": "cashier tries"}),
        &cashier,
    )
    .await;
    assert_eq!(cashier_release.status(), StatusCode::FORBIDDEN);
    let cashier_extend = post(
        router.clone(),
        &format!(
            "/api/sales-work/reservations/{}/extend",
            holds_d_after[0].id
        ),
        serde_json::json!({"reason": "cashier tries"}),
        &cashier,
    )
    .await;
    assert_eq!(cashier_extend.status(), StatusCode::FORBIDDEN);
    let cashier_sweep = post(
        router.clone(),
        "/api/sales-work/reservations/sweep",
        serde_json::json!({}),
        &cashier,
    )
    .await;
    assert_eq!(cashier_sweep.status(), StatusCode::FORBIDDEN);
    // Owner reserve via HTTP works (order B still has its full remainder).
    let owner_reserve = json_body(
        post(
            router.clone(),
            &format!("/api/sales-work/{}/reservations", order_b.id),
            serde_json::json!({
                "idempotency_key": "rsv-http-hold-b",
                "expires_at": future,
                "lines": [{
                    "work_line_id": line_b,
                    "quantity": "1"
                }]
            }),
            &owner_session,
        )
        .await,
    )
    .await;
    assert!(owner_reserve.as_array().is_some());
    assert_eq!(owner_reserve.as_array().unwrap().len(), 1);
}

async fn multi_location_fixture(pool: &sqlx::PgPool, actor: &str) -> String {
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
             id,name,starts_on,ends_on,status,created_by_user_id
         ) VALUES ('rsv-period','Reserve period','1900-01-01','2200-12-31','open',
                   (SELECT id FROM users WHERE username='rsv_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('rsv-customer','Reserve Customer',TRUE,FALSE,TRUE),
                ('rsv-supplier','Reserve Supplier',FALSE,TRUE,TRUE);
         INSERT INTO catalog_base_units (id,name,symbol,is_active)
         VALUES ('rsv-unit','Piece','pc',TRUE);
         INSERT INTO products (id,name,is_active)
         VALUES ('rsv-product','Reserve Product',TRUE);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('rsv-variant','rsv-product','RSV-1','Reserve Item',
                   'quantity','new',NULL,TRUE,'rsv-unit',10.00);
         INSERT INTO inventory_locations (id,code,name)
         VALUES ('rsv-branch','RSVBR','Reserve branch');",
    )
    .execute(pool)
    .await
    .unwrap();
    post_purchase(
        pool,
        actor,
        PurchaseRequest {
            idempotency_key: "rsv-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-variant".into(),
                quantity: "20".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("40.00"),
        },
    )
    .await
    .expect("stock purchase");
    sqlx::query_scalar::<_, String>("SELECT current_location_id FROM shop_settings WHERE id = 1")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reservation_consume_is_scoped_to_issue_location() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    // Stock 5 units at the branch via the transfer lifecycle.
    let transfer = transfers::create_transfer(
        &pool,
        &actor_id,
        CreateTransfer {
            source_location_id: main.clone(),
            dest_location_id: "rsv-branch".into(),
            note: None,
            idempotency_key: Some("rsv-loc-transfer".into()),
            lines: vec![transfers::TransferLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "5".into(),
            }],
        },
    )
    .await
    .expect("draft transfer");
    dispatch_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-loc-dispatch".into(),
            lines: None,
        },
    )
    .await
    .expect("dispatch");
    transfers::receive_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-loc-receive".into(),
            lines: Some(vec![transfers::TransferLegInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "5".into(),
            }]),
        },
    )
    .await
    .expect("receive");
    // One order holds 5 at main and 5 at the branch.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-loc-order",
        vec![accessory_line("rsv-variant", "10", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-loc-hold-main".into(),
            location_id: Some(main.clone()),
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("hold at main");
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-loc-hold-branch".into(),
            location_id: Some("rsv-branch".into()),
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("hold at branch");
    // Fulfillment issues at the current location only: it must consume the
    // main hold and leave the branch hold (and branch ATP) untouched.
    let fresh = get_sales_work(&pool, &order.id).await.unwrap();
    fulfill_sales_work(
        &pool,
        &actor_id,
        &fresh.id,
        SalesWorkFulfillmentRequest {
            idempotency_key: "rsv-loc-fulfill".into(),
            expected_version: fresh.version,
            period_id: "rsv-period".into(),
            memo: None,
            credit_override_reason: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: line.clone(),
                quantity: "5".into(),
            }],
            settlements: on_account("50.00"),
        },
    )
    .await
    .expect("fulfill at main");
    let holds = reservations::list_reservations(&pool, &order.id)
        .await
        .unwrap();
    let main_hold = holds
        .iter()
        .find(|r| r.location_id == main)
        .expect("main hold");
    let branch_hold = holds
        .iter()
        .find(|r| r.location_id == "rsv-branch")
        .expect("branch hold");
    assert_eq!(main_hold.status, "consumed");
    assert_eq!(branch_hold.status, "active");
    let mut tx = pool.begin().await.unwrap();
    let atp_main = reservations::available_to_promise(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    let atp_branch = reservations::available_to_promise(&mut tx, "rsv-variant", "rsv-branch")
        .await
        .unwrap();
    assert_eq!(atp_main, rust_decimal::Decimal::from(10));
    assert_eq!(atp_branch, rust_decimal::Decimal::ZERO);
    assert!(atp_main >= rust_decimal::Decimal::ZERO);
    assert!(atp_branch >= rust_decimal::Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reservation_replay_after_expiry_returns_prior_result() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let _main = multi_location_fixture(&pool, &actor_id).await;
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-replay-order",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    let soon = (chrono::Utc::now() + chrono::Duration::seconds(2)).to_rfc3339();
    let first = reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-replay-hold".into(),
            location_id: None,
            expires_at: Some(soon.clone()),
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("first reserve");
    assert_eq!(first.len(), 1);
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    // Exact retry after the original expiry passed: still the prior result,
    // never a new-request deadline rejection.
    let replay = reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-replay-hold".into(),
            location_id: None,
            expires_at: Some(soon),
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("replay after expiry returns prior result");
    assert_eq!(replay.len(), 1);
    assert_eq!(replay[0].id, first[0].id);
    assert_eq!(replay[0].status, "expired");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn concurrent_reserve_and_fulfillment_do_not_deadlock() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let _main = multi_location_fixture(&pool, &actor_id).await;
    // Several fresh rounds: with opposite lock orders a reserve starting
    // while fulfillment holds the order row deadlocks (one side aborts
    // with 40P01); with the shared order-row-first order every round wins.
    for round in 0..5 {
        let order = accept_order(
            &pool,
            &actor_id,
            &format!("rsv-race-order-{round}"),
            vec![accessory_line("rsv-variant", "4", "10.00")],
        )
        .await;
        let version = order.version;
        let line = order.lines[0].id.clone();
        let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
        let reserve_task = {
            let pool = pool.clone();
            let actor = actor_id.clone();
            let order_id = order.id.clone();
            let line = line.clone();
            let barrier = barrier.clone();
            tokio::spawn(async move {
                barrier.wait().await;
                reservations::reserve(
                    &pool,
                    &actor,
                    &order_id,
                    ReserveRequest {
                        idempotency_key: format!("rsv-race-hold-{round}"),
                        location_id: None,
                        expires_at: None,
                        lines: vec![ReserveLineRequest {
                            work_line_id: line,
                            quantity: Some("2".into()),
                            device_id: None,
                        }],
                    },
                )
                .await
            })
        };
        let fulfill_task = {
            let pool = pool.clone();
            let actor = actor_id.clone();
            let order_id = order.id.clone();
            let barrier = barrier.clone();
            tokio::spawn(async move {
                barrier.wait().await;
                fulfill_sales_work(
                    &pool,
                    &actor,
                    &order_id,
                    SalesWorkFulfillmentRequest {
                        idempotency_key: format!("rsv-race-fulfill-{round}"),
                        expected_version: version,
                        period_id: "rsv-period".into(),
                        memo: None,
                        credit_override_reason: None,
                        lines: vec![SalesWorkFulfillmentLine {
                            work_line_id: line,
                            quantity: "2".into(),
                        }],
                        settlements: on_account("20.00"),
                    },
                )
                .await
                .map(|_| ())
            })
        };
        let (reserve_outcome, fulfill_outcome) =
            tokio::time::timeout(std::time::Duration::from_secs(60), async {
                tokio::join!(reserve_task, fulfill_task)
            })
            .await
            .expect("reserve/fulfill pair must finish without deadlock");
        reserve_outcome
            .expect("reserve task")
            .expect("reserve alongside fulfillment");
        fulfill_outcome
            .expect("fulfill task")
            .expect("fulfillment alongside reserve");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reservation_surplus_remote_hold_reconciled_on_fulfillment() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    let transfer = transfers::create_transfer(
        &pool,
        &actor_id,
        CreateTransfer {
            source_location_id: main.clone(),
            dest_location_id: "rsv-branch".into(),
            note: None,
            idempotency_key: Some("rsv-surplus-transfer".into()),
            lines: vec![transfers::TransferLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "5".into(),
            }],
        },
    )
    .await
    .expect("draft transfer");
    dispatch_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-surplus-dispatch".into(),
            lines: None,
        },
    )
    .await
    .expect("dispatch");
    transfers::receive_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-surplus-receive".into(),
            lines: Some(vec![transfers::TransferLegInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "5".into(),
            }]),
        },
    )
    .await
    .expect("receive");
    // Complete case: all 5 ordered units held at the branch, all 5
    // fulfilled from unreserved current-shop stock. The branch hold must
    // not linger once demand is zero.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-surplus-order",
        vec![accessory_line("rsv-variant", "5", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-surplus-hold".into(),
            location_id: Some("rsv-branch".into()),
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("branch hold");
    let fresh = get_sales_work(&pool, &order.id).await.unwrap();
    fulfill_sales_work(
        &pool,
        &actor_id,
        &fresh.id,
        SalesWorkFulfillmentRequest {
            idempotency_key: "rsv-surplus-fulfill".into(),
            expected_version: fresh.version,
            period_id: "rsv-period".into(),
            memo: None,
            credit_override_reason: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: line.clone(),
                quantity: "5".into(),
            }],
            settlements: on_account("50.00"),
        },
    )
    .await
    .expect("fulfill from unreserved stock");
    let done = get_sales_work(&pool, &order.id).await.unwrap();
    assert_eq!(done.status, "fulfilled");
    let holds = reservations::list_reservations(&pool, &order.id)
        .await
        .unwrap();
    assert_eq!(holds.len(), 1);
    assert_eq!(holds[0].status, "released");
    assert!(
        holds[0].release_reason.contains("fulfilled order demand"),
        "surplus release must carry the system reason"
    );
    // Partial case: 10 ordered, 5 held remotely, 5 fulfilled locally.
    // Remaining demand still covers the remote hold, so it stays active;
    // the final fulfillment releases it.
    let order2 = accept_order(
        &pool,
        &actor_id,
        "rsv-surplus-order-2",
        vec![accessory_line("rsv-variant", "10", "10.00")],
    )
    .await;
    let line2 = order2.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order2.id,
        ReserveRequest {
            idempotency_key: "rsv-surplus-hold-2".into(),
            location_id: Some("rsv-branch".into()),
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line2.clone(),
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("branch hold 2");
    for (key, qty) in [
        ("rsv-surplus-fulfill-2a", "5"),
        ("rsv-surplus-fulfill-2b", "5"),
    ] {
        let fresh2 = get_sales_work(&pool, &order2.id).await.unwrap();
        fulfill_sales_work(
            &pool,
            &actor_id,
            &fresh2.id,
            SalesWorkFulfillmentRequest {
                idempotency_key: key.into(),
                expected_version: fresh2.version,
                period_id: "rsv-period".into(),
                memo: None,
                credit_override_reason: None,
                lines: vec![SalesWorkFulfillmentLine {
                    work_line_id: line2.clone(),
                    quantity: qty.into(),
                }],
                settlements: on_account("50.00"),
            },
        )
        .await
        .expect("partial fulfillment");
    }
    let done2 = get_sales_work(&pool, &order2.id).await.unwrap();
    assert_eq!(done2.status, "fulfilled");
    let holds2 = reservations::list_reservations(&pool, &order2.id)
        .await
        .unwrap();
    assert!(
        holds2.iter().all(|r| r.status == "released"),
        "no remote hold may outlive fulfilled demand"
    );
    // Branch ATP is fully restored and nonnegative.
    let mut tx = pool.begin().await.unwrap();
    let atp_branch = reservations::available_to_promise(&mut tx, "rsv-variant", "rsv-branch")
        .await
        .unwrap();
    assert_eq!(atp_branch, rust_decimal::Decimal::from(5));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reservation_replay_after_cancel_and_fulfillment() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let _main = multi_location_fixture(&pool, &actor_id).await;
    // Exact retry after cancellation returns the prior (released) result.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-replay-cancel-order",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    let payload = ReserveRequest {
        idempotency_key: "rsv-replay-cancel".into(),
        location_id: None,
        expires_at: None,
        lines: vec![ReserveLineRequest {
            work_line_id: line.clone(),
            quantity: Some("2".into()),
            device_id: None,
        }],
    };
    let first = reservations::reserve(&pool, &actor_id, &order.id, payload.clone())
        .await
        .expect("first reserve");
    assert_eq!(first.len(), 1);
    let fresh = get_sales_work(&pool, &order.id).await.unwrap();
    cancel_sales_work(
        &pool,
        &actor_id,
        &fresh.id,
        SalesWorkTransition {
            expected_version: fresh.version,
        },
    )
    .await
    .expect("cancel");
    let replay = reservations::reserve(&pool, &actor_id, &order.id, payload)
        .await
        .expect("replay after cancel returns prior result");
    assert_eq!(replay.len(), 1);
    assert_eq!(replay[0].id, first[0].id);
    assert_eq!(replay[0].status, "released");
    // Exact retry after complete fulfillment returns the prior result.
    let order2 = accept_order(
        &pool,
        &actor_id,
        "rsv-replay-fulfilled-order",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line2 = order2.lines[0].id.clone();
    let payload2 = ReserveRequest {
        idempotency_key: "rsv-replay-fulfilled".into(),
        location_id: None,
        expires_at: None,
        lines: vec![ReserveLineRequest {
            work_line_id: line2.clone(),
            quantity: Some("2".into()),
            device_id: None,
        }],
    };
    let first2 = reservations::reserve(&pool, &actor_id, &order2.id, payload2.clone())
        .await
        .expect("first reserve 2");
    assert_eq!(first2.len(), 1);
    let fresh2 = get_sales_work(&pool, &order2.id).await.unwrap();
    fulfill_sales_work(
        &pool,
        &actor_id,
        &fresh2.id,
        SalesWorkFulfillmentRequest {
            idempotency_key: "rsv-replay-fulfill".into(),
            expected_version: fresh2.version,
            period_id: "rsv-period".into(),
            memo: None,
            credit_override_reason: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: line2.clone(),
                quantity: "2".into(),
            }],
            settlements: on_account("20.00"),
        },
    )
    .await
    .expect("fulfill all");
    let replay2 = reservations::reserve(&pool, &actor_id, &order2.id, payload2)
        .await
        .expect("replay after fulfillment returns prior result");
    assert_eq!(replay2.len(), 1);
    assert_eq!(replay2[0].id, first2[0].id);
    assert_eq!(replay2[0].status, "consumed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reservation_repeated_partial_splits_use_distinct_keys() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    let transfer = transfers::create_transfer(
        &pool,
        &actor_id,
        CreateTransfer {
            source_location_id: main.clone(),
            dest_location_id: "rsv-branch".into(),
            note: None,
            idempotency_key: Some("rsv-split-transfer".into()),
            lines: vec![transfers::TransferLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "10".into(),
            }],
        },
    )
    .await
    .expect("draft transfer");
    dispatch_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-split-dispatch".into(),
            lines: None,
        },
    )
    .await
    .expect("dispatch");
    transfers::receive_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-split-receive".into(),
            lines: Some(vec![transfers::TransferLegInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "10".into(),
            }]),
        },
    )
    .await
    .expect("receive");
    // All 10 ordered units held remotely, then fulfilled locally 2 units
    // at a time. Each partial fulfillment splits the remote hold again;
    // every split audit row needs a distinct idempotency key or the
    // second fulfillment aborts on the unique constraint.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-split-order",
        vec![accessory_line("rsv-variant", "10", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-split-hold".into(),
            location_id: Some("rsv-branch".into()),
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("10".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("remote hold");
    for (round, key) in ["rsv-split-fulfill-a", "rsv-split-fulfill-b"]
        .into_iter()
        .enumerate()
    {
        let fresh = get_sales_work(&pool, &order.id).await.unwrap();
        fulfill_sales_work(
            &pool,
            &actor_id,
            &fresh.id,
            SalesWorkFulfillmentRequest {
                idempotency_key: key.into(),
                expected_version: fresh.version,
                period_id: "rsv-period".into(),
                memo: None,
                credit_override_reason: None,
                lines: vec![SalesWorkFulfillmentLine {
                    work_line_id: line.clone(),
                    quantity: "2".into(),
                }],
                settlements: on_account("20.00"),
            },
        )
        .await
        .unwrap_or_else(|e| panic!("partial fulfillment {} must succeed: {e:?}", round + 1));
    }
    let partial = get_sales_work(&pool, &order.id).await.unwrap();
    assert_eq!(partial.status, "partially_fulfilled");
    let holds = reservations::list_reservations(&pool, &order.id)
        .await
        .unwrap();
    let active: rust_decimal::Decimal = holds
        .iter()
        .filter(|r| r.status == "active")
        .map(|r| r.quantity.parse::<rust_decimal::Decimal>().unwrap())
        .sum();
    assert_eq!(active, rust_decimal::Decimal::from(6));
    let split_keys: Vec<String> = sqlx::query_scalar(
        "SELECT idempotency_key FROM sales_order_reservations
         WHERE work_item_id = $1 AND idempotency_key LIKE 'reconcile:%'",
    )
    .bind(&order.id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(split_keys.len(), 2);
    assert_ne!(split_keys[0], split_keys[1]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reserve_takes_no_reservation_lock_before_location_state() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let _main = multi_location_fixture(&pool, &actor_id).await;
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-interleave-order",
        vec![accessory_line("rsv-variant", "4", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    // An expired-but-unmarked hold: the reserve sweep wants this row.
    let soon = (chrono::Utc::now() + chrono::Duration::seconds(2)).to_rfc3339();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-interleave-old".into(),
            location_id: None,
            expires_at: Some(soon),
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("old hold");
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    let hold_id: String =
        sqlx::query_scalar("SELECT id FROM sales_order_reservations WHERE work_item_id = $1")
            .bind(&order.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    // Hold location state open (mimics the start of a release) while a
    // fresh reserve runs: it must block on location state, not on the
    // expired hold row.
    let mut holder = pool.begin().await.unwrap();
    crate::domain::locations::lock_location_state(&mut holder)
        .await
        .expect("hold location state");
    let done = std::sync::Arc::new(AtomicBool::new(false));
    let reserve_task = {
        let pool = pool.clone();
        let actor = actor_id.clone();
        let order_id = order.id.clone();
        let line = line.clone();
        let done = done.clone();
        tokio::spawn(async move {
            let outcome = reservations::reserve(
                &pool,
                &actor,
                &order_id,
                ReserveRequest {
                    idempotency_key: "rsv-interleave-new".into(),
                    location_id: None,
                    expires_at: None,
                    lines: vec![ReserveLineRequest {
                        work_line_id: line,
                        quantity: Some("2".into()),
                        device_id: None,
                    }],
                },
            )
            .await;
            done.store(true, Ordering::SeqCst);
            outcome
        })
    };
    // Let the reserve reach its location-state wait (all pre-location work
    // is fast local reads/writes), then prove it is blocked there: it must
    // still be unfinished, and its target row must be lock-free.
    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    assert!(
        !done.load(Ordering::SeqCst),
        "reserve must block while location state is held"
    );
    let probe: Result<String, _> = sqlx::query_scalar(
        "SELECT id FROM sales_order_reservations WHERE id = $1 FOR UPDATE NOWAIT",
    )
    .bind(&hold_id)
    .fetch_one(&mut *holder)
    .await;
    assert!(
        probe.is_ok(),
        "reserve must not lock the expired hold before location state"
    );
    holder.rollback().await.unwrap();
    let created = tokio::time::timeout(std::time::Duration::from_secs(30), reserve_task)
        .await
        .expect("reserve finishes once location state is free")
        .expect("reserve task")
        .expect("fresh reserve alongside release interleaving");
    // The order now carries both rows: the swept expired hold and the
    // fresh active one.
    assert_eq!(created.len(), 2);
    assert_eq!(created.iter().filter(|r| r.status == "active").count(), 1);
    assert_eq!(created.iter().filter(|r| r.status == "expired").count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn dispatch_respects_reserved_sellable_lot_quantity() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    // The fixture's 20 legacy units are quarantined from sale once expiry
    // tracking turns on (binding L2); a fresh 5-unit lot stays sellable.
    {
        let mut tx = pool.begin().await.unwrap();
        crate::domain::lots::upsert_settings(
            &mut tx,
            &actor_id,
            "rsv-variant",
            crate::domain::lots::LotSettingsWrite {
                lot_tracking: true,
                expiry_tracking: true,
                alert_window_days: Some(30),
            },
        )
        .await
        .expect("enable lot tracking");
        tx.commit().await.unwrap();
    }
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-lot-identified".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-variant".into(),
                quantity: "5".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: Some("RSV-LOT".into()),
                expiry_date: chrono::NaiveDate::from_ymd_opt(2030, 1, 1),
                supplier_id: None,
            }]),
            settlements: on_account("10.00"),
        },
    )
    .await
    .expect("identified lot purchase");
    {
        let mut tx = pool.begin().await.unwrap();
        let sellable = crate::domain::lots::sellable_quantity(&mut tx, "rsv-variant", &main)
            .await
            .unwrap();
        assert_eq!(sellable, rust_decimal::Decimal::from(5));
        tx.rollback().await.unwrap();
    }
    // Physical ATP is 25 - 0; sellable ATP is 5. Reserving all 5 sellable
    // units must block a 5-unit dispatch even though physical ATP covers it.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-lot-order",
        vec![accessory_line("rsv-variant", "5", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-lot-hold".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line,
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("hold all sellable units");
    let transfer = transfers::create_transfer(
        &pool,
        &actor_id,
        CreateTransfer {
            source_location_id: main.clone(),
            dest_location_id: "rsv-branch".into(),
            note: None,
            idempotency_key: Some("rsv-lot-transfer".into()),
            lines: vec![transfers::TransferLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity: "5".into(),
            }],
        },
    )
    .await
    .expect("draft transfer");
    let blocked = dispatch_transfer(
        &pool,
        &actor_id,
        &transfer.id,
        TransferAction {
            idempotency_key: "rsv-lot-dispatch".into(),
            lines: None,
        },
    )
    .await
    .expect_err("dispatch must not take reserved sellable stock");
    assert_eq!(blocked.status.as_u16(), 409);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn extend_revalidates_deadline_after_lock_wait() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let _main = multi_location_fixture(&pool, &actor_id).await;
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-extwait-order",
        vec![accessory_line("rsv-variant", "2", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    let soon = (chrono::Utc::now() + chrono::Duration::seconds(2)).to_rfc3339();
    let holds = reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-extwait-hold".into(),
            location_id: None,
            expires_at: Some(soon),
            lines: vec![ReserveLineRequest {
                work_line_id: line,
                quantity: Some("2".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("short hold");
    let hold_id = holds[0].id.clone();
    // Pin the hold row so the extend below waits on its lock; the
    // deadline passes during that wait.
    let mut holder = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM sales_order_reservations WHERE id = $1 FOR UPDATE")
        .bind(&hold_id)
        .fetch_one(&mut *holder)
        .await
        .unwrap();
    let done = std::sync::Arc::new(AtomicBool::new(false));
    let extend_task = {
        let pool = pool.clone();
        let actor = actor_id.clone();
        let done = done.clone();
        let hold_id = hold_id.clone();
        tokio::spawn(async move {
            let outcome = reservations::extend_reservation(
                &pool,
                &actor,
                &hold_id,
                ExtendRequest {
                    reason: "late extension attempt".into(),
                    expires_at: Some(
                        (chrono::Utc::now() + chrono::Duration::days(30)).to_rfc3339(),
                    ),
                },
            )
            .await;
            done.store(true, Ordering::SeqCst);
            outcome
        })
    };
    tokio::time::sleep(std::time::Duration::from_secs(4)).await;
    assert!(
        !done.load(Ordering::SeqCst),
        "extend must wait on the pinned row across the deadline"
    );
    holder.rollback().await.unwrap();
    let outcome = tokio::time::timeout(std::time::Duration::from_secs(30), extend_task)
        .await
        .expect("extend finishes after unlock")
        .expect("extend task");
    let err = outcome.expect_err("elapsed hold must not extend");
    assert_eq!(err.status.as_u16(), 409);
    let status: String =
        sqlx::query_scalar("SELECT status FROM sales_order_reservations WHERE id = $1")
            .bind(&hold_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status, "expired");
}

/// Shared quarantine rig: 20 legacy units (quarantined from sale once
/// expiry tracking turns on, per binding L2), 5 identified sellable units,
/// 3 identified expired units.
async fn quarantine_fixture(pool: &sqlx::PgPool, actor: &str) -> String {
    multi_location_fixture(pool, actor).await;
    {
        let mut tx = pool.begin().await.unwrap();
        lots::upsert_settings(
            &mut tx,
            actor,
            "rsv-variant",
            lots::LotSettingsWrite {
                lot_tracking: true,
                expiry_tracking: true,
                alert_window_days: Some(30),
            },
        )
        .await
        .expect("enable lot tracking");
        tx.commit().await.unwrap();
    }
    post_purchase(
        pool,
        actor,
        PurchaseRequest {
            idempotency_key: "rsv-q-sellable".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-variant".into(),
                quantity: "5".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: Some("RSV-SELL".into()),
                expiry_date: chrono::NaiveDate::from_ymd_opt(2030, 1, 1),
                supplier_id: None,
            }]),
            settlements: on_account("10.00"),
        },
    )
    .await
    .expect("identified sellable purchase");
    post_purchase(
        pool,
        actor,
        PurchaseRequest {
            idempotency_key: "rsv-q-expired".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-variant".into(),
                quantity: "3".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: Some("RSV-OLD".into()),
                expiry_date: chrono::NaiveDate::from_ymd_opt(2027, 6, 1),
                supplier_id: None,
            }]),
            settlements: on_account("6.00"),
        },
    )
    .await
    .expect("identified purchase to expire");
    // Intake rejects past dates, so expire by update.
    sqlx::query(
        "UPDATE inventory_lots SET expiry_date = '2020-01-01'
         WHERE variant_id = 'rsv-variant' AND supplier_lot_code = 'RSV-OLD'",
    )
    .execute(pool)
    .await
    .unwrap();
    let main: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
            .fetch_one(pool)
            .await
            .unwrap();
    let mut tx = pool.begin().await.unwrap();
    let sellable = lots::sellable_quantity(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    let expired = lots::expired_balance_at(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    let quarantined = lots::quarantine_balance_at(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    assert_eq!(sellable, rust_decimal::Decimal::from(5));
    assert_eq!(expired, rust_decimal::Decimal::from(3));
    // Legacy stock carries no lot events at all: unsellable by absence
    // (quarantine rows only arise from explicit quarantine events).
    let (on_hand, _, _) = crate::domain::stock::accessory_on_hand(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    assert_eq!(on_hand, rust_decimal::Decimal::from(28));
    assert_eq!(
        on_hand - sellable - expired - quarantined,
        rust_decimal::Decimal::from(20)
    );
    tx.rollback().await.unwrap();
    main
}

fn purchase_return_doc(
    key: &str,
    original: &str,
    variant: &str,
    quantity: &str,
    total: &str,
) -> PurchaseReturnRequest {
    PurchaseReturnRequest {
        idempotency_key: key.into(),
        period_id: "rsv-period".into(),
        original_purchase_id: original.into(),
        memo: None,
        devices: None,
        accessories: Some(vec![SaleReturnAccessory {
            variant_id: variant.into(),
            quantity: quantity.into(),
            options_key: None,
        }]),
        settlements: on_account(total),
    }
}

async fn doc_count(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn supplier_return_protects_reserved_sellable_lots() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = quarantine_fixture(&pool, &actor_id).await;
    let sellable_purchase: String = sqlx::query_scalar(
        "SELECT d.id FROM documents d JOIN document_lines dl ON dl.document_id = d.id
         WHERE dl.variant_id = 'rsv-variant' AND dl.quantity = 5
         ORDER BY d.created_at LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    // Hold all 5 sellable units: physical ATP is 28 - 5 = 23.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-qret-order",
        vec![accessory_line("rsv-variant", "5", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-qret-hold".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line.clone(),
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("hold all sellable units");
    // Returning 5 from the sellable lot passes physical ATP (23 left) but
    // must fail: it would remove the stock backing the hold.
    let before = doc_count(&pool).await;
    let blocked = post_purchase_return(
        &pool,
        &actor_id,
        purchase_return_doc(
            "rsv-qret-blocked",
            &sellable_purchase,
            "rsv-variant",
            "5",
            "10.00",
        ),
    )
    .await
    .expect_err("return must not consume reserved sellable stock");
    assert_eq!(blocked.status.as_u16(), 409);
    // Rollback: no document, no stock movement, quarantine untouched.
    assert_eq!(doc_count(&pool).await, before);
    let mut tx = pool.begin().await.unwrap();
    let (on_hand, _, _) = crate::domain::stock::accessory_on_hand(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    assert_eq!(on_hand, rust_decimal::Decimal::from(28));
    let _quarantined = lots::quarantine_balance_at(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    // Unreserved expired stock remains removable.
    let expired_purchase: String = sqlx::query_scalar(
        "SELECT d.id FROM documents d JOIN document_lines dl ON dl.document_id = d.id
         WHERE dl.variant_id = 'rsv-variant' AND dl.quantity = 3 LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    post_purchase_return(
        &pool,
        &actor_id,
        purchase_return_doc(
            "rsv-qret-expired",
            &expired_purchase,
            "rsv-variant",
            "3",
            "6.00",
        ),
    )
    .await
    .expect("unreserved expired removal stays allowed");
    // Concurrency: fulfillment of the held order and a further sellable
    // return race. Either serial order yields the same verdicts: the
    // fulfillment posts, the return is rejected.
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
    let fulfill_task = {
        let pool = pool.clone();
        let actor = actor_id.clone();
        let order_id = order.id.clone();
        let line = line.clone();
        let barrier = barrier.clone();
        tokio::spawn(async move {
            barrier.wait().await;
            fulfill_sales_work(
                &pool,
                &actor,
                &order_id,
                SalesWorkFulfillmentRequest {
                    idempotency_key: "rsv-qret-fulfill".into(),
                    expected_version: get_sales_work(&pool, &order_id).await.unwrap().version,
                    period_id: "rsv-period".into(),
                    memo: None,
                    credit_override_reason: None,
                    lines: vec![SalesWorkFulfillmentLine {
                        work_line_id: line,
                        quantity: "5".into(),
                    }],
                    settlements: on_account("50.00"),
                },
            )
            .await
            .map(|_| ())
        })
    };
    let return_task = {
        let pool = pool.clone();
        let actor = actor_id.clone();
        let sellable_purchase = sellable_purchase.clone();
        let barrier = barrier.clone();
        tokio::spawn(async move {
            barrier.wait().await;
            post_purchase_return(
                &pool,
                &actor,
                purchase_return_doc(
                    "rsv-qret-race",
                    &sellable_purchase,
                    "rsv-variant",
                    "2",
                    "4.00",
                ),
            )
            .await
            .map(|_| ())
        })
    };
    let (fulfill_outcome, return_outcome) =
        tokio::time::timeout(std::time::Duration::from_secs(60), async {
            tokio::join!(fulfill_task, return_task)
        })
        .await
        .expect("race finishes");
    fulfill_outcome
        .expect("fulfill task")
        .expect("held-order fulfillment posts");
    let race_err = return_outcome
        .expect("return task")
        .expect_err("sellable return loses the race either way");
    assert_eq!(race_err.status.as_u16(), 409);
    let mut tx = pool.begin().await.unwrap();
    let (final_hand, _, _) = crate::domain::stock::accessory_on_hand(&mut tx, "rsv-variant", &main)
        .await
        .unwrap();
    assert_eq!(final_hand, rust_decimal::Decimal::from(20));
    tx.rollback().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn negative_adjustments_protect_reserved_sellable_lots() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = quarantine_fixture(&pool, &actor_id).await;
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-qadj-order",
        vec![accessory_line("rsv-variant", "5", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-qadj-hold".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line,
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("hold all sellable units");
    // A 5-unit shortage passes physical ATP (23 left) but must fail: only
    // quarantined legacy and the 5 held sellable units exist.
    let before = doc_count(&pool).await;
    let quarantined = {
        let mut tx = pool.begin().await.unwrap();
        let q = lots::quarantine_balance_at(&mut tx, "rsv-variant", &main)
            .await
            .unwrap();
        tx.rollback().await.unwrap();
        q
    };
    let sellable_lot: String = sqlx::query_scalar(
        "SELECT id FROM inventory_lots WHERE variant_id='rsv-variant' AND supplier_lot_code='RSV-SELL'",
    ).fetch_one(&pool).await.unwrap();
    let blocked = crate::domain::adjustments::post_standalone_adjustment(
        &pool,
        &actor_id,
        crate::domain::adjustments::StandaloneAdjustmentRequest {
            idempotency_key: "rsv-qadj-blocked".into(),
            period_id: "rsv-period".into(),
            location_id: None,
            reason_code: "damage".into(),
            note: None,
            lines: vec![crate::domain::adjustments::AdjustmentLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity_change: "-5".into(),
                unit_cost: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
                shortage_lots: Some(vec![adjustments::ShortageLotInput {
                    lot_id: Some(sellable_lot.clone()),
                    quantity: "5".into(),
                }]),
            }],
        },
    )
    .await
    .expect_err("shortage must not consume reserved sellable stock");
    assert_eq!(blocked.status.as_u16(), 409);
    assert_eq!(doc_count(&pool).await, before);
    // Removing the 3 unreserved expired units stays allowed with an
    // explicit allocation to the expired lot.
    let old_lot: String = sqlx::query_scalar(
        "SELECT id FROM inventory_lots WHERE variant_id = 'rsv-variant' AND supplier_lot_code = 'RSV-OLD'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    crate::domain::adjustments::post_standalone_adjustment(
        &pool,
        &actor_id,
        crate::domain::adjustments::StandaloneAdjustmentRequest {
            idempotency_key: "rsv-qadj-expired".into(),
            period_id: "rsv-period".into(),
            location_id: None,
            reason_code: "damage".into(),
            note: None,
            lines: vec![crate::domain::adjustments::AdjustmentLineInput {
                variant_id: "rsv-variant".into(),
                device_id: None,
                quantity_change: "-3".into(),
                unit_cost: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
                shortage_lots: Some(vec![crate::domain::adjustments::ShortageLotInput {
                    lot_id: Some(old_lot),
                    quantity: "3".into(),
                }]),
            }],
        },
    )
    .await
    .expect("unreserved expired shortage stays allowed");
    // The same shortage through a stocktake approval is rejected too:
    // physical is 25, so only the sellable guard can block it.
    let session = stocktakes::create_session(
        &pool,
        &actor_id,
        stocktakes::CreateStocktake {
            note: Some("quarantine guard".into()),
            idempotency_key: Some("rsv-qadj-session".into()),
        },
    )
    .await
    .expect("stocktake session");
    let counted = stocktakes::record_counts(
        &pool,
        &actor_id,
        &session.id,
        stocktakes::RecordStocktakeCounts {
            expected_version: session.version,
            recount_confirmed: None,
            lines: vec![stocktakes::StocktakeCountLine {
                variant_id: "rsv-variant".into(),
                device_id: None,
                counted_quantity: "20".into(),
            }],
        },
    )
    .await
    .expect("record shortage count");
    let stock_blocked = stocktakes::approve_and_post(
        &pool,
        &actor_id,
        &session.id,
        stocktakes::ApproveStocktake {
            expected_version: counted.version,
            period_id: "rsv-period".into(),
            reason_code: "damage".into(),
            note: None,
            idempotency_key: "rsv-qadj-approve".into(),
            surplus_costs: None,
            shortage_lots: Some(vec![stocktakes::ShortageLotApproval {
                variant_id: "rsv-variant".into(),
                lot_id: Some(sellable_lot),
                quantity: "5".into(),
            }]),
        },
    )
    .await
    .expect_err("stocktake shortage must not consume reserved sellable stock");
    assert_eq!(stock_blocked.status.as_u16(), 409);
    assert_eq!(doc_count(&pool).await, before + 1);
    // Quarantine was never consumed without attribution.
    let mut tx = pool.begin().await.unwrap();
    assert_eq!(
        lots::quarantine_balance_at(&mut tx, "rsv-variant", &main)
            .await
            .unwrap(),
        quarantined
    );
    tx.rollback().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_reversal_protects_reserved_stock_and_devices() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    sqlx::raw_sql(
        "INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('rsv-rev-device-variant','rsv-product','RSV-REV-DEV',
                   'Reversal Device','serialized','new','imei',TRUE,NULL,100.00),
                ('rsv-rev-variant','rsv-product','RSV-REV-1','Reversal Item',
                   'quantity','new',NULL,TRUE,'rsv-unit',10.00);",
    )
    .execute(&pool)
    .await
    .unwrap();
    // Exactly five units received and nothing else on this variant, so
    // reversing the intake would vaporize the held stock.
    let intake = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-rev-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-rev-variant".into(),
                quantity: "5".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: on_account("10.00"),
        },
    )
    .await
    .expect("quantity intake");
    let device_intake = post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-rev-device-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![DeviceIntake {
                variant_id: "rsv-rev-device-variant".into(),
                condition: "new".into(),
                unit_cost: "3.00".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: "888880000000001".into(),
                    manufacturer_scope: None,
                }],
                notes: None,
            }]),
            accessories: None,
            settlements: on_account("3.00"),
        },
    )
    .await
    .expect("device intake");
    let device_id: String = sqlx::query_scalar("SELECT id FROM devices WHERE location_id = $1")
        .bind(&main)
        .fetch_one(&pool)
        .await
        .unwrap();
    // Hold every inbound unit and the exact device.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-rev-order",
        vec![accessory_line("rsv-rev-variant", "5", "10.00")],
    )
    .await;
    let line = order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-rev-hold".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: line,
                quantity: Some("5".into()),
                device_id: None,
            }],
        },
    )
    .await
    .expect("quantity hold");
    let device_order = accept_order(
        &pool,
        &actor_id,
        "rsv-rev-device-order",
        vec![SalesWorkLineWrite {
            id: None,
            kind: "device".into(),
            device_id: Some(device_id.clone()),
            variant_id: None,
            service_id: None,
            quantity: None,
            unit_price: "100.00".into(),
            pack_version_id: None,
        }],
    )
    .await;
    let device_line = device_order.lines[0].id.clone();
    reservations::reserve(
        &pool,
        &actor_id,
        &device_order.id,
        ReserveRequest {
            idempotency_key: "rsv-rev-device-hold".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: device_line,
                quantity: None,
                device_id: Some(device_id.clone()),
            }],
        },
    )
    .await
    .expect("device hold");
    // Reversing either intake would vaporize backing stock: both reject
    // with no posting, stock, device, or hold side effects.
    let before = doc_count(&pool).await;
    let qty_blocked = crate::domain::reversal::reverse_document(
        &pool,
        &actor_id,
        &intake.id,
        crate::domain::reversal::ReverseRequest {
            idempotency_key: "rsv-rev-qty".into(),
            period_id: "rsv-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("quantity reversal must respect holds");
    assert_eq!(qty_blocked.status.as_u16(), 409);
    let dev_blocked = crate::domain::reversal::reverse_document(
        &pool,
        &actor_id,
        &device_intake.id,
        crate::domain::reversal::ReverseRequest {
            idempotency_key: "rsv-rev-dev".into(),
            period_id: "rsv-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("device reversal must respect exact-device holds");
    assert_eq!(dev_blocked.status.as_u16(), 409);
    assert_eq!(doc_count(&pool).await, before);
    let mut tx = pool.begin().await.unwrap();
    let (on_hand, _, _) =
        crate::domain::stock::accessory_on_hand(&mut tx, "rsv-rev-variant", &main)
            .await
            .unwrap();
    assert_eq!(on_hand, rust_decimal::Decimal::from(5));
    let status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
        .bind(&device_id)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(status, "available");
    let active: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sales_order_reservations WHERE status = 'active'")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
    assert_eq!(active, 2);
    tx.rollback().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_expiry_uses_wall_clock_across_midnight_boundary() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    crate::test_support::wait_until_ready(&_router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    {
        let mut tx = pool.begin().await.unwrap();
        lots::upsert_settings(
            &mut tx,
            &actor_id,
            "rsv-variant",
            lots::LotSettingsWrite {
                lot_tracking: true,
                expiry_tracking: true,
                alert_window_days: Some(30),
            },
        )
        .await
        .expect("enable expiry tracking");
        tx.commit().await.unwrap();
    }
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-midnight-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "rsv-variant".into(),
                quantity: "5".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: Some("RSV-MID".into()),
                expiry_date: chrono::NaiveDate::from_ymd_opt(2027, 6, 1),
                supplier_id: Some("rsv-supplier".into()),
            }]),
            settlements: on_account("10.00"),
        },
    )
    .await
    .expect("unexpired lot purchase");
    // A transaction begins while the lot is still sellable, then the
    // expiry deadline passes (simulating Qatar midnight crossing while
    // blocked on inventory locks) before it reads. Availability and
    // consumption must use the wall clock, not the frozen
    // transaction-start timestamp: with `now()` the reads below would
    // still see five sellable units.
    let mut waiter = pool.begin().await.unwrap();
    sqlx::query(
        "UPDATE inventory_lots SET expiry_date = '2020-01-01' WHERE supplier_lot_code = 'RSV-MID'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let sellable = lots::sellable_quantity(&mut waiter, "rsv-variant", &main)
        .await
        .unwrap();
    assert_eq!(
        sellable,
        rust_decimal::Decimal::ZERO,
        "lot expired during the wait must not count as sellable"
    );
    let expired = lots::expired_balance_at(&mut waiter, "rsv-variant", &main)
        .await
        .unwrap();
    assert_eq!(expired, rust_decimal::Decimal::from(5));
    let consumed = lots::consume_fefo(
        &mut waiter,
        "rsv-variant",
        &main,
        rust_decimal::Decimal::from(5),
        "sale",
        None,
        None,
        &actor_id,
    )
    .await;
    assert!(
        consumed.is_err(),
        "FEFO must not sell a lot that expired during the wait"
    );
    waiter.rollback().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_identity_distinguishes_missing_and_maximum_expiry() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    multi_location_fixture(&pool, &actor).await;
    let maximum = chrono::NaiveDate::from_ymd_opt(9999, 12, 31).unwrap();
    for (code, first, other) in [
        ("NO-EXPIRY", None, Some(maximum)),
        ("MAX-EXPIRY", Some(maximum), None),
    ] {
        let mut tx = pool.begin().await.unwrap();
        let id = lots::ensure_lot(&mut tx, &actor, "rsv-variant", "rsv-supplier", code, first)
            .await
            .unwrap();
        assert_eq!(
            id,
            lots::ensure_lot(&mut tx, &actor, "rsv-variant", "rsv-supplier", code, first)
                .await
                .unwrap()
        );
        let error = lots::ensure_lot(&mut tx, &actor, "rsv-variant", "rsv-supplier", code, other)
            .await
            .expect_err("different expiry cannot reuse lot");
        assert_eq!(error.status, StatusCode::CONFLICT);
        tx.commit().await.unwrap();
        let stored: Option<chrono::NaiveDate> =
            sqlx::query_scalar("SELECT expiry_date FROM inventory_lots WHERE id=$1")
                .bind(&id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(stored, first);
    }
    // Verify the forward index has no date sentinel: distinct facts can coexist
    // at the storage layer, while exact duplicates remain forbidden.
    for (id, expiry) in [("index-null", None), ("index-max", Some(maximum))] {
        sqlx::query("INSERT INTO inventory_lots (id,variant_id,supplier_id,supplier_lot_code,expiry_date) VALUES ($1,'rsv-variant','rsv-supplier','INDEX-FACTS',$2)")
            .bind(id).bind(expiry).execute(&pool).await.unwrap();
        let error = sqlx::query("INSERT INTO inventory_lots (id,variant_id,supplier_id,supplier_lot_code,expiry_date) VALUES ($1,'rsv-variant','rsv-supplier','index-facts',$2)")
            .bind(format!("{id}-duplicate")).bind(expiry).execute(&pool).await.unwrap_err();
        assert_eq!(
            error.as_database_error().unwrap().code().as_deref(),
            Some("23505")
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn device_write_off_respects_order_hold() {
    use crate::domain::devices::{WriteOffRequest, write_off};

    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "rsv_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='rsv_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let main = multi_location_fixture(&pool, &actor_id).await;
    sqlx::raw_sql(
        "INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('rsv-device-variant','rsv-product','RSV-DEVICE-1',
                   'Reserve Device','serialized','new','imei',TRUE,NULL,100.00);",
    )
    .execute(&pool)
    .await
    .unwrap();
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "rsv-wo-device-stock".into(),
            period_id: "rsv-period".into(),
            party_id: "rsv-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![DeviceIntake {
                variant_id: "rsv-device-variant".into(),
                condition: "new".into(),
                unit_cost: "3.00".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: "999990000000002".into(),
                    manufacturer_scope: None,
                }],
                notes: None,
            }]),
            accessories: None,
            settlements: on_account("3.00"),
        },
    )
    .await
    .expect("device stock purchase");
    let device_id: String = sqlx::query_scalar("SELECT id FROM devices WHERE location_id = $1")
        .bind(&main)
        .fetch_one(&pool)
        .await
        .unwrap();

    // Promise the phone to an accepted order.
    let order = accept_order(
        &pool,
        &actor_id,
        "rsv-wo-order",
        vec![SalesWorkLineWrite {
            id: None,
            kind: "device".into(),
            device_id: Some(device_id.clone()),
            variant_id: None,
            service_id: None,
            quantity: None,
            unit_price: "100.00".into(),
            pack_version_id: None,
        }],
    )
    .await;
    let holds = reservations::reserve(
        &pool,
        &actor_id,
        &order.id,
        ReserveRequest {
            idempotency_key: "rsv-wo-hold".into(),
            location_id: None,
            expires_at: None,
            lines: vec![ReserveLineRequest {
                work_line_id: order.lines[0].id.clone(),
                quantity: None,
                device_id: Some(device_id.clone()),
            }],
        },
    )
    .await
    .expect("device hold");
    assert_eq!(holds.len(), 1);

    // A held phone cannot be written off.
    let blocked = write_off(
        &pool,
        &actor_id,
        &device_id,
        WriteOffRequest {
            idempotency_key: "rsv-wo-blocked".into(),
            period_id: "rsv-period".into(),
            memo: Some("cracked screen".into()),
        },
    )
    .await
    .expect_err("held device must not be written off");
    assert_eq!(blocked.status, StatusCode::CONFLICT);
    assert_eq!(blocked.code, "conflict");
    assert_eq!(
        blocked.message,
        "This device is reserved for another order."
    );
    let status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
        .bind(&device_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(status, "available");
    let write_offs: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM documents WHERE doc_type = 'inventory_adjustment'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(write_offs, 0);

    // Once the hold is released, the write-off goes through.
    let released = reservations::release_reservation(
        &pool,
        &actor_id,
        &holds[0].id,
        ReleaseRequest {
            reason: "phone damaged in store".into(),
        },
    )
    .await
    .expect("release device hold");
    assert_eq!(released.status, "released");
    let document = write_off(
        &pool,
        &actor_id,
        &device_id,
        WriteOffRequest {
            idempotency_key: "rsv-wo-after-release".into(),
            period_id: "rsv-period".into(),
            memo: Some("cracked screen".into()),
        },
    )
    .await
    .expect("write-off after release");
    assert_eq!(document.doc_type, "inventory_adjustment");
    let status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
        .bind(&device_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(status, "written_off");
}

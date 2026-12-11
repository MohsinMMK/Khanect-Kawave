use crate::bootstrap_owner;
use crate::domain::catalog_units::{
    ConfigureVariantUnitRequest, CreatePackRequest, configure_variant_unit, create_pack,
};
use crate::domain::commerce::{AccessoryIntake, DeviceIntake, IdentifierInput, SettlementInput};
use crate::domain::pricing::{ItemPricingWrite, replace_item_pricing};
use crate::domain::promotions::{PromotionWrite, create_promotion};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::returns::{SaleReturnAccessory, SaleReturnRequest, post_sale_return};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::sales_work::{
    SalesWorkAccept, SalesWorkCreate, SalesWorkFulfillmentLine, SalesWorkFulfillmentRequest,
    SalesWorkLineWrite, SalesWorkTransition, accept_sales_work, create_sales_work,
    fulfill_sales_work, get_sales_work, issue_quotation,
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
    let backend_pid = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&pool)
        .await
        .expect("single-backend pid");
    (pool, backend_pid)
}

fn settlement(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

fn fulfillment(
    key: &str,
    version: i32,
    period_id: &str,
    accessory_line_id: &str,
    service_line_id: &str,
) -> SalesWorkFulfillmentRequest {
    SalesWorkFulfillmentRequest {
        credit_override_reason: None,
        idempotency_key: key.into(),
        expected_version: version,
        period_id: period_id.into(),
        memo: Some("sales order fulfillment".into()),
        lines: vec![
            SalesWorkFulfillmentLine {
                work_line_id: accessory_line_id.into(),
                quantity: "1".into(),
            },
            SalesWorkFulfillmentLine {
                work_line_id: service_line_id.into(),
                quantity: "1".into(),
            },
        ],
        settlements: settlement("17.00"),
    }
}

async fn accessory_order(
    pool: &sqlx::PgPool,
    actor_id: &str,
    key: &str,
    quantity: &str,
    price: &str,
) -> crate::domain::sales_work::SalesWorkView {
    create_sales_work(
        pool,
        actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: key.into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("sales-work-variant".into()),
                service_id: None,
                quantity: Some(quantity.into()),
                unit_price: price.into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("accessory sales order")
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
async fn non_reserving_sales_lifecycle_is_revalidated_atomic_and_idempotent() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "sales_work_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='sales_work_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
             id,name,starts_on,ends_on,status,created_by_user_id
         ) VALUES ('sales-work-period','Sales work period','1900-01-01','2200-12-31','open',
                   (SELECT id FROM users WHERE username='sales_work_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('sales-work-customer','Sales Work Customer',TRUE,FALSE,TRUE),
                ('sales-work-supplier','Sales Work Supplier',FALSE,TRUE,TRUE);
         INSERT INTO catalog_base_units (id,name,symbol,is_active)
         VALUES ('sales-work-unit','Piece','pc',TRUE);
         INSERT INTO products (id,name,is_active)
         VALUES ('sales-work-product','Sales Work Product',TRUE);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('sales-work-variant','sales-work-product','SW-1','Sales Work Item',
                   'quantity','new',NULL,TRUE,'sales-work-unit',10.00);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('sales-work-device-variant','sales-work-product','SW-DEVICE-1',
                   'Sales Work Device','serialized','new','imei',TRUE,NULL,100.00);
         INSERT INTO services (id,name,is_active,base_selling_price)
         VALUES ('sales-work-service','Sales Work Service',TRUE,5.00);",
    )
    .execute(&pool)
    .await
    .unwrap();

    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "sales-work-stock".into(),
            period_id: "sales-work-period".into(),
            party_id: "sales-work-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "sales-work-variant".into(),
                quantity: "4".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: settlement("8.00"),
        },
    )
    .await
    .expect("stock purchase");
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "sales-work-device-stock".into(),
            period_id: "sales-work-period".into(),
            party_id: "sales-work-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![
                DeviceIntake {
                    variant_id: "sales-work-device-variant".into(),
                    condition: "new".into(),
                    unit_cost: "3.00".into(),
                    identifiers: vec![IdentifierInput {
                        identifier_type: "imei".into(),
                        value: "123456789012345".into(),
                        manufacturer_scope: None,
                    }],
                    notes: None,
                },
                DeviceIntake {
                    variant_id: "sales-work-device-variant".into(),
                    condition: "new".into(),
                    unit_cost: "3.00".into(),
                    identifiers: vec![IdentifierInput {
                        identifier_type: "imei".into(),
                        value: "123456789012346".into(),
                        manufacturer_scope: None,
                    }],
                    notes: None,
                },
            ]),
            accessories: None,
            settlements: settlement("6.00"),
        },
    )
    .await
    .expect("device stock purchase");
    configure_variant_unit(
        &pool,
        &actor_id,
        "sales-work-variant",
        ConfigureVariantUnitRequest {
            idempotency_key: "sales-work-configure-pack".into(),
            expected_version: 0,
            base_unit_id: "sales-work-unit".into(),
            stock_precision_class: "whole".into(),
        },
    )
    .await
    .expect("configure packed sales-work variant");
    let sales_work_pack = create_pack(
        &pool,
        &actor_id,
        "sales-work-variant",
        CreatePackRequest {
            idempotency_key: "sales-work-create-pack".into(),
            expected_variant_version: 1,
            name: "Triple pack".into(),
            symbol: "3pk".into(),
            stock_numerator: "3".into(),
            stock_denominator: "1".into(),
        },
    )
    .await
    .expect("create sales-work pack");
    let packed_order = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-1".into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("sales-work-variant".into()),
                service_id: None,
                quantity: Some("1".into()),
                unit_price: "7.00".into(),
                pack_version_id: Some(sales_work_pack.id),
            }],
        },
    )
    .await
    .expect("create packed order with configured base price");
    assert!(!packed_order.has_price_changes);
    let packed_order = accept_sales_work(
        &pool,
        &actor_id,
        &packed_order.id,
        SalesWorkAccept {
            expected_version: packed_order.version,
            revalidation_token: packed_order.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("accept packed order with configured base price");
    let packed_line = packed_order.lines[0].id.clone();
    let packed_first = fulfill_sales_work(
        &pool,
        &actor_id,
        &packed_order.id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "sales-work-packed-first".into(),
            expected_version: packed_order.version,
            period_id: "sales-work-period".into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: packed_line.clone(),
                quantity: "1".into(),
            }],
            settlements: settlement("2.33"),
        },
    )
    .await
    .expect("first base-piece packed fulfillment");
    assert_eq!(packed_first.document.lines[0].line_amount, "2.33");
    assert_eq!(packed_first.document.lines[0].quantity, "1.0000");
    assert_eq!(
        packed_first.document.lines[0]
            .identity
            .partial_pack_fulfillment,
        Some(true)
    );
    assert!(
        packed_first.document.lines[0]
            .identity
            .transaction_quantity
            .is_none()
    );
    let packed_replay = fulfill_sales_work(
        &pool,
        &actor_id,
        &packed_order.id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "sales-work-packed-first".into(),
            expected_version: packed_order.version,
            period_id: "sales-work-period".into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: packed_line.clone(),
                quantity: "1".into(),
            }],
            settlements: settlement("2.33"),
        },
    )
    .await
    .expect("packed partial replay");
    assert_eq!(packed_replay.document.id, packed_first.document.id);
    let packed_second = fulfill_sales_work(
        &pool,
        &actor_id,
        &packed_order.id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "sales-work-packed-second".into(),
            expected_version: packed_first.work_item.version,
            period_id: "sales-work-period".into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: packed_line.clone(),
                quantity: "1".into(),
            }],
            settlements: settlement("2.34"),
        },
    )
    .await
    .expect("second base-piece packed fulfillment");
    let packed_final = fulfill_sales_work(
        &pool,
        &actor_id,
        &packed_order.id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "sales-work-packed-final".into(),
            expected_version: packed_second.work_item.version,
            period_id: "sales-work-period".into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: packed_line,
                quantity: "1".into(),
            }],
            settlements: settlement("2.33"),
        },
    )
    .await
    .expect("complete three-piece packed order");
    assert_eq!(packed_final.work_item.status, "fulfilled");
    for (key, document, amount) in [
        (
            "sales-work-packed-first-return",
            &packed_first.document,
            "2.33",
        ),
        (
            "sales-work-packed-second-return",
            &packed_second.document,
            "2.34",
        ),
        ("sales-work-packed-return", &packed_final.document, "2.33"),
    ] {
        post_sale_return(
            &pool,
            &actor_id,
            SaleReturnRequest {
                idempotency_key: key.into(),
                period_id: "sales-work-period".into(),
                original_sale_id: document.id.clone(),
                memo: None,
                devices: None,
                accessories: Some(vec![SaleReturnAccessory {
                    variant_id: "sales-work-variant".into(),
                    quantity: "1".into(),
                    options_key: None,
                }]),
                services: None,
                settlements: settlement(amount),
            },
        )
        .await
        .expect("return base-piece packed fulfillment");
    }

    let baseline = posting_counts(&pool).await;
    let quote = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-quote".into(),
            kind: "quotation".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![
                SalesWorkLineWrite {
                    id: None,
                    kind: "accessory".into(),
                    device_id: None,
                    variant_id: Some("sales-work-variant".into()),
                    service_id: None,
                    quantity: Some("2".into()),
                    unit_price: "10.00".into(),
                    pack_version_id: None,
                },
                SalesWorkLineWrite {
                    id: None,
                    kind: "service".into(),
                    device_id: None,
                    variant_id: None,
                    service_id: Some("sales-work-service".into()),
                    quantity: Some("2".into()),
                    unit_price: "5.00".into(),
                    pack_version_id: None,
                },
            ],
        },
    )
    .await
    .expect("create quote");
    let stale_token = quote.refresh_revalidation_token.clone();
    let issued = issue_quotation(
        &pool,
        &actor_id,
        &quote.id,
        SalesWorkTransition {
            expected_version: quote.version,
        },
    )
    .await
    .expect("issue quote");
    assert_eq!(posting_counts(&pool).await, baseline);

    sqlx::query("UPDATE variants SET base_selling_price=12.00 WHERE id='sales-work-variant'")
        .execute(&pool)
        .await
        .unwrap();
    let changed = get_sales_work(&pool, &issued.id).await.unwrap();
    assert!(changed.has_price_changes);
    let stale = accept_sales_work(
        &pool,
        &actor_id,
        &issued.id,
        SalesWorkAccept {
            expected_version: issued.version,
            revalidation_token: stale_token,
            price_action: "refresh".into(),
        },
    )
    .await
    .expect_err("stale review token");
    assert_eq!(stale.status.as_u16(), 409);

    let accepted = accept_sales_work(
        &pool,
        &actor_id,
        &issued.id,
        SalesWorkAccept {
            expected_version: issued.version,
            revalidation_token: changed.refresh_revalidation_token,
            price_action: "refresh".into(),
        },
    )
    .await
    .expect("accept refreshed quote");
    assert_eq!(accepted.status, "accepted");
    assert!(accepted.non_reserving);
    assert_eq!(accepted.lines[0].unit_price, "12.00");
    assert_eq!(posting_counts(&pool).await, baseline);
    // The approved quote waits in the alerts for books roles only.
    let books_alerts =
        crate::domain::operational_reports::operational_alerts(&pool, &actor_id, true)
            .await
            .expect("books alerts");
    let approved = books_alerts
        .iter()
        .find(|alert| alert.id == "approved-quotes")
        .expect("approved quotes alert");
    let waiting: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM sales_work_items WHERE status = 'accepted'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(waiting >= 1);
    assert_eq!(approved.count, waiting);
    assert_eq!(approved.action_href, "/quotes");
    let cashier_alerts =
        crate::domain::operational_reports::operational_alerts(&pool, &actor_id, false)
            .await
            .expect("cashier alerts");
    assert!(
        !cashier_alerts
            .iter()
            .any(|alert| alert.id == "approved-quotes")
    );

    let accessory_line_id = accepted.lines[0].id.clone();
    let service_line_id = accepted.lines[1].id.clone();
    let first_request = fulfillment(
        "sales-work-fulfill-1",
        accepted.version,
        "sales-work-period",
        &accessory_line_id,
        &service_line_id,
    );
    let first = fulfill_sales_work(&pool, &actor_id, &accepted.id, first_request)
        .await
        .expect("partial fulfillment");
    assert_eq!(first.work_item.status, "partially_fulfilled");
    assert_eq!(first.work_item.lines[0].remaining_quantity, "1.0000");
    let replay = fulfill_sales_work(
        &pool,
        &actor_id,
        &accepted.id,
        fulfillment(
            "sales-work-fulfill-1",
            accepted.version,
            "sales-work-period",
            &accessory_line_id,
            &service_line_id,
        ),
    )
    .await
    .expect("idempotent fulfillment replay");
    assert_eq!(replay.document.id, first.document.id);
    let before_partial_reverse = posting_counts(&pool).await;
    let partial_reverse = reverse_document(
        &pool,
        &actor_id,
        &first.document.id,
        ReverseRequest {
            idempotency_key: "sales-work-partial-reverse".into(),
            period_id: "sales-work-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("linked partial fulfillment reversal must be rejected");
    assert_eq!(partial_reverse.status.as_u16(), 409);
    assert_eq!(posting_counts(&pool).await, before_partial_reverse);

    let version = first.work_item.version;
    let pool_a = pool.clone();
    let pool_b = pool.clone();
    let actor_a = actor_id.clone();
    let actor_b = actor_id.clone();
    let order_a = accepted.id.clone();
    let order_b = accepted.id.clone();
    let accessory_a = accessory_line_id.clone();
    let accessory_b = accessory_line_id.clone();
    let service_a = service_line_id.clone();
    let service_b = service_line_id.clone();
    let (result_a, result_b) = tokio::join!(
        async move {
            fulfill_sales_work(
                &pool_a,
                &actor_a,
                &order_a,
                fulfillment(
                    "sales-work-final-a",
                    version,
                    "sales-work-period",
                    &accessory_a,
                    &service_a,
                ),
            )
            .await
        },
        async move {
            fulfill_sales_work(
                &pool_b,
                &actor_b,
                &order_b,
                fulfillment(
                    "sales-work-final-b",
                    version,
                    "sales-work-period",
                    &accessory_b,
                    &service_b,
                ),
            )
            .await
        }
    );
    assert_eq!(result_a.is_ok() as u8 + result_b.is_ok() as u8, 1);
    let final_result = result_a.or(result_b).expect("one final fulfillment");
    assert_eq!(final_result.work_item.status, "fulfilled");
    assert_eq!(final_result.work_item.lines[0].remaining_quantity, "0.0000");
    assert_eq!(final_result.work_item.fulfillments.len(), 2);
    let before_final_reverse = posting_counts(&pool).await;
    let final_reverse = reverse_document(
        &pool,
        &actor_id,
        &final_result.document.id,
        ReverseRequest {
            idempotency_key: "sales-work-final-reverse".into(),
            period_id: "sales-work-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("linked final fulfillment reversal must be rejected");
    assert_eq!(final_reverse.status.as_u16(), 409);
    assert_eq!(posting_counts(&pool).await, before_final_reverse);

    post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "sales-work-return".into(),
            period_id: "sales-work-period".into(),
            original_sale_id: final_result.document.id.clone(),
            memo: Some("separate return".into()),
            devices: None,
            accessories: Some(vec![SaleReturnAccessory {
                variant_id: "sales-work-variant".into(),
                quantity: "1".into(),
                options_key: None,
            }]),
            services: None,
            settlements: settlement("12.00"),
        },
    )
    .await
    .expect("separate sale return");
    let after_return = get_sales_work(&pool, &accepted.id).await.unwrap();
    assert_eq!(after_return.status, "fulfilled");
    assert_eq!(after_return.lines[0].remaining_quantity, "0.0000");

    let short_order = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-2".into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some("sales-work-variant".into()),
                service_id: None,
                quantity: Some("4".into()),
                unit_price: "12.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("short quantity draft");
    assert!(short_order.has_availability_changes);
    let before_short_accept = posting_counts(&pool).await;
    let short_accept = accept_sales_work(
        &pool,
        &actor_id,
        &short_order.id,
        SalesWorkAccept {
            expected_version: short_order.version,
            revalidation_token: short_order.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect_err("fresh unavailable quantity cannot be accepted");
    assert_eq!(short_accept.status.as_u16(), 409);
    assert_eq!(posting_counts(&pool).await, before_short_accept);
    let unchanged_short = get_sales_work(&pool, &short_order.id).await.unwrap();
    assert_eq!(unchanged_short.status, "draft");
    assert_eq!(unchanged_short.version, 1);

    let device_ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM devices WHERE variant_id='sales-work-device-variant' ORDER BY id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let sold_after_save_id = device_ids[0].clone();
    let device_id = device_ids[1].clone();
    let unavailable_device_order = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-3".into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "device".into(),
                device_id: Some(sold_after_save_id.clone()),
                variant_id: None,
                service_id: None,
                quantity: Some("1".into()),
                unit_price: "100.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("device order before competing sale");
    post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "sales-work-competing-device-sale".into(),
            period_id: "sales-work-period".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "device".into(),
                device_id: Some(sold_after_save_id),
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
            }],
            settlements: settlement("100.00"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("competing direct device sale");
    let unavailable_device = get_sales_work(&pool, &unavailable_device_order.id)
        .await
        .unwrap();
    assert!(unavailable_device.has_availability_changes);
    let unavailable_accept = accept_sales_work(
        &pool,
        &actor_id,
        &unavailable_device.id,
        SalesWorkAccept {
            expected_version: unavailable_device.version,
            revalidation_token: unavailable_device.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect_err("fresh sold-device review cannot be accepted");
    assert_eq!(unavailable_accept.status.as_u16(), 409);
    let duplicate_device = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-duplicate".into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![
                SalesWorkLineWrite {
                    id: None,
                    kind: "device".into(),
                    device_id: Some(device_id.clone()),
                    variant_id: None,
                    service_id: None,
                    quantity: Some("1".into()),
                    unit_price: "100.00".into(),
                    pack_version_id: None,
                },
                SalesWorkLineWrite {
                    id: None,
                    kind: "device".into(),
                    device_id: Some(device_id.clone()),
                    variant_id: None,
                    service_id: None,
                    quantity: Some("1".into()),
                    unit_price: "100.00".into(),
                    pack_version_id: None,
                },
            ],
        },
    )
    .await
    .expect_err("duplicate device cannot be planned twice");
    assert_eq!(duplicate_device.status.as_u16(), 400);

    // The warranty chosen on the order (or quote) carries into its invoice.
    sqlx::query(
        "INSERT INTO warranty_policies (id, name, duration_days, coverage_text) VALUES ('sales-work-warranty', 'Six months', 180, 'Covers faults')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let device_order = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-4".into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: Some("sales-work-warranty".into()),
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "device".into(),
                device_id: Some(device_id.clone()),
                variant_id: None,
                service_id: None,
                quantity: Some("1".into()),
                unit_price: "100.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("device sales order");
    let accepted_device = accept_sales_work(
        &pool,
        &actor_id,
        &device_order.id,
        SalesWorkAccept {
            expected_version: device_order.version,
            revalidation_token: device_order.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("accept device order");
    let device_result = fulfill_sales_work(
        &pool,
        &actor_id,
        &accepted_device.id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "sales-work-device-fulfillment".into(),
            expected_version: accepted_device.version,
            period_id: "sales-work-period".into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: accepted_device.lines[0].id.clone(),
                quantity: "1".into(),
            }],
            settlements: settlement("100.00"),
        },
    )
    .await
    .expect("fulfill device order");
    assert_eq!(device_result.work_item.status, "fulfilled");
    let device_status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id=$1")
        .bind(&device_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(device_status, "sold");
    let device_warranty: Option<String> = sqlx::query_scalar(
        "SELECT policy_id FROM device_warranties WHERE device_id=$1 AND sale_document_id=$2",
    )
    .bind(&device_id)
    .bind(&device_result.document.id)
    .fetch_one(&pool)
    .await
    .expect("device warranty from the order");
    assert_eq!(device_warranty.as_deref(), Some("sales-work-warranty"));

    let sale_race_order =
        accessory_order(&pool, &actor_id, "sales-work-stock-race", "3", "12.00").await;
    let mut location_blocker = pool.begin().await.expect("location blocker");
    crate::domain::locations::lock_location_state(&mut location_blocker)
        .await
        .unwrap();
    let (race_sale_pool, race_sale_pid) = single_backend_pool(&postgres.url).await;
    let race_sale_actor = actor_id.clone();
    let race_sale = tokio::spawn(async move {
        post_sale(
            &race_sale_pool,
            &race_sale_actor,
            true,
            SaleRequest {
                charges: None,
                service: None,
                customer_reference: None,
                customer_notes: None,
                idempotency_key: "sales-work-stock-race-sale".into(),
                period_id: "sales-work-period".into(),
                party_id: Some("sales-work-customer".into()),
                memo: None,
                discount_amount: Some("0.00".into()),
                warranty_policy_id: None,
                credit_override_reason: None,
                manual_discount_reason: None,
                promotion_preview_token: None,
                lines: vec![SaleLineInput {
                    kind: "accessory".into(),
                    device_id: None,
                    variant_id: Some("sales-work-variant".into()),
                    service_id: None,
                    quantity: Some("1".into()),
                    unit_price: "12.00".into(),
                    pack_version_id: None,

                    line_amount_override: None,
                    discount_amount: None,
                    discount_percent: None,
                    options: None,
                    note: None,
                }],
                settlements: settlement("12.00"),
                due_on: None,
                payment_terms_days: None,
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, race_sale_pid).await;
    let (race_accept_pool, race_accept_pid) = single_backend_pool(&postgres.url).await;
    let race_actor = actor_id.clone();
    let race_order_id = sale_race_order.id.clone();
    let race_token = sale_race_order.revalidation_token.clone();
    let race_accept = tokio::spawn(async move {
        accept_sales_work(
            &race_accept_pool,
            &race_actor,
            &race_order_id,
            SalesWorkAccept {
                expected_version: 1,
                revalidation_token: race_token,
                price_action: "keep".into(),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, race_accept_pid).await;
    location_blocker.commit().await.unwrap();
    race_sale
        .await
        .expect("race sale task")
        .expect("sale queued first on location lock");
    let race_rejection = race_accept
        .await
        .expect("race accept task")
        .expect_err("competing sale must invalidate acceptance");
    assert_eq!(race_rejection.status.as_u16(), 409);
    let race_unchanged = get_sales_work(&pool, &sale_race_order.id).await.unwrap();
    assert_eq!(race_unchanged.status, "draft");
    assert!(race_unchanged.has_availability_changes);

    let writer_first = accessory_order(
        &pool,
        &actor_id,
        "sales-work-price-writer-first",
        "1",
        "12.00",
    )
    .await;
    let mut order_blocker = pool.begin().await.expect("order blocker");
    sqlx::query("SELECT id FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(&writer_first.id)
        .execute(&mut *order_blocker)
        .await
        .unwrap();
    let (writer_first_accept_pool, writer_first_accept_pid) =
        single_backend_pool(&postgres.url).await;
    let writer_first_actor = actor_id.clone();
    let writer_first_id = writer_first.id.clone();
    let writer_first_token = writer_first.refresh_revalidation_token.clone();
    let writer_first_accept = tokio::spawn(async move {
        accept_sales_work(
            &writer_first_accept_pool,
            &writer_first_actor,
            &writer_first_id,
            SalesWorkAccept {
                expected_version: 1,
                revalidation_token: writer_first_token,
                price_action: "refresh".into(),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, writer_first_accept_pid).await;
    replace_item_pricing(
        &pool,
        &actor_id,
        "variant",
        "sales-work-variant",
        ItemPricingWrite {
            base_selling_price: Some("13.00".into()),
            group_prices: Vec::new(),
        },
    )
    .await
    .expect("writer-first price update");
    order_blocker.commit().await.unwrap();
    let stale_after_writer = writer_first_accept
        .await
        .expect("writer-first accept task")
        .expect_err("writer-first change must invalidate reviewed token");
    assert_eq!(stale_after_writer.status.as_u16(), 409);
    let writer_first_unchanged = get_sales_work(&pool, &writer_first.id).await.unwrap();
    assert_eq!(writer_first_unchanged.status, "draft");
    assert_eq!(writer_first_unchanged.version, 1);

    let accept_first = accessory_order(
        &pool,
        &actor_id,
        "sales-work-price-accept-first",
        "1",
        "13.00",
    )
    .await;
    let mut pricing_blocker = pool.begin().await.expect("pricing blocker");
    crate::domain::business_lock::lock_business_key(&mut pricing_blocker, "khanect.pricing.truth")
        .await
        .unwrap();
    let (accept_first_pool, accept_first_pid) = single_backend_pool(&postgres.url).await;
    let accept_first_actor = actor_id.clone();
    let accept_first_id = accept_first.id.clone();
    let accept_first_token = accept_first.revalidation_token.clone();
    let accept_first_task = tokio::spawn(async move {
        accept_sales_work(
            &accept_first_pool,
            &accept_first_actor,
            &accept_first_id,
            SalesWorkAccept {
                expected_version: 1,
                revalidation_token: accept_first_token,
                price_action: "keep".into(),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, accept_first_pid).await;
    let (price_writer_pool, price_writer_pid) = single_backend_pool(&postgres.url).await;
    let price_writer_actor = actor_id.clone();
    let price_writer_task = tokio::spawn(async move {
        replace_item_pricing(
            &price_writer_pool,
            &price_writer_actor,
            "variant",
            "sales-work-variant",
            ItemPricingWrite {
                base_selling_price: Some("14.00".into()),
                group_prices: Vec::new(),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, price_writer_pid).await;
    pricing_blocker.commit().await.unwrap();
    let accepted_before_writer = accept_first_task
        .await
        .expect("accept-first task")
        .expect("accept-first snapshot");
    price_writer_task
        .await
        .expect("queued price writer task")
        .expect("queued price writer");
    assert_eq!(accepted_before_writer.status, "accepted");
    assert_eq!(accepted_before_writer.lines[0].unit_price, "13.00");
    let after_accept_price_change = get_sales_work(&pool, &accept_first.id).await.unwrap();
    assert_eq!(after_accept_price_change.lines[0].unit_price, "13.00");
    assert_eq!(
        after_accept_price_change.lines[0]
            .current_unit_price
            .as_deref(),
        Some("14.00")
    );
    assert!(after_accept_price_change.has_price_changes);

    // Emulate populated pre-0031 state: accepted row has no frozen entitlement,
    // while its historical fulfillment rows retain individually rounded facts.
    let legacy = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "restored-sales-work-5".into(),
            kind: "sales_order".into(),
            party_id: Some("sales-work-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "service".into(),
                device_id: None,
                variant_id: None,
                service_id: Some("sales-work-service".into()),
                quantity: Some("1.8".into()),
                unit_price: "0.01".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("legacy order draft");
    let legacy = accept_sales_work(
        &pool,
        &actor_id,
        &legacy.id,
        SalesWorkAccept {
            expected_version: legacy.version,
            revalidation_token: legacy.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("legacy order accepted");
    sqlx::query(
        "ALTER TABLE sales_work_lines DISABLE TRIGGER sales_work_lines_non_draft_immutable",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE sales_work_lines SET line_amount=NULL, net_entitlement=NULL, pricing_snapshot=pricing_snapshot - 'net_entitlement' - 'discount_entitlement' - 'promotion' WHERE id=$1")
        .bind(&legacy.lines[0].id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("ALTER TABLE sales_work_lines ENABLE TRIGGER sales_work_lines_non_draft_immutable")
        .execute(&pool)
        .await
        .unwrap();
    let mut version = legacy.version;
    for index in 0..3 {
        let result = fulfill_sales_work(
            &pool,
            &actor_id,
            &legacy.id,
            SalesWorkFulfillmentRequest {
                credit_override_reason: None,
                idempotency_key: format!("legacy-rounding-{index}"),
                expected_version: version,
                period_id: "sales-work-period".into(),
                memo: None,
                lines: vec![SalesWorkFulfillmentLine {
                    work_line_id: legacy.lines[0].id.clone(),
                    quantity: "0.5".into(),
                }],
                settlements: settlement("0.01"),
            },
        )
        .await
        .expect("legacy individually rounded fulfillment");
        assert_eq!(result.document.lines[0].line_amount, "0.01");
        version = result.work_item.version;
        if index == 1 {
            let preview = get_sales_work(&pool, &legacy.id)
                .await
                .expect("legacy preview");
            assert_eq!(
                preview.lines[0].fulfillment_value_mode,
                "legacy_per_movement"
            );
            assert_eq!(preview.lines[0].remaining_amount, "0.01");
        }
    }
    let final_request = SalesWorkFulfillmentRequest {
        credit_override_reason: None,
        idempotency_key: "legacy-rounding-final".into(),
        expected_version: version,
        period_id: "sales-work-period".into(),
        memo: None,
        lines: vec![SalesWorkFulfillmentLine {
            work_line_id: legacy.lines[0].id.clone(),
            quantity: "0.3".into(),
        }],
        settlements: Vec::new(),
    };
    let final_legacy = fulfill_sales_work(&pool, &actor_id, &legacy.id, final_request.clone())
        .await
        .expect("legacy final zero-cent fulfillment");
    assert_eq!(final_legacy.document.lines[0].line_amount, "0.00");
    assert_eq!(final_legacy.work_item.status, "fulfilled");
    let replay = fulfill_sales_work(&pool, &actor_id, &legacy.id, final_request)
        .await
        .expect("legacy final replay");
    assert_eq!(replay.document.id, final_legacy.document.id);
    let returned = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "legacy-rounding-final-return".into(),
            period_id: "sales-work-period".into(),
            original_sale_id: final_legacy.document.id.clone(),
            memo: None,
            devices: None,
            accessories: None,
            services: Some(vec![crate::domain::returns::SaleReturnService {
                service_id: "sales-work-service".into(),
                quantity: Some("0.3".into()),
            }]),
            settlements: Vec::new(),
        },
    )
    .await
    .expect("legacy zero-cent return");
    assert_eq!(returned.lines[0].line_amount, "0.00");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn promotion_acceptance_review_tokens_cover_keep_refresh_and_stale() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("error")
        .with_test_writer()
        .try_init();
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "promo_token_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='promo_token_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
             id,name,starts_on,ends_on,status,created_by_user_id
         ) VALUES ('promo-token-period','Promo token period','1900-01-01','2200-12-31','open',
                   (SELECT id FROM users WHERE username='promo_token_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('promo-token-customer','Promo Token Customer',TRUE,FALSE,TRUE),
                ('promo-token-supplier','Promo Token Supplier',FALSE,TRUE,TRUE);
         INSERT INTO catalog_base_units (id,name,symbol,is_active)
         VALUES ('promo-token-unit','Piece','pc',TRUE);
         INSERT INTO products (id,name,is_active)
         VALUES ('promo-token-product','Promo Token Product',TRUE);
         INSERT INTO variants (
             id,product_id,sku,name,tracking_mode,condition_default,
             required_identifier_kind,is_active,base_unit_id,base_selling_price
         ) VALUES ('promo-token-variant','promo-token-product','PT-1','Promo Token Item',
                   'quantity','new',NULL,TRUE,'promo-token-unit',10.00);",
    )
    .execute(&pool)
    .await
    .unwrap();
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "promo-token-stock".into(),
            period_id: "promo-token-period".into(),
            party_id: "promo-token-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: None,
            accessories: Some(vec![AccessoryIntake {
                variant_id: "promo-token-variant".into(),
                quantity: "10".into(),
                unit_cost: "2.00".into(),
                pack_version_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                supplier_id: None,
            }]),
            settlements: settlement("20.00"),
        },
    )
    .await
    .expect("promo token stock purchase");
    let draft_line = || SalesWorkLineWrite {
        id: None,
        kind: "accessory".into(),
        device_id: None,
        variant_id: Some("promo-token-variant".into()),
        service_id: None,
        quantity: Some("2".into()),
        unit_price: "10.00".into(),
        pack_version_id: None,
    };
    // No-promotion acceptance: a freshly reloaded draft carries a keep token
    // built from the same commercial calculation acceptance recomputes, so
    // ordinary acceptance succeeds even though the persisted draft snapshot
    // has no discount/net entitlements yet.
    let plain = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "promo-token-plain".into(),
            kind: "sales_order".into(),
            party_id: Some("promo-token-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![draft_line()],
        },
    )
    .await
    .expect("plain draft");
    let plain = get_sales_work(&pool, &plain.id).await.unwrap();
    let accepted_plain = accept_sales_work(
        &pool,
        &actor_id,
        &plain.id,
        SalesWorkAccept {
            expected_version: plain.version,
            revalidation_token: plain.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("no-promotion keep acceptance");
    assert_eq!(accepted_plain.status, "accepted");
    assert_eq!(
        accepted_plain.lines[0].net_entitlement.as_deref(),
        Some("20.00")
    );
    // Active promotion: the frozen entitlement reflects the winning rule and
    // the promotion snapshot is persisted on the accepted line.
    let promotion = create_promotion(
        &pool,
        &actor_id,
        PromotionWrite {
            name: "Promo token ten percent".into(),
            discount_kind: "percentage".into(),
            discount_value: "10.00".into(),
            priority: 10,
            starts_at_qatar: "2026-01-01T00:00".into(),
            ends_at_qatar: "2027-01-01T00:00".into(),
            item_eligibilities: Vec::new(),
            category_ids: Vec::new(),
            customer_group_ids: Vec::new(),
            is_active: Some(true),
        },
    )
    .await
    .expect("create promotion");
    let promoted = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "promo-token-promoted".into(),
            kind: "sales_order".into(),
            party_id: Some("promo-token-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![draft_line()],
        },
    )
    .await
    .expect("promoted draft");
    let promoted = get_sales_work(&pool, &promoted.id).await.unwrap();
    // Review exposes the promotion-adjusted keep amount being accepted:
    // 20.00 gross with the active 10% rule previews 2.00 discount, 18.00 net.
    let promoted_keep = promoted.keep_preview.as_ref().expect("keep preview");
    assert_eq!(promoted_keep.gross, "20.00");
    assert_eq!(promoted_keep.discount, "2.00");
    assert_eq!(promoted_keep.net, "18.00");
    let accepted_promoted = accept_sales_work(
        &pool,
        &actor_id,
        &promoted.id,
        SalesWorkAccept {
            expected_version: promoted.version,
            revalidation_token: promoted.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("promoted keep acceptance");
    assert_eq!(
        accepted_promoted.lines[0].net_entitlement.as_deref(),
        Some(
            promoted
                .keep_preview
                .as_ref()
                .expect("keep preview")
                .net
                .as_str()
        ),
    );
    let frozen_promotion_id: Option<String> = sqlx::query_scalar(
        "SELECT pricing_snapshot->'promotion'->>'id' FROM sales_work_lines WHERE id=$1",
    )
    .bind(&accepted_promoted.lines[0].id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(frozen_promotion_id.as_deref(), Some(promotion.id.as_str()));
    // Stale review: after a catalog price move, both pre-change tokens fail
    // closed and reloading repairs each price action independently.
    let keep_order = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "promo-token-keep".into(),
            kind: "sales_order".into(),
            party_id: Some("promo-token-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![draft_line()],
        },
    )
    .await
    .expect("keep draft");
    let refresh_order = create_sales_work(
        &pool,
        &actor_id,
        true,
        SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "promo-token-refresh".into(),
            kind: "sales_order".into(),
            party_id: Some("promo-token-customer".into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![draft_line()],
        },
    )
    .await
    .expect("refresh draft");
    let stale_keep = get_sales_work(&pool, &keep_order.id).await.unwrap();
    let stale_refresh = get_sales_work(&pool, &refresh_order.id).await.unwrap();
    sqlx::query("UPDATE variants SET base_selling_price=12.00 WHERE id='promo-token-variant'")
        .execute(&pool)
        .await
        .unwrap();
    let stale_rejection = accept_sales_work(
        &pool,
        &actor_id,
        &stale_keep.id,
        SalesWorkAccept {
            expected_version: stale_keep.version,
            revalidation_token: stale_keep.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect_err("stale keep token must be rejected");
    assert_eq!(stale_rejection.status.as_u16(), 409);
    let stale_refresh_rejection = accept_sales_work(
        &pool,
        &actor_id,
        &stale_refresh.id,
        SalesWorkAccept {
            expected_version: stale_refresh.version,
            revalidation_token: stale_refresh.refresh_revalidation_token,
            price_action: "refresh".into(),
        },
    )
    .await
    .expect_err("stale refresh token must be rejected");
    assert_eq!(stale_refresh_rejection.status.as_u16(), 409);
    let fresh_keep = get_sales_work(&pool, &keep_order.id).await.unwrap();
    assert!(fresh_keep.has_price_changes);
    // Each action previews its own accepted net: captured 10.00 prices net
    // 18.00 while refreshed 12.00 prices net 21.60 under the same 10% rule.
    assert_eq!(
        fresh_keep
            .keep_preview
            .as_ref()
            .expect("keep preview")
            .net
            .as_str(),
        "18.00"
    );
    assert_eq!(
        fresh_keep
            .refresh_preview
            .as_ref()
            .expect("refresh preview")
            .net
            .as_str(),
        "21.60"
    );
    assert_ne!(
        fresh_keep.revalidation_token,
        fresh_keep.refresh_revalidation_token
    );
    let accepted_keep = accept_sales_work(
        &pool,
        &actor_id,
        &fresh_keep.id,
        SalesWorkAccept {
            expected_version: fresh_keep.version,
            revalidation_token: fresh_keep.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .expect("fresh keep acceptance at captured prices");
    assert_eq!(accepted_keep.lines[0].unit_price, "10.00");
    assert_eq!(
        accepted_keep.lines[0].net_entitlement.as_deref(),
        Some(
            fresh_keep
                .keep_preview
                .as_ref()
                .expect("keep preview")
                .net
                .as_str()
        ),
    );
    let fresh_refresh = get_sales_work(&pool, &refresh_order.id).await.unwrap();
    let accepted_refresh = accept_sales_work(
        &pool,
        &actor_id,
        &fresh_refresh.id,
        SalesWorkAccept {
            expected_version: fresh_refresh.version,
            revalidation_token: fresh_refresh.refresh_revalidation_token,
            price_action: "refresh".into(),
        },
    )
    .await
    .expect("fresh refresh acceptance at current prices");
    assert_eq!(accepted_refresh.lines[0].unit_price, "12.00");
    assert_eq!(
        accepted_refresh.lines[0].net_entitlement.as_deref(),
        Some(
            fresh_refresh
                .refresh_preview
                .as_ref()
                .expect("refresh preview")
                .net
                .as_str()
        ),
    );
}

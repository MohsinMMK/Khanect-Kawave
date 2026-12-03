use chrono::NaiveDate;

use crate::bootstrap_owner;
use crate::domain::commerce::{DeviceIntake, IdentifierInput, SettlementInput};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::warranty::{
    ClaimWrite, PolicyWrite, create_claim, create_policy, expire_ended_warranties,
};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, pin_business_clock_near_noon};

fn on_account(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

async fn warranty_status(pool: &sqlx::PgPool, id: &str) -> String {
    sqlx::query_scalar("SELECT status FROM device_warranties WHERE id = $1")
        .bind(id)
        .fetch_one(pool)
        .await
        .expect("warranty status")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn ended_warranties_expire_and_refuse_claims() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "warranty_owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    // Business today is read once below; keep it far from midnight.
    pin_business_clock_near_noon(&pool).await;
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'warranty_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (now() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&pool)
            .await
            .expect("business today");
    let yesterday = today.pred_opt().expect("yesterday");

    sqlx::raw_sql(
        "INSERT INTO products (id, name, brand) VALUES ('wl-product', 'Phone', 'Acme');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind)
         VALUES ('wl-variant', 'wl-product', 'WL-PHONE', 'Phone', 'serialized', 'new', 'imei');
         INSERT INTO devices (id, variant_id, condition_at_acquisition, status)
         SELECT 'wl-device-' || n::text, 'wl-variant', 'new', 'sold'
         FROM generate_series(1, 4) AS n;",
    )
    .execute(&pool)
    .await
    .expect("insert devices");
    // Ended yesterday but still active; ends today; open-ended; voided and past.
    sqlx::query(
        "INSERT INTO device_warranties (id, device_id, starts_on, ends_on, coverage_text, status)
         VALUES ('wl-ended', 'wl-device-1', $1::date - 30, $1, 'Cover', 'active'),
                ('wl-today', 'wl-device-2', $2::date - 30, $2, 'Cover', 'active'),
                ('wl-open', 'wl-device-3', $2, NULL, 'Cover', 'active'),
                ('wl-voided', 'wl-device-4', $1::date - 30, $1, 'Cover', 'voided')",
    )
    .bind(yesterday)
    .bind(today)
    .execute(&pool)
    .await
    .expect("insert warranties");

    // Before the sweep runs, the end date alone refuses the claim.
    let refused = create_claim(
        &pool,
        &actor_id,
        ClaimWrite {
            warranty_id: "wl-ended".into(),
            notes: Some("Screen fault".into()),
        },
    )
    .await
    .expect_err("an ended warranty refuses a claim");
    assert_eq!(refused.status.as_u16(), 400);
    assert_eq!(
        refused.message,
        format!(
            "This warranty ended on {}, so a claim cannot be opened.",
            yesterday.format("%-d %b %Y")
        )
    );
    let claims: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM warranty_claims WHERE warranty_id = 'wl-ended'")
            .fetch_one(&pool)
            .await
            .expect("claim count");
    assert_eq!(claims, 0);

    // The end date itself is still covered.
    create_claim(
        &pool,
        &actor_id,
        ClaimWrite {
            warranty_id: "wl-today".into(),
            notes: None,
        },
    )
    .await
    .expect("a warranty is good on its end date");

    assert_eq!(expire_ended_warranties(&pool).await.expect("sweep"), 1);
    assert_eq!(warranty_status(&pool, "wl-ended").await, "expired");
    assert_eq!(warranty_status(&pool, "wl-today").await, "active");
    assert_eq!(warranty_status(&pool, "wl-open").await, "active");
    assert_eq!(warranty_status(&pool, "wl-voided").await, "voided");
    assert_eq!(expire_ended_warranties(&pool).await.expect("resweep"), 0);

    let expired = create_claim(
        &pool,
        &actor_id,
        ClaimWrite {
            warranty_id: "wl-ended".into(),
            notes: None,
        },
    )
    .await
    .expect_err("an expired warranty refuses a claim");
    assert_eq!(expired.status.as_u16(), 400);
    assert_eq!(expired.message, "Active warranty not found.");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn cancelling_a_sale_voids_its_warranty_and_keeps_claims() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "warranty_cancel_owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'warranty_cancel_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (id,name,starts_on,ends_on,status,created_by_user_id)
         VALUES ('wc-period','Warranty period','1900-01-01','2200-12-31','open',
                 (SELECT id FROM users WHERE username='warranty_cancel_owner'));
         INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ('wc-customer','Warranty Customer',TRUE,FALSE,TRUE),
                ('wc-supplier','Warranty Supplier',FALSE,TRUE,TRUE);
         INSERT INTO products (id,name,is_active) VALUES ('wc-product','Warranty Product',TRUE);
         INSERT INTO variants (id,product_id,sku,name,tracking_mode,condition_default,required_identifier_kind,is_active,base_unit_id,base_selling_price)
         VALUES ('wc-device-variant','wc-product','WC-D1','Warranty Device','serialized','new','imei',TRUE,NULL,100.00);",
    )
    .execute(&pool)
    .await
    .expect("fixture rows");
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "wc-stock".into(),
            period_id: "wc-period".into(),
            party_id: "wc-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![DeviceIntake {
                variant_id: "wc-device-variant".into(),
                condition: "new".into(),
                unit_cost: "50.00".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: "990000000000077".into(),
                    manufacturer_scope: None,
                }],
                notes: None,
            }]),
            accessories: None,
            settlements: on_account("50.00"),
        },
    )
    .await
    .expect("stock purchase");
    let device_id: String =
        sqlx::query_scalar("SELECT id FROM devices WHERE variant_id = 'wc-device-variant'")
            .fetch_one(&pool)
            .await
            .expect("device id");
    let policy = create_policy(
        &pool,
        &actor_id,
        PolicyWrite {
            name: "Shop cover".into(),
            duration_days: Some(90),
            coverage_text: Some("Shop cover".into()),
        },
    )
    .await
    .expect("policy");
    let policy_id = policy.id.clone();
    let sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "wc-sale".into(),
            period_id: "wc-period".into(),
            party_id: Some("wc-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: Some(policy.id.clone()),
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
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
            }],
            settlements: on_account("100.00"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("sale");
    let warranty_id: String =
        sqlx::query_scalar("SELECT id FROM device_warranties WHERE sale_document_id = $1")
            .bind(&sale.id)
            .fetch_one(&pool)
            .await
            .expect("sale warranty");
    assert_eq!(warranty_status(&pool, &warranty_id).await, "active");
    let claim = create_claim(
        &pool,
        &actor_id,
        ClaimWrite {
            warranty_id: warranty_id.clone(),
            notes: Some("Battery".into()),
        },
    )
    .await
    .expect("claim before cancel");

    reverse_document(
        &pool,
        &actor_id,
        &sale.id,
        ReverseRequest {
            idempotency_key: "wc-cancel".into(),
            period_id: "wc-period".into(),
            memo: None,
        },
    )
    .await
    .expect("cancel sale");

    assert_eq!(warranty_status(&pool, &warranty_id).await, "voided");
    let device_status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
        .bind(&device_id)
        .fetch_one(&pool)
        .await
        .expect("device status");
    assert_eq!(device_status, "available");
    let claim_status: String =
        sqlx::query_scalar("SELECT status FROM warranty_claims WHERE id = $1")
            .bind(&claim.id)
            .fetch_one(&pool)
            .await
            .expect("claim status");
    assert_eq!(claim_status, "open");
    let refused = create_claim(
        &pool,
        &actor_id,
        ClaimWrite {
            warranty_id,
            notes: None,
        },
    )
    .await
    .expect_err("a voided warranty refuses a claim");
    assert_eq!(refused.message, "Active warranty not found.");

    // A warranty the sweep already expired is voided by a cancelled sale too.
    post_purchase(
        &pool,
        &actor_id,
        PurchaseRequest {
            idempotency_key: "wc-stock-2".into(),
            period_id: "wc-period".into(),
            party_id: "wc-supplier".into(),
            source: "supplier".into(),
            memo: None,
            devices: Some(vec![DeviceIntake {
                variant_id: "wc-device-variant".into(),
                condition: "new".into(),
                unit_cost: "50.00".into(),
                identifiers: vec![IdentifierInput {
                    identifier_type: "imei".into(),
                    value: "990000000000078".into(),
                    manufacturer_scope: None,
                }],
                notes: None,
            }]),
            accessories: None,
            settlements: on_account("50.00"),
        },
    )
    .await
    .expect("second stock purchase");
    let second_device: String = sqlx::query_scalar(
        "SELECT device_id FROM device_identifiers WHERE value = '990000000000078'",
    )
    .fetch_one(&pool)
    .await
    .expect("second device");
    let second_sale = post_sale(
        &pool,
        &actor_id,
        true,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: "wc-sale-2".into(),
            period_id: "wc-period".into(),
            party_id: Some("wc-customer".into()),
            memo: None,
            discount_amount: Some("0.00".into()),
            warranty_policy_id: Some(policy_id),
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "device".into(),
                device_id: Some(second_device.clone()),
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
            settlements: on_account("100.00"),
            due_on: None,
            payment_terms_days: None,
        },
    )
    .await
    .expect("second sale");
    let expired_id: String =
        sqlx::query_scalar("SELECT id FROM device_warranties WHERE sale_document_id = $1")
            .bind(&second_sale.id)
            .fetch_one(&pool)
            .await
            .expect("second sale warranty");
    sqlx::query(
        "UPDATE device_warranties
         SET starts_on = (now() AT TIME ZONE business_time_zone())::date - 120,
             ends_on = (now() AT TIME ZONE business_time_zone())::date - 30
         WHERE id = $1",
    )
    .bind(&expired_id)
    .execute(&pool)
    .await
    .expect("end the second warranty");
    assert_eq!(expire_ended_warranties(&pool).await.expect("sweep"), 1);
    assert_eq!(warranty_status(&pool, &expired_id).await, "expired");
    reverse_document(
        &pool,
        &actor_id,
        &second_sale.id,
        ReverseRequest {
            idempotency_key: "wc-cancel-2".into(),
            period_id: "wc-period".into(),
            memo: None,
        },
    )
    .await
    .expect("cancel the sale with an expired warranty");
    assert_eq!(warranty_status(&pool, &expired_id).await, "voided");
}

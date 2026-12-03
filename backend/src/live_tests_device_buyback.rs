use crate::bootstrap_owner;
use crate::domain::commerce::{DeviceIntake, IdentifierInput, SettlementInput};
use crate::domain::purchase::{PurchaseRequest, post_purchase};
use crate::domain::returns::{
    PurchaseReturnRequest, SaleReturnDevice, SaleReturnRequest, post_purchase_return,
    post_sale_return,
};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};
use crate::domain::trade_in::{TradeInRequest, post_trade_in};
use crate::domain::warranty::{PolicyWrite, create_policy};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

fn on_account(amount: &str) -> Vec<SettlementInput> {
    vec![SettlementInput {
        method: "on_account".into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    }]
}

fn imei(value: &str) -> IdentifierInput {
    IdentifierInput {
        identifier_type: "imei".into(),
        value: value.into(),
        manufacturer_scope: None,
    }
}

fn phone(variant_id: &str, condition: &str, cost: &str, ids: &[&str]) -> DeviceIntake {
    DeviceIntake {
        variant_id: variant_id.into(),
        condition: condition.into(),
        unit_cost: cost.into(),
        identifiers: ids.iter().map(|value| imei(value)).collect(),
        notes: None,
    }
}

fn purchase(
    key: &str,
    period_id: &str,
    party_id: &str,
    source: &str,
    devices: Vec<DeviceIntake>,
    total: &str,
) -> PurchaseRequest {
    PurchaseRequest {
        idempotency_key: key.into(),
        period_id: period_id.into(),
        party_id: party_id.into(),
        source: source.into(),
        memo: None,
        devices: Some(devices),
        accessories: None,
        settlements: on_account(total),
    }
}

fn sale(
    key: &str,
    period_id: &str,
    party_id: &str,
    device_id: &str,
    policy_id: Option<String>,
) -> SaleRequest {
    SaleRequest {
        charges: None,
        service: None,
        customer_reference: None,
        customer_notes: None,
        idempotency_key: key.into(),
        period_id: period_id.into(),
        party_id: Some(party_id.into()),
        memo: None,
        discount_amount: Some("0.00".into()),
        warranty_policy_id: policy_id,
        credit_override_reason: None,
        manual_discount_reason: None,
        promotion_preview_token: None,
        lines: vec![SaleLineInput {
            kind: "device".into(),
            device_id: Some(device_id.into()),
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
    }
}

async fn device_by_imei(pool: &sqlx::PgPool, value: &str) -> String {
    sqlx::query_scalar(
        "SELECT device_id FROM device_identifiers WHERE identifier_type = 'imei' AND value = $1",
    )
    .bind(value)
    .fetch_one(pool)
    .await
    .expect("device by IMEI")
}

async fn setup(pool: &sqlx::PgPool, username: &str, prefix: &str) -> String {
    bootstrap_owner(pool, username, "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = $1")
        .bind(username)
        .fetch_one(pool)
        .await
        .expect("owner id");
    sqlx::query(
        "INSERT INTO accounting_periods (id,name,starts_on,ends_on,status,created_by_user_id)
         VALUES ($1 || '-period','Buy-back period','1900-01-01','2200-12-31','open',$2)",
    )
    .bind(prefix)
    .bind(&actor_id)
    .execute(pool)
    .await
    .expect("period");
    sqlx::query(
        "INSERT INTO parties (id,display_name,is_customer,is_supplier,is_active)
         VALUES ($1 || '-trader','Buy-back Trader',TRUE,TRUE,TRUE),
                ($1 || '-supplier','Buy-back Supplier',FALSE,TRUE,TRUE)",
    )
    .bind(prefix)
    .execute(pool)
    .await
    .expect("parties");
    sqlx::query("INSERT INTO products (id,name,is_active) VALUES ($1 || '-product','Phone',TRUE)")
        .bind(prefix)
        .execute(pool)
        .await
        .expect("product");
    sqlx::query(
        "INSERT INTO variants (id,product_id,sku,name,tracking_mode,condition_default,required_identifier_kind,is_active,base_unit_id,base_selling_price)
         VALUES ($1 || '-variant',$1 || '-product',upper($1) || '-PHONE','Phone','serialized','new','imei',TRUE,NULL,100.00)",
    )
    .bind(prefix)
    .execute(pool)
    .await
    .expect("variant");
    actor_id
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn buying_back_a_sold_phone_takes_in_the_same_device() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let actor_id = setup(&pool, "buyback_owner", "bb").await;

    let first_purchase = post_purchase(
        &pool,
        &actor_id,
        purchase(
            "bb-stock",
            "bb-period",
            "bb-supplier",
            "supplier",
            vec![
                phone("bb-variant", "new", "50.00", &["990000000000101"]),
                phone("bb-variant", "new", "50.00", &["990000000000102"]),
            ],
            "100.00",
        ),
    )
    .await
    .expect("stock purchase");
    let sold_id = device_by_imei(&pool, "990000000000101").await;
    let other_id = device_by_imei(&pool, "990000000000102").await;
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
    let first_sale = post_sale(
        &pool,
        &actor_id,
        true,
        sale(
            "bb-sale",
            "bb-period",
            "bb-trader",
            &sold_id,
            Some(policy.id),
        ),
    )
    .await
    .expect("first sale");

    // The customer trades the same phone back in against the other one.
    post_trade_in(
        &pool,
        &actor_id,
        true,
        true,
        TradeInRequest {
            idempotency_key: "bb-trade-in".into(),
            period_id: "bb-period".into(),
            party_id: "bb-trader".into(),
            memo: None,
            offset_amount: "40.00".into(),
            purchase: purchase(
                "bb-trade-in-purchase",
                "bb-period",
                "bb-trader",
                "individual",
                vec![phone("bb-variant", "used", "40.00", &["990000000000101"])],
                "40.00",
            ),
            sale: sale(
                "bb-trade-in-sale",
                "bb-period",
                "bb-trader",
                &other_id,
                None,
            ),
        },
    )
    .await
    .expect("trade the sold phone back in");

    let devices: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM devices WHERE variant_id = 'bb-variant'")
            .fetch_one(&pool)
            .await
            .expect("device count");
    assert_eq!(devices, 2, "the phone keeps its one device row");
    assert_eq!(device_by_imei(&pool, "990000000000101").await, sold_id);
    let (status, condition, acquisition_cost, current_cost, has_location): (
        String,
        String,
        rust_decimal::Decimal,
        rust_decimal::Decimal,
        bool,
    ) = sqlx::query_as(
        "SELECT status, condition_at_acquisition, acquisition_cost, current_cost,
                location_id IS NOT NULL
         FROM devices WHERE id = $1",
    )
    .bind(&sold_id)
    .fetch_one(&pool)
    .await
    .expect("device row");
    assert_eq!(status, "available");
    assert_eq!(condition, "used");
    assert_eq!(acquisition_cost.to_string(), "40.00");
    assert_eq!(current_cost.to_string(), "40.00");
    assert!(has_location);
    let warranties: Vec<String> =
        sqlx::query_scalar("SELECT status FROM device_warranties WHERE device_id = $1")
            .bind(&sold_id)
            .fetch_all(&pool)
            .await
            .expect("warranties");
    assert_eq!(warranties, vec!["voided".to_string()]);
    let identifiers: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM device_identifiers WHERE device_id = $1")
            .bind(&sold_id)
            .fetch_one(&pool)
            .await
            .expect("identifier count");
    assert_eq!(identifiers, 1);
    let history: Vec<String> = sqlx::query_scalar(
        "SELECT event_kind FROM stock_cost_events WHERE device_id = $1 ORDER BY event_seq",
    )
    .bind(&sold_id)
    .fetch_all(&pool)
    .await
    .expect("stock history");
    assert_eq!(history, vec!["receipt", "sale", "receipt"]);
    let documents: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT document_id) FROM document_lines WHERE device_id = $1",
    )
    .bind(&sold_id)
    .fetch_one(&pool)
    .await
    .expect("document lines");
    assert_eq!(
        documents, 3,
        "first purchase, first sale and trade-in purchase"
    );

    // The older documents can no longer move the phone.
    let refused = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "bb-old-return".into(),
            period_id: "bb-period".into(),
            original_sale_id: first_sale.id.clone(),
            memo: None,
            devices: Some(vec![SaleReturnDevice {
                device_id: sold_id.clone(),
            }]),
            accessories: None,
            services: None,
            settlements: Vec::new(),
        },
    )
    .await
    .expect_err("the old sale cannot take the phone back");
    // The phone is in stock, so the status check answers first.
    assert_eq!(refused.message, "This device is not marked as sold.");
    let refused = post_purchase_return(
        &pool,
        &actor_id,
        PurchaseReturnRequest {
            idempotency_key: "bb-old-supplier-return".into(),
            period_id: "bb-period".into(),
            original_purchase_id: first_purchase.id.clone(),
            memo: None,
            devices: Some(vec![SaleReturnDevice {
                device_id: sold_id.clone(),
            }]),
            accessories: None,
            settlements: Vec::new(),
        },
    )
    .await
    .expect_err("the first purchase cannot return the bought-back phone");
    assert_eq!(
        refused.message,
        "This phone was bought again on a later purchase. Return it on that purchase."
    );

    // Sold a second time, the first sale still cannot return or cancel it.
    post_sale(
        &pool,
        &actor_id,
        true,
        sale("bb-resale", "bb-period", "bb-trader", &sold_id, None),
    )
    .await
    .expect("sell the phone again");
    let refused = post_sale_return(
        &pool,
        &actor_id,
        SaleReturnRequest {
            idempotency_key: "bb-old-return-2".into(),
            period_id: "bb-period".into(),
            original_sale_id: first_sale.id.clone(),
            memo: None,
            devices: Some(vec![SaleReturnDevice {
                device_id: sold_id.clone(),
            }]),
            accessories: None,
            services: None,
            settlements: Vec::new(),
        },
    )
    .await
    .expect_err("the first sale cannot return the resold phone");
    assert_eq!(
        refused.message,
        "The shop bought this phone back after this sale, so it cannot be returned on it."
    );
    let refused = reverse_document(
        &pool,
        &actor_id,
        &first_sale.id,
        ReverseRequest {
            idempotency_key: "bb-old-cancel".into(),
            period_id: "bb-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("the first sale cannot be cancelled");
    assert_eq!(
        refused.message,
        "This sale cannot be cancelled because the shop bought one of its phones back later."
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn taking_in_a_phone_already_known_needs_matching_numbers() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    let actor_id = setup(&pool, "known_phone_owner", "kp").await;

    let bought = post_purchase(
        &pool,
        &actor_id,
        purchase(
            "kp-stock",
            "kp-period",
            "kp-supplier",
            "supplier",
            vec![
                phone(
                    "kp-variant",
                    "new",
                    "50.00",
                    &["990000000000201", "990000000000202"],
                ),
                phone("kp-variant", "new", "50.00", &["990000000000203"]),
            ],
            "100.00",
        ),
    )
    .await
    .expect("stock purchase");

    let buy_back = |key: &str, devices: Vec<DeviceIntake>, total: &str| {
        purchase(key, "kp-period", "kp-trader", "individual", devices, total)
    };

    let refused = post_purchase(
        &pool,
        &actor_id,
        buy_back(
            "kp-in-stock",
            vec![phone("kp-variant", "used", "40.00", &["990000000000203"])],
            "40.00",
        ),
    )
    .await
    .expect_err("a phone still in stock cannot be taken in");
    assert_eq!(refused.status.as_u16(), 400);
    assert_eq!(
        refused.message,
        "This phone is already in stock (IMEI 990000000000203)."
    );

    let refused = post_purchase(
        &pool,
        &actor_id,
        buy_back(
            "kp-twice",
            vec![
                phone("kp-variant", "used", "40.00", &["990000000000299"]),
                phone("kp-variant", "used", "40.00", &["990000000000299"]),
            ],
            "80.00",
        ),
    )
    .await
    .expect_err("the same IMEI twice is refused");
    assert_eq!(
        refused.message,
        "The IMEI 990000000000299 is entered more than once."
    );

    let dual_id = device_by_imei(&pool, "990000000000201").await;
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
    let first_sale = post_sale(
        &pool,
        &actor_id,
        true,
        sale(
            "kp-sale",
            "kp-period",
            "kp-trader",
            &dual_id,
            Some(policy.id.clone()),
        ),
    )
    .await
    .expect("sell the dual-IMEI phone");

    for (key, ids, message) in [
        (
            "kp-mixed",
            ["990000000000201", "990000000000203"],
            "These numbers belong to different phones: IMEI 990000000000201 and IMEI 990000000000203.",
        ),
        (
            "kp-unknown-second",
            ["990000000000201", "990000000000288"],
            "These numbers belong to different phones: IMEI 990000000000201 and IMEI 990000000000288.",
        ),
    ] {
        let refused = post_purchase(
            &pool,
            &actor_id,
            buy_back(
                key,
                vec![phone("kp-variant", "used", "40.00", &ids)],
                "40.00",
            ),
        )
        .await
        .expect_err("numbers from different phones are refused");
        assert_eq!(refused.status.as_u16(), 400);
        assert_eq!(refused.message, message);
    }
    let refused = post_purchase(
        &pool,
        &actor_id,
        buy_back(
            "kp-split",
            vec![
                phone("kp-variant", "used", "40.00", &["990000000000201"]),
                phone("kp-variant", "used", "40.00", &["990000000000202"]),
            ],
            "80.00",
        ),
    )
    .await
    .expect_err("one phone entered as two is refused");
    assert_eq!(
        refused.message,
        "These numbers are the same phone: IMEI 990000000000201 and IMEI 990000000000202. Enter it once."
    );

    // One known IMEI alone is enough to take the phone back in; the phone
    // keeps the notes the shop wrote on it.
    sqlx::query("UPDATE devices SET notes = 'Scratch on the back' WHERE id = $1")
        .bind(&dual_id)
        .execute(&pool)
        .await
        .expect("device notes");
    let buy_back_doc = post_purchase(
        &pool,
        &actor_id,
        buy_back(
            "kp-back",
            vec![phone("kp-variant", "used", "40.00", &["990000000000202"])],
            "40.00",
        ),
    )
    .await
    .expect("buy the phone back");
    assert_eq!(device_by_imei(&pool, "990000000000202").await, dual_id);
    let device_row = |id: String| {
        let pool = pool.clone();
        async move {
            sqlx::query_as::<
                _,
                (
                    String,
                    String,
                    rust_decimal::Decimal,
                    Option<String>,
                    String,
                ),
            >(
                "SELECT status, condition_at_acquisition, current_cost, location_id, notes
                 FROM devices WHERE id = $1",
            )
            .bind(id)
            .fetch_one(&pool)
            .await
            .expect("device row")
        }
    };
    let warranties = |id: String| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, String>(
                "SELECT status FROM device_warranties WHERE device_id = $1 ORDER BY id",
            )
            .bind(id)
            .fetch_all(&pool)
            .await
            .expect("warranties")
        }
    };
    let taken_back = device_row(dual_id.clone()).await;
    assert_eq!(taken_back.0, "available");
    assert_eq!(taken_back.4, "Scratch on the back");
    assert_eq!(
        warranties(dual_id.clone()).await,
        vec!["voided".to_string()]
    );

    // The buy-back cannot be cancelled: the phone's state before it is not
    // kept, so cancelling would strand it. Nothing changes.
    let refused = reverse_document(
        &pool,
        &actor_id,
        &buy_back_doc.id,
        ReverseRequest {
            idempotency_key: "kp-cancel-back".into(),
            period_id: "kp-period".into(),
            memo: None,
        },
    )
    .await
    .expect_err("a buy-back cannot be cancelled");
    assert_eq!(refused.status.as_u16(), 409);
    assert_eq!(
        refused.message,
        "This purchase took back a phone the shop had before, so it cannot be cancelled. Return the phone or sell it instead."
    );
    assert_eq!(device_row(dual_id.clone()).await, taken_back);
    assert_eq!(
        warranties(dual_id.clone()).await,
        vec!["voided".to_string()]
    );
    let reversals: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM documents
         WHERE originating_document_id = ANY($1) AND doc_type = 'reversal'",
    )
    .bind(vec![
        buy_back_doc.id.clone(),
        first_sale.id.clone(),
        bought.id.clone(),
    ])
    .fetch_one(&pool)
    .await
    .expect("reversals");
    assert_eq!(reversals, 0);
    let sale_lines: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM document_lines WHERE document_id = $1 AND device_id = $2",
    )
    .bind(&first_sale.id)
    .bind(&dual_id)
    .fetch_one(&pool)
    .await
    .expect("sale lines");
    assert_eq!(sale_lines, 1, "the original sale still holds the phone");
    let history: Vec<String> = sqlx::query_scalar(
        "SELECT event_kind FROM stock_cost_events WHERE device_id = $1 ORDER BY event_seq",
    )
    .bind(&dual_id)
    .fetch_all(&pool)
    .await
    .expect("stock history");
    assert_eq!(history, vec!["receipt", "sale", "receipt"]);

    // An ordinary purchase of a new phone can still be cancelled.
    let plain = post_purchase(
        &pool,
        &actor_id,
        purchase(
            "kp-plain",
            "kp-period",
            "kp-supplier",
            "supplier",
            vec![phone("kp-variant", "new", "50.00", &["990000000000207"])],
            "50.00",
        ),
    )
    .await
    .expect("ordinary purchase");
    let plain_id = device_by_imei(&pool, "990000000000207").await;
    reverse_document(
        &pool,
        &actor_id,
        &plain.id,
        ReverseRequest {
            idempotency_key: "kp-cancel-plain".into(),
            period_id: "kp-period".into(),
            memo: None,
        },
    )
    .await
    .expect("cancel an ordinary purchase");
    assert_ne!(device_row(plain_id.clone()).await.0, "available");

    // Re-entering the cancelled purchase takes the same row in again, and
    // that purchase can be cancelled too: the cancelled pair does not count
    // as the shop having had the phone.
    let reentered = post_purchase(
        &pool,
        &actor_id,
        purchase(
            "kp-plain-again",
            "kp-period",
            "kp-supplier",
            "supplier",
            vec![phone("kp-variant", "new", "55.00", &["990000000000207"])],
            "55.00",
        ),
    )
    .await
    .expect("re-enter the cancelled purchase");
    assert_eq!(device_by_imei(&pool, "990000000000207").await, plain_id);
    reverse_document(
        &pool,
        &actor_id,
        &reentered.id,
        ReverseRequest {
            idempotency_key: "kp-cancel-plain-again".into(),
            period_id: "kp-period".into(),
            memo: None,
        },
    )
    .await
    .expect("cancel the re-entered purchase");
    assert_ne!(device_row(plain_id).await.0, "available");

    // A dual-SIM phone first taken in with one IMEI can come back with both:
    // the same device then carries two IMEIs. A third names a different phone.
    post_purchase(
        &pool,
        &actor_id,
        purchase(
            "kp-single-stock",
            "kp-period",
            "kp-supplier",
            "supplier",
            vec![phone("kp-variant", "new", "50.00", &["990000000000204"])],
            "50.00",
        ),
    )
    .await
    .expect("stock with one IMEI");
    let single_id = device_by_imei(&pool, "990000000000204").await;
    post_sale(
        &pool,
        &actor_id,
        true,
        sale("kp-single-sale", "kp-period", "kp-trader", &single_id, None),
    )
    .await
    .expect("sell the one-IMEI phone");
    let refused = post_purchase(
        &pool,
        &actor_id,
        buy_back(
            "kp-three-imeis",
            vec![phone(
                "kp-variant",
                "used",
                "40.00",
                &["990000000000205", "990000000000204", "990000000000206"],
            )],
            "40.00",
        ),
    )
    .await
    .expect_err("a third IMEI names a different phone");
    assert_eq!(
        refused.message,
        "These numbers belong to different phones: IMEI 990000000000204 and IMEI 990000000000206."
    );
    post_purchase(
        &pool,
        &actor_id,
        buy_back(
            "kp-both-imeis",
            vec![phone(
                "kp-variant",
                "used",
                "40.00",
                &["990000000000205", "990000000000204"],
            )],
            "40.00",
        ),
    )
    .await
    .expect("buy the phone back with both IMEIs");
    assert_eq!(device_by_imei(&pool, "990000000000205").await, single_id);
    let imeis: Vec<String> = sqlx::query_scalar(
        "SELECT value FROM device_identifiers
         WHERE device_id = $1 AND identifier_type = 'imei' ORDER BY value",
    )
    .bind(&single_id)
    .fetch_all(&pool)
    .await
    .expect("IMEIs");
    assert_eq!(imeis, vec!["990000000000204", "990000000000205"]);
    assert_eq!(device_row(single_id).await.0, "available");
}

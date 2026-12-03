//! Delivery channels (café step P6, 0125): the channel list, the channel
//! frozen on a delivery sale, the app's payout with its commission and the
//! sales by channel report, on owned disposable databases only. Never execute
//! these against a developer or production database.
use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
    wait_until_ready,
};

async fn call(
    router: &axum::Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn login(router: &axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

/// A restaurant owner and cashier, an open period, a walk-in customer, the
/// customer Talabat pays as, a supplier and one made-to-order dish.
async fn restaurant(
    router: &axum::Router,
    pool: &PgPool,
) -> (SessionCookies, SessionCookies, String) {
    bootstrap_owner(pool, "channel_owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1;
         INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('ch-period', 'Channels', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active) VALUES
           ('ch-walk-in', 'Walk-in', TRUE, FALSE, TRUE),
           ('ch-talabat', 'Talabat payouts', TRUE, FALSE, TRUE),
           ('ch-supplier', 'Bakery', FALSE, TRUE, TRUE);",
    )
    .execute(pool)
    .await
    .unwrap();
    let owner = login(router, "channel_owner", "correct-horse-battery").await;
    let (status, created) = call(
        router,
        Method::POST,
        "/api/users",
        json!({"username": "channel_cashier", "password": "channel-password-1", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let cashier = login(router, "channel_cashier", "channel-password-1").await;
    let (status, product) = call(
        router,
        Method::POST,
        "/api/products",
        json!({"name": "Burger", "station": "kitchen"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{product}");
    let path = format!("/api/products/{}/variants", product["id"].as_str().unwrap());
    let (status, variant) = call(
        router,
        Method::POST,
        &path,
        json!({"sku": "MTO-Burger", "name": "Regular", "tracking_mode": "quantity",
               "condition_default": "new", "reference_cost": "2.00",
               "stock_mode": "made_to_order"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{variant}");
    (owner, cashier, variant["id"].as_str().unwrap().to_owned())
}

/// Two burgers at 10.00 with 4.00 off: 16.00.
fn sale_body(key: &str, burger: &str, party: &str, service: Value, method: &str) -> Value {
    let mut body = json!({
        "idempotency_key": key, "period_id": "ch-period", "party_id": party,
        "lines": [{"kind": "accessory", "variant_id": burger, "quantity": "2",
                   "unit_price": "10.00", "discount_amount": "4.00"}],
        "settlements": [{"method": method, "amount": "16.00"}],
    });
    if !service.is_null() {
        body["service"] = service;
    }
    body
}

/// Debits minus credits on the accounts with this purpose, for this document.
async fn net_on(pool: &PgPool, purpose: &str, document: &str) -> Decimal {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0)
         FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.account_purpose = $1 AND j.document_id = $2",
    )
    .bind(purpose)
    .bind(document)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn open_amount(pool: &PgPool, document: &str) -> (Decimal, Decimal) {
    let row: (Decimal, Decimal) =
        sqlx::query_as("SELECT amount, open_amount FROM subledger_entries WHERE document_id = $1")
            .bind(document)
            .fetch_one(pool)
            .await
            .unwrap();
    row
}

fn decimal(value: &str) -> Decimal {
    value.parse().unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn delivery_channels_are_kept_by_the_owner_and_frozen_on_sales() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier, burger) = restaurant(&router, &pool).await;

    // The owner lists the apps; staff read them but cannot change them.
    let (status, talabat) = call(
        &router,
        Method::POST,
        "/api/sales-channels",
        json!({"name": " Talabat ", "commission_percent": "15", "customer_id": "ch-talabat"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{talabat}");
    assert_eq!(talabat["name"], "Talabat");
    assert_eq!(talabat["commission_percent"], "15.00");
    assert_eq!(talabat["customer_name"], "Talabat payouts");
    assert_eq!(talabat["active"], true);
    let talabat_id = talabat["id"].as_str().unwrap().to_owned();
    let (status, own) = call(
        &router,
        Method::POST,
        "/api/sales-channels",
        json!({"name": "Own delivery", "commission_percent": "0"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{own}");
    let own_id = own["id"].as_str().unwrap().to_owned();
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales-channels",
        json!({"name": "Snoonu", "commission_percent": "12"}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, listed) = call(
        &router,
        Method::GET,
        "/api/sales-channels",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let names: Vec<&str> = listed
        .as_array()
        .unwrap()
        .iter()
        .map(|channel| channel["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Own delivery", "Talabat"]);

    // Names are unique whatever their case, one channel per customer, and
    // the customer must be an active customer.
    for (write, expected) in [
        (
            json!({"name": "TALABAT", "commission_percent": "10"}),
            StatusCode::CONFLICT,
        ),
        (
            json!({"name": "Keeta", "commission_percent": "10", "customer_id": "ch-talabat"}),
            StatusCode::CONFLICT,
        ),
        (
            json!({"name": "Keeta", "commission_percent": "10", "customer_id": "ch-supplier"}),
            StatusCode::BAD_REQUEST,
        ),
        (
            json!({"name": "Keeta", "commission_percent": "100.5"}),
            StatusCode::BAD_REQUEST,
        ),
        (
            json!({"name": "Keeta", "commission_percent": "10", "colour": "red"}),
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
    ] {
        let (status, body) = call(
            &router,
            Method::POST,
            "/api/sales-channels",
            write.clone(),
            &owner,
        )
        .await;
        assert_eq!(status, expected, "{write}: {body}");
    }

    // A Talabat order is sold to Talabat's customer, on account.
    let delivery = json!({"order_type": "delivery", "channel_id": talabat_id});
    let (status, sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "ch-talabat-1",
            &burger,
            "ch-talabat",
            delivery.clone(),
            "on_account",
        ),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap().to_owned();

    // Renaming the channel and raising its percent leaves the sale as sold.
    let (status, renamed) = call(
        &router,
        Method::PUT,
        &format!("/api/sales-channels/{talabat_id}"),
        json!({"name": "Talabat Qatar", "commission_percent": "20", "customer_id": "ch-talabat"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["commission_percent"], "20.00");
    let frozen: (String, String, Decimal) = sqlx::query_as(
        "SELECT channel_id, channel_name, commission_percent
         FROM document_issue_sale_channels WHERE document_id = $1",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        frozen,
        (talabat_id.clone(), "Talabat".into(), decimal("15.00"))
    );
    let tampered = sqlx::query(
        "UPDATE document_issue_sale_channels SET channel_name = 'Other' WHERE document_id = $1",
    )
    .bind(&sale_id)
    .execute(&pool)
    .await;
    assert!(tampered.is_err(), "a frozen channel cannot change");

    // A channel belongs to delivery, to its own customer, and only while on.
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "ch-takeaway",
            &burger,
            "ch-walk-in",
            json!({"order_type": "takeaway", "channel_id": own_id}),
            "cash",
        ),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "ch-wrong-customer",
            &burger,
            "ch-walk-in",
            delivery.clone(),
            "cash",
        ),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(body.to_string().contains("sold to its customer"), "{body}");
    let own_delivery = json!({"order_type": "delivery", "channel_id": own_id});
    let (status, own_sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "ch-own-1",
            &burger,
            "ch-walk-in",
            own_delivery.clone(),
            "cash",
        ),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{own_sale}");
    let (status, off) = call(
        &router,
        Method::PUT,
        &format!("/api/sales-channels/{own_id}"),
        json!({"name": "Own delivery", "commission_percent": "0", "active": false}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{off}");
    assert_eq!(off["active"], false);
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("ch-own-off", &burger, "ch-walk-in", own_delivery, "cash"),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "ch-unknown",
            &burger,
            "ch-walk-in",
            json!({"order_type": "delivery", "channel_id": "no-such-channel"}),
            "cash",
        ),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let refused: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM documents WHERE doc_type = 'sale' AND status = 'posted'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(refused, 2, "refused sales post nothing");

    // A channel is turned off, never deleted, so frozen sales keep their app:
    // even one no sale used is refused by its guard, not by a reference.
    let (status, unused) = call(
        &router,
        Method::POST,
        "/api/sales-channels",
        json!({"name": "Unused app", "commission_percent": "5"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{unused}");
    let guarded = |result: Result<sqlx::postgres::PgQueryResult, sqlx::Error>| {
        let error = result.expect_err("the guard refuses it");
        let database = error.as_database_error().expect("a database error");
        assert_eq!(database.code().as_deref(), Some("23514"), "{database}");
        assert!(
            database.message().contains("turned off, never deleted"),
            "{database}"
        );
    };
    guarded(
        sqlx::query("DELETE FROM sales_channels WHERE id = $1")
            .bind(unused["id"].as_str().unwrap())
            .execute(&pool)
            .await,
    );
    guarded(
        sqlx::query("TRUNCATE sales_channels CASCADE")
            .execute(&pool)
            .await,
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_app_payout_clears_its_sales_with_the_commission_as_an_expense() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier, burger) = restaurant(&router, &pool).await;
    let (status, talabat) = call(
        &router,
        Method::POST,
        "/api/sales-channels",
        json!({"name": "Talabat", "commission_percent": "15", "customer_id": "ch-talabat"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{talabat}");
    let talabat_id = talabat["id"].as_str().unwrap().to_owned();
    let (status, own) = call(
        &router,
        Method::POST,
        "/api/sales-channels",
        json!({"name": "Own delivery", "commission_percent": "0"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{own}");
    let delivery = json!({"order_type": "delivery", "channel_id": talabat_id});
    let mut sales = Vec::new();
    for key in ["ch-pay-1", "ch-pay-2"] {
        let (status, sale) = call(
            &router,
            Method::POST,
            "/api/sales",
            sale_body(key, &burger, "ch-talabat", delivery.clone(), "on_account"),
            &cashier,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{sale}");
        sales.push(sale["id"].as_str().unwrap().to_owned());
    }
    let (status, own_sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "ch-pay-own",
            &burger,
            "ch-walk-in",
            json!({"order_type": "delivery", "channel_id": own["id"]}),
            "cash",
        ),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{own_sale}");
    let (status, plain) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("ch-pay-plain", &burger, "ch-walk-in", Value::Null, "cash"),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{plain}");

    // A commission goes only on a channel customer's receipt, and is not negative.
    let receipt = |key: &str, party: &str, money: &str, commission: &str, allocations: Value| {
        json!({
            "idempotency_key": key, "period_id": "ch-period", "party_id": party,
            "settlements": [{"method": "bank_transfer", "amount": money}],
            "allocations": allocations,
            "commission_amount": commission,
        })
    };
    for (body, expected) in [
        (
            receipt("ch-r-walk", "ch-walk-in", "10.00", "1.00", json!([])),
            StatusCode::BAD_REQUEST,
        ),
        (
            receipt("ch-r-negative", "ch-talabat", "10.00", "-1.00", json!([])),
            StatusCode::BAD_REQUEST,
        ),
        // Allocations cannot pass the money plus the commission.
        (
            receipt(
                "ch-r-over",
                "ch-talabat",
                "10.00",
                "1.00",
                json!([{"document_id": sales[0], "amount": "11.01"}]),
            ),
            StatusCode::BAD_REQUEST,
        ),
    ] {
        let (status, refused) = call(&router, Method::POST, "/api/receipts", body, &owner).await;
        assert!(
            status == expected || status == StatusCode::CONFLICT,
            "{status}: {refused}"
        );
    }

    // An unapplied payout with a commission is cancelled whole.
    let (status, spare) = call(
        &router,
        Method::POST,
        "/api/receipts",
        receipt("ch-r-spare", "ch-talabat", "10.00", "2.00", json!([])),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{spare}");
    let spare_id = spare["id"].as_str().unwrap().to_owned();
    assert_eq!(
        open_amount(&pool, &spare_id).await,
        (decimal("-12.00"), decimal("-12.00"))
    );
    let (status, reversed) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{spare_id}/reverse"),
        json!({"idempotency_key": "ch-r-spare-undo", "period_id": "ch-period"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{reversed}");
    let reversal_id = reversed["id"].as_str().unwrap().to_owned();
    assert_eq!(
        net_on(&pool, "channel_commission", &spare_id).await
            + net_on(&pool, "channel_commission", &reversal_id).await,
        Decimal::ZERO
    );
    assert_eq!(
        net_on(&pool, "ar", &spare_id).await + net_on(&pool, "ar", &reversal_id).await,
        Decimal::ZERO
    );

    // Talabat pays 27.20 for 32.00 of orders and keeps 4.80.
    let (status, payout) = call(
        &router,
        Method::POST,
        "/api/receipts",
        receipt(
            "ch-r-payout",
            "ch-talabat",
            "27.20",
            "4.80",
            json!([{"document_id": sales[0], "amount": "16.00"},
                   {"document_id": sales[1], "amount": "16.00"}]),
        ),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{payout}");
    let payout_id = payout["id"].as_str().unwrap().to_owned();
    assert_eq!(
        net_on(&pool, "channel_commission", &payout_id).await,
        decimal("4.80")
    );
    assert_eq!(net_on(&pool, "ar", &payout_id).await, decimal("-32.00"));
    assert_eq!(
        open_amount(&pool, &payout_id).await,
        (decimal("-32.00"), decimal("0.00"))
    );
    for sale in &sales {
        assert_eq!(open_amount(&pool, sale).await.1, decimal("0.00"));
    }

    // Nothing is owed now, so no commission can be kept.
    let (status, refused) = call(
        &router,
        Method::POST,
        "/api/receipts",
        receipt("ch-r-nothing", "ch-talabat", "10.00", "0.01", json!([])),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");

    // Sales by channel: the frozen name and percent, and what is left.
    let (status, report) = call(
        &router,
        Method::GET,
        "/api/reports/operational/sales_by_channel?limit=50",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{report}");
    let rows = report["rows"].as_array().unwrap();
    let row = |label: &str| {
        rows.iter()
            .find(|row| row["label"] == label)
            .unwrap_or_else(|| panic!("{label}: {report}"))
    };
    let talabat_row = row("Talabat");
    assert_eq!(talabat_row["sales_count"], 2);
    assert_eq!(talabat_row["net_sales"], "32.00");
    assert_eq!(talabat_row["commission"], "4.80");
    assert_eq!(talabat_row["after_commission"], "27.20");
    assert_eq!(row("Own delivery")["commission"], "0.00");
    assert_eq!(row("No channel")["net_sales"], "16.00");
    assert_eq!(rows.len(), 3, "{report}");

    // Cashiers see the report too; the CSV carries the commission columns.
    let (status, body) = call(
        &router,
        Method::GET,
        "/api/reports/operational/sales_by_channel?limit=50",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let response = send(
        router.clone(),
        json_request(
            Method::GET,
            "/api/reports/operational/sales_by_channel?format=csv",
            Value::Null,
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let csv = String::from_utf8(
        axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    let header = csv.lines().next().unwrap();
    assert!(
        header.contains("commission") && header.contains("after_commission"),
        "{csv}"
    );
    assert!(csv.contains("Talabat") && csv.contains("27.20"), "{csv}");
}

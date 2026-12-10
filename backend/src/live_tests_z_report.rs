//! The till's Z report, tip payouts (café step P4, 0123), the café sales
//! summaries and Home figures, on owned disposable databases only. Never execute these against a developer or
//! production database.
use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::users::{CreateUserRequest, create_user};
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

/// A restaurant owner with a 10% service charge on every order type, an open
/// period, a customer and one made-to-order dish.
async fn restaurant(router: &axum::Router, pool: &PgPool) -> (SessionCookies, String) {
    bootstrap_owner(pool, "zreport_owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1;
         INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('z-period', 'Z', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('z-customer', 'Z Customer', TRUE, FALSE, TRUE);",
    )
    .execute(pool)
    .await
    .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "zreport_owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let owner = cookies_from(&response);
    let (status, body) = call(
        router,
        Method::PUT,
        "/api/settings/service-charge",
        json!({"percent": "10", "dine_in_only": false}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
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
    (owner, variant["id"].as_str().unwrap().to_owned())
}

/// Two burgers at 10.00 with 4.00 off: 16.00 of items after discount.
async fn sell(
    router: &axum::Router,
    owner: &SessionCookies,
    key: &str,
    burger: &str,
    service: Value,
    charges: Value,
    settlements: Value,
) -> String {
    let mut body = json!({
        "idempotency_key": key, "period_id": "z-period", "party_id": "z-customer",
        "lines": [{"kind": "accessory", "variant_id": burger, "quantity": "2",
                   "unit_price": "10.00", "discount_amount": "4.00"}],
        "charges": charges,
        "settlements": settlements,
    });
    if !service.is_null() {
        body["service"] = service;
    }
    let (status, sale) = call(router, Method::POST, "/api/sales", body, owner).await;
    assert_eq!(status, StatusCode::CREATED, "{key}: {sale}");
    sale["id"].as_str().unwrap().to_owned()
}

async fn reverse(router: &axum::Router, owner: &SessionCookies, key: &str, id: &str) {
    let (status, body) = call(
        router,
        Method::POST,
        &format!("/api/documents/{id}/reverse"),
        json!({"idempotency_key": key, "period_id": "z-period"}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{key}: {body}");
}

async fn pay_out_tips(
    router: &axum::Router,
    owner: &SessionCookies,
    till: &str,
    key: &str,
    amount: &str,
) -> (StatusCode, Value) {
    call(
        router,
        Method::POST,
        &format!("/api/cash-sessions/{till}/movements"),
        json!({"idempotency_key": key, "period_id": "z-period",
               "kind": "tip_payout", "amount": amount}),
        owner,
    )
    .await
}

async fn open_till(router: &axum::Router, owner: &SessionCookies, opening: &str) -> String {
    let (status, till) = call(
        router,
        Method::POST,
        "/api/cash-sessions",
        json!({"opening_cash": opening}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{till}");
    till["id"].as_str().unwrap().to_owned()
}

async fn tips_owed(pool: &PgPool) -> Decimal {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.credit_amount - jl.debit_amount), 0)
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         WHERE a.account_purpose = 'tips_payable'",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn closing_a_till_freezes_its_z_report_and_tips_are_paid_out() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, burger) = restaurant(&router, &pool).await;
    let dine_in = json!({"order_type": "dine_in", "table_label": "T1", "guests": 2});
    let no_charges = json!({});

    // Before the till opens: in no shift.
    sell(
        &router,
        &owner,
        "z-before",
        &burger,
        Value::Null,
        no_charges.clone(),
        json!([{"method": "bank_transfer", "amount": "16.00"}]),
    )
    .await;
    let till = open_till(&router, &owner, "100.00").await;

    // Dine in with the service charge and a tip: 16.00 + 1.60 + 3.00.
    let dine_in_sale = sell(
        &router,
        &owner,
        "z-dine-in",
        &burger,
        dine_in.clone(),
        json!({"service_charge": true, "tip_amount": "3.00"}),
        json!([{"method": "cash", "amount": "20.60"}]),
    )
    .await;
    // Takeaway, part bank transfer and part on account.
    let takeaway_sale = sell(
        &router,
        &owner,
        "z-takeaway",
        &burger,
        json!({"order_type": "takeaway"}),
        no_charges.clone(),
        json!([{"method": "bank_transfer", "amount": "10.00"},
               {"method": "on_account", "amount": "6.00"}]),
    )
    .await;
    // A cancelled cash sale: 16.00 + 1.60.
    let cancelled = sell(
        &router,
        &owner,
        "z-cancelled",
        &burger,
        dine_in.clone(),
        json!({"service_charge": true}),
        json!([{"method": "cash", "amount": "17.60"}]),
    )
    .await;
    reverse(&router, &owner, "z-cancel", &cancelled).await;
    // One burger back from the dine-in table, refunded in cash.
    let (status, returned) = call(
        &router,
        Method::POST,
        "/api/sales/returns",
        json!({"idempotency_key": "z-return", "period_id": "z-period",
               "original_sale_id": dine_in_sale,
               "accessories": [{"variant_id": burger, "quantity": "1"}],
               "settlements": [{"method": "cash", "amount": "8.00"}]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{returned}");

    // Tips owed are 3.00: no more can leave the till.
    assert_eq!(tips_owed(&pool).await, Decimal::new(300, 2));
    let (status, body) = pay_out_tips(&router, &owner, &till, "z-tips-over", "3.01").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, payout) = pay_out_tips(&router, &owner, &till, "z-tips", "3.00").await;
    assert_eq!(status, StatusCode::CREATED, "{payout}");
    assert_eq!(tips_owed(&pool).await, Decimal::ZERO);
    let (status, body) = pay_out_tips(&router, &owner, &till, "z-tips-more", "0.01").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // The live report while the till is open.
    let path = format!("/api/cash-sessions/{till}/z-report");
    let (status, live) = call(&router, Method::GET, &path, Value::Null, &owner).await;
    assert_eq!(status, StatusCode::OK, "{live}");
    assert_eq!(live["status"], "live");
    let report = &live["report"];
    assert_eq!(report["z_number"], Value::Null);
    assert_eq!(
        report["sales"],
        json!({"count": 2, "items": "40.00", "discounts": "8.00", "service_charge": "1.60",
               "tips": "3.00", "net_sales": "33.60", "total": "36.60",
               "average_bill": "18.30"}),
        "{report}"
    );
    assert_eq!(
        report["order_types"],
        json!([
            {"order_type": "dine_in", "count": 1, "total": "20.60", "guests": 2},
            {"order_type": "takeaway", "count": 1, "total": "16.00", "guests": 0},
        ])
    );
    assert_eq!(
        report["payments"],
        json!([
            {"method": "cash", "amount": "20.60"},
            {"method": "bank_transfer", "amount": "10.00"},
            {"method": "on_account", "amount": "6.00"},
        ])
    );
    assert_eq!(report["returns"], json!({"count": 1, "amount": "8.00"}));
    assert_eq!(
        report["cancellations"],
        json!({"count": 1, "amount": "17.60"})
    );
    // 100.00 + 20.60 cash sale − 8.00 refund − 3.00 tips.
    assert_eq!(
        report["cash"],
        json!({"opening": "100.00", "brought_in": "0.00", "taken_out": "0.00",
               "tips_paid_out": "3.00", "cash_payments": "12.60", "expected": "109.60",
               "counted": null, "variance": null})
    );
    let (status, reconciliation) = call(
        &router,
        Method::GET,
        &format!("/api/cash-sessions/{till}/reconciliation"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{reconciliation}");
    assert_eq!(reconciliation["expected_cash"], "109.60");
    assert_eq!(reconciliation["tips_paid_out"], "3.00");
    assert_eq!(reconciliation["cash_movements_out"], "0.00");
    assert!(
        reconciliation["sources"]
            .as_array()
            .unwrap()
            .iter()
            .any(|source| source["method"] == "tip_payout" && source["direction"] == "out"),
        "{reconciliation}"
    );

    // Close 0.60 short: the frozen report carries the count.
    let (status, closed) = call(
        &router,
        Method::POST,
        &format!("/api/cash-sessions/{till}/close"),
        json!({"idempotency_key": "z-close", "period_id": "z-period",
               "counted_cash": "109.00"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{closed}");
    assert_eq!(closed["expected_cash"], "109.60");
    assert_eq!(closed["variance_amount"], "-0.60");
    let (status, frozen) = call(&router, Method::GET, &path, Value::Null, &owner).await;
    assert_eq!(status, StatusCode::OK, "{frozen}");
    assert_eq!(frozen["status"], "final");
    assert_eq!(frozen["report"]["z_number"], 1);
    assert_eq!(frozen["report"]["sales"], report["sales"]);
    assert_eq!(frozen["report"]["cash"]["expected"], "109.60");
    assert_eq!(frozen["report"]["cash"]["counted"], "109.00");
    assert_eq!(frozen["report"]["cash"]["variance"], "-0.60");
    assert!(frozen["report"]["closed_by_user_id"].is_string());

    // A cancellation in the next shift never rewrites it, and the row
    // cannot change.
    let next = open_till(&router, &owner, "0").await;
    reverse(&router, &owner, "z-cancel-later", &takeaway_sale).await;
    let (_, again) = call(&router, Method::GET, &path, Value::Null, &owner).await;
    assert_eq!(again, frozen);
    for sql in [
        "UPDATE cash_session_z_reports SET z_number = 9",
        "DELETE FROM cash_session_z_reports",
        "TRUNCATE cash_session_z_reports",
    ] {
        assert!(sqlx::query(sql).execute(&pool).await.is_err(), "{sql}");
    }

    // The next till gets the next number; an empty shift has no average and
    // no order types.
    let (status, closed) = call(
        &router,
        Method::POST,
        &format!("/api/cash-sessions/{next}/close"),
        json!({"idempotency_key": "z-close-2", "period_id": "z-period",
               "counted_cash": "0"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{closed}");
    let (_, second) = call(
        &router,
        Method::GET,
        &format!("/api/cash-sessions/{next}/z-report"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(second["report"]["z_number"], 2);
    // The later cancellation lands in this shift.
    assert_eq!(
        second["report"]["cancellations"],
        json!({"count": 1, "amount": "16.00"})
    );
    assert_eq!(second["report"]["sales"]["count"], 0);
    assert_eq!(second["report"]["sales"]["average_bill"], Value::Null);
    assert_eq!(second["report"]["order_types"], json!([]));

    // A cashier sees only their own till's report.
    let owner_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'zreport_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "z_cashier".into(),
            password: "cash-test-password".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "z_cashier", "password": "cash-test-password"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let cashier = cookies_from(&response);
    let (status, body) = call(&router, Method::GET, &path, Value::Null, &cashier).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    // A till closed before 0123 has no report.
    sqlx::raw_sql(
        "INSERT INTO cash_sessions (id, opened_by_user_id, opening_cash, status, closed_at)
         SELECT 'z-legacy', opened_by_user_id, 0, 'closed', now()
         FROM cash_sessions LIMIT 1",
    )
    .execute(&pool)
    .await
    .unwrap();
    let (status, legacy) = call(
        &router,
        Method::GET,
        "/api/cash-sessions/z-legacy/z-report",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{legacy}");
    assert_eq!(legacy, json!({"status": "unavailable", "report": null}));
}

async fn report(
    router: &axum::Router,
    cookies: &SessionCookies,
    kind: &str,
) -> (StatusCode, Value) {
    call(
        router,
        Method::GET,
        &format!("/api/reports/operational/{kind}?limit=50"),
        Value::Null,
        cookies,
    )
    .await
}

fn money_sum(rows: &Value, field: &str) -> Decimal {
    rows.as_array()
        .unwrap()
        .iter()
        .map(|row| row[field].as_str().unwrap().parse::<Decimal>().unwrap())
        .sum()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn cafe_reports_and_home_add_up_sales_without_the_service_charge() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, burger) = restaurant(&router, &pool).await;
    let dine_in = json!({"order_type": "dine_in", "table_label": "T1", "guests": 2});

    // 16.00 of items, a 1.60 service charge and a 3.00 tip.
    sell(
        &router,
        &owner,
        "r-dine-in",
        &burger,
        dine_in.clone(),
        json!({"service_charge": true, "tip_amount": "3.00"}),
        json!([{"method": "bank_transfer", "amount": "20.60"}]),
    )
    .await;
    sell(
        &router,
        &owner,
        "r-takeaway",
        &burger,
        json!({"order_type": "takeaway"}),
        json!({}),
        json!([{"method": "bank_transfer", "amount": "16.00"}]),
    )
    .await;
    let cancelled = sell(
        &router,
        &owner,
        "r-cancelled",
        &burger,
        dine_in.clone(),
        json!({"service_charge": true}),
        json!([{"method": "bank_transfer", "amount": "17.60"}]),
    )
    .await;
    reverse(&router, &owner, "r-cancel", &cancelled).await;

    // Sale lines carry item revenue only: the charge is its own income.
    let (status, lines) = report(&router, &owner, "sales").await;
    assert_eq!(status, StatusCode::OK, "{lines}");
    assert_eq!(lines["rows"].as_array().unwrap().len(), 2, "{lines}");
    assert_eq!(
        money_sum(&lines["rows"], "net_sales"),
        Decimal::new(3200, 2)
    );

    let (status, items) = report(&router, &owner, "sales_by_item").await;
    assert_eq!(status, StatusCode::OK, "{items}");
    assert_eq!(items["next_cursor"], Value::Null);
    let rows = items["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{items}");
    assert_eq!(rows[0]["label"], "Burger · Regular");
    assert_eq!(rows[0]["sku"], "MTO-Burger");
    assert_eq!(rows[0]["quantity"], "4.0000");
    assert_eq!(rows[0]["sales_count"], 2);
    assert_eq!(rows[0]["gross_sales"], "40.00");
    assert_eq!(rows[0]["net_sales"], "32.00");
    assert!(rows[0].get("cost").is_some(), "books roles see cost");

    let (status, sections) = report(&router, &owner, "sales_by_section").await;
    assert_eq!(status, StatusCode::OK, "{sections}");
    assert_eq!(sections["rows"][0]["label"], "No section");
    assert_eq!(sections["rows"][0]["net_sales"], "32.00");

    // Both sales fall in the hour they were recorded (two rows only if the
    // clock turned the hour between them).
    let (status, hours) = report(&router, &owner, "sales_by_hour").await;
    assert_eq!(status, StatusCode::OK, "{hours}");
    let hour_rows = hours["rows"].as_array().unwrap();
    assert!(!hour_rows.is_empty() && hour_rows.len() <= 2, "{hours}");
    assert_eq!(
        money_sum(&hours["rows"], "net_sales"),
        Decimal::new(3200, 2)
    );
    let first_hour = hour_rows[0]["hour"].as_i64().unwrap();
    assert!((0..24).contains(&first_hour));
    assert_eq!(hour_rows[0]["label"], format!("{first_hour:02}:00"));

    let (status, cashiers) = report(&router, &owner, "sales_by_cashier").await;
    assert_eq!(status, StatusCode::OK, "{cashiers}");
    assert_eq!(cashiers["rows"][0]["label"], "zreport_owner");
    assert_eq!(cashiers["rows"][0]["sales_count"], 2);

    // Every group comes at once: a cursor is refused.
    let (status, body) = call(
        &router,
        Method::GET,
        "/api/reports/operational/sales_by_item?limit=50&cursor=djEJLQlhCQ",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let response = send(
        router.clone(),
        json_request(
            Method::GET,
            "/api/reports/operational/sales_by_section?format=csv",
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
    assert!(csv.lines().next().unwrap().contains("net_sales"), "{csv}");
    assert!(csv.contains("No section"), "{csv}");

    // Cashiers see the summaries without cost, but not who sold what.
    let owner_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'zreport_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "r_cashier".into(),
            password: "cash-test-password".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "r_cashier", "password": "cash-test-password"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let cashier = cookies_from(&response);
    let (status, items) = report(&router, &cashier, "sales_by_item").await;
    assert_eq!(status, StatusCode::OK, "{items}");
    assert!(items["rows"][0].get("cost").is_none(), "{items}");
    let (status, body) = report(&router, &cashier, "sales_by_cashier").await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

    // Home: open tables count each table once; the average bill leaves tips
    // out like the sales figure; top items by quantity.
    for (key, table) in [("h-1", "T7"), ("h-2", "t7"), ("h-3", "T8")] {
        let (status, body) = call(
            &router,
            Method::POST,
            "/api/pos-held-carts",
            json!({"idempotency_key": key, "content": {
                "schema_version": 1, "party_id": "z-customer",
                "order_type": "dine_in", "table_label": table,
                "lines": [{"client_line_id": "l1", "kind": "accessory",
                           "variant_id": burger, "unit_price": "10.00",
                           "quantity": "1"}]}}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{key}: {body}");
    }
    let (status, home) = call(
        &router,
        Method::GET,
        "/api/home-summary",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{home}");
    assert_eq!(home["sales_total"], "33.60", "{home}");
    assert_eq!(home["transactions"], 2);
    assert_eq!(
        home["table_service"],
        json!({"open_tables": 2, "average_bill": "16.80",
               "top_items": [{"name": "Burger · Regular", "quantity": "4.0000"}]})
    );
    sqlx::query("UPDATE shop_settings SET capability_table_service = FALSE WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    let (_, home) = call(
        &router,
        Method::GET,
        "/api/home-summary",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(home["table_service"], Value::Null);
}

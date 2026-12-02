//! Tips and service charge (café step P4, 0122, owner decision D4) on owned
//! disposable databases only. Never execute these against a developer or
//! production database.
use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::home_summary::home_summary;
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

/// A restaurant owner, an open period, a customer and one made-to-order dish.
async fn restaurant(router: &axum::Router, pool: &PgPool) -> (SessionCookies, String) {
    bootstrap_owner(pool, "charges_owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1;
         INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('charges-period', 'Charges', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('charges-customer', 'Charges Customer', TRUE, FALSE, TRUE);",
    )
    .execute(pool)
    .await
    .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "charges_owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let owner = cookies_from(&response);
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

fn sale(key: &str, burger: &str, service: Value, charges: Value, paid: &str) -> Value {
    let mut body = json!({
        "idempotency_key": key, "period_id": "charges-period", "party_id": "charges-customer",
        "lines": [{"kind": "accessory", "variant_id": burger, "quantity": "2",
                   "unit_price": "10.00", "discount_amount": "4.00"}],
        "charges": charges,
        "settlements": [{"method": "bank_transfer", "amount": paid}],
    });
    if !service.is_null() {
        body["service"] = service;
    }
    body
}

/// Debits minus credits on the accounts with this purpose, for these documents.
async fn net_on(pool: &PgPool, purpose: &str, documents: &[&str]) -> Decimal {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0)
         FROM journal_lines jl JOIN journals j ON j.id = jl.journal_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.account_purpose = $1 AND j.document_id = ANY($2)",
    )
    .bind(purpose)
    .bind(
        documents
            .iter()
            .map(|id| id.to_string())
            .collect::<Vec<_>>(),
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_sale_carries_the_service_charge_and_a_tip() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, burger) = restaurant(&router, &pool).await;
    let dine_in = json!({"order_type": "dine_in", "table_label": "T4", "guests": 2});
    let both = json!({"service_charge": true, "tip_amount": "3.00"});

    // Off by default: a sale cannot add it until the owner sets a rate.
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("sc-off", &burger, dine_in.clone(), both.clone(), "21.00"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // The rate is above 0 and at most 50%.
    for percent in ["0", "50.01", "ten"] {
        let (status, body) = call(
            &router,
            Method::PUT,
            "/api/settings/service-charge",
            json!({"percent": percent, "dine_in_only": true}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{percent}: {body}");
    }
    let (status, settings) = call(
        &router,
        Method::PUT,
        "/api/settings/service-charge",
        json!({"percent": "12.5", "dine_in_only": true}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{settings}");
    assert_eq!(settings["service_charge_percent"], "12.50");
    assert_eq!(settings["service_charge_dine_in_only"], true);

    // Dine in only, and never without an order type.
    for (key, service) in [
        ("sc-takeaway", json!({"order_type": "takeaway"})),
        ("sc-none", Value::Null),
    ] {
        let (status, body) = call(
            &router,
            Method::POST,
            "/api/sales",
            sale(key, &burger, service, both.clone(), "21.00"),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{key}: {body}");
    }
    // Payments must cover the charges too.
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("sc-short", &burger, dine_in.clone(), both.clone(), "16.00"),
        &owner,
    )
    .await;
    assert!(status.is_client_error(), "{status} {body}");
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale(
            "sc-negative",
            &burger,
            dine_in.clone(),
            json!({"tip_amount": "-1.00"}),
            "15.00",
        ),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    // 2 × 10.00 less 4.00 is 16.00; 12.5% service is 2.00; the tip is 3.00.
    let (status, posted) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("sc-sale", &burger, dine_in.clone(), both.clone(), "21.00"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{posted}");
    let sale_id = posted["id"].as_str().unwrap().to_owned();
    let amounts = &posted["render_document"]["amounts"];
    assert_eq!(amounts["subtotal"], "20.00", "{amounts}");
    assert_eq!(amounts["discount"], "4.00");
    assert_eq!(amounts["service_charge"], "2.00");
    assert_eq!(amounts["service_charge_percent"], "12.50");
    assert_eq!(amounts["tip"], "3.00");
    assert_eq!(amounts["total"], "21.00");
    assert_eq!(
        posted["render_document"]["lines"].as_array().unwrap().len(),
        1,
        "charges are totals, not item lines"
    );
    assert_eq!(
        net_on(&pool, "revenue_service_charge", &[&sale_id]).await,
        Decimal::new(-200, 2)
    );
    assert_eq!(
        net_on(&pool, "tips_payable", &[&sale_id]).await,
        Decimal::new(-300, 2)
    );
    let charge_lines: Vec<(String, Decimal)> = sqlx::query_as(
        "SELECT memo, line_amount FROM document_lines
         WHERE document_id = $1 AND line_kind = 'charge' ORDER BY line_no",
    )
    .bind(&sale_id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        charge_lines,
        [
            ("service_charge".to_owned(), Decimal::new(200, 2)),
            ("tip".to_owned(), Decimal::new(300, 2)),
        ]
    );
    // A later rate never changes an issued sale.
    let (status, _) = call(
        &router,
        Method::PUT,
        "/api/settings/service-charge",
        json!({"percent": "15", "dine_in_only": true}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, document) = call(
        &router,
        Method::GET,
        &format!("/api/documents/{sale_id}"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(
        document["render_document"]["amounts"]["service_charge_percent"], "12.50",
        "{document}"
    );
    // Home counts the service charge as sales but never the tip.
    assert_eq!(home_summary(&pool).await.unwrap().sales_total, "18.00");

    // A return refunds items only: one burger is 8.00 after its discount.
    let (status, preview) = call(
        &router,
        Method::POST,
        "/api/sales/returns/preview",
        json!({"original_sale_id": sale_id,
               "accessories": [{"variant_id": burger, "quantity": "1"}]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(preview["net"], "8.00");
    let (status, returned) = call(
        &router,
        Method::POST,
        "/api/sales/returns",
        json!({"idempotency_key": "sc-return", "period_id": "charges-period",
               "original_sale_id": sale_id,
               "accessories": [{"variant_id": burger, "quantity": "1"}],
               "settlements": [{"method": "bank_transfer", "amount": "8.00"}]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{returned}");
    assert_eq!(returned["render_document"]["amounts"]["total"], "8.00");
    assert_eq!(
        returned["render_document"]["amounts"].get("tip"),
        None,
        "a return carries no charges"
    );

    // Takeaway may carry it once the owner allows every order type; a
    // cancellation reverses the charge and the tip with the sale.
    let (status, _) = call(
        &router,
        Method::PUT,
        "/api/settings/service-charge",
        json!({"percent": "10", "dine_in_only": false}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, takeaway) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale(
            "sc-takeaway-ok",
            &burger,
            json!({"order_type": "takeaway"}),
            json!({"service_charge": true, "tip_amount": "0.50"}),
            "18.10",
        ),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{takeaway}");
    let takeaway_id = takeaway["id"].as_str().unwrap().to_owned();
    let (status, reversal) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{takeaway_id}/reverse"),
        json!({"idempotency_key": "sc-reverse", "period_id": "charges-period"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{reversal}");
    let reversal_id = reversal["id"].as_str().unwrap().to_owned();
    for purpose in ["revenue_service_charge", "tips_payable"] {
        assert_eq!(
            net_on(&pool, purpose, &[&takeaway_id, &reversal_id]).await,
            Decimal::ZERO,
            "{purpose}"
        );
    }

    // Turned off again: no service charge, but a tip needs no table service.
    let (status, settings) = call(
        &router,
        Method::PUT,
        "/api/settings/service-charge",
        json!({"percent": "", "dine_in_only": true}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{settings}");
    assert_eq!(settings["service_charge_percent"], Value::Null);
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("sc-off-again", &burger, dine_in, both, "21.00"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, tipped) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale(
            "sc-tip-only",
            &burger,
            Value::Null,
            json!({"tip_amount": "2.00"}),
            "18.00",
        ),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{tipped}");
    assert_eq!(tipped["render_document"]["amounts"]["tip"], "2.00");
    assert_eq!(
        tipped["render_document"]["amounts"].get("service_charge"),
        None
    );
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action = 'settings.service_charge'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audits, 4);
}

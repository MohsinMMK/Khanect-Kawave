use axum::http::{Method, StatusCode};
use tower::ServiceExt;

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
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

fn get_id(body: &serde_json::Value, purpose: &str) -> String {
    body.as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == purpose)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_sale_payment_return_tradein_and_guards() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");

    let cookies = login(router.clone(), "owner", "correct-horse-battery").await;

    let create_cashier = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "till",
                "password": "cashier-pass-1",
                "role": "cashier"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(create_cashier.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "till", "cashier-pass-1").await;

    let supplier = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Wholesaler",
                    "is_supplier": true,
                    "is_customer": false
                }),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let supplier_id = supplier["id"].as_str().unwrap().to_string();

    let both = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Aisha",
                    "is_supplier": true,
                    "is_customer": true
                }),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let party_id = both["id"].as_str().unwrap().to_string();

    let product = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/products",
                serde_json::json!({"name": "Phone X", "brand": "Acme"}),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap();

    let phone = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "PHONE-X-128",
                    "name": "128GB",
                    "tracking_mode": "serialized",
                    "condition_default": "new",
                    "required_identifier_kind": "imei"
                }),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let phone_id = phone["id"].as_str().unwrap().to_string();

    let used_phone = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "PHONE-USED",
                    "name": "Used",
                    "tracking_mode": "serialized",
                    "condition_default": "used",
                    "required_identifier_kind": "imei"
                }),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let used_id = used_phone["id"].as_str().unwrap().to_string();

    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CASE-01",
                    "name": "Case",
                    "tracking_mode": "quantity",
                    "condition_default": "new"
                }),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let case_id = case["id"].as_str().unwrap().to_string();

    let service = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/services",
                serde_json::json!({"name": "Screen setup"}),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let service_id = service["id"].as_str().unwrap().to_string();

    let period = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/periods",
                serde_json::json!({
                    "name": "2026-02",
                    "starts_on": "1900-01-01",
                    "ends_on": "2200-12-31"
                }),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().unwrap().to_string();

    let forbidden = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            serde_json::json!({
                "idempotency_key": "nope",
                "period_id": period_id,
                "party_id": supplier_id,
                "source": "supplier",
                "devices": [],
                "accessories": [],
                "settlements": [{"method": "cash", "amount": "1.00"}]
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

    let purchase_body = serde_json::json!({
        "idempotency_key": "po-1",
        "period_id": period_id,
        "party_id": supplier_id,
        "source": "supplier",
        "devices": [{
            "variant_id": phone_id,
            "condition": "new",
            "unit_cost": "2000.00",
            "identifiers": [
                {"identifier_type": "imei", "value": "356938035643809"},
                {"identifier_type": "imei", "value": "356938035643817"}
            ]
        }],
        "accessories": [{
            "variant_id": case_id,
            "quantity": "2",
            "unit_cost": "60.00"
        }],
        "settlements": [
            {"method": "on_account", "amount": "2120.00"}
        ]
    });
    let posted = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            purchase_body.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(posted.status(), StatusCode::CREATED);
    let purchase = json_body(posted).await;
    let purchase_id = purchase["id"].as_str().unwrap().to_string();
    assert_eq!(purchase["tax_status"], "not_configured");
    assert_eq!(purchase["tax_applied"], false);

    let replay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            purchase_body,
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::CREATED);
    assert_eq!(json_body(replay).await["id"], purchase_id);

    let dup = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            serde_json::json!({
                "idempotency_key": "po-dup",
                "period_id": period_id,
                "party_id": supplier_id,
                "source": "supplier",
                "devices": [{
                    "variant_id": phone_id,
                    "condition": "new",
                    "unit_cost": "10.00",
                    "identifiers": [{"identifier_type": "imei", "value": "356938035643809"}]
                }],
                "settlements": [{"method": "cash", "amount": "10.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    // The phone from the first purchase is still in stock.
    assert_eq!(dup.status(), StatusCode::BAD_REQUEST);

    let devices = json_body(
        router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/devices?imei=356938035643809")
                    .header("cookie", &cookies.cookie_header)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap(),
    )
    .await;
    let device_id = devices[0]["id"].as_str().unwrap().to_string();
    assert_eq!(devices[0]["identifiers"].as_array().unwrap().len(), 2);

    let sale_body = serde_json::json!({
        "idempotency_key": "si-1",
        "period_id": period_id,
        "party_id": party_id,
        "discount_amount": "0.00",
        "lines": [
            {"kind": "device", "device_id": device_id, "unit_price": "3000.00"},
            {"kind": "accessory", "variant_id": case_id, "quantity": "1", "unit_price": "200.00"},
            {"kind": "service", "service_id": service_id, "unit_price": "100.00"}
        ],
        "settlements": [
            {"method": "cash", "amount": "1000.00"},
            {"method": "card_terminal", "amount": "500.00", "terminal_reference": "TERM-9"},
            {"method": "on_account", "amount": "1800.00"}
        ]
    });
    let sold = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            sale_body.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(sold.status(), StatusCode::CREATED);
    let sale = json_body(sold).await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let journal_id = sale["journal_id"].as_str().unwrap().to_string();
    assert_eq!(sale["original_on_account"], "1800.00");
    assert!(
        sale["settlements"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["method"] != "on_account")
    );

    let debit: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(debit_amount),0) FROM journal_lines WHERE journal_id = $1",
    )
    .bind(&journal_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let credit: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(credit_amount),0) FROM journal_lines WHERE journal_id = $1",
    )
    .bind(&journal_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(debit, credit);

    let receipt = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/receipts",
            serde_json::json!({
                "idempotency_key": "cr-1",
                "period_id": period_id,
                "party_id": party_id,
                "settlements": [{"method": "cash", "amount": "800.00"}],
                "allocations": [{"document_id": sale_id, "amount": "800.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(receipt.status(), StatusCode::CREATED);
    let sale_after_receipt = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{sale_id}"),
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(sale_after_receipt["original_on_account"], "1800.00");

    let returned = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "sr-1",
                "period_id": period_id,
                "original_sale_id": sale_id,
                "devices": [{"device_id": device_id}],
                "settlements": [
                    {"method": "on_account", "amount": "1000.00"},
                    {"method": "cash", "amount": "2000.00"}
                ]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    let returned_body = json_body(returned).await;
    assert_eq!(returned_body["original_on_account"], "-1000.00");

    let held = json_body(
        router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri(format!("/api/devices/{device_id}"))
                    .header("cookie", &cookies.cookie_header)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap(),
    )
    .await;
    assert_eq!(held["status"], "return_hold");

    let cap = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "sr-2",
                "period_id": period_id,
                "original_sale_id": sale_id,
                "devices": [{"device_id": device_id}],
                "settlements": [{"method": "cash", "amount": "3000.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(cap.status(), StatusCode::CONFLICT);

    let release = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/devices/{device_id}/release-hold"),
            serde_json::json!({}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(release.status(), StatusCode::OK);

    let trade_payload = serde_json::json!({
        "idempotency_key": "ti-1",
        "period_id": period_id,
        "party_id": party_id,
        "offset_amount": "800.00",
        "purchase": {
            "idempotency_key": "ti-p",
            "period_id": period_id,
            "party_id": party_id,
            "source": "individual",
            "devices": [{
                "variant_id": used_id,
                "condition": "used",
                "unit_cost": "800.00",
                "identifiers": [{"identifier_type": "imei", "value": "490154203237518"}]
            }],
            "settlements": [{"method": "on_account", "amount": "800.00"}]
        },
        "sale": {
            "idempotency_key": "ti-s",
            "period_id": period_id,
            "party_id": party_id,
            "lines": [
                {"kind": "device", "device_id": device_id, "unit_price": "2800.00"}
            ],
            "settlements": [
                {"method": "cash", "amount": "2000.00"},
                {"method": "on_account", "amount": "800.00"}
            ]
        }
    });
    let trade = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/trade-ins",
            trade_payload.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(trade.status(), StatusCode::CREATED);
    let trade_body = json_body(trade).await;
    assert_eq!(trade_body["offset_amount"], "800.00");
    // Replaying the same command returns the same documents and the real offset.
    let replay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/trade-ins",
            trade_payload.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::CREATED);
    let replay_body = json_body(replay).await;
    assert_eq!(replay_body["offset_amount"], "800.00");
    assert_eq!(replay_body["sale"]["id"], trade_body["sale"]["id"]);
    assert_ne!(trade_body["purchase"]["id"], trade_body["sale"]["id"]);
    assert_eq!(trade_body["sale"]["original_on_account"], "800.00");
    assert_eq!(trade_body["purchase"]["original_on_account"], "800.00");
    assert!(
        trade_body["sale"]["settlements"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["method"] != "on_account")
    );

    let trade_devices = json_body(
        get_authed(
            router.clone(),
            "/api/devices?imei=490154203237518",
            &cookies,
        )
        .await,
    )
    .await;
    let trade_device_id = trade_devices[0]["id"].as_str().unwrap();
    let trade_location_id = trade_devices[0]["location_id"].as_str().unwrap();
    let write_off = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/devices/{trade_device_id}/write-off"),
            serde_json::json!({
                "idempotency_key": "wo-location-1",
                "period_id": period_id,
                "memo": "damaged during inspection"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(write_off.status(), StatusCode::CREATED);
    let written_off = json_body(
        get_authed(
            router.clone(),
            &format!("/api/devices/{trade_device_id}"),
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(written_off["status"], "written_off");
    assert!(written_off["location_id"].is_null());
    let write_off_location: String = sqlx::query_scalar(
        "SELECT location_id FROM stock_cost_events
         WHERE device_id = $1 AND event_kind = 'adjustment'",
    )
    .bind(trade_device_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(write_off_location, trade_location_id);

    let deposit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/deposits",
            serde_json::json!({
                "idempotency_key": "cd-1",
                "period_id": period_id,
                "party_id": party_id,
                "settlements": [{"method": "cash", "amount": "50.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(deposit.status(), StatusCode::CREATED);

    let advance = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/advances",
            serde_json::json!({
                "idempotency_key": "sa-1",
                "period_id": period_id,
                "party_id": supplier_id,
                "settlements": [{"method": "bank_transfer", "amount": "100.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(advance.status(), StatusCode::CREATED);
    let advance_id = json_body(advance).await["id"].as_str().unwrap().to_string();

    let pay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/payments",
            serde_json::json!({
                "idempotency_key": "sp-1",
                "period_id": period_id,
                "party_id": supplier_id,
                "settlements": [{"method": "bank_transfer", "amount": "100.00"}],
                "allocations": [{"document_id": purchase_id, "amount": "100.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(pay.status(), StatusCode::CREATED);

    let card = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/card-settlements",
            serde_json::json!({
                "idempotency_key": "cs-1",
                "period_id": period_id,
                "clearing_amount": "500.00",
                "fee_amount": "10.00",
                "bank_amount": "490.00",
                "terminal_reference": "TERM-9"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(card.status(), StatusCode::CREATED);

    let session = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/cash-sessions",
            serde_json::json!({"opening_cash": "200.00"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(session.status(), StatusCode::CREATED);
    let session_id = json_body(session).await["id"].as_str().unwrap().to_string();
    let mv = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/movements"),
            serde_json::json!({
                "idempotency_key": "cm-1",
                "period_id": period_id,
                "kind": "in",
                "amount": "50.00"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(mv.status(), StatusCode::CREATED);
    let closed = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/close"),
            serde_json::json!({
                "idempotency_key": "cc-1",
                "period_id": period_id,
                "counted_cash": "250.00"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(closed.status(), StatusCode::OK);
    let closed_body = json_body(closed).await;
    assert_eq!(closed_body["expected_cash"], "250.00");
    assert_eq!(closed_body["variance_amount"], "0.00");

    let tb = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/reports/trial-balance")
                .header("cookie", &cookies.cookie_header)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(tb.status(), StatusCode::OK);
    let tb_body = json_body(tb).await;
    assert_eq!(tb_body["total_debit"], tb_body["total_credit"]);

    let stock = json_body(
        router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/reports/stock-valuation")
                    .header("cookie", &cookies.cookie_header)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap(),
    )
    .await;
    let accounts = json_body(
        router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/accounts")
                    .header("cookie", &cookies.cookie_header)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap(),
    )
    .await;
    let _ = get_id(&accounts, "inventory_device");
    assert!(stock["total"].as_str().is_some());
    let location_total: rust_decimal::Decimal = stock["locations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|location| crate::parse_numeric(location["total"].as_str().unwrap()).unwrap())
        .sum();
    assert_eq!(
        location_total,
        crate::parse_numeric(stock["total"].as_str().unwrap()).unwrap()
    );
    let unrouted_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM stock_cost_events
         WHERE location_id IS NULL OR location_provenance IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(unrouted_events, 0);
    let invalid_device_locations: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM devices
         WHERE (status IN ('available', 'return_hold')) <> (location_id IS NOT NULL)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(invalid_device_locations, 0);

    let pnl_forbidden = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/reports/profit-and-loss")
                .header("cookie", &cashier.cookie_header)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(pnl_forbidden.status(), StatusCode::FORBIDDEN);

    let expense = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/expenses",
            serde_json::json!({
                "idempotency_key": "ex-1",
                "period_id": period_id,
                "amount": "25.00",
                "settlements": [{"method": "cash", "amount": "25.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(expense.status(), StatusCode::CREATED);
    let expense_id = json_body(expense).await["id"].as_str().unwrap().to_string();
    let reversed = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/documents/{expense_id}/reverse"),
            serde_json::json!({
                "idempotency_key": "rv-1",
                "period_id": period_id
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(reversed.status(), StatusCode::CREATED);

    let blind = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/documents/{purchase_id}/reverse"),
            serde_json::json!({
                "idempotency_key": "rv-po",
                "period_id": period_id
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(blind.status(), StatusCode::CONFLICT);

    let closed_period = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/periods/{period_id}/close"),
            serde_json::json!({}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(closed_period.status(), StatusCode::OK);
    let after = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": "si-closed",
                "period_id": period_id,
                "lines": [{"kind": "service", "service_id": service_id, "unit_price": "1.00"}],
                "settlements": [{"method": "cash", "amount": "1.00"}]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(after.status(), StatusCode::CONFLICT);
    assert_eq!(json_body(after).await["error"]["code"], "period_closed");

    let reopen = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/periods/{period_id}/reopen"),
            serde_json::json!({}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(reopen.status(), StatusCode::OK);

    let _ = advance_id;
    let csv = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/reports/trial-balance?format=csv")
                .header("cookie", &cookies.cookie_header)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(csv.status(), StatusCode::OK);
}

use std::time::Duration;

use axum::http::{Method, StatusCode};
use chrono::NaiveDate;

use crate::bootstrap_owner;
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

async fn created_id(response: axum::response::Response) -> String {
    let status = response.status();
    let body = json_body(response).await;
    assert!(status.is_success(), "{status}: {body}");
    body["id"].as_str().expect("id").to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn posting_caps_transfer_keys_holds_qatar_dates_and_lock_scope() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = created_id(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({"display_name": "Supplier", "is_supplier": true, "is_customer": false}),
            &owner,
        )
        .await,
    )
    .await;
    let customer = created_id(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({"display_name": "Customer", "is_customer": true, "is_supplier": false}),
            &owner,
        )
        .await,
    )
    .await;
    let product = created_id(
        post(
            router.clone(),
            "/api/products",
            serde_json::json!({"name": "Stock docs goods", "brand": "Acme"}),
            &owner,
        )
        .await,
    )
    .await;
    let period = created_id(
        post(
            router.clone(),
            "/api/periods",
            serde_json::json!({"name": "stock-docs", "starts_on": "1901-01-01", "ends_on": "2200-12-31"}),
            &owner,
        )
        .await,
    )
    .await;
    let qty_variant = created_id(
        post(
            router.clone(),
            &format!("/api/products/{product}/variants"),
            serde_json::json!({
                "sku": "SD-QTY", "name": "Case", "tracking_mode": "quantity",
                "condition_default": "new"
            }),
            &owner,
        )
        .await,
    )
    .await;
    let device_variant = created_id(
        post(
            router.clone(),
            &format!("/api/products/{product}/variants"),
            serde_json::json!({
                "sku": "SD-DEV", "name": "Phone", "tracking_mode": "serialized",
                "condition_default": "new", "required_identifier_kind": "imei"
            }),
            &owner,
        )
        .await,
    )
    .await;

    // M5: more than 1000 lines never posts, so no sealed document is left
    // that can be neither rendered nor delivered.
    let many_sale_lines: Vec<serde_json::Value> = (0..1001)
        .map(|_| serde_json::json!({"kind": "accessory", "variant_id": qty_variant, "quantity": "1", "unit_price": "1.00"}))
        .collect();
    let too_big_sale = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "sd-big-sale", "period_id": period, "party_id": customer,
            "lines": many_sale_lines,
            "settlements": [{"method": "on_account", "amount": "1001.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(too_big_sale.status(), StatusCode::BAD_REQUEST);
    assert!(
        json_body(too_big_sale)
            .await
            .to_string()
            .contains("at most 1000 lines")
    );
    let many_purchase_lines: Vec<serde_json::Value> = (0..1001)
        .map(|index| serde_json::json!({"variant_id": format!("fake-{index}"), "quantity": "1", "unit_cost": "1.00"}))
        .collect();
    let too_big_purchase = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "sd-big-purchase", "period_id": period, "party_id": supplier,
            "source": "supplier", "devices": [], "accessories": many_purchase_lines,
            "settlements": [{"method": "on_account", "amount": "1001.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(too_big_purchase.status(), StatusCode::BAD_REQUEST);
    assert!(
        json_body(too_big_purchase)
            .await
            .to_string()
            .contains("at most 1000 lines")
    );
    let sealed: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM documents WHERE doc_type IN ('sale','purchase') AND status='posted'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(sealed, 0);

    // Stock for the return preview and the date filter.
    let bought = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "sd-buy-qty", "period_id": period, "party_id": supplier,
            "source": "supplier", "devices": [],
            "accessories": [{"variant_id": qty_variant, "quantity": "5", "unit_cost": "10.00"}],
            "settlements": [{"method": "on_account", "amount": "50.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(bought.status(), StatusCode::CREATED);
    let bought_device = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "sd-buy-dev", "period_id": period, "party_id": supplier,
            "source": "supplier",
            "devices": [{
                "variant_id": device_variant, "condition": "new", "unit_cost": "500.00",
                "identifiers": [{"identifier_type": "imei", "value": "490154203237518"}]
            }],
            "accessories": [],
            "settlements": [{"method": "on_account", "amount": "500.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(bought_device.status(), StatusCode::CREATED);

    // L11: filters use the Qatar business date. 21:30 UTC is 00:30 next day.
    sqlx::query(
        "UPDATE stock_cost_events SET occurred_at = '2026-02-02T21:30:00Z' WHERE variant_id = $1",
    )
    .bind(&qty_variant)
    .execute(&pool)
    .await
    .expect("move event time");
    let movements_on = |from: &str, to: &str| {
        let filter = crate::domain::stock_movements::StockMovementFilter {
            from_date: Some(NaiveDate::parse_from_str(from, "%Y-%m-%d").unwrap()),
            to_date: Some(NaiveDate::parse_from_str(to, "%Y-%m-%d").unwrap()),
            location_id: None,
            variant_id: Some(qty_variant.clone()),
            device_id: None,
            event_kind: None,
            search: None,
            cursor: None,
            limit: None,
        };
        let pool = pool.clone();
        async move {
            crate::domain::stock_movements::list_stock_movements(&pool, filter)
                .await
                .expect("list movements")
                .rows
                .len()
        }
    };
    assert_eq!(movements_on("2026-02-03", "2026-02-03").await, 1);
    assert_eq!(movements_on("2026-02-02", "2026-02-02").await, 0);
    assert_eq!(movements_on("2026-02-02", "2026-02-03").await, 1);

    // L10: a return preview neither waits for nor takes the sale's row lock.
    let sale = created_id(
        post(
            router.clone(),
            "/api/sales",
            serde_json::json!({
                "idempotency_key": "sd-sale", "period_id": period, "party_id": customer,
                "lines": [{"kind": "accessory", "variant_id": qty_variant, "quantity": "2", "unit_price": "15.00"}],
                "settlements": [{"method": "on_account", "amount": "30.00"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let mut row_holder = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM documents WHERE id = $1 FOR UPDATE")
        .bind(&sale)
        .fetch_one(&mut *row_holder)
        .await
        .unwrap();
    let preview = tokio::time::timeout(
        Duration::from_secs(5),
        crate::domain::returns::preview_sale_return(
            &pool,
            serde_json::from_value(serde_json::json!({
                "original_sale_id": sale,
                "accessories": [{"variant_id": qty_variant, "quantity": "1"}]
            }))
            .unwrap(),
        ),
    )
    .await
    .expect("preview must not wait for the sale row lock")
    .expect("preview");
    assert_eq!(preview.gross, "15.00");
    row_holder.rollback().await.unwrap();

    // M6 and L9: transfers.
    let main: String = sqlx::query_scalar("SELECT id FROM inventory_locations WHERE code='MAIN'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let branch = created_id(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "SD-2", "name": "Second shop"}),
            &owner,
        )
        .await,
    )
    .await;
    let device_id: String = sqlx::query_scalar("SELECT id FROM devices WHERE variant_id = $1")
        .bind(&device_variant)
        .fetch_one(&pool)
        .await
        .unwrap();
    let transfer_body = |key: &str| {
        serde_json::json!({
            "source_location_id": main, "dest_location_id": branch, "idempotency_key": key,
            "lines": [{"variant_id": device_variant, "device_id": device_id, "quantity": "1"}]
        })
    };
    let too_long = post(
        router.clone(),
        "/api/inventory/transfers",
        transfer_body(&"k".repeat(81)),
        &owner,
    )
    .await;
    assert_eq!(too_long.status(), StatusCode::BAD_REQUEST);
    let first = created_id(
        post(
            router.clone(),
            "/api/inventory/transfers",
            transfer_body(&"k".repeat(80)),
            &owner,
        )
        .await,
    )
    .await;
    let replay = created_id(
        post(
            router.clone(),
            "/api/inventory/transfers",
            transfer_body(&"k".repeat(80)),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(first, replay);
    let accountant_created = post(
        router.clone(),
        "/api/users",
        serde_json::json!({"username": "books", "password": "correct-horse-battery", "role": "accountant"}),
        &owner,
    )
    .await;
    assert_eq!(accountant_created.status(), StatusCode::CREATED);
    let accountant = login(router.clone(), "books", "correct-horse-battery").await;
    let stolen = post(
        router.clone(),
        "/api/inventory/transfers",
        transfer_body(&"k".repeat(80)),
        &accountant,
    )
    .await;
    assert_eq!(stolen.status(), StatusCode::CONFLICT);
    assert!(!json_body(stolen).await.to_string().contains(&first));

    sqlx::query("UPDATE devices SET status = 'return_hold' WHERE id = $1")
        .bind(&device_id)
        .execute(&pool)
        .await
        .unwrap();
    let held = post(
        router.clone(),
        &format!("/api/inventory/transfers/{first}/dispatch"),
        serde_json::json!({"idempotency_key": "sd-dispatch-held"}),
        &owner,
    )
    .await;
    assert_eq!(held.status(), StatusCode::CONFLICT);
    assert!(
        json_body(held)
            .await
            .to_string()
            .contains("Release it for sale first")
    );
    let (status, location): (String, Option<String>) =
        sqlx::query_as("SELECT status, location_id FROM devices WHERE id = $1")
            .bind(&device_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status, "return_hold");
    assert_eq!(location.as_deref(), Some(main.as_str()));
    sqlx::query("UPDATE devices SET status = 'available' WHERE id = $1")
        .bind(&device_id)
        .execute(&pool)
        .await
        .unwrap();
    let dispatched = post(
        router.clone(),
        &format!("/api/inventory/transfers/{first}/dispatch"),
        serde_json::json!({"idempotency_key": "sd-dispatch-ok"}),
        &owner,
    )
    .await;
    assert_eq!(dispatched.status(), StatusCode::OK);

    // L3: the same lock name waits inside one business schema but not
    // across two business schemas.
    sqlx::query("CREATE SCHEMA khanect_lock_other")
        .execute(&pool)
        .await
        .unwrap();
    let mut holder = pool.begin().await.unwrap();
    crate::domain::business_lock::lock_business_key(&mut holder, "card_clearing")
        .await
        .unwrap();
    let mut other_business = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL search_path TO khanect_lock_other")
        .execute(&mut *other_business)
        .await
        .unwrap();
    sqlx::query("SET LOCAL lock_timeout = '500ms'")
        .execute(&mut *other_business)
        .await
        .unwrap();
    crate::domain::business_lock::lock_business_key(&mut other_business, "card_clearing")
        .await
        .expect("another business must not wait");
    other_business.rollback().await.unwrap();
    let mut same_business = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL lock_timeout = '500ms'")
        .execute(&mut *same_business)
        .await
        .unwrap();
    assert!(
        crate::domain::business_lock::lock_business_key(&mut same_business, "card_clearing")
            .await
            .is_err(),
        "the same business must wait"
    );
    holder.rollback().await.unwrap();
}

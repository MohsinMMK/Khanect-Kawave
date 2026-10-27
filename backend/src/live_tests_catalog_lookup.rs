//! Scan to fill's code look-up on owned disposable PostgreSQL only. The test
//! router has no outside sources, so a miss stays a miss and nothing leaves:
//! `cargo test live_tests_catalog_lookup -- --ignored --test-threads=1`.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send,
};

const OWNER_PASSWORD: &str = "correct-horse-battery";
const STAFF_PASSWORD: &str = "catalog-lookup-1";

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

async fn look_up(
    router: &axum::Router,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/lookup",
            body,
            Some(cookies),
            true,
        ),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

fn missed() -> Value {
    json!({
        "source": null, "source_name": null, "variant_ids": [], "product": null,
        "sources": [], "filled": [], "alternatives": [], "photos": []
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn scan_to_fill_finds_shop_items_by_barcode_and_model_code() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", OWNER_PASSWORD)
        .await
        .expect("bootstrap test owner");
    sqlx::raw_sql(
        "INSERT INTO products (id, name, brand) VALUES ('scan-phone', 'Galaxy S25', 'Samsung');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind, barcode)
         VALUES ('scan-128', 'scan-phone', 'S25-128', 'Galaxy S25 128 GB', 'serialized', 'new', 'imei', '8806095299525'),
                ('scan-256', 'scan-phone', 'S25-256', 'Galaxy S25 256 GB', 'serialized', 'new', 'imei', NULL);
         INSERT INTO devices (id, variant_id, condition_at_acquisition, status, created_at)
         VALUES ('scan-device-1', 'scan-128', 'new', 'sold', '2026-01-01T00:00:00Z'),
                ('scan-device-2', 'scan-256', 'new', 'sold', '2026-02-01T00:00:00Z'),
                ('scan-device-3', 'scan-128', 'new', 'sold', '2025-12-01T00:00:00Z');
         INSERT INTO device_identifiers (id, device_id, identifier_type, value)
         VALUES ('scan-imei-1', 'scan-device-1', 'imei', '353910120000017'),
                ('scan-imei-2', 'scan-device-2', 'imei', '353910120000025'),
                ('scan-imei-3', 'scan-device-3', 'imei', '353910120000033');",
    )
    .execute(&pool)
    .await
    .expect("insert scan fixture");
    let owner = login(&router, "owner", OWNER_PASSWORD).await;

    let (status, found) = look_up(&router, json!({"barcode": " 8806095299525 "}), &owner).await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(
        found,
        json!({
            "source": "shop", "source_name": "shop records", "variant_ids": ["scan-128"],
            "product": null, "sources": [], "filled": [], "alternatives": [], "photos": []
        })
    );

    // Same model code: the item with the most recently added device first.
    let (status, found) = look_up(&router, json!({"tac": "35391012"}), &owner).await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(found["source"], "shop");
    assert_eq!(found["variant_ids"], json!(["scan-256", "scan-128"]));

    // Valid retail barcodes, shop codes and unknown models miss quietly.
    for body in [
        json!({"barcode": "4006381333931"}),
        json!({"barcode": "SHOP-0042"}),
        json!({"tac": "86000000"}),
    ] {
        let (status, found) = look_up(&router, body.clone(), &owner).await;
        assert_eq!(status, StatusCode::OK, "{body}: {found}");
        assert_eq!(found, missed(), "{body}");
    }

    for body in [
        json!({}),
        json!({"barcode": "8806095299525", "tac": "35391012"}),
        json!({"tac": "353910120000017"}),
        json!({"tac": "3539101a"}),
        json!({"barcode": "   "}),
    ] {
        let (status, refused) = look_up(&router, body.clone(), &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}: {refused}");
        assert_eq!(refused["error"]["code"], "validation_failed", "{body}");
    }

    // A cashier cannot add items, so cannot fill them either.
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            json!({"username": "till", "password": STAFF_PASSWORD, "role": "cashier"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let cashier = login(&router, "till", STAFF_PASSWORD).await;
    let (status, _) = look_up(&router, json!({"barcode": "8806095299525"}), &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Offered photos come through the API from Open Icecat's image host only,
    // and only for people who can add items.
    let photo = "/api/catalog/lookup/photo?url=https%3A%2F%2Fimages.icecat.biz%2Fimg%2F1.jpg";
    let response = get_authed(router.clone(), photo, &cashier).await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let elsewhere = "/api/catalog/lookup/photo?url=http%3A%2F%2F127.0.0.1%3A8080%2F";
    for path in [photo, elsewhere] {
        let response = get_authed(router.clone(), path, &owner).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
    }
}

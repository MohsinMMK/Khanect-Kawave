use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::warranty::{list_claim_page, list_claims};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn claim_pages_keep_context_and_find_older_identifiers() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");

    sqlx::query("INSERT INTO products (id, name, brand) VALUES ('claim-product', 'Phone', 'Acme')")
        .execute(&pool)
        .await
        .expect("insert product");
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind)
         VALUES ('claim-variant', 'claim-product', 'CLAIM-PHONE', 'Phone', 'serialized', 'new', 'imei')",
    )
    .execute(&pool)
    .await
    .expect("insert variant");
    sqlx::query(
        "INSERT INTO devices (id, variant_id, condition_at_acquisition, status)
         SELECT 'claim-device-' || lpad(n::text, 4, '0'), 'claim-variant', 'new', 'sold'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert devices");
    sqlx::query(
        "INSERT INTO device_identifiers (id, device_id, identifier_type, value)
         SELECT 'claim-imei-' || lpad(n::text, 4, '0'),
                'claim-device-' || lpad(n::text, 4, '0'), 'imei', lpad(n::text, 15, '0')
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert identifiers");
    sqlx::query(
        "INSERT INTO device_warranties (id, device_id, coverage_text, status)
         SELECT 'claim-warranty-' || lpad(n::text, 4, '0'),
                'claim-device-' || lpad(n::text, 4, '0'), 'Saved coverage', 'active'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert warranties");
    sqlx::query(
        "INSERT INTO warranty_claims (id, warranty_id, status, notes, created_at, updated_at)
         SELECT 'claim-note-' || lpad(n::text, 4, '0'),
                'claim-warranty-' || lpad(n::text, 4, '0'),
                CASE WHEN n = 1 THEN 'closed' ELSE 'open' END,
                'Note ' || n::text,
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second',
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert claims");
    sqlx::query(
        "INSERT INTO warranty_claims (id, warranty_id, status, notes, created_at, updated_at)
         VALUES ('claim-note-0251', 'claim-warranty-0001', 'open', 'Second note',
                 '2026-09-01T00:04:11Z', '2026-09-01T00:04:11Z')",
    )
    .execute(&pool)
    .await
    .expect("insert duplicate device claim");

    assert_eq!(list_claims(&pool).await.expect("legacy claims").len(), 200);
    let mut cursor = None;
    let mut ids = Vec::new();
    for expected_size in [50, 50, 50, 50, 50, 1] {
        let page = list_claim_page(&pool, None, None, cursor.as_deref(), 50)
            .await
            .expect("claim page");
        assert_eq!(page.items.len(), expected_size);
        ids.extend(page.items.into_iter().map(|record| record.claim.id));
        cursor = page.next_cursor;
    }
    assert_eq!(ids.len(), 251);
    assert_eq!(ids[0], "claim-note-0251");
    assert_eq!(ids[250], "claim-note-0001");
    assert!(cursor.is_none());

    let matched = list_claim_page(&pool, Some("000000000000001"), None, None, 50)
        .await
        .expect("identifier claim search");
    assert_eq!(matched.items.len(), 2);
    assert!(
        matched
            .items
            .iter()
            .all(|record| record.device.identifiers.len() == 1)
    );
    assert!(
        matched
            .items
            .iter()
            .all(|record| record.snapshot.coverage_text == "Saved coverage")
    );
    let closed = list_claim_page(&pool, None, Some("closed"), None, 50)
        .await
        .expect("closed claim search");
    assert_eq!(closed.items[0].claim.id, "claim-note-0001");
    assert!(
        list_claim_page(&pool, None, None, Some("invalid"), 50)
            .await
            .is_err()
    );

    let login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK);
    let cookies = cookies_from(&login);
    let response = get_authed(
        router.clone(),
        "/api/warranty-claims/page?limit=10",
        &cookies,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = json_body(response).await;
    assert_eq!(body["items"].as_array().unwrap().len(), 10);
    assert_eq!(
        body["items"][0]["device"]["identifiers"][0]["value"],
        "000000000000001"
    );
    assert!(body["items"][0]["device"].get("current_cost").is_none());
    let invalid = get_authed(router, "/api/warranty-claims/page?status=unknown", &cookies).await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
}

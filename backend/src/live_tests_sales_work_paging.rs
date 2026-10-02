use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::sales_work::{list_sales_work, list_sales_work_page};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn sales_work_pages_reach_older_plans_and_apply_filters_before_paging() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");

    sqlx::query(
        "INSERT INTO sales_work_items (
            id, work_number, kind, status, created_by_user_id, idempotency_key,
            payload_hash, created_at, updated_at
         )
         SELECT 'page-work-' || lpad(n::text, 4, '0'),
                'QT-' || lpad(n::text, 6, '0'),
                'quotation', 'issued',
                (SELECT id FROM users WHERE username = 'owner'),
                'page-key-' || n::text, 'test-hash',
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second',
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert 250 plans");

    assert_eq!(
        list_sales_work(&pool).await.expect("legacy list").len(),
        200
    );
    let mut cursor = None;
    let mut ids = Vec::new();
    for _ in 0..5 {
        let page = list_sales_work_page(&pool, None, None, None, cursor.as_deref(), 50)
            .await
            .expect("sales work page");
        assert_eq!(page.items.len(), 50);
        ids.extend(page.items.into_iter().map(|item| item.id));
        cursor = page.next_cursor;
    }
    assert_eq!(ids.len(), 250);
    assert_eq!(ids[0], "page-work-0250");
    assert_eq!(ids[249], "page-work-0001");
    assert!(cursor.is_none());

    let oldest = list_sales_work_page(
        &pool,
        Some("QT-000001"),
        Some("quotation"),
        Some("issued"),
        None,
        50,
    )
    .await
    .expect("filtered oldest plan");
    assert_eq!(oldest.items.len(), 1);
    assert_eq!(oldest.items[0].id, "page-work-0001");
    assert!(oldest.next_cursor.is_none());
    let closed = list_sales_work_page(&pool, None, None, Some("closed"), None, 50)
        .await
        .expect("closed plans");
    assert!(closed.items.is_empty());
    assert!(
        list_sales_work_page(&pool, None, Some("unknown"), None, None, 50)
            .await
            .is_err()
    );
    assert!(
        list_sales_work_page(&pool, None, None, None, Some("invalid"), 50)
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
        "/api/sales-work/page?limit=10&stage=issued",
        &cookies,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = json_body(response).await;
    assert_eq!(body["items"].as_array().unwrap().len(), 10);
    assert!(body["next_cursor"].is_string());
    let invalid = get_authed(router, "/api/sales-work/page?limit=0", &cookies).await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
}

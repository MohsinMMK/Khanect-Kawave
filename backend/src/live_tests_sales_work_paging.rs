use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::sales_work::{
    SalesWorkFilter, SalesWorkSort, list_sales_work_page, list_sales_work_sorted_page,
    sales_work_totals,
};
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
    let invalid = get_authed(router.clone(), "/api/sales-work/page?limit=0", &cookies).await;
    assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    let mixed = get_authed(
        router.clone(),
        "/api/sales-work/page?sort=total_desc&cursor=x",
        &cookies,
    )
    .await;
    assert_eq!(mixed.status(), StatusCode::BAD_REQUEST);
    let unknown_sort = get_authed(
        router.clone(),
        "/api/sales-work/page?sort=cost_asc",
        &cookies,
    )
    .await;
    assert_eq!(unknown_sort.status(), StatusCode::BAD_REQUEST);
    let sorted = get_authed(
        router.clone(),
        "/api/sales-work/page?sort=number_asc&offset=5&limit=3",
        &cookies,
    )
    .await;
    assert_eq!(sorted.status(), StatusCode::OK);
    let body = json_body(sorted).await;
    let numbers: Vec<&str> = body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["work_number"].as_str().unwrap())
        .collect();
    assert_eq!(numbers, ["QT-000006", "QT-000007", "QT-000008"]);
    assert_eq!(body["has_more"], true);
    assert!(body["next_cursor"].is_null());
    let summary = get_authed(router, "/api/sales-work/summary?kind=quotation", &cookies).await;
    assert_eq!(summary.status(), StatusCode::OK);
    let body = json_body(summary).await;
    assert_eq!(body["issued"]["count"], 250);
    assert_eq!(body["draft"]["count"], 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn sales_work_sorted_pages_follow_the_chosen_column_and_totals_split_stages() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    sqlx::query(
        "INSERT INTO parties (id, display_name, is_customer)
         VALUES ('sort-party-a', 'Anwar Trading', TRUE),
                ('sort-party-z', 'Zubair Stores', TRUE)",
    )
    .execute(&pool)
    .await
    .expect("insert customers");
    sqlx::query(
        "INSERT INTO sales_work_items (
            id, work_number, kind, status, party_id, created_by_user_id,
            idempotency_key, payload_hash, created_at, updated_at
         ) VALUES
           ('sort-1', 'QT-9', 'quotation', 'draft', 'sort-party-z',
            (SELECT id FROM users WHERE username = 'owner'), 'sort-1', 'h',
            '2026-09-01T00:00:00Z', '2026-09-03T00:00:00Z'),
           ('sort-2', 'QT-10', 'sales_order', 'draft', 'sort-party-a',
            (SELECT id FROM users WHERE username = 'owner'), 'sort-2', 'h',
            '2026-09-01T00:00:00Z', '2026-09-01T00:00:00Z'),
           ('sort-3', 'QT-11', 'quotation', 'draft', NULL,
            (SELECT id FROM users WHERE username = 'owner'), 'sort-3', 'h',
            '2026-09-01T00:00:00Z', '2026-09-02T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .expect("insert quotes");
    sqlx::query("INSERT INTO services (id, name) VALUES ('sort-service', 'Setup')")
        .execute(&pool)
        .await
        .expect("insert service");
    sqlx::query(
        "INSERT INTO sales_work_lines (
            id, work_item_id, line_no, kind, service_id, quantity, unit_price,
            item_name_snapshot, identity_snapshot, pricing_snapshot
         ) VALUES
           ('sort-line-1', 'sort-1', 1, 'service', 'sort-service', 1, 5.00, 'Setup', '{}', '{}'),
           ('sort-line-2', 'sort-2', 1, 'service', 'sort-service', 1, 900.00, 'Setup', '{}', '{}'),
           ('sort-line-3', 'sort-3', 1, 'service', 'sort-service', 2, 20.00, 'Setup', '{}', '{}')",
    )
    .execute(&pool)
    .await
    .expect("insert lines");
    // Lines are frozen once a record leaves draft, so stages move after them.
    sqlx::query(
        "UPDATE sales_work_items
         SET status = CASE id WHEN 'sort-2' THEN 'accepted' ELSE 'cancelled' END
         WHERE id IN ('sort-2', 'sort-3')",
    )
    .execute(&pool)
    .await
    .expect("move stages");

    let ids = |page: crate::domain::sales_work::SalesWorkPage| {
        page.items
            .into_iter()
            .map(|item| item.id)
            .collect::<Vec<_>>()
    };
    let sorted = |value: &str| SalesWorkSort::parse(value).expect("sort");
    let all = SalesWorkFilter::default();
    assert_eq!(
        ids(list_sales_work_sorted_page(
            &pool,
            all,
            sorted("number_asc"),
            0,
            50,
            &Default::default()
        )
        .await
        .expect("number order")),
        ["sort-1", "sort-2", "sort-3"]
    );
    assert_eq!(
        ids(list_sales_work_sorted_page(
            &pool,
            all,
            sorted("total_desc"),
            0,
            50,
            &Default::default()
        )
        .await
        .expect("total order")),
        ["sort-2", "sort-3", "sort-1"]
    );
    assert_eq!(
        ids(list_sales_work_sorted_page(
            &pool,
            all,
            sorted("customer_asc"),
            0,
            50,
            &Default::default()
        )
        .await
        .expect("customer order")),
        ["sort-2", "sort-3", "sort-1"]
    );
    assert_eq!(
        ids(list_sales_work_sorted_page(
            &pool,
            all,
            sorted("date_asc"),
            0,
            50,
            &Default::default()
        )
        .await
        .expect("oldest change first")),
        ["sort-2", "sort-3", "sort-1"]
    );
    let page =
        list_sales_work_sorted_page(&pool, all, sorted("date_desc"), 1, 1, &Default::default())
            .await
            .expect("second row");
    assert_eq!(ids(page), ["sort-3"]);
    // The customer sheet lists one customer's work only.
    let one_customer = SalesWorkFilter {
        party_id: Some("sort-party-z"),
        ..all
    };
    assert_eq!(
        ids(list_sales_work_sorted_page(
            &pool,
            one_customer,
            sorted("date_desc"),
            0,
            50,
            &Default::default()
        )
        .await
        .expect("one customer")),
        ["sort-1"]
    );
    let cancelled = SalesWorkFilter {
        stage: Some("cancelled"),
        ..all
    };
    assert_eq!(
        ids(list_sales_work_sorted_page(
            &pool,
            cancelled,
            sorted("date_desc"),
            0,
            50,
            &Default::default()
        )
        .await
        .expect("cancelled stage")),
        ["sort-3"]
    );
    assert!(SalesWorkSort::parse("expires_sideways").is_err());

    let totals = sales_work_totals(&pool, None, None).await.expect("totals");
    assert_eq!(totals.draft.count, 1);
    assert_eq!(totals.draft.total, "5.00");
    assert_eq!(totals.accepted.total, "900.00");
    assert_eq!(totals.cancelled.count, 1);
    assert_eq!(totals.issued.count, 0);
    let searched = sales_work_totals(&pool, Some("anwar"), None)
        .await
        .expect("searched totals");
    assert_eq!(searched.accepted.count, 1);
    assert_eq!(searched.draft.count, 0);

    // Sent quotes that need a follow-up: one past its validity, one declined,
    // one ending within the week and one still well inside its validity.
    sqlx::query(
        "INSERT INTO sales_work_items (
            id, work_number, kind, status, created_by_user_id,
            idempotency_key, payload_hash
         ) VALUES
           ('sort-4', 'QT-12', 'quotation', 'issued',
            (SELECT id FROM users WHERE username = 'owner'), 'sort-4', 'h'),
           ('sort-5', 'QT-13', 'quotation', 'issued',
            (SELECT id FROM users WHERE username = 'owner'), 'sort-5', 'h'),
           ('sort-6', 'QT-14', 'quotation', 'issued',
            (SELECT id FROM users WHERE username = 'owner'), 'sort-6', 'h'),
           ('sort-7', 'QT-15', 'quotation', 'issued',
            (SELECT id FROM users WHERE username = 'owner'), 'sort-7', 'h')",
    )
    .execute(&pool)
    .await
    .expect("insert sent quotes");
    sqlx::query(
        "INSERT INTO quote_revisions (
            id, work_item_id, business_id, revision_number, issued_work_version,
            snapshot_hash, public_snapshot, state, expires_at, issued_by_user_id, issued_at
         ) VALUES
           ('sort-rev-4', 'sort-4', 'legacy-public', 1, 1, repeat('a', 64), '{}',
            'pending', '2026-01-31T00:00:00Z',
            (SELECT id FROM users WHERE username = 'owner'), '2026-01-01T00:00:00Z'),
           ('sort-rev-5', 'sort-5', 'legacy-public', 1, 1, repeat('b', 64), '{}',
            'declined', now() + interval '30 days',
            (SELECT id FROM users WHERE username = 'owner'), now()),
           ('sort-rev-6', 'sort-6', 'legacy-public', 1, 1, repeat('c', 64), '{}',
            'pending', now() + interval '3 days',
            (SELECT id FROM users WHERE username = 'owner'), now()),
           ('sort-rev-7', 'sort-7', 'legacy-public', 1, 1, repeat('d', 64), '{}',
            'pending', now() + interval '30 days',
            (SELECT id FROM users WHERE username = 'owner'), now())",
    )
    .execute(&pool)
    .await
    .expect("insert revisions");
    sqlx::query(
        "UPDATE sales_work_items SET quote_revision_id = 'sort-rev-' || substr(id, 6)
         WHERE id IN ('sort-4', 'sort-5', 'sort-6', 'sort-7')",
    )
    .execute(&pool)
    .await
    .expect("link revisions");
    // Each follow-up stage lists exactly what its total counts; waiting
    // leaves out declined and expired quotes.
    for (stage, expected) in [
        ("expired", vec!["sort-4"]),
        ("declined", vec!["sort-5"]),
        ("expiring", vec!["sort-6"]),
        ("waiting", vec!["sort-6", "sort-7"]),
    ] {
        let filter = SalesWorkFilter {
            stage: Some(stage),
            ..all
        };
        let page = list_sales_work_sorted_page(
            &pool,
            filter,
            sorted("expires_asc"),
            0,
            50,
            &Default::default(),
        )
        .await
        .expect("follow-up stage");
        assert_eq!(ids(page), expected, "{stage}");
    }
    let totals = sales_work_totals(&pool, None, None).await.expect("totals");
    assert_eq!(totals.issued.count, 4);
    assert_eq!(totals.expired.count, 1);
    assert_eq!(totals.declined.count, 1);
    assert_eq!(totals.expiring_soon.count, 1);
}

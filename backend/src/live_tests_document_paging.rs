use axum::http::{Method, StatusCode};
use chrono::NaiveDate;

use crate::bootstrap_owner;
use crate::domain::ledger::{list_document_register_page, list_documents, list_origin_returns};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn document_pages_and_origin_returns_reach_beyond_legacy_cap() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .expect("paging fixture actor");
    sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('paging-period','Paging fixture','1900-01-01','2200-12-31','open')")
        .execute(&pool).await.expect("paging fixture period");
    let mut fixture = pool.begin().await.expect("paging fixture transaction");
    crate::domain::transaction_date::admit(
        &mut fixture,
        &actor,
        &crate::domain::transaction_date::DateInput {
            transaction_date: Some(NaiveDate::from_ymd_opt(2026, 9, 1).unwrap()),
            backdate_reason: Some("Deterministic register paging fixture".into()),
        },
        true,
    )
    .await
    .expect("paging fixture date admission");

    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number, posted_at, created_at, period_id, posted_by_user_id)
         SELECT 'page-sale-' || lpad(n::text, 4, '0'), 'sale', 'posted',
                'SI-' || lpad(n::text, 6, '0'),
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second',
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second', 'paging-period', (SELECT id FROM users WHERE username='owner')
         FROM generate_series(1, 251) AS n",
    )
    .execute(&mut *fixture)
    .await
    .expect("insert sales");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number, posted_at, period_id, posted_by_user_id)
         VALUES ('page-supplier', 'supplier_purchase', 'posted', 'SP-1', '2026-09-03T00:00:00Z', 'paging-period', (SELECT id FROM users WHERE username='owner')),
                ('page-buyback', 'customer_purchase', 'posted', 'CP-1', '2026-09-04T00:00:00Z', 'paging-period', (SELECT id FROM users WHERE username='owner'))",
    )
    .execute(&mut *fixture)
    .await
    .expect("insert purchase types");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number, originating_document_id, posted_at, period_id, posted_by_user_id)
         VALUES ('page-purchase-return', 'purchase_return', 'posted', 'PR-1',
                 'page-supplier', '2026-09-05T00:00:00Z', 'paging-period', (SELECT id FROM users WHERE username='owner'))",
    )
    .execute(&mut *fixture)
    .await
    .expect("insert purchase return");
    sqlx::query(
        "INSERT INTO document_lines (id, document_id, line_no, line_kind, quantity,
                                     unit_price, line_amount, identity_snapshot)
         VALUES ('page-line-old', 'page-sale-0001', 1, 'service', 1,
                 1, 1, '{\"sku\":\"OLD-SKU-123\",\"product_name\":\"Old Phone\"}'::jsonb)",
    )
    .execute(&mut *fixture)
    .await
    .expect("insert searchable identity");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number, originating_document_id,
                                posted_at, created_at, period_id, posted_by_user_id)
         SELECT 'page-return-' || lpad(n::text, 4, '0'), 'sale_return', 'posted',
                'SR-' || lpad(n::text, 6, '0'), 'page-sale-0001',
                '2026-09-02T00:00:00Z'::timestamptz + n * interval '1 second',
                '2026-09-02T00:00:00Z'::timestamptz + n * interval '1 second', 'paging-period', (SELECT id FROM users WHERE username='owner')
         FROM generate_series(1, 251) AS n",
    )
    .execute(&mut *fixture)
    .await
    .expect("insert returns");
    sqlx::query(
        "INSERT INTO document_lines (id, document_id, line_no, line_kind, quantity,
                                     unit_price, unit_cost, line_amount)
         SELECT 'page-return-line-' || n::text,
                'page-return-' || lpad(n::text, 4, '0'), 1, 'service', 1, 1, 5, 1
         FROM generate_series(1, 251) AS n",
    )
    .execute(&mut *fixture)
    .await
    .expect("insert return lines");
    fixture
        .commit()
        .await
        .expect("seal paging fixture documents");

    assert_eq!(
        list_documents(&pool, Some("sale"))
            .await
            .expect("legacy list")
            .len(),
        200
    );
    let mut collected = Vec::new();
    for offset in [0, 50, 100, 150, 200, 250] {
        let page =
            list_document_register_page(&pool, "sale", false, None, None, None, false, offset, 50)
                .await
                .expect("sales page");
        collected.extend(page.rows.into_iter().map(|row| row.id));
        assert_eq!(page.has_more, offset < 250);
    }
    assert_eq!(collected.len(), 251);
    assert_eq!(collected[0], "page-sale-0251");
    assert_eq!(collected[250], "page-sale-0001");
    let old_match = list_document_register_page(
        &pool,
        "sale",
        false,
        Some("OLD-SKU-123"),
        None,
        None,
        false,
        0,
        50,
    )
    .await
    .expect("search older identity");
    assert_eq!(old_match.rows.len(), 1);
    assert_eq!(old_match.rows[0].id, "page-sale-0001");
    assert!(old_match.rows[0].search_text.contains("Old Phone"));
    let oldest = list_document_register_page(&pool, "sale", false, None, None, None, true, 0, 50)
        .await
        .expect("oldest page");
    assert_eq!(oldest.rows[0].id, "page-sale-0001");
    let september_second = NaiveDate::from_ymd_opt(2026, 9, 2).unwrap();
    let no_sales = list_document_register_page(
        &pool,
        "sale",
        false,
        None,
        Some(september_second),
        None,
        false,
        0,
        50,
    )
    .await
    .expect("date filter");
    assert!(no_sales.rows.is_empty());
    let purchase_page =
        list_document_register_page(&pool, "purchases", false, None, None, None, false, 0, 50)
            .await
            .expect("combined purchases");
    assert_eq!(purchase_page.rows.len(), 2);
    assert_eq!(purchase_page.rows[0].id, "page-buyback");
    let supplier_page = list_document_register_page(
        &pool,
        "supplier_purchase",
        false,
        None,
        None,
        None,
        false,
        0,
        50,
    )
    .await
    .expect("supplier filter");
    assert_eq!(supplier_page.rows.len(), 1);
    assert_eq!(supplier_page.rows[0].id, "page-supplier");
    assert!(
        list_document_register_page(&pool, "purchases", true, None, None, None, false, 0, 50)
            .await
            .is_err()
    );
    assert!(
        list_document_register_page(&pool, "sale", false, None, None, None, false, 0, 0)
            .await
            .is_err()
    );

    assert_eq!(
        list_documents(&pool, Some("sale_return"))
            .await
            .expect("legacy returns")
            .len(),
        200
    );
    let origin_returns = list_origin_returns(&pool, "page-sale-0001")
        .await
        .expect("complete return history");
    assert_eq!(origin_returns.len(), 251);
    assert_eq!(origin_returns[0].id, "page-return-0251");
    assert_eq!(origin_returns[250].id, "page-return-0001");
    assert_eq!(origin_returns[250].lines.len(), 1);
    let purchase_returns = list_origin_returns(&pool, "page-supplier")
        .await
        .expect("purchase return history");
    assert_eq!(purchase_returns.len(), 1);
    assert_eq!(purchase_returns[0].id, "page-purchase-return");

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
    let page_response = get_authed(
        router.clone(),
        "/api/documents/page?scope=sale&search=SI-000001",
        &cookies,
    )
    .await;
    assert_eq!(page_response.status(), StatusCode::OK);
    let page_body = json_body(page_response).await;
    assert_eq!(page_body["rows"].as_array().unwrap().len(), 1);
    let returns_response = get_authed(
        router.clone(),
        "/api/documents/page-sale-0001/returns",
        &cookies,
    )
    .await;
    assert_eq!(returns_response.status(), StatusCode::OK);
    assert_eq!(
        json_body(returns_response).await.as_array().unwrap().len(),
        251
    );

    let created_cashier = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({"username": "till", "password": "cashier-pass-1", "role": "cashier"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(created_cashier.status(), StatusCode::CREATED);
    let cashier_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "till", "password": "cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(cashier_login.status(), StatusCode::OK);
    let cashier_cookies = cookies_from(&cashier_login);
    let hidden_purchases = get_authed(
        router.clone(),
        "/api/documents/page?scope=purchases",
        &cashier_cookies,
    )
    .await;
    assert_eq!(hidden_purchases.status(), StatusCode::FORBIDDEN);
    let hidden_purchase_returns = get_authed(
        router.clone(),
        "/api/documents/page-supplier/returns",
        &cashier_cookies,
    )
    .await;
    assert_eq!(hidden_purchase_returns.status(), StatusCode::FORBIDDEN);
    let cashier_returns = get_authed(
        router,
        "/api/documents/page-sale-0001/returns",
        &cashier_cookies,
    )
    .await;
    assert_eq!(cashier_returns.status(), StatusCode::OK);
    let cashier_body = json_body(cashier_returns).await;
    assert_eq!(cashier_body.as_array().unwrap().len(), 251);
    assert!(cashier_body[0]["lines"][0]["unit_cost"].is_null());
}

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

fn register_sale(
    key: &str,
    period: &str,
    party: &str,
    service: &str,
    method: &str,
) -> crate::domain::sale::SaleRequest {
    serde_json::from_value(serde_json::json!({
        "idempotency_key": key, "period_id": period, "party_id": party,
        "lines": [{"kind": "service", "service_id": service, "quantity": "1", "unit_price": "100.00"}],
        "settlements": [{"method": method, "amount": "100.00"}],
    }))
    .expect("register sale request")
}

fn register_row<'a>(
    page: &'a crate::domain::ledger::DocumentPage,
    id: &str,
) -> &'a crate::domain::ledger::DocumentSummary {
    page.rows
        .iter()
        .find(|row| row.id == id)
        .unwrap_or_else(|| panic!("register row {id}"))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn document_register_reports_live_payment_state() {
    use crate::domain::commerce::{AllocationInput, SettlementInput};
    use crate::domain::payments::{MoneyRequest, post_customer_receipt};
    use crate::domain::returns::{SaleReturnRequest, SaleReturnService, post_sale_return};
    use crate::domain::reversal::{ReverseRequest, reverse_document};
    use crate::domain::sale::{post_sale, post_sale_authorized_dated};
    use crate::domain::transaction_date::DateInput;

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .expect("register actor");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('register-period','Register','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('register-customer','Register Customer',TRUE,FALSE,TRUE);
         UPDATE parties SET customer_payment_terms_days=7 WHERE id='register-customer';
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('register-service','Register service',TRUE,100.00);",
    )
    .execute(&pool)
    .await
    .expect("register fixture");
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&pool)
            .await
            .unwrap();
    let sale = |key: &str, method: &str| {
        register_sale(
            key,
            "register-period",
            "register-customer",
            "register-service",
            method,
        )
    };
    let tender = |method: &str, amount: &str| SettlementInput {
        method: method.into(),
        amount: amount.into(),
        terminal_reference: None,
        cash_session_id: None,
    };

    // Historical first: dated activity must not precede existing activity.
    let overdue = post_sale_authorized_dated(
        &pool,
        &actor,
        true,
        false,
        sale("register-historical", "on_account"),
        DateInput {
            transaction_date: Some(today - chrono::Duration::days(30)),
            backdate_reason: Some("Register overdue fixture".into()),
        },
    )
    .await
    .expect("historical on-account sale");
    let paid = post_sale(&pool, &actor, true, sale("register-paid", "bank_transfer"))
        .await
        .expect("paid sale");
    let unpaid = post_sale(&pool, &actor, true, sale("register-unpaid", "on_account"))
        .await
        .expect("on-account sale");
    let partial = post_sale(&pool, &actor, true, sale("register-partial", "on_account"))
        .await
        .expect("partial sale");
    post_customer_receipt(
        &pool,
        &actor,
        MoneyRequest {
            commission_amount: None,
            idempotency_key: "register-receipt".into(),
            period_id: "register-period".into(),
            party_id: "register-customer".into(),
            memo: None,
            settlements: vec![tender("bank_transfer", "40.00")],
            allocations: Some(vec![AllocationInput {
                document_id: partial.id.clone(),
                amount: "40.00".into(),
            }]),
        },
    )
    .await
    .expect("partial receipt");
    let reversed = post_sale(&pool, &actor, true, sale("register-reversed", "on_account"))
        .await
        .expect("sale to reverse");
    reverse_document(
        &pool,
        &actor,
        &reversed.id,
        ReverseRequest {
            idempotency_key: "register-reverse".into(),
            period_id: "register-period".into(),
            memo: None,
        },
    )
    .await
    .expect("reverse sale");
    let returned = post_sale(
        &pool,
        &actor,
        true,
        sale("register-returned", "bank_transfer"),
    )
    .await
    .expect("sale to return");
    let sale_return = post_sale_return(
        &pool,
        &actor,
        SaleReturnRequest {
            idempotency_key: "register-return".into(),
            period_id: "register-period".into(),
            original_sale_id: returned.id.clone(),
            memo: None,
            devices: None,
            accessories: None,
            services: Some(vec![SaleReturnService {
                service_id: "register-service".into(),
                quantity: Some("1".into()),
            }]),
            settlements: vec![tender("bank_transfer", "100.00")],
        },
    )
    .await
    .expect("sale return");

    let page = list_document_register_page(&pool, "sale", false, None, None, None, false, 0, 50)
        .await
        .expect("sales register");
    assert_eq!(page.business_date, today);
    let expect = |id: &str, state: &str, outstanding: &str| {
        let row = register_row(&page, id);
        assert_eq!(row.payment_state, state, "{id}");
        assert_eq!(row.outstanding_amount.as_deref(), Some(outstanding), "{id}");
    };
    expect(&paid.id, "paid", "0.00");
    expect(&unpaid.id, "unpaid", "100.00");
    expect(&partial.id, "partially_paid", "60.00");
    expect(&overdue.id, "overdue", "100.00");
    expect(&reversed.id, "not_applicable", "0.00");
    expect(&returned.id, "paid", "0.00");
    assert_eq!(register_row(&page, &paid.id).due_on, None);
    assert_eq!(
        register_row(&page, &unpaid.id).due_on,
        Some(today + chrono::Duration::days(7))
    );
    assert_eq!(
        register_row(&page, &overdue.id).due_on,
        Some(today - chrono::Duration::days(23))
    );
    assert!(register_row(&page, &reversed.id).reversed);
    assert!(!register_row(&page, &unpaid.id).reversed);
    // The full document carries the same cancelled flag; its status stays posted.
    let reversed_view = crate::domain::ledger::load_document_pool(&pool, &reversed.id)
        .await
        .expect("reversed sale view");
    assert_eq!(reversed_view.status, "posted");
    assert!(reversed_view.reversed);
    assert!(
        !crate::domain::ledger::load_document_pool(&pool, &unpaid.id)
            .await
            .expect("unpaid sale view")
            .reversed
    );
    assert!(register_row(&page, &returned.id).has_returns);
    assert!(!register_row(&page, &paid.id).has_returns);

    let returns =
        list_document_register_page(&pool, "sale_return", false, None, None, None, false, 0, 50)
            .await
            .expect("returns register");
    let return_row = register_row(&returns, &sale_return.id);
    assert_eq!(return_row.payment_state, "not_applicable");
    assert_eq!(return_row.outstanding_amount, None);
    assert_eq!(return_row.due_on, None);
    let legacy = list_documents(&pool, Some("sale"))
        .await
        .expect("legacy list");
    assert_eq!(
        legacy
            .iter()
            .find(|row| row.id == partial.id)
            .unwrap()
            .payment_state,
        "partially_paid"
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
    let cookies = cookies_from(&login);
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
    let cashier_cookies = cookies_from(&cashier_login);
    let owner_body =
        json_body(get_authed(router.clone(), "/api/documents/page?scope=sale", &cookies).await)
            .await;
    let cashier_response = get_authed(
        router.clone(),
        "/api/documents/page?scope=sale",
        &cashier_cookies,
    )
    .await;
    assert_eq!(cashier_response.status(), StatusCode::OK);
    let cashier_body = json_body(cashier_response).await;
    assert_eq!(cashier_body["business_date"], owner_body["business_date"]);
    for key in [
        "id",
        "payment_state",
        "outstanding_amount",
        "due_on",
        "reversed",
        "has_returns",
    ] {
        let values = |body: &serde_json::Value| -> Vec<serde_json::Value> {
            body["rows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|row| row[key].clone())
                .collect()
        };
        assert_eq!(values(&owner_body), values(&cashier_body), "{key}");
    }
    let overdue_json = cashier_body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == overdue.id.as_str())
        .unwrap();
    assert_eq!(overdue_json["payment_state"], "overdue");
    assert_eq!(overdue_json["outstanding_amount"], "100.00");
    let activity = json_body(
        get_authed(
            router,
            "/api/parties/register-customer/activity",
            &cashier_cookies,
        )
        .await,
    )
    .await;
    let partial_activity = activity["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == partial.id.as_str())
        .unwrap();
    assert_eq!(partial_activity["payment_state"], "partially_paid");
    assert_eq!(partial_activity["outstanding_amount"], "60.00");
}

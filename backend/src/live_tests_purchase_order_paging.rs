use std::collections::HashSet;

use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::commerce::SettlementInput;
use crate::domain::money_registers::RegisterSort;
use crate::domain::purchase_orders::{
    PurchaseOrderCreate, PurchaseOrderLineWrite, PurchaseOrderPage, PurchaseOrderPageFilter,
    PurchaseOrderReceiptLineInput, PurchaseOrderReceiptRequest, PurchaseOrderRegisterStatus,
    PurchaseOrderSummary, PurchaseOrderTransition, PurchaseOrderView, cancel_purchase_order,
    confirm_purchase_order, create_purchase_order, list_purchase_order_page, list_purchase_orders,
    purchase_order_default_sort, receive_purchase_order,
};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

fn filter<'a>(
    status: Option<PurchaseOrderRegisterStatus>,
    supplier_id: Option<&'a str>,
    search: Option<&'a str>,
    sort: RegisterSort,
    offset: i64,
    limit: i64,
) -> PurchaseOrderPageFilter<'a> {
    PurchaseOrderPageFilter {
        status,
        supplier_id,
        search,
        sort,
        offset,
        limit,
        // No shop property filters: one empty query for the whole test run.
        custom: Box::leak(Box::default()),
    }
}

/// Last changed time and id, compared as times rather than text.
fn changed(row: &PurchaseOrderSummary) -> (chrono::DateTime<chrono::FixedOffset>, String) {
    (
        chrono::DateTime::parse_from_rfc3339(&row.updated_at).expect("updated_at"),
        row.id.clone(),
    )
}

fn sort(key: &'static str, ascending: bool) -> RegisterSort {
    RegisterSort { key, ascending }
}

async fn page(pool: &sqlx::PgPool, filter: PurchaseOrderPageFilter<'_>) -> PurchaseOrderPage {
    list_purchase_order_page(pool, &filter)
        .await
        .expect("purchase order page")
}

async fn receive(
    pool: &sqlx::PgPool,
    actor: &str,
    order: &PurchaseOrderView,
    key: &str,
    quantity: &str,
    amount: &str,
) {
    receive_purchase_order(
        pool,
        actor,
        &order.id,
        PurchaseOrderReceiptRequest {
            idempotency_key: key.into(),
            expected_version: order.version,
            period_id: "po-page-period".into(),
            memo: None,
            lines: vec![PurchaseOrderReceiptLineInput {
                order_line_id: order.lines[0].id.clone(),
                quantity: quantity.into(),
                devices: None,
                supplier_lot_code: None,
                expiry_date: None,
            }],
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: amount.into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .expect("receive purchase order");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_order_pages_filter_search_sort_and_count_on_the_server() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'owner'")
        .fetch_one(&pool)
        .await
        .expect("fixture actor");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (
            id, name, starts_on, ends_on, status, created_by_user_id
         ) VALUES ('po-page-period', 'Order paging', '1900-01-01', '2200-12-31', 'open',
                   (SELECT id FROM users WHERE username = 'owner'));
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active) VALUES
            ('po-page-alpha', 'Alpha Traders', FALSE, TRUE, TRUE),
            ('po-page-beta', 'Beta Wholesale', FALSE, TRUE, TRUE);
         INSERT INTO products (id, name, is_active) VALUES ('po-page-product', 'Cable', TRUE);
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default,
             required_identifier_kind, is_active
         ) VALUES ('po-page-quantity', 'po-page-product', 'PO-PAGE-1', 'Cable',
                   'quantity', 'new', NULL, TRUE);",
    )
    .execute(&pool)
    .await
    .expect("paging fixture");

    // 60 orders: odd ones from Alpha, even ones from Beta; order n totals
    // 2 × n. 1–40 are confirmed (3 partly and 4 fully received), 41–55 are
    // drafts and 56–60 are cancelled.
    let mut orders = Vec::new();
    for n in 1..=60 {
        let draft = create_purchase_order(
            &pool,
            &actor,
            PurchaseOrderCreate {
                idempotency_key: format!("po-page-{n}"),
                supplier_id: if n % 2 == 1 {
                    "po-page-alpha".into()
                } else {
                    "po-page-beta".into()
                },
                supplier_reference: (n == 7).then(|| "INV-SEVEN".into()),
                memo: None,
                lines: vec![PurchaseOrderLineWrite {
                    id: None,
                    variant_id: "po-page-quantity".into(),
                    quantity: "2".into(),
                    unit_cost: format!("{n}.00"),
                    pack_version_id: None,
                }],
            },
        )
        .await
        .expect("create order");
        let transition = PurchaseOrderTransition {
            expected_version: draft.version,
        };
        let order = if n <= 40 {
            confirm_purchase_order(&pool, &actor, &draft.id, transition)
                .await
                .expect("confirm order")
        } else if n > 55 {
            cancel_purchase_order(&pool, &actor, &draft.id, transition)
                .await
                .expect("cancel order")
        } else {
            draft
        };
        orders.push(order);
    }
    receive(&pool, &actor, &orders[2], "po-page-receive-3", "1", "3.00").await;
    receive(&pool, &actor, &orders[3], "po-page-receive-4", "2", "8.00").await;

    // Last changed first, walked in pages of 25: every order once, in order.
    let newest = purchase_order_default_sort();
    let mut seen = HashSet::new();
    let mut previous = None;
    for (offset, expected_rows, expected_more) in [(0, 25, true), (25, 25, true), (50, 10, false)] {
        let current = page(&pool, filter(None, None, None, newest, offset, 25)).await;
        assert_eq!(current.total, 60);
        assert_eq!(current.rows.len(), expected_rows);
        assert_eq!(current.has_more, expected_more);
        for row in &current.rows {
            assert!(seen.insert(row.id.clone()), "{} repeated", row.order_number);
            let key = changed(row);
            if let Some(previous) = &previous {
                assert!(*previous >= key, "pages are not last changed first");
            }
            previous = Some(key);
        }
    }
    assert_eq!(seen.len(), 60);
    let beyond = page(&pool, filter(None, None, None, newest, 60, 25)).await;
    assert!(beyond.rows.is_empty());
    assert!(!beyond.has_more);
    assert_eq!(beyond.total, 0);

    // Status views.
    for (status, total) in [
        (PurchaseOrderRegisterStatus::Draft, 15),
        (PurchaseOrderRegisterStatus::Confirmed, 40),
        (PurchaseOrderRegisterStatus::Partial, 1),
        (PurchaseOrderRegisterStatus::Received, 1),
        (PurchaseOrderRegisterStatus::Cancelled, 5),
    ] {
        let current = page(&pool, filter(Some(status), None, None, newest, 0, 100)).await;
        assert_eq!(current.total, total, "{status:?}");
        assert_eq!(current.rows.len() as i64, total);
        for row in &current.rows {
            match status {
                PurchaseOrderRegisterStatus::Draft => assert_eq!(row.status, "draft"),
                PurchaseOrderRegisterStatus::Confirmed => assert_eq!(row.status, "confirmed"),
                PurchaseOrderRegisterStatus::Cancelled => assert_eq!(row.status, "cancelled"),
                PurchaseOrderRegisterStatus::Partial => {
                    assert_eq!(row.id, orders[2].id);
                    assert_eq!(row.receipt_status, "partially_received");
                }
                PurchaseOrderRegisterStatus::Received => {
                    assert_eq!(row.id, orders[3].id);
                    assert_eq!(row.receipt_status, "fully_received");
                }
            }
        }
    }

    // Supplier filter, search and both together with a status.
    let alpha = page(
        &pool,
        filter(None, Some("po-page-alpha"), None, newest, 0, 10),
    )
    .await;
    assert_eq!(alpha.total, 30);
    assert!(alpha.has_more);
    assert!(
        alpha
            .rows
            .iter()
            .all(|row| row.supplier_name == "Alpha Traders")
    );
    let reference = page(
        &pool,
        filter(None, None, Some(" inv-seven "), newest, 0, 50),
    )
    .await;
    assert_eq!(reference.total, 1);
    assert_eq!(reference.rows[0].id, orders[6].id);
    assert_eq!(reference.rows[0].supplier_reference, "INV-SEVEN");
    let number = page(
        &pool,
        filter(None, None, Some(&orders[9].order_number), newest, 0, 50),
    )
    .await;
    assert_eq!(number.total, 1);
    assert_eq!(number.rows[0].id, orders[9].id);
    let every_word = page(&pool, filter(None, None, Some("ord ALPHA"), newest, 0, 50)).await;
    assert_eq!(every_word.total, 30);
    let no_match = page(
        &pool,
        filter(None, None, Some("beta inv-seven"), newest, 0, 50),
    )
    .await;
    assert_eq!(no_match.total, 0);
    assert!(no_match.rows.is_empty());
    let open_beta = page(
        &pool,
        filter(
            Some(PurchaseOrderRegisterStatus::Confirmed),
            Some("po-page-beta"),
            None,
            sort("total", true),
            0,
            5,
        ),
    )
    .await;
    assert_eq!(open_beta.total, 20);
    assert!(open_beta.has_more);
    assert_eq!(
        open_beta
            .rows
            .iter()
            .map(|row| row.total.as_str())
            .collect::<Vec<_>>(),
        ["4.00", "8.00", "12.00", "16.00", "20.00"]
    );

    // Sorts.
    let highest = page(&pool, filter(None, None, None, sort("total", false), 0, 2)).await;
    assert_eq!(highest.rows[0].total, "120.00");
    assert_eq!(highest.rows[1].total, "118.00");
    let first_number = page(&pool, filter(None, None, None, sort("number", true), 0, 1)).await;
    assert_eq!(first_number.rows[0].id, orders[0].id);
    let last_number = page(&pool, filter(None, None, None, sort("number", false), 0, 1)).await;
    assert_eq!(last_number.rows[0].id, orders[59].id);
    let by_supplier = page(
        &pool,
        filter(None, None, None, sort("supplier", false), 0, 30),
    )
    .await;
    assert!(
        by_supplier
            .rows
            .iter()
            .all(|row| row.supplier_name == "Beta Wholesale")
    );
    let oldest = page(
        &pool,
        filter(None, None, None, sort("updated", true), 0, 60),
    )
    .await;
    let mut ascending = oldest.rows.iter().map(changed).collect::<Vec<_>>();
    let listed = ascending.clone();
    ascending.sort();
    assert_eq!(listed, ascending);

    // Paging and sort rules.
    for bad in [
        filter(None, None, None, newest, 0, 0),
        filter(None, None, None, newest, 0, 101),
        filter(None, None, None, newest, -1, 50),
        filter(None, None, None, newest, 100_001, 50),
        filter(None, None, None, sort("date", false), 0, 50),
    ] {
        let error = list_purchase_order_page(&pool, &bad).await.unwrap_err();
        assert_eq!(error.code, "validation_failed");
    }
    let long_search = "x".repeat(121);
    let error = list_purchase_order_page(
        &pool,
        &filter(None, None, Some(&long_search), newest, 0, 50),
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "validation_failed");

    // The whole legacy list is unchanged.
    assert_eq!(
        list_purchase_orders(&pool)
            .await
            .expect("legacy list")
            .len(),
        60
    );

    // Over HTTP: books roles only, and bad values are 400.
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
        "/api/purchase-orders/page?status=draft&supplier_id=po-page-alpha&sort=total_desc&limit=3",
        &cookies,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = json_body(response).await;
    assert_eq!(body["total"], 8);
    assert_eq!(body["has_more"], true);
    assert_eq!(body["rows"].as_array().unwrap().len(), 3);
    assert_eq!(body["rows"][0]["total"], "110.00");
    assert_eq!(body["rows"][0]["status"], "draft");
    let response = get_authed(
        router.clone(),
        "/api/purchase-orders/page?search=inv-seven&status=&supplier_id=&sort=",
        &cookies,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let body = json_body(response).await;
    assert_eq!(body["total"], 1);
    assert_eq!(body["has_more"], false);
    assert_eq!(body["rows"][0]["receipt_status"], "not_received");
    for path in [
        "/api/purchase-orders/page?limit=0",
        "/api/purchase-orders/page?limit=101",
        "/api/purchase-orders/page?offset=-1",
        "/api/purchase-orders/page?sort=date_desc",
        "/api/purchase-orders/page?sort=total",
        "/api/purchase-orders/page?status=open",
    ] {
        let response = get_authed(router.clone(), path, &cookies).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{path}");
    }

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
    let cashier = get_authed(
        router,
        "/api/purchase-orders/page",
        &cookies_from(&cashier_login),
    )
    .await;
    assert_eq!(cashier.status(), StatusCode::FORBIDDEN);
}

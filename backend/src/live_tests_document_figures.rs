//! Lane BE-A live tests: register totals and tab counts, invoice and quote
//! figures, dashboard reports and the new invoice dialog's sources.
use axum::Router;
use axum::http::{Method, StatusCode, header};
use chrono::{Datelike, NaiveDate};
use http_body_util::BodyExt;

use crate::auth::extract::Role;
use crate::bootstrap_owner;
use crate::domain::commerce::{AllocationInput, SettlementInput};
use crate::domain::document_activity::invoice_activity;
use crate::domain::ledger::sales_summary;
use crate::domain::payments::{MoneyRequest, post_customer_receipt};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleRequest, post_sale, post_sale_authorized_dated};
use crate::domain::sales_figures::{invoice_sources, sales_kpis};
use crate::domain::transaction_date::DateInput;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_request, send,
};

const PERIOD: &str = "figures-period";
const CUSTOMER: &str = "figures-customer";
const SERVICE: &str = "figures-service";

async fn fixture(pool: &sqlx::PgPool) -> String {
    bootstrap_owner(pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('figures-period','Figures','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('figures-customer','Sample Customer',TRUE,FALSE,TRUE);
         UPDATE parties SET customer_payment_terms_days=7 WHERE id='figures-customer';
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('figures-service','Sample service',TRUE,100.00);",
    )
    .execute(pool)
    .await
    .expect("figures fixture");
    sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(pool)
        .await
        .unwrap()
}

fn sale(key: &str, method: &str) -> SaleRequest {
    serde_json::from_value(serde_json::json!({
        "idempotency_key": key, "period_id": PERIOD, "party_id": CUSTOMER,
        "lines": [{"kind": "service", "service_id": SERVICE, "quantity": "1", "unit_price": "100.00"}],
        "settlements": [{"method": method, "amount": "100.00"}],
    }))
    .expect("sale request")
}

async fn receipt(pool: &sqlx::PgPool, actor: &str, key: &str, document_id: &str, amount: &str) {
    post_customer_receipt(
        pool,
        actor,
        MoneyRequest {
            commission_amount: None,
            idempotency_key: key.into(),
            period_id: PERIOD.into(),
            party_id: CUSTOMER.into(),
            memo: None,
            settlements: vec![SettlementInput {
                method: "bank_transfer".into(),
                amount: amount.into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
            allocations: Some(vec![AllocationInput {
                document_id: document_id.into(),
                amount: amount.into(),
            }]),
        },
    )
    .await
    .expect("customer receipt");
}

async fn login(router: &Router) -> SessionCookies {
    let response = send(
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
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn create_cashier(router: &Router, owner: &SessionCookies) -> SessionCookies {
    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({"username": "till", "password": "cashier-pass-1", "role": "cashier"}),
            Some(owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let response = send(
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
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn create_draft(router: &Router, cookies: &SessionCookies, key: &str) {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/invoice-drafts",
            serde_json::json!({"idempotency_key": key, "content": {"party_id": CUSTOMER, "lines": []}}),
            Some(cookies),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED, "draft {key}");
}

async fn get_json(router: &Router, path: &str, cookies: &SessionCookies) -> serde_json::Value {
    let response = get_authed(router.clone(), path, cookies).await;
    let status = response.status();
    if path.starts_with("/api/documents/page/totals")
        || path.starts_with("/api/documents/register-counts")
        || path.starts_with("/api/documents/sales-kpis")
        || path.starts_with("/api/sales-work/quote-kpis")
        || path.starts_with("/api/sales-work/stage-counts")
        || path.contains("/invoice-sources")
    {
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store",
            "{path}"
        );
    }
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    assert_eq!(status, StatusCode::OK, "{path}: {text}");
    serde_json::from_str(&text).unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn invoice_figures_agree_with_the_register_and_reports() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let actor = fixture(&pool).await;
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&pool)
            .await
            .unwrap();
    post_sale_authorized_dated(
        &pool,
        &actor,
        true,
        false,
        sale("figures-overdue", "on_account"),
        DateInput {
            transaction_date: Some(today - chrono::Duration::days(30)),
            backdate_reason: Some("Figures overdue fixture".into()),
        },
    )
    .await
    .expect("overdue sale");
    post_sale(&pool, &actor, true, sale("figures-paid", "bank_transfer"))
        .await
        .expect("paid sale");
    post_sale(&pool, &actor, true, sale("figures-unpaid", "on_account"))
        .await
        .expect("unpaid sale");
    let partial = post_sale(&pool, &actor, true, sale("figures-partial", "on_account"))
        .await
        .expect("partial sale");
    receipt(&pool, &actor, "figures-receipt", &partial.id, "40.00").await;
    let reversed = post_sale(&pool, &actor, true, sale("figures-reversed", "on_account"))
        .await
        .expect("sale to reverse");
    reverse_document(
        &pool,
        &actor,
        &reversed.id,
        ReverseRequest {
            idempotency_key: "figures-reverse".into(),
            period_id: PERIOD.into(),
            memo: None,
        },
    )
    .await
    .expect("reverse sale");

    // Cards: owed is open plus overdue of the register summary; the last
    // weekly point (today) equals the figure itself.
    let summary = sales_summary(&pool, None, None).await.unwrap();
    let kpis = sales_kpis(&pool).await.unwrap();
    assert_eq!(kpis.business_date, today);
    assert_eq!(kpis.owed.count, summary.open.count + summary.overdue.count);
    assert_eq!((kpis.owed.count, kpis.owed.amount.as_str()), (3, "260.00"));
    assert_eq!(
        (kpis.overdue.count, kpis.overdue.amount.as_str()),
        (1, "100.00")
    );
    assert_eq!(
        (kpis.due_next_30.count, kpis.due_next_30.amount.as_str()),
        (2, "160.00")
    );
    for figure in [&kpis.owed, &kpis.overdue, &kpis.due_next_30] {
        assert_eq!(figure.series.len(), 8);
        let last = figure.series.last().unwrap();
        assert_eq!(last.period_end, today);
        assert_eq!((last.count, &last.amount), (figure.count, &figure.amount));
    }
    // Collected: the bank sale and the receipt, never on-account amounts
    // nor the reversed sale.
    assert_eq!(kpis.collected_month.amount, "140.00");
    assert_eq!(kpis.collected_month.series.len(), 8);
    assert_eq!(kpis.collected_month.series[7].amount, "140.00");

    let owner = login(&router).await;
    let over_http = get_json(&router, "/api/documents/sales-kpis", &owner).await;
    assert_eq!(over_http["owed"]["amount"], "260.00");

    // Totals cover every matching row; the reversed sale is listed and
    // counted but adds nothing.
    let page = get_json(&router, "/api/documents/page?scope=sale&limit=100", &owner).await;
    let totals = get_json(&router, "/api/documents/page/totals?scope=sale", &owner).await;
    assert_eq!(totals["count"], page["rows"].as_array().unwrap().len());
    assert_eq!(totals["count"], 5);
    assert_eq!(totals["total"], "400.00");
    assert_eq!(totals["balance"], "260.00");
    let open_totals = get_json(
        &router,
        "/api/documents/page/totals?scope=sale&payment_state=open",
        &owner,
    )
    .await;
    assert_eq!(
        (
            open_totals["count"].as_i64(),
            open_totals["balance"].as_str()
        ),
        (Some(2), Some("160.00"))
    );
    // Each tab's count is the length of its list.
    let counts = get_json(&router, "/api/documents/register-counts", &owner).await;
    assert_eq!(counts["drafts"], 0);
    for (tab, query) in [
        ("all", ""),
        ("sent", "&payment_state=open"),
        ("overdue", "&payment_state=overdue"),
        ("paid", "&payment_state=paid"),
        ("upcoming", "&payment_state=due_soon"),
    ] {
        let listed = get_json(
            &router,
            &format!("/api/documents/page?scope=sale&limit=100{query}"),
            &owner,
        )
        .await;
        assert_eq!(
            counts[tab],
            listed["rows"].as_array().unwrap().len(),
            "{tab}: {counts}"
        );
    }
    assert_eq!(
        (
            counts["sent"].as_i64(),
            counts["overdue"].as_i64(),
            counts["paid"].as_i64(),
            counts["upcoming"].as_i64()
        ),
        (Some(2), Some(1), Some(1), Some(2))
    );
    // Drafts: each person's count is the length of their own draft list.
    let cashier = create_cashier(&router, &owner).await;
    create_draft(&router, &owner, "figures-draft-owner").await;
    create_draft(&router, &cashier, "figures-draft-till").await;
    for (who, cookies, expected) in [("owner", &owner, 2), ("cashier", &cashier, 1)] {
        let counts = get_json(&router, "/api/documents/register-counts", cookies).await;
        let drafts = get_json(&router, "/api/invoice-drafts/page?limit=100", cookies).await;
        assert_eq!(counts["drafts"], expected, "{who}");
        assert_eq!(
            counts["drafts"],
            drafts["items"].as_array().unwrap().len(),
            "{who}"
        );
    }
    // Quote figures are reachable (not shadowed by `/api/sales-work/{id}`).
    let quote_kpis = get_json(&router, "/api/sales-work/quote-kpis?days=30", &owner).await;
    assert_eq!(quote_kpis["open"]["count"], 0);
    assert!(quote_kpis["approval_rate"].is_null());
    let stages = get_json(&router, "/api/sales-work/stage-counts?kind=quote", &owner).await;
    assert_eq!(stages["all"], 0);
    // Rows carry who made them.
    assert!(
        page["rows"][0]["made_by_name"].is_string(),
        "{}",
        page["rows"][0]
    );

    // Dashboard reports agree with the cards.
    let mix = get_json(&router, "/api/reports/operational/payment_mix", &owner).await;
    let mix_rows = mix["rows"].as_array().unwrap();
    assert_eq!(mix_rows.len(), 1, "{mix}");
    assert_eq!(mix_rows[0]["method"], "bank_transfer");
    assert_eq!(mix_rows[0]["amount"], "140.00");
    assert_eq!(mix_rows[0]["share"], "100.0");
    let monthly = get_json(
        &router,
        "/api/reports/operational/sales_vs_collected_monthly",
        &owner,
    )
    .await;
    let months = monthly["rows"].as_array().unwrap();
    assert_eq!(months.len(), 12);
    let last = months.last().unwrap();
    assert_eq!(
        last["month"],
        format!("{:04}-{:02}", today.year(), today.month())
    );
    assert_eq!(last["collected"], kpis.collected_month.amount);
    let daily = get_json(
        &router,
        "/api/reports/operational/daily_sales_series",
        &owner,
    )
    .await;
    let days = daily["rows"].as_array().unwrap();
    assert_eq!(days.len(), 14);
    assert_eq!(days[13]["date"], today.to_string());
    assert_eq!(days[13]["sales"], "300.00");
    assert_eq!(days[13]["sales_count"], 3);

    // Unpaid counter sales the new invoice dialog offers.
    let sources = invoice_sources(&pool, CUSTOMER).await.unwrap();
    assert!(sources.approved_quotes.is_empty());
    assert_eq!(
        (
            sources.unpaid_counter_sales.count,
            sources.unpaid_counter_sales.total.as_str()
        ),
        (3, "260.00")
    );
    let over_http = get_json(
        &router,
        &format!("/api/parties/{CUSTOMER}/invoice-sources"),
        &owner,
    )
    .await;
    assert_eq!(over_http["unpaid_counter_sales"]["count"], 3);
    assert!(invoice_sources(&pool, "missing-customer").await.is_err());

    // Every figure route needs a session.
    for path in [
        "/api/documents/sales-kpis",
        "/api/documents/page/totals?scope=sale",
        "/api/documents/register-counts",
        "/api/sales-work/quote-kpis",
        "/api/sales-work/stage-counts?kind=quote",
        "/api/parties/figures-customer/invoice-sources",
    ] {
        let response = send(
            router.clone(),
            json_request(Method::GET, path, serde_json::Value::Null, None, false),
        )
        .await;
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn quote_figures_follow_sending_and_approval() {
    use crate::domain::sales_work::quote_approval::tests::{fixture, issued};
    use crate::domain::sales_work::quote_approval::{
        QuoteBusinessScope, StaffQuoteApprove, approve_staff_quote,
    };
    use crate::domain::sales_work::{
        SalesWorkFulfillmentLine, SalesWorkFulfillmentRequest, fulfill_sales_work, get_sales_work,
        list_sales_work_page, quote_kpis, sales_work_stage_counts,
    };
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "legacy-public",
        pool: &pool,
    };
    let revision = issued(&scope, &actor, "figures").await;

    let counts = sales_work_stage_counts(&pool, None, Some("quote"))
        .await
        .unwrap();
    assert_eq!((counts.all, counts.sent, counts.approved), (1, 1, 0));
    let kpis = quote_kpis(&pool, 90).await.unwrap();
    assert_eq!(kpis.open.count, 1);
    assert_eq!(kpis.approved.count, 0);
    assert_eq!(kpis.approval_rate, None);
    let page = list_sales_work_page(&pool, None, Some("quote"), None, None, 50)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 1);
    let row = &page.items[0];
    assert_eq!(row.revision_number, Some(1));
    assert!(row.sent_at.is_some());
    assert!(row.owner_name.is_some());

    approve_staff_quote(
        &scope,
        &actor,
        &revision.quote_id,
        StaffQuoteApprove {
            idempotency_key: "figures-accept".into(),
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "Customer approved by phone".into(),
        },
    )
    .await
    .unwrap();
    let counts = sales_work_stage_counts(&pool, None, Some("quote"))
        .await
        .unwrap();
    assert_eq!((counts.all, counts.sent, counts.approved), (1, 0, 1));
    let kpis = quote_kpis(&pool, 90).await.unwrap();
    assert_eq!(kpis.open.count, 0);
    assert_eq!(kpis.approved.count, 1);
    assert_eq!(kpis.approved.series.len(), 8);
    assert_eq!(kpis.approved.series[7].count, 1);
    assert_eq!(kpis.approved.series[7].amount, kpis.approved.total);
    assert_eq!(kpis.approval_rate.as_deref(), Some("100.0"));
    assert!(kpis.median_hours_to_approve.is_some());
    assert!(quote_kpis(&pool, 0).await.is_err());

    let sources = invoice_sources(&pool, "quote-customer").await.unwrap();
    assert_eq!(sources.approved_quotes.len(), 1);
    assert_eq!(sources.approved_quotes[0].work_item_id, revision.quote_id);
    assert_eq!(sources.approved_quotes[0].revision_number, 1);
    assert_eq!(sources.approved_quotes[0].total, kpis.approved.total);

    let accepted = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    assert_eq!(kpis.approved.total, accepted.total);
    let sale = fulfill_sales_work(
        &pool,
        &actor,
        &revision.quote_id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "figures-fulfill".into(),
            expected_version: accepted.version,
            period_id: "quote-period".into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: accepted.lines[0].id.clone(),
                quantity: "1".into(),
            }],
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: accepted.total.clone(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .unwrap();
    // A fully invoiced quote is no longer offered, and the invoice made from
    // it is not an unpaid counter sale.
    let sources = invoice_sources(&pool, "quote-customer").await.unwrap();
    assert!(sources.approved_quotes.is_empty());
    assert_eq!(sources.unpaid_counter_sales.count, 0);
    let events = invoice_activity(&pool, &sale.document.id, Role::Owner)
        .await
        .unwrap();
    assert_eq!(events[0].kind, "posted");
    assert_eq!(
        events[0].work_item_id.as_deref(),
        Some(revision.quote_id.as_str())
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn quote_views_versions_and_staff_expiry() {
    use crate::domain::document_activity::quote_activity;
    use crate::domain::sales_work::quote_approval::tests::{fixture, issued};
    use crate::domain::sales_work::quote_approval::{
        QuoteBusinessScope, QuoteGrantRequest, QuoteGrantScope, QuoteIssueRequest,
        QuoteRevisionMutation, StaffQuoteApprove, approve_staff_quote, issue_quote_revision,
        list_quote_revisions, prepare_quote_grant_tx, revise_quote,
    };
    use crate::domain::sales_work::{
        get_sales_work, list_sales_work_page, sales_work_stage_counts,
    };
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "legacy-public",
        pool: &pool,
    };
    let revision = issued(&scope, &actor, "views").await;
    let mut tx = pool.begin().await.unwrap();
    let link = prepare_quote_grant_tx(
        &mut tx,
        &scope,
        &actor,
        &revision.quote_id,
        &QuoteGrantRequest {
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            recipient_email: "customer@example.com".into(),
            scope: QuoteGrantScope::Approve,
            expires_at: chrono::Utc::now() + chrono::Duration::minutes(30),
        },
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let token = link.secret.delivery_secret().to_owned();
    let public = |suffix: &str| {
        Request::builder()
            .uri(format!(
                "/api/public/businesses/legacy-public/quotes/{}{suffix}",
                revision.quote_id
            ))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap()
    };
    // Two openings count; the logo request does not.
    for _ in 0..2 {
        let response = router.clone().oneshot(public("")).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }
    let _ = router.clone().oneshot(public("/logo")).await.unwrap();
    // A view counter that cannot be written never costs the customer the page.
    sqlx::query("ALTER TABLE quote_grant_views RENAME TO quote_grant_views_away")
        .execute(&pool)
        .await
        .unwrap();
    let response = router.clone().oneshot(public("")).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    sqlx::query("ALTER TABLE quote_grant_views_away RENAME TO quote_grant_views")
        .execute(&pool)
        .await
        .unwrap();
    let versions = list_quote_revisions(&pool, &revision.quote_id)
        .await
        .unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].revision_number, 1);
    assert_eq!(versions[0].view_count, 2);
    assert_eq!(versions[0].state, "pending");
    assert_eq!(versions[0].line_count, 1);
    let page = list_sales_work_page(&pool, None, Some("quote"), None, None, 50)
        .await
        .unwrap();
    assert_eq!(page.items[0].view_count, Some(2));
    let events = quote_activity(&pool, &revision.quote_id, Role::Owner)
        .await
        .unwrap();
    let viewed: Vec<_> = events.iter().filter(|e| e.kind == "quote_viewed").collect();
    assert_eq!(viewed.len(), 1, "{events:?}");
    assert!(
        viewed[0]
            .detail
            .as_deref()
            .unwrap()
            .contains("Opened 2 times")
    );
    assert!(events.windows(2).all(|pair| pair[0].at <= pair[1].at));

    // Staff mark it expired: once, and again as a no-op.
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "quote_owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let owner = cookies_from(&response);
    let path = format!("/api/sales-work/{}/mark-expired", revision.quote_id);
    let before = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    let mark = |body: serde_json::Value| {
        let router = router.clone();
        let path = path.clone();
        let owner = &owner;
        async move {
            send(
                router,
                json_request(Method::POST, &path, body, Some(owner), true),
            )
            .await
            .status()
        }
    };
    // The version and revision the person saw are required and checked.
    assert!(mark(serde_json::json!({})).await.is_client_error());
    assert_eq!(
        mark(serde_json::json!({
            "expected_version": before.version - 1,
            "revision_id": revision.revision_id,
        }))
        .await,
        StatusCode::CONFLICT
    );
    assert_eq!(
        mark(serde_json::json!({
            "expected_version": before.version,
            "revision_id": "another-revision",
        }))
        .await,
        StatusCode::CONFLICT
    );
    let body = serde_json::json!({
        "expected_version": before.version,
        "revision_id": revision.revision_id,
    });
    assert_eq!(mark(body.clone()).await, StatusCode::OK);
    let marked = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    // A retry of the same request is a no-op.
    assert_eq!(mark(body).await, StatusCode::OK);
    assert_eq!(
        get_sales_work(&pool, &revision.quote_id)
            .await
            .unwrap()
            .version,
        marked.version
    );
    // The customer link has ended, staff can no longer approve or share it.
    let response = router.clone().oneshot(public("")).await.unwrap();
    assert_ne!(response.status(), StatusCode::OK);
    assert!(
        approve_staff_quote(
            &scope,
            &actor,
            &revision.quote_id,
            StaffQuoteApprove {
                idempotency_key: "expired-accept".into(),
                expected_version: marked.version,
                revision_id: revision.revision_id.clone(),
                snapshot_hash: revision.snapshot_hash.clone(),
                reason: "Customer approved by phone".into(),
            },
        )
        .await
        .is_err()
    );
    let mut tx = pool.begin().await.unwrap();
    assert!(
        prepare_quote_grant_tx(
            &mut tx,
            &scope,
            &actor,
            &revision.quote_id,
            &QuoteGrantRequest {
                expected_version: marked.version,
                revision_id: revision.revision_id.clone(),
                snapshot_hash: revision.snapshot_hash.clone(),
                recipient_email: "customer@example.com".into(),
                scope: QuoteGrantScope::View,
                expires_at: chrono::Utc::now() + chrono::Duration::minutes(30),
            },
        )
        .await
        .is_err()
    );
    tx.rollback().await.unwrap();
    let counts = sales_work_stage_counts(&pool, None, Some("quote"))
        .await
        .unwrap();
    assert_eq!((counts.sent, counts.expired), (0, 1));
    let versions = list_quote_revisions(&pool, &revision.quote_id)
        .await
        .unwrap();
    assert_eq!(versions[0].state, "expired");
    assert_eq!(versions[0].view_count, 2, "views never go down");
    let events = quote_activity(&pool, &revision.quote_id, Role::Owner)
        .await
        .unwrap();
    assert!(events.iter().any(|e| e.kind == "expired"), "{events:?}");

    // A new version is not expired.
    revise_quote(
        &scope,
        &actor,
        &revision.quote_id,
        QuoteRevisionMutation {
            idempotency_key: "expired-revise".into(),
            expected_version: marked.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "New prices".into(),
        },
    )
    .await
    .unwrap();
    let draft = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    issue_quote_revision(
        &scope,
        &actor,
        &revision.quote_id,
        QuoteIssueRequest {
            idempotency_key: "expired-reissue".into(),
            expected_version: draft.version,
            revalidation_token: draft.revalidation_token,
            price_action: "keep".into(),
            expires_at: Some(chrono::Utc::now() + chrono::Duration::hours(1)),
            terms: None,
            customer_reference: None,
        },
    )
    .await
    .unwrap();
    let counts = sales_work_stage_counts(&pool, None, Some("quote"))
        .await
        .unwrap();
    assert_eq!((counts.sent, counts.expired), (1, 0));
    let versions = list_quote_revisions(&pool, &revision.quote_id)
        .await
        .unwrap();
    assert_eq!(
        versions
            .iter()
            .map(|v| v.revision_number)
            .collect::<Vec<_>>(),
        [2, 1]
    );
    assert_eq!(versions[0].state, "pending");
}

async fn call_json(
    router: &Router,
    method: Method,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

/// Keeps the HTML it is asked to print; the bytes are a synthetic fixture.
#[derive(Default)]
struct HtmlRenderer(std::sync::Mutex<Vec<String>>);
impl crate::document_delivery::render::PdfRenderer for HtmlRenderer {
    fn render(&self, html: &str) -> crate::document_delivery::contract::DeliveryResult<Vec<u8>> {
        self.0.lock().unwrap().push(html.to_owned());
        Ok(b"%PDF-1.4\nsynthetic look fixture only\n%%EOF\n".to_vec())
    }
}

#[derive(Default)]
struct SentMail(std::sync::Mutex<usize>);
impl crate::document_delivery::transport::DocumentTransport for SentMail {
    fn send<'a>(
        &'a self,
        message: &'a crate::document_delivery::transport::DocumentMessage,
    ) -> std::pin::Pin<
        Box<
            dyn std::future::Future<
                    Output = crate::document_delivery::contract::DeliveryResult<
                        crate::document_delivery::transport::TransportOutcome,
                    >,
                > + Send
                + 'a,
        >,
    > {
        Box::pin(async move {
            *self.0.lock().unwrap() += 1;
            Ok(
                crate::document_delivery::transport::TransportOutcome::Accepted {
                    provider_message_id: format!("fixture-{}", message.dedupe_key),
                },
            )
        })
    }
}

fn look(layout: &str, accent: &str) -> serde_json::Value {
    serde_json::json!({
        "layout": layout, "accent": accent, "spacing": "tight", "show_logo": true,
        "show_line_details": true, "show_discount": false, "show_terms": true,
    })
}

/// Posts an on-account invoice from a new draft and returns the document.
async fn invoice_from_draft(
    router: &Router,
    owner: &SessionCookies,
    key: &str,
    content: serde_json::Value,
) -> serde_json::Value {
    let (status, draft) = call_json(
        router,
        Method::POST,
        "/api/invoice-drafts",
        serde_json::json!({"idempotency_key": format!("{key}-draft"), "content": content}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{draft}");
    let mut body = serde_json::to_value(sale(&format!("{key}-sale"), "on_account")).unwrap();
    body["draft_id"] = draft["id"].clone();
    body["draft_version"] = draft["version"].clone();
    let (status, document) = call_json(router, Method::POST, "/api/sales", body, owner).await;
    assert_eq!(status, StatusCode::CREATED, "{document}");
    document
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn document_title_and_look_freeze_at_issue() {
    use crate::domain::sales_work::quote_approval::{
        QuoteBusinessScope, QuoteIssueRequest, StaffQuoteApprove, approve_staff_quote,
        issue_quote_revision,
    };
    use crate::domain::sales_work::{
        SalesWorkCreate, SalesWorkFulfillmentLine, SalesWorkFulfillmentRequest, SalesWorkLineWrite,
        create_sales_work, fulfill_sales_work,
    };
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let state = crate::AppState::for_tests(crate::DatabaseState::Configured(pool.clone()));
    let renderer = std::sync::Arc::new(HtmlRenderer::default());
    let router = crate::http::router_with_document_dependencies(
        state.clone(),
        crate::http::document_delivery::DocumentDeliveryDependencies {
            snapshot_source: std::sync::Arc::new(
                crate::document_delivery::snapshot_adapter::LedgerSnapshotSource,
            ),
            renderer: Some(renderer.clone()),
            delivery_enabled: true,
        },
    );
    crate::test_support::wait_until_ready(&router).await;
    let actor = fixture(&pool).await;
    let owner = login(&router).await;
    let settings = get_json(&router, "/api/settings", &owner).await;
    assert!(settings["appearance_default"].is_null());

    // No look anywhere: the invoice renders as before, with no new fields.
    let plain = invoice_from_draft(
        &router,
        &owner,
        "look-plain",
        serde_json::json!({"party_id": CUSTOMER, "lines": []}),
    )
    .await;
    assert!(plain["render_document"].get("appearance").is_none());
    assert!(plain["render_document"].get("title").is_none());

    // An invalid look or title is refused on the draft.
    for content in [
        serde_json::json!({"lines": [], "appearance": look("split", "#ff0000")}),
        serde_json::json!({"lines": [], "appearance": look("poster", "#2a6fdb")}),
        serde_json::json!({"lines": [], "title": " padded "}),
        serde_json::json!({"lines": [], "title": "x".repeat(201)}),
    ] {
        let (status, body) = call_json(
            &router,
            Method::POST,
            "/api/invoice-drafts",
            serde_json::json!({"idempotency_key": "look-bad", "content": content}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    // The draft's own title and look are frozen into the invoice.
    let styled = invoice_from_draft(
        &router,
        &owner,
        "look-styled",
        serde_json::json!({"party_id": CUSTOMER, "lines": [], "title": "Kitchen fit-out",
            "appearance": look("split", "#2a6fdb")}),
    )
    .await;
    let styled_id = styled["id"].as_str().unwrap().to_owned();
    assert_eq!(styled["render_document"]["title"], "Kitchen fit-out");
    assert_eq!(
        styled["render_document"]["appearance"],
        look("split", "#2a6fdb")
    );
    assert!(styled["render_document"].get("prepared_by").is_none());
    let reread = get_json(&router, &format!("/api/documents/{styled_id}"), &owner).await;
    assert_eq!(
        reread["render_document_sha256"],
        styled["render_document_sha256"]
    );

    // PDFs: the server picks template version 2 for the styled invoice even
    // when the request names 1, and keeps version 1 for the plain one.
    let pdf = |key: &str| {
        serde_json::json!({"expected_snapshot_version": 1, "idempotency_key": key,
            "selection": {"template": "detailed", "template_version": 1, "paper": "a4"}})
    };
    let (status, artifact) = call_json(
        &router,
        Method::POST,
        &format!("/api/documents/{styled_id}/artifacts"),
        pdf("look-pdf"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{artifact}");
    assert_eq!(artifact["selection"]["template_version"], 2);
    {
        let printed = renderer.0.lock().unwrap();
        let html = printed.last().unwrap();
        assert!(html.contains("class=\"paper layout-split spacing-tight\""));
        assert!(html.contains("Kitchen fit-out"));
        assert!(html.contains("Template detailed v2"));
    }
    let (status, plain_pdf) = call_json(
        &router,
        Method::POST,
        &format!("/api/documents/{}/artifacts", plain["id"].as_str().unwrap()),
        pdf("plain-pdf"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{plain_pdf}");
    assert_eq!(plain_pdf["selection"]["template_version"], 1);
    assert!(
        !renderer
            .0
            .lock()
            .unwrap()
            .last()
            .unwrap()
            .contains("paper-kind")
    );
    // A reminder for the styled invoice is stored and sent as version 2.
    let (status, reminder) = call_json(
        &router,
        Method::POST,
        &format!("/api/documents/{styled_id}/reminders"),
        serde_json::json!({"idempotency_key": "look-reminder",
            "recipient_email": "customer@example.com"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{reminder}");
    let stored_version: i32 =
        sqlx::query_scalar("SELECT template_version FROM document_deliveries WHERE id = $1")
            .bind(reminder["delivery_id"].as_str().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(stored_version, 2);
    let lease = crate::tenancy::resolve_registered_business(&state, "legacy-public")
        .await
        .unwrap();
    let guard =
        crate::document_runtime::guard::CanonicalDispatchGuard::from_registered_lease(&lease, None);
    let mail = SentMail::default();
    let processed = crate::document_delivery::service::process_one(
        &pool,
        "legacy-public",
        "look-worker",
        renderer.clone(),
        &mail,
        &guard,
    )
    .await
    .unwrap();
    assert_eq!(
        processed,
        Some(crate::document_delivery::contract::DeliveryStatus::ProviderAccepted)
    );
    assert_eq!(*mail.0.lock().unwrap(), 1);

    // The shop default: normalized, then used by new drafts without a look.
    let (status, saved) = call_json(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        serde_json::json!({"expected_version": settings["configuration_version"],
            "appearance_default": look("ledger", "#B03060")}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["appearance_default"], look("ledger", "#b03060"));
    let (status, _) = call_json(
        &router,
        Method::PATCH,
        "/api/settings/documents",
        serde_json::json!({"expected_version": saved["configuration_version"],
            "appearance_default": look("ledger", "#123456")}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let defaulted = invoice_from_draft(
        &router,
        &owner,
        "look-default",
        serde_json::json!({"party_id": CUSTOMER, "lines": []}),
    )
    .await;
    assert_eq!(
        defaulted["render_document"]["appearance"],
        look("ledger", "#b03060")
    );
    assert!(defaulted["render_document"].get("title").is_none());
    // The look already frozen on earlier invoices never follows the default.
    let plain_again = get_json(
        &router,
        &format!("/api/documents/{}", plain["id"].as_str().unwrap()),
        &owner,
    )
    .await;
    assert_eq!(
        plain_again["render_document_sha256"],
        plain["render_document_sha256"]
    );
    // A counter sale without a draft keeps the classic paper.
    let (status, counter) = call_json(
        &router,
        Method::POST,
        "/api/sales",
        serde_json::to_value(sale("look-counter", "cash")).unwrap(),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{counter}");
    assert!(counter["render_document"].get("appearance").is_none());

    // The frozen look cannot be changed afterwards.
    let rewrite =
        sqlx::query("UPDATE document_issue_appearances SET title = 'Other' WHERE document_id = $1")
            .bind(&styled_id)
            .execute(&pool)
            .await;
    assert!(rewrite.is_err());
    let late = sqlx::query(
        "INSERT INTO document_issue_appearances (document_id, title) VALUES ($1, 'Late')",
    )
    .bind(counter["id"].as_str().unwrap())
    .execute(&pool)
    .await;
    assert!(late.is_err());

    // An owner correction keeps the title and look.
    let render = &styled["render_document"];
    let (status, corrected) = call_json(
        &router,
        Method::POST,
        &format!("/api/documents/{styled_id}/corrections"),
        serde_json::json!({
            "idempotency_key": "look-correction",
            "expected_snapshot_version": render["snapshot_version"],
            "party_id": render["party_id"],
            "due_on": render["terms"]["due_on"],
            "customer_reference": "PO-9",
            "customer_notes": null,
            "reason": "Customer asked for their order number",
            "current_password": "correct-horse-battery",
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{corrected}");
    let corrected = get_json(&router, &format!("/api/documents/{styled_id}"), &owner).await;
    assert_eq!(corrected["render_document"]["snapshot_version"], 2);
    assert_eq!(corrected["render_document"]["title"], "Kitchen fit-out");
    assert_eq!(
        corrected["render_document"]["appearance"],
        look("split", "#2a6fdb")
    );

    // A quote freezes its own title and look with who signs it, and the
    // invoice made from it carries them.
    let scope = QuoteBusinessScope {
        business_id: "legacy-public",
        pool: &pool,
    };
    let draft = create_sales_work(
        &pool,
        &actor,
        true,
        SalesWorkCreate {
            idempotency_key: "look-quote".into(),
            kind: "quotation".into(),
            party_id: Some(CUSTOMER.into()),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            title: Some("  Office move  ".into()),
            appearance: serde_json::from_value(look("classic", "#1F8A5B")).unwrap(),
            lines: vec![SalesWorkLineWrite {
                id: None,
                kind: "service".into(),
                device_id: None,
                variant_id: None,
                service_id: Some(SERVICE.into()),
                quantity: Some("1".into()),
                unit_price: "100.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .unwrap();
    assert_eq!(draft.title.as_deref(), Some("Office move"));
    assert_eq!(
        draft.appearance.as_ref().map(|look| look.accent.as_str()),
        Some("#1f8a5b")
    );
    let revision = issue_quote_revision(
        &scope,
        &actor,
        &draft.id,
        QuoteIssueRequest {
            idempotency_key: "look-quote-issue".into(),
            expected_version: draft.version,
            revalidation_token: draft.revalidation_token,
            price_action: "keep".into(),
            expires_at: Some(chrono::Utc::now() + chrono::Duration::hours(1)),
            terms: Some("Pay within 7 days".into()),
            customer_reference: None,
        },
    )
    .await
    .unwrap();
    let snapshot: serde_json::Value =
        sqlx::query_scalar("SELECT public_snapshot FROM quote_revisions WHERE id = $1")
            .bind(&revision.revision_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(snapshot["title"], "Office move");
    assert_eq!(snapshot["appearance"], look("classic", "#1f8a5b"));
    // Only a real display name signs; a login name is never printed.
    assert!(snapshot.get("prepared_by").is_none());
    assert_eq!(snapshot["valid_until"].as_str().map(str::len), Some(10));
    assert_eq!(snapshot["issued_on"].as_str().map(str::len), Some(10));
    let (status, quote_pdf) = call_json(
        &router,
        Method::POST,
        &format!(
            "/api/sales-work/{}/quote-revisions/{}/artifacts",
            revision.quote_id, revision.revision_id
        ),
        serde_json::json!({"expected_snapshot_version": 1, "idempotency_key": "look-quote-pdf",
            "selection": {"template": "simple", "template_version": 1, "paper": "a5"}}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{quote_pdf}");
    assert_eq!(quote_pdf["selection"]["template_version"], 2);
    {
        let printed = renderer.0.lock().unwrap();
        let html = printed.last().unwrap();
        assert!(html.contains("<h1 class=\"paper-kind\">Quote</h1>"));
        assert!(html.contains("Office move"));
        assert!(html.contains("class=\"paper-signature keep\""));
        assert!(html.contains(", valid until "));
    }
    approve_staff_quote(
        &scope,
        &actor,
        &revision.quote_id,
        StaffQuoteApprove {
            idempotency_key: "look-quote-accept".into(),
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "Customer approved by phone".into(),
        },
    )
    .await
    .unwrap();
    let accepted = crate::domain::sales_work::get_sales_work(&pool, &revision.quote_id)
        .await
        .unwrap();
    let posted = fulfill_sales_work(
        &pool,
        &actor,
        &revision.quote_id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "look-quote-fulfill".into(),
            expected_version: accepted.version,
            period_id: PERIOD.into(),
            memo: None,
            lines: vec![SalesWorkFulfillmentLine {
                work_line_id: accepted.lines[0].id.clone(),
                quantity: "1".into(),
            }],
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: accepted.total.clone(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .unwrap();
    let invoice = serde_json::to_value(&posted.document.render_document).unwrap();
    assert_eq!(invoice["title"], "Office move");
    assert_eq!(invoice["appearance"], look("classic", "#1f8a5b"));
    assert!(invoice.get("prepared_by").is_none());
}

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

//! Round 2 (R2-BB) live tests on an owned disposable PostgreSQL container:
//! register summary totals and payment_state paging, activity timelines,
//! payment reminders (through the real dispatch guard and worker step) and
//! public invoice share links.
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use chrono::NaiveDate;
use http_body_util::BodyExt;
use rust_decimal::Decimal;
use tower::ServiceExt;

use crate::auth::extract::Role;
use crate::bootstrap_owner;
use crate::document_delivery::contract::{DeliveryResult, DeliveryStatus};
use crate::document_delivery::transport::{DocumentMessage, DocumentTransport, TransportOutcome};
use crate::domain::commerce::{AllocationInput, SettlementInput};
use crate::domain::document_activity::{ActivityEvent, invoice_activity, quote_activity};
use crate::domain::ledger::{
    DocumentPage, RegisterPageFilter, RegisterPaymentFilter, RegisterSort, RegisterSortKey,
    list_document_register_page, list_document_register_page_filtered, sales_summary,
};
use crate::domain::payments::{MoneyRequest, post_customer_receipt};
use crate::domain::reversal::{ReverseRequest, reverse_document};
use crate::domain::sale::{SaleRequest, post_sale, post_sale_authorized_dated};
use crate::domain::transaction_date::DateInput;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_request, send,
};
use crate::{AppState, DatabaseState};

const PERIOD: &str = "followup-period";
const CUSTOMER: &str = "followup-customer";
const SERVICE: &str = "followup-service";
const MEMO: &str = "INTERNAL-MEMO-DO-NOT-SHARE";

async fn fixture(pool: &sqlx::PgPool) -> String {
    bootstrap_owner(pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('followup-period','Follow-up','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('followup-customer','Follow-up Customer',TRUE,FALSE,TRUE);
         UPDATE parties SET customer_payment_terms_days=7 WHERE id='followup-customer';
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('followup-service','Follow-up service',TRUE,100.00);",
    )
    .execute(pool)
    .await
    .expect("follow-up fixture");
    sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(pool)
        .await
        .unwrap()
}

fn sale(key: &str, method: &str) -> SaleRequest {
    serde_json::from_value(serde_json::json!({
        "idempotency_key": key, "period_id": PERIOD, "party_id": CUSTOMER, "memo": MEMO,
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

async fn reverse(pool: &sqlx::PgPool, actor: &str, key: &str, document_id: &str) {
    reverse_document(
        pool,
        actor,
        document_id,
        ReverseRequest {
            idempotency_key: key.into(),
            period_id: PERIOD.into(),
            memo: None,
        },
    )
    .await
    .expect("reverse sale");
}

async fn login(router: &Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK, "login {username}");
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
    login(router, "till", "cashier-pass-1").await
}

async fn body_text(response: axum::response::Response) -> (StatusCode, String) {
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8_lossy(&bytes).into_owned())
}

async fn get_json(
    router: &Router,
    path: &str,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let (status, text) = body_text(get_authed(router.clone(), path, cookies).await).await;
    (
        status,
        serde_json::from_str(&text).unwrap_or(serde_json::Value::Null),
    )
}

async fn post_json(
    router: &Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let (status, text) = body_text(
        send(
            router.clone(),
            json_request(Method::POST, path, body, Some(cookies), true),
        )
        .await,
    )
    .await;
    (
        status,
        serde_json::from_str(&text).unwrap_or(serde_json::Value::Null),
    )
}

fn assert_private(response: &axum::response::Response) {
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "private, no-store"
    );
    assert_eq!(response.headers()["referrer-policy"], "no-referrer");
    assert_eq!(response.headers()["x-content-type-options"], "nosniff");
}

async fn public_get(router: &Router, path: &str, token: &str) -> axum::response::Response {
    router
        .clone()
        .oneshot(
            Request::builder()
                .uri(path)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap()
}

fn kinds(events: &[ActivityEvent]) -> Vec<&'static str> {
    events.iter().map(|event| event.kind).collect()
}

fn assert_chronological(events: &[ActivityEvent]) {
    assert!(
        events.windows(2).all(|pair| pair[0].at <= pair[1].at),
        "activity must be oldest first"
    );
}

async fn collect_filtered(
    pool: &sqlx::PgPool,
    state: RegisterPaymentFilter,
    date_from: Option<NaiveDate>,
) -> Vec<String> {
    let mut ids = Vec::new();
    let mut offset = 0;
    loop {
        let page = list_document_register_page_filtered(
            pool,
            &RegisterPageFilter {
                scope: "sale",
                cashier_only: false,
                search: None,
                date_from,
                date_to: None,
                oldest_first: false,
                offset,
                limit: 1,
                payment_states: &[state],
                sort: None,
                custom: &crate::domain::custom_properties::CustomRecordQuery::default(),
            },
        )
        .await
        .expect("filtered page");
        assert!(page.rows.len() <= 1);
        for row in &page.rows {
            assert_eq!(
                RegisterPaymentFilter::bucket(&row.payment_state),
                Some(state),
                "{}",
                row.id
            );
        }
        ids.extend(page.rows.iter().map(|row| row.id.clone()));
        if !page.has_more {
            break;
        }
        offset += 1;
    }
    ids
}

fn bucket_totals(page: &DocumentPage, state: RegisterPaymentFilter) -> (i64, Decimal) {
    page.rows
        .iter()
        .filter(|row| RegisterPaymentFilter::bucket(&row.payment_state) == Some(state))
        .fold((0, Decimal::ZERO), |(count, amount), row| {
            let value = if state == RegisterPaymentFilter::Paid {
                row.total.parse::<Decimal>().unwrap()
            } else {
                row.outstanding_amount
                    .as_deref()
                    .unwrap()
                    .parse::<Decimal>()
                    .unwrap()
            };
            (count + 1, amount + value)
        })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn invoice_followup_summary_filter_paging_and_activity() {
    use crate::domain::returns::{SaleReturnRequest, SaleReturnService, post_sale_return};
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let actor = fixture(&pool).await;
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&pool)
            .await
            .unwrap();

    // Historical first: dated activity must not precede existing activity.
    let overdue = post_sale_authorized_dated(
        &pool,
        &actor,
        true,
        false,
        sale("followup-overdue", "on_account"),
        DateInput {
            transaction_date: Some(today - chrono::Duration::days(30)),
            backdate_reason: Some("Follow-up overdue fixture".into()),
        },
    )
    .await
    .expect("overdue sale");
    let paid = post_sale(&pool, &actor, true, sale("followup-paid", "bank_transfer"))
        .await
        .expect("paid sale");
    let unpaid = post_sale(&pool, &actor, true, sale("followup-unpaid", "on_account"))
        .await
        .expect("unpaid sale");
    let partial = post_sale(&pool, &actor, true, sale("followup-partial", "on_account"))
        .await
        .expect("partial sale");
    receipt(&pool, &actor, "followup-receipt", &partial.id, "40.00").await;
    let settled = post_sale(&pool, &actor, true, sale("followup-settled", "on_account"))
        .await
        .expect("settled on-account sale");
    receipt(&pool, &actor, "followup-settle", &settled.id, "100.00").await;
    let reversed = post_sale(&pool, &actor, true, sale("followup-reversed", "on_account"))
        .await
        .expect("sale to reverse");
    reverse(&pool, &actor, "followup-reverse", &reversed.id).await;
    let returned = post_sale(
        &pool,
        &actor,
        true,
        sale("followup-returned", "bank_transfer"),
    )
    .await
    .expect("sale to return");
    post_sale_return(
        &pool,
        &actor,
        SaleReturnRequest {
            idempotency_key: "followup-return".into(),
            period_id: PERIOD.into(),
            original_sale_id: returned.id.clone(),
            memo: None,
            devices: None,
            accessories: None,
            services: Some(vec![SaleReturnService {
                service_id: SERVICE.into(),
                quantity: Some("1".into()),
            }]),
            settlements: vec![SettlementInput {
                method: "bank_transfer".into(),
                amount: "100.00".into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .expect("sale return");

    // Summary buckets follow derive_payment_state; reversed is excluded.
    let summary = sales_summary(&pool, None, None).await.expect("summary");
    assert_eq!(summary.business_date, today);
    assert_eq!(summary.currency, "QAR");
    assert_eq!(
        (summary.open.count, summary.open.amount.as_str()),
        (2, "160.00")
    );
    assert_eq!(
        (summary.overdue.count, summary.overdue.amount.as_str()),
        (1, "100.00")
    );
    assert_eq!(
        (summary.paid.count, summary.paid.amount.as_str()),
        (3, "300.00")
    );
    let page = list_document_register_page(&pool, "sale", false, None, None, None, false, 0, 100)
        .await
        .expect("register");
    for (bucket, card) in [
        (RegisterPaymentFilter::Open, &summary.open),
        (RegisterPaymentFilter::Overdue, &summary.overdue),
        (RegisterPaymentFilter::Paid, &summary.paid),
    ] {
        let (count, amount) = bucket_totals(&page, bucket);
        assert_eq!(count, card.count, "{bucket:?}");
        assert_eq!(
            crate::money::money_string(amount),
            card.amount,
            "{bucket:?}"
        );
    }
    // Date filters use the register's effective transaction date.
    let recent = sales_summary(&pool, Some(today), None).await.unwrap();
    assert_eq!(recent.overdue.count, 0);
    assert_eq!(recent.open.count, 2);
    let historical = sales_summary(&pool, None, Some(today - chrono::Duration::days(1)))
        .await
        .unwrap();
    assert_eq!(
        (
            historical.overdue.count,
            historical.open.count,
            historical.paid.count
        ),
        (1, 0, 0)
    );
    assert!(
        sales_summary(&pool, Some(today), Some(today - chrono::Duration::days(1)))
            .await
            .is_err()
    );

    // payment_state filters apply before paging: limit=1 walks are exact.
    let mut open = collect_filtered(&pool, RegisterPaymentFilter::Open, None).await;
    open.sort();
    let mut expected_open = vec![unpaid.id.clone(), partial.id.clone()];
    expected_open.sort();
    assert_eq!(open, expected_open);
    assert_eq!(
        collect_filtered(&pool, RegisterPaymentFilter::Overdue, None).await,
        vec![overdue.id.clone()]
    );
    let mut paid_ids = collect_filtered(&pool, RegisterPaymentFilter::Paid, None).await;
    paid_ids.sort();
    let mut expected_paid = vec![paid.id.clone(), settled.id.clone(), returned.id.clone()];
    expected_paid.sort();
    assert_eq!(paid_ids, expected_paid);
    assert!(
        collect_filtered(&pool, RegisterPaymentFilter::Overdue, Some(today))
            .await
            .is_empty()
    );
    assert!(
        list_document_register_page_filtered(
            &pool,
            &RegisterPageFilter {
                scope: "sale_return",
                cashier_only: false,
                search: None,
                date_from: None,
                date_to: None,
                oldest_first: false,
                offset: 0,
                limit: 10,
                payment_states: &[RegisterPaymentFilter::Paid],
                sort: None,
                custom: &crate::domain::custom_properties::CustomRecordQuery::default(),
            },
        )
        .await
        .is_err()
    );

    // Several states match any of them; a sort orders the whole filtered set.
    let sorted_page = |payment_states, key, ascending| {
        let pool = pool.clone();
        async move {
            list_document_register_page_filtered(
                &pool,
                &RegisterPageFilter {
                    scope: "sale",
                    cashier_only: false,
                    search: None,
                    date_from: None,
                    date_to: None,
                    oldest_first: false,
                    offset: 0,
                    limit: 100,
                    payment_states,
                    sort: Some(RegisterSort { key, ascending }),
                    custom: &crate::domain::custom_properties::CustomRecordQuery::default(),
                },
            )
            .await
        }
    };
    let owed = sorted_page(
        &[RegisterPaymentFilter::Open, RegisterPaymentFilter::Overdue],
        RegisterSortKey::Due,
        true,
    )
    .await
    .expect("owed by due date");
    let mut owed_ids: Vec<_> = owed.rows.iter().map(|row| row.id.clone()).collect();
    assert_eq!(owed_ids.first(), Some(&overdue.id));
    assert!(
        owed.rows
            .windows(2)
            .all(|pair| pair[0].due_on <= pair[1].due_on)
    );
    owed_ids.sort();
    let mut expected_owed = vec![overdue.id.clone(), unpaid.id.clone(), partial.id.clone()];
    expected_owed.sort();
    assert_eq!(owed_ids, expected_owed);
    let latest_due = sorted_page(&[], RegisterSortKey::Due, false)
        .await
        .expect("latest due first");
    assert_eq!(
        latest_due.rows.last().map(|row| row.due_on.is_some()),
        Some(false),
        "rows without a due date come last"
    );
    let number_key = |row: &crate::domain::ledger::DocumentSummary| {
        (row.doc_number.len(), row.doc_number.clone())
    };
    let by_number = sorted_page(&[], RegisterSortKey::Number, true)
        .await
        .expect("number order");
    assert!(
        by_number
            .rows
            .windows(2)
            .all(|pair| number_key(&pair[0]) <= number_key(&pair[1]))
    );
    let by_number_desc = sorted_page(&[], RegisterSortKey::Number, false)
        .await
        .expect("number order descending");
    assert_eq!(
        by_number_desc.rows.first().map(|row| &row.id),
        by_number.rows.last().map(|row| &row.id)
    );
    let by_total = sorted_page(&[], RegisterSortKey::Total, false)
        .await
        .expect("total order");
    assert!(by_total.rows.windows(2).all(|pair| {
        pair[0].total.parse::<Decimal>().unwrap() >= pair[1].total.parse::<Decimal>().unwrap()
    }));
    assert!(
        list_document_register_page_filtered(
            &pool,
            &RegisterPageFilter {
                scope: "sale_return",
                cashier_only: false,
                search: None,
                date_from: None,
                date_to: None,
                oldest_first: false,
                offset: 0,
                limit: 10,
                payment_states: &[],
                sort: Some(RegisterSort {
                    key: RegisterSortKey::Due,
                    ascending: true,
                }),
                custom: &crate::domain::custom_properties::CustomRecordQuery::default(),
            },
        )
        .await
        .is_err()
    );

    // HTTP: owner and cashier see the same totals and filtered pages.
    let owner = login(&router, "owner", "correct-horse-battery").await;
    let cashier = create_cashier(&router, &owner).await;
    let (status, owner_summary) = get_json(&router, "/api/documents/sales-summary", &owner).await;
    assert_eq!(status, StatusCode::OK);
    let (status, cashier_summary) =
        get_json(&router, "/api/documents/sales-summary", &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(owner_summary, cashier_summary);
    assert_eq!(owner_summary["open"]["amount"], "160.00");
    assert_eq!(owner_summary["overdue"]["count"], 1);
    let (status, first) = get_json(
        &router,
        "/api/documents/page?scope=sale&payment_state=open&limit=1",
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(first["rows"].as_array().unwrap().len(), 1);
    assert_eq!(first["has_more"], true);
    let (status, second) = get_json(
        &router,
        "/api/documents/page?scope=sale&payment_state=open&limit=1&offset=1",
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(second["has_more"], false);
    assert_ne!(first["rows"][0]["id"], second["rows"][0]["id"]);
    let (status, error) = get_json(
        &router,
        "/api/documents/page?scope=sale&payment_state=unpaid",
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    let (status, owed_page) = get_json(
        &router,
        "/api/documents/page?scope=sale&payment_state=open,overdue&sort=due_asc",
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(owed_page["rows"].as_array().unwrap().len(), 3);
    assert_eq!(owed_page["rows"][0]["id"], overdue.id.as_str());
    let (status, error) =
        get_json(&router, "/api/documents/page?scope=sale&sort=due", &owner).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");

    // Activity: posted → payment, returns and reversal in time order.
    let partial_events = invoice_activity(&pool, &partial.id, Role::Owner)
        .await
        .unwrap();
    assert_chronological(&partial_events);
    assert_eq!(kinds(&partial_events), ["posted", "payment_received"]);
    assert!(partial_events[0].label.contains(&partial.doc_number));
    assert_eq!(partial_events[0].actor_name.as_deref(), Some("owner"));
    assert!(
        partial_events[1]
            .detail
            .as_deref()
            .unwrap()
            .starts_with("QAR 40.00")
    );
    assert!(partial_events[1].document_id.is_some());
    let returned_events = invoice_activity(&pool, &returned.id, Role::Cashier)
        .await
        .unwrap();
    assert_eq!(kinds(&returned_events), ["posted", "return_posted"]);
    assert!(
        returned_events[1].document_id.is_some(),
        "cashier may open returns"
    );
    let owner_reversal = invoice_activity(&pool, &reversed.id, Role::Owner)
        .await
        .unwrap();
    assert_eq!(kinds(&owner_reversal), ["posted", "reversed"]);
    assert!(owner_reversal[1].document_id.is_some());
    let cashier_reversal = invoice_activity(&pool, &reversed.id, Role::Cashier)
        .await
        .unwrap();
    assert_eq!(cashier_reversal[1].label, owner_reversal[1].label);
    assert!(
        cashier_reversal[1].document_id.is_none(),
        "cashiers get no link to reversal journals"
    );
    let (status, http_events) = get_json(
        &router,
        &format!("/api/documents/{}/activity", partial.id),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let text = http_events.to_string();
    assert!(!text.contains(MEMO));
    assert!(!text.contains("unit_cost"));
    assert_eq!(http_events.as_array().unwrap().len(), 2);
    let receipt_id = partial_events[1].document_id.clone().unwrap();
    let (status, _) = get_json(
        &router,
        &format!("/api/documents/{receipt_id}/activity"),
        &owner,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "activity is for sale invoices"
    );
}

#[derive(Default)]
struct FixtureRenderer(Mutex<usize>);
impl crate::document_delivery::render::PdfRenderer for FixtureRenderer {
    fn render(&self, _html: &str) -> DeliveryResult<Vec<u8>> {
        *self.0.lock().unwrap() += 1;
        // Synthetic bytes: prove storage/attachment integrity only, never
        // production PDF rendering or layout.
        Ok(b"%PDF-1.4\nsynthetic follow-up fixture only\n%%EOF\n".to_vec())
    }
}

#[derive(Default)]
struct CapturingTransport(Mutex<Vec<(String, String, String, usize)>>);
impl DocumentTransport for CapturingTransport {
    fn send<'a>(
        &'a self,
        message: &'a DocumentMessage,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>,
    > {
        Box::pin(async move {
            self.0.lock().unwrap().push((
                message.recipient.email.clone(),
                message.subject.clone(),
                message.text.clone(),
                message.attachment.pdf.len(),
            ));
            Ok(TransportOutcome::Accepted {
                provider_message_id: format!("fixture-{}", message.dedupe_key),
            })
        })
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn invoice_followup_reminders_and_public_links() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let mut state = AppState::for_tests(DatabaseState::Configured(pool.clone()));
    state.lifecycle.email.public_app_url = "http://localhost:5173".into();
    let renderer = Arc::new(FixtureRenderer::default());
    let router = crate::http::router_with_document_dependencies(
        state.clone(),
        crate::http::document_delivery::DocumentDeliveryDependencies {
            snapshot_source: Arc::new(
                crate::document_delivery::snapshot_adapter::LedgerSnapshotSource,
            ),
            renderer: Some(renderer.clone()),
            delivery_enabled: true,
        },
    );
    crate::test_support::wait_until_ready(&router).await;
    let unpaid = post_sale(&pool, &actor, true, sale("links-unpaid", "on_account"))
        .await
        .unwrap();
    let cash = post_sale(&pool, &actor, true, sale("links-cash", "bank_transfer"))
        .await
        .unwrap();
    let reversed = post_sale(&pool, &actor, true, sale("links-reversed", "on_account"))
        .await
        .unwrap();
    reverse(&pool, &actor, "links-reverse", &reversed.id).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;
    let cashier = create_cashier(&router, &owner).await;

    // ---- Reminders: eligibility, idempotency and rate limit.
    let reminder = |key: &str, email: &str| {
        serde_json::json!({"idempotency_key": key, "recipient_email": email,
                           "message": "Bank details are printed on the invoice."})
    };
    for document in [&cash.id, &reversed.id] {
        let (status, body) = post_json(
            &router,
            &format!("/api/documents/{document}/reminders"),
            reminder(&format!("ineligible-{document}"), "customer@example.com"),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "reminder_not_eligible");
    }
    let path = format!("/api/documents/{}/reminders", unpaid.id);
    let (status, first) = post_json(
        &router,
        &path,
        reminder("reminder-1", "Customer@Example.com"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    assert_eq!(first["recipient_email"], "customer@example.com");
    assert_eq!(first["outstanding_amount"], "100.00");
    assert_eq!(first["delivery_status"], "queued");
    let (status, replay) = post_json(
        &router,
        &path,
        reminder("reminder-1", "customer@example.com"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replay["id"], first["id"]);
    assert_eq!(replay["replayed"], true);
    let (status, mismatch) = post_json(
        &router,
        &path,
        serde_json::json!({"idempotency_key": "reminder-1", "recipient_email": "customer@example.com"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(mismatch["error"]["code"], "idempotency_mismatch");
    let (status, too_soon) = post_json(
        &router,
        &path,
        reminder("reminder-2", "customer@example.com"),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(too_soon["error"]["code"], "reminder_too_soon");
    let (status, bad) = post_json(
        &router,
        &path,
        reminder("reminder-bad", "not-an-email"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    // A cashier may remind a different recipient.
    let (status, second) = post_json(
        &router,
        &path,
        reminder("reminder-3", "accounts@example.com"),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{second}");
    let outbox: (String, String, String, String) = sqlx::query_as(
        "SELECT purpose, recipient_email, document_id, status FROM document_deliveries WHERE id=$1",
    )
    .bind(first["delivery_id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        outbox,
        (
            "reminder".into(),
            "customer@example.com".into(),
            unpaid.id.clone(),
            "queued".into()
        )
    );
    let (status, listed) = get_json(&router, &path, &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed.as_array().unwrap().len(), 2);
    assert!(
        sqlx::query("UPDATE invoice_payment_reminders SET body='x'")
            .execute(&pool)
            .await
            .is_err()
    );

    // Real dispatch guard + worker step: the PDF is attached and the frozen
    // text names invoice, outstanding amount and due date.
    let lease = crate::tenancy::resolve_registered_business(&state, "legacy-public")
        .await
        .unwrap();
    let guard =
        crate::document_runtime::guard::CanonicalDispatchGuard::from_registered_lease(&lease, None);
    let transport = CapturingTransport::default();
    let processed = crate::document_delivery::service::process_one(
        &pool,
        "legacy-public",
        "followup-worker",
        renderer.clone(),
        &transport,
        &guard,
    )
    .await
    .unwrap();
    assert_eq!(processed, Some(DeliveryStatus::ProviderAccepted));
    {
        let sent = transport.0.lock().unwrap();
        assert_eq!(sent.len(), 1);
        let (recipient, subject, text, pdf_len) = &sent[0];
        assert_eq!(recipient, "customer@example.com");
        assert_eq!(
            subject,
            &format!("Payment reminder: invoice {}", unpaid.doc_number)
        );
        assert!(text.contains("outstanding balance of QAR 100.00"), "{text}");
        assert!(text.contains("It is due on"), "{text}");
        assert!(text.contains("Bank details are printed on the invoice."));
        assert!(!text.contains(MEMO));
        assert!(*pdf_len > 16);
    }
    // A partial payment before dispatch makes the queued reminder outdated.
    receipt(&pool, &actor, "links-partial", &unpaid.id, "30.00").await;
    let processed = crate::document_delivery::service::process_one(
        &pool,
        "legacy-public",
        "followup-worker",
        renderer.clone(),
        &transport,
        &guard,
    )
    .await
    .unwrap();
    assert_eq!(processed, Some(DeliveryStatus::Suppressed));
    let code: Option<String> =
        sqlx::query_scalar("SELECT last_error_code FROM document_deliveries WHERE id=$1")
            .bind(second["delivery_id"].as_str().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(code.as_deref(), Some("reminder_outdated"));
    assert_eq!(transport.0.lock().unwrap().len(), 1);

    // ---- Public links.
    let links = format!("/api/documents/{}/share-links", unpaid.id);
    for days in [0, 91] {
        let (status, _) = post_json(
            &router,
            &links,
            serde_json::json!({"idempotency_key": format!("days-{days}"), "expires_in_days": days}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, refused) = post_json(
        &router,
        &format!("/api/documents/{}/share-links", reversed.id),
        serde_json::json!({"idempotency_key": "reversed-link"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["error"]["code"], "share_link_not_eligible");
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            &links,
            serde_json::json!({"idempotency_key": "link-1", "expires_in_days": 14}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_private(&response);
    let (_, text) = body_text(response).await;
    let created: serde_json::Value = serde_json::from_str(&text).unwrap();
    let url = created["url"].as_str().unwrap().to_owned();
    let prefix = format!("http://localhost:5173/i/legacy-public/{}#token=", unpaid.id);
    assert!(url.starts_with(&prefix), "{url}");
    let token = url[prefix.len()..].to_owned();
    assert_eq!(token.len(), 43);
    assert_eq!(created["state"], "active");
    let stored: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM invoice_share_links WHERE token_hash=$1 OR token_hash=$2",
    )
    .bind(&token)
    .bind(crate::domain::invoice_links::invoice_token_hash(&token).unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stored, 1, "only the hash is stored");
    let audit: String = sqlx::query_scalar(
        "SELECT string_agg(payload::text, ' ') FROM audit_events WHERE action LIKE 'invoice_share_link.%'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!audit.contains(&token));
    let (status, replay) = post_json(
        &router,
        &links,
        serde_json::json!({"idempotency_key": "link-1", "expires_in_days": 14}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(replay["id"], created["id"]);
    assert!(replay["url"].is_null());
    let (status, mismatch) = post_json(
        &router,
        &links,
        serde_json::json!({"idempotency_key": "link-1", "expires_in_days": 15}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(mismatch["error"]["code"], "idempotency_mismatch");

    // Customer view: frozen snapshot plus live payment facts, no internals.
    let public_path = format!(
        "/api/public/businesses/legacy-public/invoices/{}",
        unpaid.id
    );
    let response = public_get(&router, &public_path, &token).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_private(&response);
    let (_, text) = body_text(response).await;
    for secret in [
        MEMO,
        "unit_cost",
        "journal",
        "posted_by",
        "settlements",
        &token,
    ] {
        assert!(!text.contains(secret), "public view leaked {secret}");
    }
    let view: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(view["document_number"], unpaid.doc_number.as_str());
    assert_eq!(view["render_document"]["document_id"], unpaid.id.as_str());
    assert_eq!(view["payment_state"], "partially_paid");
    assert_eq!(view["outstanding_amount"], "70.00");
    assert_eq!(view["currency"], "QAR");
    assert_eq!(view["pdf"]["template"], "simple");
    assert_eq!(
        public_get(&router, &public_path, &token).await.status(),
        StatusCode::OK
    );
    // PDF download: verified artifact, rendered once then reused.
    let renders_before = *renderer.0.lock().unwrap();
    for _ in 0..2 {
        let response = public_get(&router, &format!("{public_path}/pdf"), &token).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_private(&response);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "application/pdf");
        assert!(
            response.headers()[header::CONTENT_DISPOSITION]
                .to_str()
                .unwrap()
                .starts_with("attachment; filename=\"invoice-")
        );
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        assert!(bytes.starts_with(b"%PDF"));
    }
    assert!(*renderer.0.lock().unwrap() <= renders_before + 1);
    let (status, listed) = get_json(&router, &links, &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed[0]["view_count"], 2);
    // Two downloads in one window count once.
    assert_eq!(listed[0]["download_count"], 1);
    // Verifying a link for a PDF counts nothing; only a served PDF is
    // counted, so a failed render (for example 503) leaves the count alone.
    let scope = crate::domain::invoice_links::InvoiceLinkScope {
        business_id: "legacy-public",
        pool: &pool,
    };
    crate::domain::invoice_links::authorize_public_pdf(&scope, &unpaid.id, &token)
        .await
        .unwrap();
    let (_, listed) = get_json(&router, &links, &cashier).await;
    assert_eq!(listed[0]["download_count"], 1);
    assert!(listed[0]["first_viewed_at"].is_string());
    assert!(listed[0].get("url").is_none() && listed[0].get("token_hash").is_none());

    // Uniform 404s: wrong document, wrong business, malformed token.
    for (path, bearer) in [
        (
            format!("/api/public/businesses/legacy-public/invoices/{}", cash.id),
            token.clone(),
        ),
        (
            format!(
                "/api/public/businesses/{}/invoices/{}",
                "other-business", unpaid.id
            ),
            token.clone(),
        ),
        (public_path.clone(), "A".repeat(43)),
    ] {
        let response = public_get(&router, &path, &bearer).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        assert_private(&response);
        let (_, text) = body_text(response).await;
        assert!(text.contains("invoice_link_unavailable"), "{text}");
    }

    // Cashier can share; revocation is final and idempotent.
    let (status, cashier_link) = post_json(
        &router,
        &format!("/api/documents/{}/share-links", cash.id),
        serde_json::json!({"idempotency_key": "cash-link"}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{cashier_link}");
    let cash_token = cashier_link["url"]
        .as_str()
        .unwrap()
        .split("#token=")
        .nth(1)
        .unwrap()
        .to_owned();
    let cash_public = format!("/api/public/businesses/legacy-public/invoices/{}", cash.id);
    let cash_view = public_get(&router, &cash_public, &cash_token).await;
    assert_eq!(cash_view.status(), StatusCode::OK);
    let revoke = format!(
        "/api/documents/{}/share-links/{}/revoke",
        unpaid.id,
        created["id"].as_str().unwrap()
    );
    let (status, revoked) = post_json(&router, &revoke, serde_json::json!({}), &owner).await;
    assert_eq!(status, StatusCode::OK, "{revoked}");
    assert_eq!(revoked["state"], "revoked");
    assert_eq!(revoked["revoked_by_name"], "owner");
    let (status, again) = post_json(&router, &revoke, serde_json::json!({}), &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["revoked_at"], revoked["revoked_at"]);
    assert_eq!(
        public_get(&router, &public_path, &token).await.status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        public_get(&router, &format!("{public_path}/pdf"), &token)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    // Expiry (fixture rewinds time with the guard trigger disabled).
    let (status, expiring) = post_json(
        &router,
        &links,
        serde_json::json!({"idempotency_key": "link-expiring", "expires_in_days": 1}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let expiring_token = expiring["url"]
        .as_str()
        .unwrap()
        .split("#token=")
        .nth(1)
        .unwrap()
        .to_owned();
    assert_eq!(
        public_get(&router, &public_path, &expiring_token)
            .await
            .status(),
        StatusCode::OK
    );
    let mut rewind = pool.begin().await.unwrap();
    sqlx::query("ALTER TABLE invoice_share_links DISABLE TRIGGER invoice_share_links_guard")
        .execute(&mut *rewind)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE invoice_share_links SET created_at=clock_timestamp()-interval '2 days',
             expires_at=clock_timestamp()-interval '1 day' WHERE id=$1",
    )
    .bind(expiring["id"].as_str().unwrap())
    .execute(&mut *rewind)
    .await
    .unwrap();
    sqlx::query("ALTER TABLE invoice_share_links ENABLE TRIGGER invoice_share_links_guard")
        .execute(&mut *rewind)
        .await
        .unwrap();
    rewind.commit().await.unwrap();
    assert_eq!(
        public_get(&router, &public_path, &expiring_token)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    // A later reversal also closes an existing link.
    reverse(&pool, &actor, "links-reverse-cash", &cash.id).await;
    assert_eq!(
        public_get(&router, &cash_public, &cash_token)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    // SQL guard: identity immutable, no delete, revocation final.
    for statement in [
        "UPDATE invoice_share_links SET token_hash=repeat('0',64)",
        "UPDATE invoice_share_links SET revoked_at=NULL, revoked_by_user_id=NULL",
        "DELETE FROM invoice_share_links",
        "TRUNCATE invoice_share_links",
    ] {
        assert!(
            sqlx::raw_sql(statement).execute(&pool).await.is_err(),
            "{statement}"
        );
    }

    // Activity reflects reminders and public link use, oldest first.
    let events = invoice_activity(&pool, &unpaid.id, Role::Cashier)
        .await
        .unwrap();
    assert_chronological(&events);
    let seen = kinds(&events);
    for kind in [
        "posted",
        "reminder_sent",
        "payment_received",
        "public_link_created",
        "public_link_viewed",
        "public_pdf_downloaded",
        "public_link_revoked",
    ] {
        assert!(seen.contains(&kind), "{kind} in {seen:?}");
    }
    let reminder_events: Vec<_> = events
        .iter()
        .filter(|event| event.kind == "reminder_sent")
        .collect();
    assert_eq!(reminder_events.len(), 2);
    assert!(
        reminder_events
            .iter()
            .any(|event| event.detail.as_deref().unwrap().ends_with("Sent"))
    );
    assert!(
        reminder_events
            .iter()
            .any(|event| event.detail.as_deref().unwrap().ends_with("Not sent"))
    );

    // A reminder queued before the invoice is reversed is never sent.
    let late = post_sale(
        &pool,
        &actor,
        true,
        sale("links-late-reversal", "on_account"),
    )
    .await
    .unwrap();
    let (status, queued) = post_json(
        &router,
        &format!("/api/documents/{}/reminders", late.id),
        reminder("late-reversal", "customer@example.com"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{queued}");
    reverse(&pool, &actor, "late-reversal-reverse", &late.id).await;
    let processed = crate::document_delivery::service::process_one(
        &pool,
        "legacy-public",
        "followup-worker",
        renderer.clone(),
        &transport,
        &guard,
    )
    .await
    .unwrap();
    assert_eq!(processed, Some(DeliveryStatus::Suppressed));
    let code: Option<String> =
        sqlx::query_scalar("SELECT last_error_code FROM document_deliveries WHERE id=$1")
            .bind(queued["delivery_id"].as_str().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(code.as_deref(), Some("document_no_longer_eligible"));
    assert_eq!(transport.0.lock().unwrap().len(), 1);
}

/// BE-19: with document email off, delivery, reminder and quote-send
/// requests answer 503 `delivery_off` before anything is queued, and the
/// session view tells screens to hide those actions.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn document_email_off_refuses_before_queueing() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let state = AppState::for_tests(DatabaseState::Configured(pool.clone()));
    let router = crate::http::router_with_document_dependencies(
        state.clone(),
        crate::http::document_delivery::DocumentDeliveryDependencies {
            snapshot_source: Arc::new(
                crate::document_delivery::snapshot_adapter::LedgerSnapshotSource,
            ),
            renderer: None,
            delivery_enabled: false,
        },
    );
    crate::test_support::wait_until_ready(&router).await;
    let unpaid = post_sale(&pool, &actor, true, sale("off-unpaid", "on_account"))
        .await
        .unwrap();
    let owner = login(&router, "owner", "correct-horse-battery").await;
    let (status, me) = get_json(&router, "/api/auth/me", &owner).await;
    assert_eq!(status, StatusCode::OK, "{me}");
    assert_eq!(me["document_delivery_enabled"], false);

    let selection = serde_json::json!({"template": "simple", "template_version": 1, "paper": "a4"});
    let requests = [
        (
            format!("/api/documents/{}/deliveries", unpaid.id),
            serde_json::json!({"expected_snapshot_version": 1, "selection": selection,
                "recipient": {"email": "customer@example.com", "display_name": null},
                "idempotency_key": "off-delivery"}),
        ),
        (
            format!("/api/documents/{}/reminders", unpaid.id),
            serde_json::json!({"idempotency_key": "off-reminder",
                "recipient_email": "customer@example.com"}),
        ),
        (
            "/api/sales-work/no-quote/quote-revisions/no-revision/send".to_string(),
            serde_json::json!({"idempotency_key": "off-quote", "expected_version": 1,
                "snapshot_hash": "unused", "recipient_email": "customer@example.com",
                "recipient_name": null, "expires_at": "2200-01-01T00:00:00Z",
                "selection": selection}),
        ),
    ];
    for (path, body) in requests {
        let (status, refused) = post_json(&router, &path, body, &owner).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{path}: {refused}");
        assert_eq!(refused["error"]["code"], "delivery_off", "{path}");
    }
    let queued: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM document_deliveries),
                (SELECT COUNT(*) FROM invoice_payment_reminders)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(queued, (0, 0));

    // The test app (and any deployment with delivery on) reports it on.
    let enabled = crate::app(state);
    let owner = login(&enabled, "owner", "correct-horse-battery").await;
    let (_, me) = get_json(&enabled, "/api/auth/me", &owner).await;
    assert_eq!(me["document_delivery_enabled"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn quote_activity_tracks_issue_acceptance_and_conversion() {
    use crate::domain::sales_work::quote_approval::tests::{fixture, issued};
    use crate::domain::sales_work::quote_approval::{
        QuoteBusinessScope, StaffQuoteApprove, approve_staff_quote,
    };
    use crate::domain::sales_work::{
        SalesWorkFulfillmentLine, SalesWorkFulfillmentRequest, fulfill_sales_work, get_sales_work,
    };
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let scope = QuoteBusinessScope {
        business_id: "legacy-public",
        pool: &pool,
    };
    let revision = issued(&scope, &actor, "activity").await;
    approve_staff_quote(
        &scope,
        &actor,
        &revision.quote_id,
        StaffQuoteApprove {
            idempotency_key: "activity-accept".into(),
            expected_version: revision.version,
            revision_id: revision.revision_id.clone(),
            snapshot_hash: revision.snapshot_hash.clone(),
            reason: "Customer approved by phone".into(),
        },
    )
    .await
    .unwrap();
    let accepted = get_sales_work(&pool, &revision.quote_id).await.unwrap();
    let sale = fulfill_sales_work(
        &pool,
        &actor,
        &revision.quote_id,
        SalesWorkFulfillmentRequest {
            credit_override_reason: None,
            idempotency_key: "activity-fulfill".into(),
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
    for role in [Role::Owner, Role::Cashier] {
        let events = quote_activity(&pool, &revision.quote_id, role)
            .await
            .unwrap();
        assert_chronological(&events);
        assert_eq!(
            kinds(&events),
            ["created", "issued", "accepted", "converted"],
            "{events:?}"
        );
        assert_eq!(events[1].detail.as_deref(), Some("Revision 1"));
        assert_eq!(events[2].label, "Accepted");
        assert!(events[3].label.contains(&sale.document.doc_number));
        assert_eq!(
            events[3].document_id.as_deref(),
            Some(sale.document.id.as_str())
        );
        let text = serde_json::to_string(&events).unwrap();
        assert!(
            !text.contains("INTERNAL SECRET"),
            "quote memo must not leak"
        );
    }
    let invoice_events = invoice_activity(&pool, &sale.document.id, Role::Owner)
        .await
        .unwrap();
    assert_eq!(invoice_events[0].kind, "posted");
    assert!(
        invoice_events[0]
            .detail
            .as_deref()
            .unwrap()
            .contains(&format!("from quote {}", accepted.work_number)),
        "{invoice_events:?}"
    );
    assert!(
        quote_activity(&pool, "missing-quote", Role::Owner)
            .await
            .is_err()
    );
}

const PNG_1X1: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async fn share_token(
    router: &Router,
    document_id: &str,
    key: &str,
    owner: &SessionCookies,
) -> (String, String) {
    let (status, created) = post_json(
        router,
        &format!("/api/documents/{document_id}/share-links"),
        serde_json::json!({"idempotency_key": key}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let token = created["url"]
        .as_str()
        .unwrap()
        .split("#token=")
        .nth(1)
        .unwrap()
        .to_owned();
    (created["id"].as_str().unwrap().to_owned(), token)
}

async fn link_counts(router: &Router, document_id: &str, owner: &SessionCookies) -> (i64, i64) {
    let (status, listed) = get_json(
        router,
        &format!("/api/documents/{document_id}/share-links"),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    (
        listed[0]["view_count"].as_i64().unwrap(),
        listed[0]["download_count"].as_i64().unwrap(),
    )
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn invoice_public_logo_serves_frozen_bytes_without_counting() {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use sha2::{Digest, Sha256};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let mut state = AppState::for_tests(DatabaseState::Configured(pool.clone()));
    state.lifecycle.email.public_app_url = "http://localhost:5173".into();
    let router = crate::app(state);
    crate::test_support::wait_until_ready(&router).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;

    // Issued before any logo exists: the link is valid but nothing was frozen.
    let plain = post_sale(&pool, &actor, true, sale("logo-plain", "on_account"))
        .await
        .unwrap();
    let (_, plain_token) = share_token(&router, &plain.id, "logo-plain-link", &owner).await;
    let plain_logo = format!(
        "/api/public/businesses/legacy-public/invoices/{}/logo",
        plain.id
    );
    let response = public_get(&router, &plain_logo, &plain_token).await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_private(&response);
    let (_, text) = body_text(response).await;
    let error: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(error["error"]["code"], "not_found", "{text}");
    assert_eq!(link_counts(&router, &plain.id, &owner).await, (0, 0));

    // Issued with a logo: the frozen bytes are served behind the bearer.
    let version: i32 =
        sqlx::query_scalar("SELECT configuration_version FROM shop_settings WHERE id=1")
            .fetch_one(&pool)
            .await
            .unwrap();
    crate::domain::document_settings::upload_logo(
        &pool,
        &actor,
        crate::domain::document_settings::LogoUpload {
            expected_version: version,
            logo_base64: PNG_1X1.into(),
            logo_mime: "image/png".into(),
        },
    )
    .await
    .unwrap();
    let png = STANDARD.decode(PNG_1X1).unwrap();
    let branded = post_sale(&pool, &actor, true, sale("logo-branded", "on_account"))
        .await
        .unwrap();
    let (link_id, token) = share_token(&router, &branded.id, "logo-branded-link", &owner).await;
    let public_path = format!(
        "/api/public/businesses/legacy-public/invoices/{}",
        branded.id
    );
    let logo_path = format!("{public_path}/logo");
    let view = public_get(&router, &public_path, &token).await;
    assert_eq!(view.status(), StatusCode::OK);
    let (_, text) = body_text(view).await;
    let view: serde_json::Value = serde_json::from_str(&text).unwrap();
    let frozen = &view["render_document"]["issuer_presentation"]["logo"];
    assert_eq!(frozen["sha256"], hex::encode(Sha256::digest(&png)));
    assert_eq!(link_counts(&router, &branded.id, &owner).await, (1, 0));

    // Removing the current logo later does not change what the invoice froze.
    let version: i32 =
        sqlx::query_scalar("SELECT configuration_version FROM shop_settings WHERE id=1")
            .fetch_one(&pool)
            .await
            .unwrap();
    crate::domain::document_settings::remove_logo(
        &pool,
        &actor,
        crate::domain::document_settings::LogoRemove {
            expected_version: version,
        },
    )
    .await
    .unwrap();
    for _ in 0..2 {
        let response = public_get(&router, &logo_path, &token).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_private(&response);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(
            response.headers()[header::CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(bytes.as_ref(), png.as_slice());
    }
    // Logo fetches are verify-only: neither views nor downloads are counted.
    assert_eq!(link_counts(&router, &branded.id, &owner).await, (1, 0));

    // Uniform link failures: wrong document, wrong business, malformed token,
    // a token bound to another invoice, and no bearer at all.
    for (path, bearer) in [
        (plain_logo.clone(), token.clone()),
        (
            format!(
                "/api/public/businesses/other-business/invoices/{}/logo",
                branded.id
            ),
            token.clone(),
        ),
        (logo_path.clone(), "A".repeat(43)),
        (logo_path.clone(), plain_token.clone()),
    ] {
        let response = public_get(&router, &path, &bearer).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        assert_private(&response);
        let (_, text) = body_text(response).await;
        assert!(text.contains("invoice_link_unavailable"), "{text}");
        assert!(!text.contains(&bearer));
    }
    let anonymous = router
        .clone()
        .oneshot(
            Request::builder()
                .uri(&logo_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(anonymous.status(), StatusCode::NOT_FOUND);
    assert_private(&anonymous);

    // Expired link: 404 invoice_link_unavailable.
    let (expiring_id, expiring_token) =
        share_token(&router, &branded.id, "logo-expiring-link", &owner).await;
    assert_eq!(
        public_get(&router, &logo_path, &expiring_token)
            .await
            .status(),
        StatusCode::OK
    );
    let mut rewind = pool.begin().await.unwrap();
    sqlx::query("ALTER TABLE invoice_share_links DISABLE TRIGGER invoice_share_links_guard")
        .execute(&mut *rewind)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE invoice_share_links SET created_at=clock_timestamp()-interval '2 days',
             expires_at=clock_timestamp()-interval '1 day' WHERE id=$1",
    )
    .bind(&expiring_id)
    .execute(&mut *rewind)
    .await
    .unwrap();
    sqlx::query("ALTER TABLE invoice_share_links ENABLE TRIGGER invoice_share_links_guard")
        .execute(&mut *rewind)
        .await
        .unwrap();
    rewind.commit().await.unwrap();
    let (status, text) = body_text(public_get(&router, &logo_path, &expiring_token).await).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(text.contains("invoice_link_unavailable"), "{text}");

    // Revoked link: 404 invoice_link_unavailable.
    let (status, revoked) = post_json(
        &router,
        &format!("/api/documents/{}/share-links/{link_id}/revoke", branded.id),
        serde_json::json!({}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{revoked}");
    let (status, text) = body_text(public_get(&router, &logo_path, &token).await).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(text.contains("invoice_link_unavailable"), "{text}");
    // Logo fetches (served, expired or revoked) were never counted.
    for (id, expected) in [(&link_id, (1, 0)), (&expiring_id, (0, 0))] {
        let counts: (i32, i32) = sqlx::query_as(
            "SELECT view_count, download_count FROM invoice_share_links WHERE id=$1",
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(counts, expected, "{id}");
    }
    pool.close().await;
}

/// Records the HTML handed to the renderer; returns synthetic PDF bytes only.
#[derive(Default)]
struct HtmlCapturingRenderer(Mutex<Vec<String>>);
impl crate::document_delivery::render::PdfRenderer for HtmlCapturingRenderer {
    fn render(&self, html: &str) -> DeliveryResult<Vec<u8>> {
        self.0.lock().unwrap().push(html.to_owned());
        Ok(b"%PDF-1.4\nsynthetic branded fixture only\n%%EOF\n".to_vec())
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn invoice_public_pdf_renders_frozen_logo_on_cache_miss() {
    use base64::{Engine as _, engine::general_purpose::STANDARD};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let mut state = AppState::for_tests(DatabaseState::Configured(pool.clone()));
    state.lifecycle.email.public_app_url = "http://localhost:5173".into();
    let renderer = Arc::new(HtmlCapturingRenderer::default());
    let router = crate::http::router_with_document_dependencies(
        state.clone(),
        crate::http::document_delivery::DocumentDeliveryDependencies {
            snapshot_source: Arc::new(
                crate::document_delivery::snapshot_adapter::LedgerSnapshotSource,
            ),
            renderer: Some(renderer.clone()),
            delivery_enabled: true,
        },
    );
    crate::test_support::wait_until_ready(&router).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;

    // Issued with a logo, so the snapshot freezes it.
    let version: i32 =
        sqlx::query_scalar("SELECT configuration_version FROM shop_settings WHERE id=1")
            .fetch_one(&pool)
            .await
            .unwrap();
    crate::domain::document_settings::upload_logo(
        &pool,
        &actor,
        crate::domain::document_settings::LogoUpload {
            expected_version: version,
            logo_base64: PNG_1X1.into(),
            logo_mime: "image/png".into(),
        },
    )
    .await
    .unwrap();
    let branded = post_sale(&pool, &actor, true, sale("pdf-branded", "on_account"))
        .await
        .unwrap();
    let (_, token) = share_token(&router, &branded.id, "pdf-branded-link", &owner).await;
    let artifact_count = || async {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM document_artifacts WHERE document_id=$1")
            .bind(&branded.id)
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    assert_eq!(artifact_count().await, 0, "no cached artifact yet");

    let pdf_path = format!(
        "/api/public/businesses/legacy-public/invoices/{}/pdf",
        branded.id
    );
    for _ in 0..2 {
        let response = public_get(&router, &pdf_path, &token).await;
        let (status, body) = body_text(response).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body.starts_with("%PDF"));
    }
    // Rendered once with the frozen logo, then reused from the artifact.
    let rendered = renderer.0.lock().unwrap().clone();
    assert_eq!(rendered.len(), 1);
    let png = STANDARD.decode(PNG_1X1).unwrap();
    let data_url = format!("data:image/png;base64,{}", STANDARD.encode(&png));
    assert!(
        rendered[0].contains(&data_url),
        "renderer HTML lacks the logo"
    );
    assert_eq!(artifact_count().await, 1);
    // Two downloads in one window count once; a later window counts again.
    assert_eq!(link_counts(&router, &branded.id, &owner).await, (0, 1));
    sqlx::query(
        "UPDATE invoice_share_links SET last_downloaded_at = clock_timestamp() - interval '2 minutes'
         WHERE document_id = $1",
    )
    .bind(&branded.id)
    .execute(&pool)
    .await
    .unwrap();
    let response = public_get(&router, &pdf_path, &token).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(link_counts(&router, &branded.id, &owner).await, (0, 2));
    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn invoice_public_link_expiring_during_lock_wait_is_unavailable() {
    use std::time::Duration;

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let mut state = AppState::for_tests(DatabaseState::Configured(pool.clone()));
    state.lifecycle.email.public_app_url = "http://localhost:5173".into();
    let router = crate::app(state);
    crate::test_support::wait_until_ready(&router).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;
    let invoice = post_sale(&pool, &actor, true, sale("expiry-race", "on_account"))
        .await
        .unwrap();
    let (link_id, token) = share_token(&router, &invoice.id, "expiry-race-link", &owner).await;

    // The link expires a few seconds from now (identity is otherwise immutable).
    let mut rewind = pool.begin().await.unwrap();
    sqlx::query("ALTER TABLE invoice_share_links DISABLE TRIGGER invoice_share_links_guard")
        .execute(&mut *rewind)
        .await
        .unwrap();
    sqlx::query(
        "UPDATE invoice_share_links SET expires_at=clock_timestamp()+interval '3 seconds'
         WHERE id=$1",
    )
    .bind(&link_id)
    .execute(&mut *rewind)
    .await
    .unwrap();
    sqlx::query("ALTER TABLE invoice_share_links ENABLE TRIGGER invoice_share_links_guard")
        .execute(&mut *rewind)
        .await
        .unwrap();
    rewind.commit().await.unwrap();

    // Hold the invoice row so the public view passes the link check, then
    // waits on the document share lock until after the link has expired.
    let mut holder = pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM documents WHERE id=$1 FOR UPDATE")
        .bind(&invoice.id)
        .execute(&mut *holder)
        .await
        .unwrap();
    let path = format!(
        "/api/public/businesses/legacy-public/invoices/{}",
        invoice.id
    );
    let request = {
        let router = router.clone();
        let token = token.clone();
        tokio::spawn(async move { public_get(&router, &path, &token).await })
    };
    let mut waiting = false;
    for _ in 0..40 {
        let (blocked, live): (bool, bool) = sqlx::query_as(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                     WHERE wait_event_type='Lock' AND query LIKE '%FOR SHARE OF d%'),
                    (SELECT expires_at > clock_timestamp() FROM invoice_share_links WHERE id=$1)",
        )
        .bind(&link_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        if blocked {
            assert!(live, "the view must reach the lock wait before expiry");
            waiting = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(waiting, "the public view never waited on the invoice lock");
    loop {
        let expired: bool = sqlx::query_scalar(
            "SELECT expires_at <= clock_timestamp() FROM invoice_share_links WHERE id=$1",
        )
        .bind(&link_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        if expired {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    holder.rollback().await.unwrap();

    let response = request.await.unwrap();
    assert_private(&response);
    let (status, text) = body_text(response).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
    assert!(text.contains("invoice_link_unavailable"), "{text}");
    // Nothing was counted after expiry.
    let counts: (i32, i32) =
        sqlx::query_as("SELECT view_count, download_count FROM invoice_share_links WHERE id=$1")
            .bind(&link_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(counts, (0, 0));
    pool.close().await;
}

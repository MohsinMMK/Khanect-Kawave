//! Owner corrections of posted invoices (migration 0084) on owned disposable
//! PostgreSQL only. Never run against a developer or production database:
//! `cargo test live_tests_invoice_corrections -- --ignored --test-threads=1`.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::live_tests_staff_permissions::{STAFF_PASSWORD, managed_member};
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
};
use crate::{AppState, app, bootstrap_owner};

const OWNER_PASSWORD: &str = "correct-horse-battery";
const ACCOUNTANT_PASSWORD: &str = "books-password-1";

async fn call(
    router: &axum::Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn get(router: &axum::Router, path: &str, cookies: &SessionCookies) -> (StatusCode, Value) {
    let response = crate::test_support::get_authed(router.clone(), path, cookies).await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn login(router: &axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username":username,"password":password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

const FIXTURE: &str = "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('fix-period','Fix','1900-01-01','2200-12-31','open');
    INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('fix-amal','Amal Trading',TRUE,FALSE,TRUE);
    INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('fix-badr','Badr Mobiles',TRUE,FALSE,TRUE);
    INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('fix-supplier','Fix Supplier',FALSE,TRUE,TRUE);
    INSERT INTO services(id,name,is_active,base_selling_price) VALUES('fix-service','Fix service',TRUE,100.00);";

fn on_account(key: &str, party: Option<&str>, method: &str) -> Value {
    json!({"idempotency_key":key,"period_id":"fix-period","party_id":party,
        "customer_reference":"PO-1",
        "lines":[{"kind":"service","service_id":"fix-service","unit_price":"100.00"}],
        "settlements":[{"method":method,"amount":"100.00"}]})
}

async fn business_date(pool: &PgPool, days: i32) -> String {
    sqlx::query_scalar(
        "SELECT to_char((clock_timestamp() AT TIME ZONE business_time_zone())::date + $1, 'YYYY-MM-DD')",
    )
    .bind(days)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// A fresh idempotency key per attempt, as the side panel makes one.
fn attempt_key() -> String {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    format!(
        "correction-{}",
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    )
}

/// The current wanted state of an invoice, as the side panel would send it.
fn wanted(document: &Value, password: &str) -> Value {
    let render = &document["render_document"];
    json!({
        "idempotency_key": attempt_key(),
        "expected_snapshot_version": render["snapshot_version"],
        "party_id": render["party_id"],
        "due_on": render["terms"]["due_on"],
        "customer_reference": render["presentation"]["customer_reference"],
        "customer_notes": render["presentation"]["customer_notes"],
        "reason": "Customer asked for the correct company",
        "current_password": password,
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable invoice-correction integrations"]
async fn legacy_owner_corrects_posted_invoice_with_sealed_revision() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", OWNER_PASSWORD)
        .await
        .unwrap();
    sqlx::raw_sql(FIXTURE).execute(&pool).await.unwrap();
    let owner = login(&router, "owner", OWNER_PASSWORD).await;
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/users",
        json!({"username":"books","password":ACCOUNTANT_PASSWORD,"role":"accountant"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let books = login(&router, "books", ACCOUNTANT_PASSWORD).await;
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/users",
        json!({"username":"till","password":ACCOUNTANT_PASSWORD,"role":"cashier"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let till = login(&router, "till", ACCOUNTANT_PASSWORD).await;

    let (status, sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        on_account("fix-sale-1", Some("fix-amal"), "on_account"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let id = sale["id"].as_str().unwrap().to_owned();
    let path = format!("/api/documents/{id}/corrections");
    let original_digest = sale["render_document_sha256"].clone();
    assert_eq!(sale["render_document"]["snapshot_version"], 1);
    let due = business_date(&pool, 30).await;

    let mut change = wanted(&sale, OWNER_PASSWORD);
    change["party_id"] = json!("fix-badr");
    change["due_on"] = json!(due);
    change["customer_reference"] = json!("PO-2");
    change["customer_notes"] = json!("Deliver to the Doha branch");

    // Only the owner, with the current password, on the version they saw.
    let (status, _) = call(&router, Method::POST, &path, change.clone(), &books).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = get(&router, &format!("{path}/date-window"), &books).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let mut wrong = change.clone();
    wrong["current_password"] = json!("not the owner password");
    let (status, _) = call(&router, Method::POST, &path, wrong, &owner).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, body) = call(
        &router,
        Method::POST,
        &path,
        wanted(&sale, OWNER_PASSWORD),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let mut early = change.clone();
    early["due_on"] = json!(business_date(&pool, -1).await);
    let (status, body) = call(&router, Method::POST, &path, early, &owner).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let mut supplier = change.clone();
    supplier["party_id"] = json!("fix-supplier");
    let (status, _) = call(&router, Method::POST, &path, supplier, &owner).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let mut no_reason = change.clone();
    no_reason["reason"] = json!("  ");
    let (status, _) = call(&router, Method::POST, &path, no_reason, &owner).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, corrected) = call(&router, Method::POST, &path, change.clone(), &owner).await;
    assert_eq!(status, StatusCode::OK, "{corrected}");
    let render = &corrected["render_document"];
    assert_eq!(render["snapshot_version"], 2);
    assert_eq!(render["party_id"], "fix-badr");
    assert_eq!(render["customer"]["name"], "Badr Mobiles");
    assert_eq!(render["terms"]["due_on"], due.as_str());
    assert_eq!(render["terms"]["provenance"], "owner_correction");
    assert_eq!(render["presentation"]["customer_reference"], "PO-2");
    assert_eq!(
        render["presentation"]["customer_notes"],
        "Deliver to the Doha branch"
    );
    assert_eq!(render["amounts"], sale["render_document"]["amounts"]);
    assert_eq!(render["lines"], sale["render_document"]["lines"]);
    assert_eq!(
        render["document_number"],
        sale["render_document"]["document_number"]
    );
    assert_ne!(corrected["render_document_sha256"], original_digest);
    assert_eq!(corrected["party_id"], "fix-badr");

    // Every party column moved together; amounts and the first seal did not.
    let (journal_parties, entry): (Vec<String>, (String, String, i32, String, String)) = (
        sqlx::query_scalar(
            "SELECT DISTINCT jl.party_id FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
             WHERE j.document_id=$1 AND jl.party_id IS NOT NULL",
        )
        .bind(&id)
        .fetch_all(&pool)
        .await
        .unwrap(),
        sqlx::query_as(
            "SELECT party_id, to_char(due_on,'YYYY-MM-DD'), payment_terms_days_snapshot,
                    payment_terms_snapshot_source, open_amount::text
             FROM subledger_entries WHERE document_id=$1",
        )
        .bind(&id)
        .fetch_one(&pool)
        .await
        .unwrap(),
    );
    assert_eq!(journal_parties, ["fix-badr"]);
    assert_eq!(
        entry,
        (
            "fix-badr".into(),
            due.clone(),
            30,
            "owner_correction".into(),
            "100.00".into()
        )
    );
    let first_seal: i32 = sqlx::query_scalar(
        "SELECT (render_document->>'snapshot_version')::int FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(first_seal, 1);
    let audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE action='document.correct' AND entity_id=$1",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit["before"]["party_id"], "fix-amal");
    assert_eq!(audit["after"]["party_id"], "fix-badr");
    assert_eq!(audit["revision"], 2);

    // The register and activity read the corrected invoice.
    let (_, page) = get(
        &router,
        "/api/documents/page?scope=sale&search=Badr",
        &owner,
    )
    .await;
    let rows = page["rows"].as_array().unwrap();
    assert!(
        rows.iter().any(|row| row["id"] == id.as_str()
            && row["party_name"] == "Badr Mobiles"
            && row["party_name_provenance"] == "owner_correction"),
        "{page}"
    );
    let (_, activity) = get(&router, &format!("/api/documents/{id}/activity"), &owner).await;
    assert!(
        activity
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "corrected"
                && event["detail"] == "Reason: Customer asked for the correct company"),
        "{activity}"
    );
    // Cashiers see that the invoice changed, not the owner's reason.
    let (status, activity) = get(&router, &format!("/api/documents/{id}/activity"), &till).await;
    assert_eq!(status, StatusCode::OK, "{activity}");
    let cashier_correction = activity
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["kind"] == "corrected")
        .cloned()
        .expect("correction event");
    assert!(cashier_correction.get("detail").is_none(), "{activity}");

    // A retry of the same attempt changes nothing and answers as before; the
    // same key with other facts is refused.
    let (status, replay) = call(&router, Method::POST, &path, change.clone(), &owner).await;
    assert_eq!(status, StatusCode::OK, "{replay}");
    assert_eq!(replay["render_document"]["snapshot_version"], 2);
    let corrections: i64 =
        sqlx::query_scalar("SELECT count(*) FROM document_corrections WHERE document_id=$1")
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(corrections, 1);
    let mut reused = change.clone();
    reused["customer_reference"] = json!("PO-3");
    let (status, body) = call(&router, Method::POST, &path, reused, &owner).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "idempotency_mismatch");

    // The old version is stale; a second edit builds on revision 2.
    let mut stale = change.clone();
    stale["idempotency_key"] = json!(attempt_key());
    let (status, body) = call(&router, Method::POST, &path, stale, &owner).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "version_conflict");
    let mut notes_only = wanted(&corrected, OWNER_PASSWORD);
    notes_only["customer_notes"] = Value::Null;
    let (status, second) = call(&router, Method::POST, &path, notes_only, &owner).await;
    assert_eq!(status, StatusCode::OK, "{second}");
    assert_eq!(second["render_document"]["snapshot_version"], 3);
    assert_eq!(second["render_document"]["terms"]["due_on"], due.as_str());
    assert!(second["render_document"]["presentation"]["customer_notes"].is_null());

    // Outside a correction the database still refuses every change.
    for statement in [
        "UPDATE documents SET party_id='fix-amal' WHERE id=$1",
        "UPDATE journal_lines SET party_id='fix-amal' WHERE journal_id IN (SELECT id FROM journals WHERE document_id=$1)",
        "UPDATE subledger_entries SET party_id='fix-amal' WHERE document_id=$1",
        "UPDATE subledger_entries SET due_on=due_on+1 WHERE document_id=$1",
    ] {
        let error = sqlx::query(statement).bind(&id).execute(&pool).await;
        assert!(error.is_err(), "{statement} must be refused");
    }

    // A payment, a walk-in sale and a reversed sale cannot be edited.
    let (status, paid) = call(
        &router,
        Method::POST,
        "/api/sales",
        on_account("fix-sale-2", Some("fix-amal"), "on_account"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let paid_id = paid["id"].as_str().unwrap();
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/receipts",
        json!({"idempotency_key":"fix-receipt","period_id":"fix-period","party_id":"fix-amal",
            "settlements":[{"method":"bank_transfer","amount":"40.00"}],
            "allocations":[{"document_id":paid_id,"amount":"40.00"}]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let mut on_paid = wanted(&paid, OWNER_PASSWORD);
    on_paid["customer_reference"] = json!("PO-9");
    let (status, body) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{paid_id}/corrections"),
        on_paid,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "correction_not_allowed");

    let (status, walk_in) = call(
        &router,
        Method::POST,
        "/api/sales",
        on_account("fix-sale-3", None, "bank_transfer"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{walk_in}");
    let walk_in_id = walk_in["id"].as_str().unwrap();
    let mut named = wanted(&walk_in, OWNER_PASSWORD);
    named["party_id"] = json!("fix-amal");
    let (status, body) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{walk_in_id}/corrections"),
        named,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    let mut reference = wanted(&walk_in, OWNER_PASSWORD);
    reference["customer_reference"] = json!("Counter receipt 12");
    let (status, body) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{walk_in_id}/corrections"),
        reference,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["render_document"]["presentation"]["customer_reference"],
        "Counter receipt 12"
    );

    // A customer's sale paid in full at the sale owes nothing, but its
    // payment still belongs to that customer, so the customer cannot move.
    let (status, settled) = call(
        &router,
        Method::POST,
        "/api/sales",
        on_account("fix-sale-4", Some("fix-amal"), "bank_transfer"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{settled}");
    let settled_id = settled["id"].as_str().unwrap();
    // A customer's invoice cannot become walk-in, with its own message.
    let mut unnamed = wanted(&settled, OWNER_PASSWORD);
    unnamed["party_id"] = Value::Null;
    let (status, body) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{settled_id}/corrections"),
        unnamed,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert!(
        body["error"]["message"]
            .as_str()
            .is_some_and(|message| message.contains("keeps a customer")),
        "{body}"
    );
    let mut moved = wanted(&settled, OWNER_PASSWORD);
    moved["party_id"] = json!("fix-badr");
    let (status, body) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{settled_id}/corrections"),
        moved,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "correction_not_allowed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable invoice-correction integrations"]
async fn managed_admin_alone_corrects_posted_invoice() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let business = uuid::Uuid::new_v4().to_string();
    {
        let control = crate::db::require_pool(&state.control).unwrap();
        let base = state.database_url.as_deref().unwrap().parse().unwrap();
        crate::tenancy::provision_business_with_id(
            control,
            &base,
            &business,
            "Corrections shop",
            &state.tenants,
        )
        .await
        .unwrap();
    }
    let admin = managed_member(&state, &business, "admin@example.com", CanonicalRole::Admin).await;
    let manager = managed_member(
        &state,
        &business,
        "manager@example.com",
        CanonicalRole::Accountant,
    )
    .await;
    let router = app(state.clone());
    let tenant: PgPool = {
        let control = crate::db::require_pool(&state.control).unwrap();
        let base = state.database_url.as_deref().unwrap().parse().unwrap();
        state
            .tenants
            .acquire(control, &base, &business)
            .await
            .unwrap()
            .pool()
            .clone()
    };
    sqlx::raw_sql(FIXTURE).execute(&tenant).await.unwrap();

    let (status, sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        on_account("managed-sale", Some("fix-amal"), "on_account"),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let path = format!(
        "/api/documents/{}/corrections",
        sale["id"].as_str().unwrap()
    );
    let mut change = wanted(&sale, STAFF_PASSWORD);
    change["party_id"] = json!("fix-badr");

    let (status, _) = call(
        &router,
        Method::POST,
        &path,
        change.clone(),
        &manager.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let mut wrong = change.clone();
    wrong["current_password"] = json!("not the admin password");
    let (status, _) = call(&router, Method::POST, &path, wrong, &admin.cookies).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, corrected) = call(&router, Method::POST, &path, change, &admin.cookies).await;
    assert_eq!(status, StatusCode::OK, "{corrected}");
    assert_eq!(
        corrected["render_document"]["customer"]["name"],
        "Badr Mobiles"
    );
    let audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE action='document.correct' AND entity_id=$1",
    )
    .bind(sale["id"].as_str().unwrap())
    .fetch_one(&tenant)
    .await
    .unwrap();
    assert_eq!(audit["business_id"], business.as_str());
}

fn dated(key: &str, method: &str, date: &str) -> Value {
    let mut sale = on_account(key, Some("fix-amal"), method);
    sale["transaction_date"] = json!(date);
    sale["backdate_reason"] = json!("Entered late from the paper book");
    sale
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable invoice-correction integrations"]
async fn owner_moves_invoice_date_inside_its_window() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", OWNER_PASSWORD)
        .await
        .unwrap();
    sqlx::raw_sql(FIXTURE).execute(&pool).await.unwrap();
    let owner = login(&router, "owner", OWNER_PASSWORD).await;
    let day = |offset| business_date(&pool, offset);
    let (first, middle, last) = (day(-10).await, day(-5).await, day(-2).await);

    // Sale B also sells a stocked case, so its cost events move with it.
    let created = |path: &'static str, body: Value| {
        let (router, owner) = (&router, &owner);
        async move {
            let (status, body) = call(router, Method::POST, path, body, owner).await;
            assert!(status.is_success(), "{path}: {status} {body}");
            body["id"].as_str().unwrap().to_owned()
        }
    };
    let product = created("/api/products", json!({"name": "Case", "brand": "Acme"})).await;
    let (status, variant) = call(
        &router,
        Method::POST,
        &format!("/api/products/{product}/variants"),
        json!({"sku": "CASE-D", "name": "CASE-D", "tracking_mode": "quantity",
               "condition_default": "new"}),
        &owner,
    )
    .await;
    assert!(status.is_success(), "{variant}");
    let case = variant["id"].as_str().unwrap().to_owned();
    created(
        "/api/purchases",
        json!({"idempotency_key": "date-stock", "period_id": "fix-period",
               "party_id": "fix-supplier", "source": "supplier",
               "transaction_date": day(-12).await,
               "backdate_reason": "Entered late from the paper book",
               "accessories": [{"variant_id": case, "quantity": "5", "unit_cost": "20.00"}],
               "settlements": [{"method": "on_account", "amount": "100.00"}]}),
    )
    .await;

    let mut ids = Vec::new();
    for (key, method, date) in [
        ("date-a", "bank_transfer", &first),
        ("date-b", "on_account", &middle),
        ("date-c", "on_account", &last),
    ] {
        let (status, sale) = call(
            &router,
            Method::POST,
            "/api/sales",
            if key == "date-b" {
                let mut body = dated(key, method, date);
                body["lines"].as_array_mut().unwrap().push(json!({
                    "kind": "accessory", "variant_id": case, "quantity": "1",
                    "unit_price": "50.00"}));
                body["settlements"][0]["amount"] = json!("150.00");
                body
            } else {
                dated(key, method, date)
            },
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{sale}");
        ids.push(sale);
    }
    let sale = ids[1].clone();
    let id = sale["id"].as_str().unwrap().to_owned();
    let path = format!("/api/documents/{id}/corrections");

    // The window runs from the sale before to the sale after.
    let (status, window) = get(&router, &format!("{path}/date-window"), &owner).await;
    assert_eq!(status, StatusCode::OK, "{window}");
    assert_eq!(window["invoice_date"], middle.as_str());
    assert_eq!(window["earliest"], first.as_str());
    assert_eq!(window["latest"], last.as_str());
    assert!(window["refusal"].is_null());

    for outside in [day(-11).await, day(-1).await] {
        let mut change = wanted(&sale, OWNER_PASSWORD);
        change["invoice_date"] = json!(outside);
        let (status, body) = call(&router, Method::POST, &path, change, &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    // Inside it the sale, its journals and its stock rows move together. The
    // editor sends the due date shifted by the same three days, as the side
    // panel does; that is still a pure shift, so the terms keep their source.
    let due_before = sale["render_document"]["terms"]["due_on"]
        .as_str()
        .expect("an on-account sale has a due date")
        .to_owned();
    let shifted: String = sqlx::query_scalar("SELECT to_char($1::date - 3, 'YYYY-MM-DD')")
        .bind(&due_before)
        .fetch_one(&pool)
        .await
        .unwrap();
    let moved = day(-8).await;
    let mut change = wanted(&sale, OWNER_PASSWORD);
    change["invoice_date"] = json!(moved);
    change["due_on"] = json!(shifted);
    change["reason"] = json!("Invoice was issued on the earlier day");
    let (status, corrected) = call(&router, Method::POST, &path, change, &owner).await;
    assert_eq!(status, StatusCode::OK, "{corrected}");
    let render = &corrected["render_document"];
    assert_eq!(render["transaction_date"], moved.as_str());
    assert_eq!(render["transaction_date_source"], "explicit");
    assert_eq!(render["amounts"], sale["render_document"]["amounts"]);
    assert_eq!(
        render["terms"]["provenance"],
        sale["render_document"]["terms"]["provenance"]
    );
    assert_eq!(
        render["terms"]["payment_terms_days"],
        sale["render_document"]["terms"]["payment_terms_days"]
    );
    assert_eq!(render["terms"]["due_on"], shifted.as_str());
    let terms_source: (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT payment_terms_snapshot_source, to_char(due_on,'YYYY-MM-DD')
         FROM subledger_entries WHERE document_id=$1",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(terms_source.0.as_deref(), Some("captured_at_posting"));
    assert_eq!(terms_source.1.as_deref(), Some(shifted.as_str()));
    let stale: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM documents WHERE id=$1 AND transaction_date<>$2::date)
              + (SELECT COUNT(*) FROM journals WHERE document_id=$1 AND transaction_date<>$2::date)
              + (SELECT COUNT(*) FROM stock_cost_events WHERE document_id=$1 AND transaction_date<>$2::date)
              + (SELECT COUNT(*) FROM recorded_settlements WHERE document_id=$1 AND transaction_date<>$2::date)",
    )
    .bind(&id)
    .bind(&moved)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stale, 0);
    let moved_rows: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM stock_cost_events WHERE document_id=$1 AND transaction_date_source='explicit'",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(moved_rows > 0, "the stocked line has cost events");
    let audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE action='document.correct' AND entity_id=$1",
    )
    .bind(&id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit["before"]["invoice_date"], middle.as_str());
    assert_eq!(audit["after"]["invoice_date"], moved.as_str());
    let (_, activity) = get(&router, &format!("/api/documents/{id}/activity"), &owner).await;
    assert!(
        activity
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "corrected"
                && event["label"]
                    .as_str()
                    .is_some_and(|label| label.contains("invoice date"))),
        "{activity}"
    );

    // With the terms source kept, the receivable's due date may move only by
    // the corrected invoice-date shift (0089); any other move is refused.
    for (due_move, allowed) in [(-3, true), (-1, false)] {
        let mut tx = pool.begin().await.unwrap();
        sqlx::query(
            "INSERT INTO document_corrections
                (id, document_id, revision, corrected_by_user_id, reason, before_facts, after_facts)
             SELECT 'probe-shift', $1,
                (SELECT COALESCE(MAX(revision), 1) + 1 FROM document_corrections WHERE document_id = $1),
                (SELECT id FROM users WHERE username = 'owner'), 'Probe the due-date guard',
                jsonb_build_object('party_id', s.party_id, 'invoice_date', $2::date, 'due_on', s.due_on),
                jsonb_build_object('party_id', s.party_id, 'invoice_date', $2::date - 3,
                    'due_on', s.due_on + $3::int)
             FROM subledger_entries s WHERE s.document_id = $1",
        )
        .bind(&id)
        .bind(&moved)
        .bind(due_move)
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::query("SELECT set_config('khanect.document_correction', 'probe-shift', true)")
            .execute(&mut *tx)
            .await
            .unwrap();
        let result = sqlx::query(
            "UPDATE subledger_entries SET due_on = due_on + $2::int WHERE document_id = $1",
        )
        .bind(&id)
        .bind(due_move)
        .execute(&mut *tx)
        .await;
        assert_eq!(result.is_ok(), allowed, "due date moved by {due_move} days");
        tx.rollback().await.unwrap();
    }

    // Moving the latest sale to today raises the chronology watermark.
    let latest = ids[2].clone();
    let latest_path = format!(
        "/api/documents/{}/corrections",
        latest["id"].as_str().unwrap()
    );
    let today = day(0).await;
    let (_, window) = get(&router, &format!("{latest_path}/date-window"), &owner).await;
    assert_eq!(window["latest"], today.as_str());
    // This request leaves the due date as it was; the server shifts it and
    // the terms keep their source too.
    let mut change = wanted(&latest, OWNER_PASSWORD);
    change["invoice_date"] = json!(today);
    let (status, body) = call(&router, Method::POST, &latest_path, change, &owner).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["render_document"]["terms"]["provenance"],
        latest["render_document"]["terms"]["provenance"]
    );
    assert_ne!(
        body["render_document"]["terms"]["due_on"],
        latest["render_document"]["terms"]["due_on"]
    );
    let watermark: String = sqlx::query_scalar(
        "SELECT to_char(last_date,'YYYY-MM-DD') FROM transaction_date_cursor WHERE singleton",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(watermark, today);

    // Outside a correction every date stays fixed.
    for statement in [
        "UPDATE documents SET transaction_date=transaction_date-1 WHERE id=$1",
        "UPDATE journals SET transaction_date=transaction_date-1 WHERE document_id=$1",
        "UPDATE stock_cost_events SET transaction_date=transaction_date-1 WHERE document_id=$1",
        "UPDATE recorded_settlements SET transaction_date=transaction_date-1 WHERE document_id=$1",
    ] {
        let result = sqlx::query(statement).bind(&id).execute(&pool).await;
        assert!(
            result.is_err() || result.unwrap().rows_affected() == 0,
            "{statement} must be refused"
        );
    }
}

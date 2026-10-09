//! Invoice drafts on owned disposable PostgreSQL: scope, CAS, discard, SQL
//! guard and atomic draft-linked posting. Never uses a protected database.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::domain::invoice_drafts::{
    DraftActor, DraftPostingLink, InvoiceDraftContent, InvoiceDraftCreate, InvoiceDraftLink,
    create_invoice_draft,
};
use crate::domain::sale::post_sale_authorized_dated_with_draft;
use crate::domain::transaction_date::DateInput;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
};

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

async fn login(router: &axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK, "login {username}");
    cookies_from(&response)
}

async fn fixture(pool: &sqlx::PgPool) -> String {
    bootstrap_owner(pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('draft-period','Drafts','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('draft-customer','Draft Customer',TRUE,FALSE,TRUE);
         UPDATE parties SET customer_credit_limit=50.00 WHERE id='draft-customer';
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('draft-service','Draft service',TRUE,100.00);",
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(pool)
        .await
        .unwrap()
}

fn draft_content(reference: &str) -> Value {
    json!({
        "party_id": "draft-customer",
        "customer_reference": reference,
        "customer_notes": "Deliver to gate 2.\nCall first.",
        "lines": [{"client_line_id": "l1", "kind": "service", "service_id": "draft-service",
                   "quantity": "1", "unit_price": "100.00"}],
    })
}

fn sale_body(key: &str, price: &str, method: &str, draft: Option<(&str, i64)>) -> Value {
    let mut body = json!({
        "idempotency_key": key, "period_id": "draft-period", "party_id": "draft-customer",
        "lines": [{"kind": "service", "service_id": "draft-service", "unit_price": price}],
        "settlements": [{"method": method, "amount": price}],
    });
    if let Some((id, version)) = draft {
        body["draft_id"] = json!(id);
        body["draft_version"] = json!(version);
    }
    body
}

async fn document_count(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_invoice_drafts -- --ignored --test-threads=1"]
async fn live_tests_invoice_drafts_scope_cas_discard_and_linked_posting() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    fixture(&pool).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/users",
        json!({"username": "till", "password": "cashier-pass-1", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let till = login(&router, "till", "cashier-pass-1").await;

    // Create, exact replay, changed-payload replay and strict content.
    let create = json!({"idempotency_key": "till-draft-1", "content": draft_content("PO-7")});
    let (status, draft) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        create.clone(),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{draft}");
    let draft_id = draft["id"].as_str().unwrap().to_string();
    assert_eq!(draft["status"], "open");
    assert_eq!(draft["version"], 1);
    assert_eq!(draft["line_count"], 1);
    assert_eq!(draft["estimated_gross"], "100.00");
    assert_eq!(draft["party_name"], "Draft Customer");
    assert_eq!(draft["created_by_name"], "till");
    assert_eq!(draft["content"]["customer_reference"], "PO-7");
    let (status, replay) = call(&router, Method::POST, "/api/invoice-drafts", create, &till).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replay["id"], draft_id.as_str());
    let (status, mismatch) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "till-draft-1", "content": draft_content("PO-8")}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(mismatch["error"]["code"], "idempotency_mismatch");
    let mut with_settlements = draft_content("PO-9");
    with_settlements["settlements"] = json!([{"method": "cash", "amount": "1.00"}]);
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "strict", "content": with_settlements}),
        &till,
    )
    .await;
    assert!(status.is_client_error(), "{status}");
    let mut unknown_party = draft_content("PO-9");
    unknown_party["party_id"] = json!("no-such-party");
    let (status, error) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "unknown-party", "content": unknown_party}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error["error"]["code"], "validation_failed");
    // An amount beyond the stored NUMERIC(20,2) estimate (or Decimal itself)
    // is a clean 400, never a panic or a database range error.
    for (key, quantity, price) in [
        (
            "huge-product",
            "100000000000000000000",
            "100000000000000000000",
        ),
        ("over-column", "1", "1000000000000000000.00"),
    ] {
        let (status, error) = call(
            &router,
            Method::POST,
            "/api/invoice-drafts",
            json!({"idempotency_key": key, "content": {"lines": [{
                "kind": "service", "service_id": "any-service",
                "quantity": quantity, "unit_price": price
            }]}}),
            &till,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{key} {error}");
        assert_eq!(error["error"]["code"], "invoice_draft_amount_too_large");
    }
    // Incomplete lines are accepted while editing; no estimate is invented.
    let (status, incomplete) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "incomplete", "content": {"lines": [{"kind": "accessory"}]}}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(incomplete["estimated_gross"].is_null());
    assert!(incomplete["party_id"].is_null());

    // Owner sees all; cashier sees only own; mine narrows the owner list.
    let (status, owner_draft) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "owner-draft-1", "content": draft_content("PO-OWNER")}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let owner_draft_id = owner_draft["id"].as_str().unwrap().to_string();
    let ids = |page: &Value| -> Vec<String> {
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap().to_string())
            .collect()
    };
    let (_, till_page) = call(
        &router,
        Method::GET,
        "/api/invoice-drafts/page",
        Value::Null,
        &till,
    )
    .await;
    assert_eq!(till_page["items"].as_array().unwrap().len(), 2);
    assert!(!ids(&till_page).contains(&owner_draft_id));
    let (_, owner_page) = call(
        &router,
        Method::GET,
        "/api/invoice-drafts/page",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(owner_page["items"].as_array().unwrap().len(), 3);
    assert_eq!(ids(&owner_page)[0], owner_draft_id, "newest save first");
    let (_, mine) = call(
        &router,
        Method::GET,
        "/api/invoice-drafts/page?mine=true",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(ids(&mine), vec![owner_draft_id.clone()]);
    let (_, searched) = call(
        &router,
        Method::GET,
        "/api/invoice-drafts/page?search=po-7",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(ids(&searched), vec![draft_id.clone()]);
    assert_eq!(searched["items"][0]["customer_reference"], "PO-7");
    let (_, first) = call(
        &router,
        Method::GET,
        "/api/invoice-drafts/page?limit=2",
        Value::Null,
        &owner,
    )
    .await;
    let cursor = first["next_cursor"].as_str().unwrap().to_string();
    let (_, second) = call(
        &router,
        Method::GET,
        &format!(
            "/api/invoice-drafts/page?limit=2&cursor={}",
            urlencoding(&cursor)
        ),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert!(second["next_cursor"].is_null());
    let owner_path = format!("/api/invoice-drafts/{owner_draft_id}");
    for (method, path, body) in [
        (Method::GET, owner_path.clone(), Value::Null),
        (
            Method::PUT,
            owner_path.clone(),
            json!({"expected_version": 1, "content": {}}),
        ),
        (
            Method::DELETE,
            format!("{owner_path}?expected_version=1"),
            Value::Null,
        ),
    ] {
        let (status, body) = call(&router, method.clone(), &path, body, &till).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {body}");
    }
    let till_path = format!("/api/invoice-drafts/{draft_id}");
    let (status, _) = call(&router, Method::GET, &till_path, Value::Null, &owner).await;
    assert_eq!(status, StatusCode::OK);

    // Autosave CAS: one version step per save, stale versions conflict.
    let mut edited = draft_content("PO-7");
    edited["memo"] = json!("internal note");
    let (status, saved) = call(
        &router,
        Method::PUT,
        &till_path,
        json!({"expected_version": 1, "content": edited.clone()}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["version"], 2);
    let (status, stale) = call(
        &router,
        Method::PUT,
        &till_path,
        json!({"expected_version": 1, "content": edited.clone()}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(stale["error"]["code"], "invoice_draft_changed");
    let (status, owner_saved) = call(
        &router,
        Method::PUT,
        &till_path,
        json!({"expected_version": 2, "content": edited}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(owner_saved["version"], 3);
    assert_ne!(
        owner_saved["updated_by_user_id"],
        owner_saved["created_by_user_id"]
    );
    let audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE entity_type='invoice_draft' AND entity_id=$1",
    )
    .bind(&draft_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audits, 1, "autosave updates are not audited");

    // Discard: stale version conflicts, repeat succeeds, closed is immutable.
    let (status, error) = call(
        &router,
        Method::DELETE,
        &format!("{owner_path}?expected_version=9"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "invoice_draft_changed");
    for _ in 0..2 {
        let (status, _) = call(
            &router,
            Method::DELETE,
            &format!("{owner_path}?expected_version=1"),
            Value::Null,
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let (_, discarded) = call(&router, Method::GET, &owner_path, Value::Null, &owner).await;
    assert_eq!(discarded["status"], "discarded");
    assert_eq!(discarded["version"], 2);
    assert!(discarded["discarded_at"].is_string());
    let (status, closed) = call(
        &router,
        Method::PUT,
        &owner_path,
        json!({"expected_version": 2, "content": {}}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(closed["error"]["code"], "invoice_draft_closed");
    let (_, owner_page) = call(
        &router,
        Method::GET,
        "/api/invoice-drafts/page",
        Value::Null,
        &owner,
    )
    .await;
    assert!(!ids(&owner_page).contains(&owner_draft_id));

    // Draft-linked posting failures write nothing and leave the draft open.
    let before = document_count(&pool).await;
    let failures = [
        (
            sale_body(
                "sale-stale",
                "100.00",
                "bank_transfer",
                Some((&draft_id, 2)),
            ),
            StatusCode::CONFLICT,
            "invoice_draft_changed",
        ),
        (
            sale_body("sale-cheap", "90.00", "bank_transfer", Some((&draft_id, 3))),
            StatusCode::FORBIDDEN,
            "forbidden",
        ),
        (
            sale_body("sale-owner-draft", "100.00", "bank_transfer", None),
            StatusCode::BAD_REQUEST,
            "invoice_draft_link_invalid",
        ),
    ];
    for (mut body, expected_status, expected_code) in failures {
        if expected_code == "invoice_draft_link_invalid" {
            body["draft_id"] = json!(draft_id);
        }
        let (status, error) = call(&router, Method::POST, "/api/sales", body, &till).await;
        assert_eq!(status, expected_status, "{error}");
        assert_eq!(error["error"]["code"], expected_code);
    }
    let (status, credit) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("sale-credit", "100.00", "on_account", Some((&draft_id, 3))),
        &till,
    )
    .await;
    assert!(
        status.is_client_error(),
        "credit breach must fail: {credit}"
    );
    let (status, foreign) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "sale-foreign",
            "100.00",
            "bank_transfer",
            Some((&owner_draft_id, 2)),
        ),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{foreign}");
    assert_eq!(document_count(&pool).await, before);
    let (_, still_open) = call(&router, Method::GET, &till_path, Value::Null, &till).await;
    assert_eq!(still_open["status"], "open");
    assert_eq!(still_open["version"], 3);

    // Success consumes atomically; replay returns the same document.
    let linked = sale_body("sale-1", "100.00", "bank_transfer", Some((&draft_id, 3)));
    let (status, sale) = call(&router, Method::POST, "/api/sales", linked.clone(), &till).await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap().to_string();
    assert_eq!(document_count(&pool).await, before + 1);
    let (_, consumed) = call(&router, Method::GET, &till_path, Value::Null, &till).await;
    assert_eq!(consumed["status"], "consumed");
    assert_eq!(consumed["version"], 4);
    assert_eq!(consumed["consumed_document_id"], sale_id.as_str());
    assert_eq!(consumed["consumed_document_number"], sale["doc_number"]);
    let consume_audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE action='invoice_draft.consume' AND entity_id=$1 AND payload->>'document_id'=$2",
    )
    .bind(&draft_id)
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(consume_audits, 1);
    let (status, replayed) = call(&router, Method::POST, "/api/sales", linked, &till).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replayed["id"], sale_id.as_str());
    let (status, closed) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("sale-2", "100.00", "bank_transfer", Some((&draft_id, 4))),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(closed["error"]["code"], "invoice_draft_closed");
    // The link is part of the idempotency payload.
    let (status, unlinked) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("sale-1", "100.00", "bank_transfer", None),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(unlinked["error"]["code"], "idempotency_mismatch");
    let (status, closed) = call(
        &router,
        Method::DELETE,
        &format!("{till_path}?expected_version=4"),
        Value::Null,
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(closed["error"]["code"], "invoice_draft_closed");
    assert_eq!(document_count(&pool).await, before + 1);

    // Owner may post a cashier's draft (owner sees all drafts).
    let (_, cashier_second) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "till-draft-2", "content": draft_content("PO-10")}),
        &till,
    )
    .await;
    let second_id = cashier_second["id"].as_str().unwrap().to_string();
    let (status, owner_sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body(
            "owner-sale",
            "100.00",
            "bank_transfer",
            Some((&second_id, 1)),
        ),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{owner_sale}");
    let consumed_by: String =
        sqlx::query_scalar("SELECT consumed_by_user_id FROM invoice_drafts WHERE id=$1")
            .bind(&second_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(consumed_by, owner_id);
}

fn urlencoding(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_invoice_drafts -- --ignored --test-threads=1"]
async fn live_tests_invoice_drafts_concurrent_posting_and_sql_guard() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let owner = DraftActor {
        user_id: &actor,
        sees_all: true,
    };
    let content: InvoiceDraftContent = serde_json::from_value(draft_content("PO-RACE")).unwrap();
    let draft = create_invoice_draft(
        &pool,
        owner,
        InvoiceDraftCreate {
            idempotency_key: "race".into(),
            content: content.clone(),
        },
    )
    .await
    .unwrap();
    let before = document_count(&pool).await;
    let post = |key: &'static str| {
        let pool = pool.clone();
        let actor = actor.clone();
        let draft_id = draft.id.clone();
        async move {
            let request =
                serde_json::from_value(sale_body(key, "100.00", "bank_transfer", None)).unwrap();
            post_sale_authorized_dated_with_draft(
                &pool,
                &actor,
                true,
                true,
                request,
                DateInput::default(),
                Some(DraftPostingLink {
                    link: InvoiceDraftLink {
                        draft_id,
                        draft_version: 1,
                    },
                    sees_all: true,
                }),
            )
            .await
        }
    };
    let (a, b) = tokio::time::timeout(std::time::Duration::from_secs(20), async {
        tokio::join!(tokio::spawn(post("race-a")), tokio::spawn(post("race-b")))
    })
    .await
    .unwrap();
    let (a, b) = (a.unwrap(), b.unwrap());
    assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
    let loser = a.err().or(b.err()).unwrap();
    assert_eq!(loser.code, "invoice_draft_closed");
    assert_eq!(document_count(&pool).await, before + 1);

    // Ordinary SQL guard: no delete/truncate, closed rows immutable, CAS only.
    let open = create_invoice_draft(
        &pool,
        owner,
        InvoiceDraftCreate {
            idempotency_key: "guard".into(),
            content,
        },
    )
    .await
    .unwrap();
    assert!(
        sqlx::raw_sql("TRUNCATE invoice_drafts")
            .execute(&pool)
            .await
            .is_err()
    );
    for (sql, id) in [
        ("DELETE FROM invoice_drafts WHERE id=$1", &open.id),
        (
            "UPDATE invoice_drafts SET content='{}'::jsonb WHERE id=$1",
            &open.id,
        ),
        (
            "UPDATE invoice_drafts SET version=version+2 WHERE id=$1",
            &open.id,
        ),
        (
            "UPDATE invoice_drafts SET version=version+1, idempotency_key='other' WHERE id=$1",
            &open.id,
        ),
        (
            "UPDATE invoice_drafts SET version=version+1, created_at=created_at - interval '1 day' WHERE id=$1",
            &open.id,
        ),
        (
            "UPDATE invoice_drafts SET version=version+1, status='consumed' WHERE id=$1",
            &open.id,
        ),
        (
            "UPDATE invoice_drafts SET version=version+1, content='{}'::jsonb WHERE id=$1",
            &draft.id,
        ),
    ] {
        assert!(
            sqlx::query(sql).bind(id).execute(&pool).await.is_err(),
            "{sql}"
        );
    }
    sqlx::query(
        "UPDATE invoice_drafts SET version=version+1, content='{}'::jsonb, line_count=0 WHERE id=$1",
    )
    .bind(&open.id)
    .execute(&pool)
    .await
    .expect("one CAS step on an open draft is an ordinary save");
}

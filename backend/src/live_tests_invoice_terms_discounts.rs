//! R2-BC (0081) on owned disposable PostgreSQL: staff payment-terms / due-date
//! overrides and per-line discounts on direct invoices, the devices variant
//! filter, and byte-identical render output for documents without them.
//! Never uses a protected database.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
};

const OWNER_PASSWORD: &str = "correct-horse-battery";
const CASHIER_PASSWORD: &str = "cashier-pass-1";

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

/// Owner and a cashier ("till"); returns (owner, till, till user id).
async fn staff(
    router: &axum::Router,
    pool: &sqlx::PgPool,
) -> (SessionCookies, SessionCookies, String) {
    bootstrap_owner(pool, "owner", OWNER_PASSWORD)
        .await
        .unwrap();
    let owner = login(router, "owner", OWNER_PASSWORD).await;
    let (status, _) = call(
        router,
        Method::POST,
        "/api/users",
        json!({"username": "till", "password": CASHIER_PASSWORD, "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let till = login(router, "till", CASHIER_PASSWORD).await;
    let till_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='till'")
        .fetch_one(pool)
        .await
        .unwrap();
    (owner, till, till_id)
}

/// Loads the verbatim 0079 builder under another name on this owned database
/// so new output can be compared with the previous contract.
async fn install_0079_builder(pool: &sqlx::PgPool) {
    const PREVIOUS: &str =
        include_str!("../migrations/0079_business_logo_and_issue_presentation.sql");
    let start = PREVIOUS
        .find("CREATE OR REPLACE FUNCTION build_document_render_snapshot")
        .unwrap();
    let sql = PREVIOUS[start..].replacen(
        "build_document_render_snapshot(",
        "build_document_render_snapshot_0079(",
        1,
    );
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql))
        .execute(pool)
        .await
        .unwrap();
}

async fn same_as_0079(pool: &sqlx::PgPool, document_id: &str) -> bool {
    sqlx::query_scalar(
        "SELECT build_document_render_snapshot($1) = build_document_render_snapshot_0079($1)
            AND build_document_render_snapshot($1) = r.render_document
         FROM document_render_snapshots r WHERE r.document_id=$1",
    )
    .bind(document_id)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn document_count(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn unbalanced_journals(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM (SELECT journal_id FROM journal_lines GROUP BY journal_id
         HAVING sum(debit_amount)<>sum(credit_amount)) unbalanced",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

fn days_after(date: &Value, days: i64) -> String {
    let date = chrono::NaiveDate::parse_from_str(date.as_str().unwrap(), "%Y-%m-%d").unwrap();
    (date + chrono::Duration::days(days)).to_string()
}

fn service_sale(key: &str, party: Option<&str>, method: &str) -> Value {
    json!({
        "idempotency_key": key, "period_id": "terms-period", "party_id": party,
        "lines": [{"kind": "service", "service_id": "terms-service", "unit_price": "100.00"}],
        "settlements": [{"method": method, "amount": "100.00"}],
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_invoice_terms_discounts -- --ignored --test-threads=1"]
async fn live_tests_invoice_terms_override_is_frozen_audited_and_scoped() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let (owner, till, till_id) = staff(&router, &pool).await;
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('terms-period','Terms','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,customer_payment_terms_days) VALUES('terms-customer','Terms Customer',TRUE,FALSE,TRUE,30);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('terms-supplier','Terms Supplier',FALSE,TRUE,TRUE);
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('terms-service','Terms service',TRUE,100.00);",
    )
    .execute(&pool)
    .await
    .unwrap();
    install_0079_builder(&pool).await;

    // A cashier overrides the customer's 30-day terms with 45 days on account.
    let mut body = service_sale("terms-days", Some("terms-customer"), "on_account");
    body["payment_terms_days"] = json!(45);
    let (status, sale) = call(&router, Method::POST, "/api/sales", body.clone(), &till).await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let due = days_after(&sale["transaction_date"], 45);
    assert_eq!(
        sale["render_document"]["terms"],
        json!({"payment_terms_days": 45, "due_on": due, "provenance": "invoice_override"})
    );
    let (days, due_on, source): (Option<i32>, Option<chrono::NaiveDate>, Option<String>) =
        sqlx::query_as(
            "SELECT payment_terms_days_snapshot,due_on,payment_terms_snapshot_source
             FROM subledger_entries WHERE document_id=$1 AND entry_kind='receivable'",
        )
        .bind(&sale_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(days, Some(45));
    assert_eq!(due_on.unwrap().to_string(), due);
    assert_eq!(source.as_deref(), Some("invoice_override"));
    let (kind, actor): (String, String) = sqlx::query_as(
        "SELECT override_kind,created_by_user_id FROM document_payment_terms_overrides WHERE document_id=$1",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        (kind.as_str(), actor.as_str()),
        ("payment_terms_days", till_id.as_str())
    );
    let (audit_actor, payload): (String, Value) = sqlx::query_as(
        "SELECT actor_user_id,payload FROM audit_events
         WHERE action='sale.payment_terms_override' AND entity_id=$1",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit_actor, till_id);
    assert_eq!(payload["customer_effective_terms_days"], 30);
    assert_eq!(payload["payment_terms_days"], 45);
    assert_eq!(payload["on_account_amount"], "100.00");
    let stored: Value = sqlx::query_scalar(
        "SELECT render_document FROM document_render_snapshots WHERE document_id=$1",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stored["terms"]["provenance"], "invoice_override");
    let (status, queue) = call(
        &router,
        Method::GET,
        "/api/due-queue?entry_kind=receivable",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{queue}");
    assert!(queue.to_string().contains("invoice_override"), "{queue}");

    // Exact replay returns the same invoice; a changed override conflicts.
    let (status, replay) = call(&router, Method::POST, "/api/sales", body.clone(), &till).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replay["id"], sale_id.as_str());
    body["payment_terms_days"] = json!(46);
    let (status, mismatch) = call(&router, Method::POST, "/api/sales", body, &till).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(mismatch["error"]["code"], "idempotency_mismatch");

    // An explicit due date on a fully paid invoice is still frozen into it.
    let mut paid = service_sale("terms-paid-due", Some("terms-customer"), "cash");
    let paid_due = days_after(&sale["transaction_date"], 10);
    paid["due_on"] = json!(paid_due);
    let (status, paid) = call(&router, Method::POST, "/api/sales", paid, &till).await;
    assert_eq!(status, StatusCode::CREATED, "{paid}");
    assert_eq!(
        paid["render_document"]["terms"],
        json!({"payment_terms_days": 10, "due_on": paid_due, "provenance": "invoice_override"})
    );
    let receivables: i64 =
        sqlx::query_scalar("SELECT count(*) FROM subledger_entries WHERE document_id=$1")
            .bind(paid["id"].as_str().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(receivables, 0);
    let kind: String = sqlx::query_scalar(
        "SELECT override_kind FROM document_payment_terms_overrides WHERE document_id=$1",
    )
    .bind(paid["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(kind, "due_on");

    // An explicit due date on account drives the receivable due date.
    let mut dated = service_sale("terms-account-due", Some("terms-customer"), "on_account");
    let account_due = days_after(&sale["transaction_date"], 60);
    dated["due_on"] = json!(account_due);
    let (status, dated) = call(&router, Method::POST, "/api/sales", dated, &owner).await;
    assert_eq!(status, StatusCode::CREATED, "{dated}");
    let (days, due_on): (Option<i32>, Option<chrono::NaiveDate>) = sqlx::query_as(
        "SELECT payment_terms_days_snapshot,due_on FROM subledger_entries
         WHERE document_id=$1 AND entry_kind='receivable'",
    )
    .bind(dated["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(days, Some(60));
    assert_eq!(due_on.unwrap().to_string(), account_due);

    // Default: no override keeps captured policy terms and the 0079 output.
    let (status, plain) = call(
        &router,
        Method::POST,
        "/api/sales",
        service_sale("terms-default", Some("terms-customer"), "on_account"),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{plain}");
    let plain_id = plain["id"].as_str().unwrap().to_string();
    assert_eq!(
        plain["render_document"]["terms"],
        json!({"payment_terms_days": 30, "due_on": days_after(&plain["transaction_date"], 30),
               "provenance": "captured_at_posting"})
    );
    assert!(same_as_0079(&pool, &plain_id).await);
    let (status, walk_in) = call(
        &router,
        Method::POST,
        "/api/sales",
        service_sale("terms-walk-in-plain", None, "cash"),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(same_as_0079(&pool, walk_in["id"].as_str().unwrap()).await);
    let overrides: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_payment_terms_overrides WHERE document_id=$1",
    )
    .bind(&plain_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(overrides, 0);

    // Rejections write nothing.
    let before = document_count(&pool).await;
    let yesterday = days_after(&sale["transaction_date"], -1);
    let far = days_after(&sale["transaction_date"], 3651);
    for (key, party, field, value) in [
        ("reject-walk-in", None, "payment_terms_days", json!(30)),
        (
            "reject-supplier",
            Some("terms-supplier"),
            "due_on",
            json!(due),
        ),
        (
            "reject-past",
            Some("terms-customer"),
            "due_on",
            json!(yesterday),
        ),
        ("reject-far", Some("terms-customer"), "due_on", json!(far)),
        (
            "reject-days",
            Some("terms-customer"),
            "payment_terms_days",
            json!(3651),
        ),
        (
            "reject-negative",
            Some("terms-customer"),
            "payment_terms_days",
            json!(-1),
        ),
        (
            "reject-format",
            Some("terms-customer"),
            "due_on",
            json!("2026-1-1"),
        ),
    ] {
        let mut body = service_sale(key, party, "cash");
        body[field] = value;
        let (status, error) = call(&router, Method::POST, "/api/sales", body, &till).await;
        assert!(status.is_client_error(), "{key}: {status} {error}");
    }
    let mut both = service_sale("reject-both", Some("terms-customer"), "on_account");
    both["payment_terms_days"] = json!(30);
    both["due_on"] = json!(due);
    let (status, _) = call(&router, Method::POST, "/api/sales", both, &till).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(document_count(&pool).await, before);

    // Accepted-order fulfillment carries the accepted offer's terms.
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mut tx = pool.begin().await.unwrap();
    crate::domain::transaction_date::admit_today(&mut tx, &actor)
        .await
        .unwrap();
    let mut fulfillment: crate::domain::sale::SaleRequest = serde_json::from_value(service_sale(
        "fulfillment",
        Some("terms-customer"),
        "on_account",
    ))
    .unwrap();
    fulfillment.payment_terms_days = Some(10);
    let error = crate::domain::sale::post_sale_tx_with_reservation_owner(
        &mut tx,
        &actor,
        true,
        false,
        fulfillment,
        None,
        None,
        None,
        false,
        false,
        false,
        Some("any-order"),
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "validation_failed");
    tx.rollback().await.unwrap();

    // SQL guard: overrides are immutable and never captured late.
    for sql in [
        "UPDATE document_payment_terms_overrides SET payment_terms_days=1 WHERE document_id=$1",
        "DELETE FROM document_payment_terms_overrides WHERE document_id=$1",
    ] {
        assert!(
            sqlx::query(sql)
                .bind(&sale_id)
                .execute(&pool)
                .await
                .is_err(),
            "{sql}"
        );
    }
    assert!(
        sqlx::query(
            "INSERT INTO document_payment_terms_overrides(document_id,override_kind,payment_terms_days,due_on,created_by_user_id)
             SELECT id,'payment_terms_days',0,COALESCE(transaction_date,current_date),$2 FROM documents WHERE id=$1",
        )
        .bind(&plain_id)
        .bind(&actor)
        .execute(&pool)
        .await
        .is_err()
    );
    assert!(
        sqlx::raw_sql("TRUNCATE document_payment_terms_overrides")
            .execute(&pool)
            .await
            .is_err()
    );
    let (direct_update,): (i64,) = sqlx::query_as(
        "SELECT count(*) FROM subledger_entries WHERE payment_terms_snapshot_source='invoice_override'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(direct_update, 2);
    assert!(
        sqlx::query(
            "UPDATE subledger_entries SET payment_terms_snapshot_source='bogus' WHERE document_id=$1",
        )
        .bind(&sale_id)
        .execute(&pool)
        .await
        .is_err()
    );

    // Draft content autosaves the override and line discounts.
    let content = json!({
        "party_id": "terms-customer", "payment_terms_days": 45,
        "lines": [{"kind": "service", "service_id": "terms-service", "quantity": "1",
                   "unit_price": "100.00", "discount_percent": "10"}]
    });
    let (status, draft) = call(
        &router,
        Method::POST,
        "/api/invoice-drafts",
        json!({"idempotency_key": "terms-draft", "content": content}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{draft}");
    assert_eq!(draft["content"]["payment_terms_days"], 45);
    assert_eq!(draft["content"]["lines"][0]["discount_percent"], "10");
    assert_eq!(draft["estimated_gross"], "100.00");
    let draft_path = format!("/api/invoice-drafts/{}", draft["id"].as_str().unwrap());
    let (status, updated) = call(
        &router,
        Method::PUT,
        &draft_path,
        json!({"expected_version": 1, "content": {
            "party_id": "terms-customer", "due_on": due,
            "lines": [{"kind": "service", "service_id": "terms-service",
                       "unit_price": "100.00", "discount_amount": "7.50"}]}}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    let (_, reloaded) = call(&router, Method::GET, &draft_path, Value::Null, &till).await;
    assert_eq!(reloaded["content"]["due_on"], due.as_str());
    assert!(reloaded["content"].get("payment_terms_days").is_none());
    assert_eq!(reloaded["content"]["lines"][0]["discount_amount"], "7.50");
    let (status, _) = call(
        &router,
        Method::PUT,
        &draft_path,
        json!({"expected_version": 2, "content": {"payment_terms_days": 1, "due_on": due}}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(unbalanced_journals(&pool).await, 0);
}

fn purchase_body(supplier: &str, phone_a: &str, phone_b: &str, case: &str) -> Value {
    let device = |variant: &str, imei: &str| {
        json!({"variant_id": variant, "condition": "new", "unit_cost": "600.00",
               "identifiers": [{"identifier_type": "imei", "value": imei}]})
    };
    json!({
        "idempotency_key": "ld-purchase", "period_id": "ld-period", "party_id": supplier,
        "source": "supplier",
        "devices": [
            device(phone_a, "100000000000001"), device(phone_a, "100000000000002"),
            device(phone_a, "100000000000003"), device(phone_b, "100000000000004")
        ],
        "accessories": [{"variant_id": case, "quantity": "10", "unit_cost": "20.00"}],
        "settlements": [{"method": "on_account", "amount": "2600.00"}]
    })
}

async fn create_id(
    router: &axum::Router,
    path: &str,
    body: Value,
    owner: &SessionCookies,
) -> String {
    let (status, created) = call(router, Method::POST, path, body, owner).await;
    assert!(status.is_success(), "{path}: {status} {created}");
    created["id"].as_str().unwrap().to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test live_tests_invoice_terms_discounts -- --ignored --test-threads=1"]
async fn live_tests_line_discounts_replace_promotions_post_net_and_refund_net() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    let (owner, till, till_id) = staff(&router, &pool).await;
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('ld-period','Line discounts','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('ld-customer','Discount Customer',TRUE,FALSE,TRUE);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('ld-supplier','Discount Supplier',FALSE,TRUE,TRUE);
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('ld-service','Setup',TRUE,30.00);",
    )
    .execute(&pool)
    .await
    .unwrap();
    install_0079_builder(&pool).await;
    let product = create_id(
        &router,
        "/api/products",
        json!({"name": "Phone Z", "brand": "Acme"}),
        &owner,
    )
    .await;
    let variant = |sku: &str, tracking: &str| {
        let mut body = json!({"sku": sku, "name": sku, "tracking_mode": tracking,
                              "condition_default": "new"});
        if tracking == "serialized" {
            body["required_identifier_kind"] = json!("imei");
        }
        body
    };
    let variants_path = format!("/api/products/{product}/variants");
    let phone_a = create_id(
        &router,
        &variants_path,
        variant("PHONE-A", "serialized"),
        &owner,
    )
    .await;
    let phone_b = create_id(
        &router,
        &variants_path,
        variant("PHONE-B", "serialized"),
        &owner,
    )
    .await;
    let case = create_id(
        &router,
        &variants_path,
        variant("CASE-Z", "quantity"),
        &owner,
    )
    .await;
    let (status, purchase) = call(
        &router,
        Method::POST,
        "/api/purchases",
        purchase_body("ld-supplier", &phone_a, &phone_b, &case),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{purchase}");

    // Devices variant filter for the editors' unit picker.
    let (status, page) = call(
        &router,
        Method::GET,
        &format!("/api/devices/page?variant_id={phone_a}&status=available"),
        Value::Null,
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{page}");
    let items = page["items"].as_array().unwrap();
    assert_eq!(items.len(), 3);
    assert!(
        items
            .iter()
            .all(|item| item["variant_id"] == phone_a.as_str())
    );
    assert!(items.iter().all(|item| item["acquisition_cost"].is_null()));
    let device_a1 = items[0]["id"].as_str().unwrap().to_string();
    let (_, limited) = call(
        &router,
        Method::GET,
        &format!("/api/devices/page?variant_id={phone_a}&limit=2"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(limited["items"].as_array().unwrap().len(), 2);
    let cursor = limited["next_cursor"].as_str().unwrap();
    let (_, rest) = call(
        &router,
        Method::GET,
        &format!("/api/devices/page?variant_id={phone_a}&limit=2&cursor={cursor}"),
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(rest["items"].as_array().unwrap().len(), 1);
    assert!(rest["next_cursor"].is_null());
    let (status, list) = call(
        &router,
        Method::GET,
        &format!("/api/devices?variant_id={phone_b}"),
        Value::Null,
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 1);
    let (_, none) = call(
        &router,
        Method::GET,
        "/api/devices/page?variant_id=no-such-variant",
        Value::Null,
        &till,
    )
    .await;
    assert!(none["items"].as_array().unwrap().is_empty());
    let (status, _) = call(
        &router,
        Method::GET,
        &format!("/api/devices/page?variant_id={}", "v".repeat(129)),
        Value::Null,
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // An unrestricted 10% promotion is active: a plain sale needs its review.
    create_id(
        &router,
        "/api/promotions",
        json!({"name": "Ten percent", "discount_kind": "percentage", "discount_value": "10.00",
               "priority": 1, "starts_at_qatar": "2020-01-01T00:00",
               "ends_at_qatar": "2099-01-01T00:00"}),
        &owner,
    )
    .await;
    let plain_service = |key: &str| {
        json!({"idempotency_key": key, "period_id": "ld-period", "party_id": "ld-customer",
               "lines": [{"kind": "service", "service_id": "ld-service", "unit_price": "30.00"}],
               "settlements": [{"method": "cash", "amount": "27.00"}]})
    };
    let (status, error) = call(
        &router,
        Method::POST,
        "/api/sales",
        plain_service("ld-promo-no-token"),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");

    // Preview reports that staff discounts replace promotions.
    let preview_line = json!({"item_kind": "service", "item_id": "ld-service", "gross": "30.00"});
    let (status, preview) = call(
        &router,
        Method::POST,
        "/api/promotions/preview",
        json!({"party_id": "ld-customer", "lines": [preview_line.clone()]}),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(preview["discount"], "3.00");
    assert_eq!(preview["promotions_applied"], true);
    assert!(preview["promotions_replaced_by"].is_null());
    let token = preview["token"].as_str().unwrap().to_string();
    let mut discounted_line = preview_line.clone();
    discounted_line["discount_percent"] = json!("5");
    let (_, preview) = call(
        &router,
        Method::POST,
        "/api/promotions/preview",
        json!({"party_id": "ld-customer", "lines": [discounted_line]}),
        &till,
    )
    .await;
    assert_eq!(preview["promotions_applied"], false);
    assert_eq!(preview["promotions_replaced_by"], "line_discount");
    let (_, preview) = call(
        &router,
        Method::POST,
        "/api/promotions/preview",
        json!({"party_id": "ld-customer", "lines": [preview_line],
               "manual_discount_amount": "1.00"}),
        &till,
    )
    .await;
    assert_eq!(preview["promotions_replaced_by"], "manual_discount");
    assert_eq!(preview["token"], token.as_str());

    // Default with an applied promotion keeps the 0079 render output.
    let mut promoted = plain_service("ld-promoted");
    promoted["promotion_preview_token"] = json!(token);
    let (status, promoted) = call(&router, Method::POST, "/api/sales", promoted, &till).await;
    assert_eq!(status, StatusCode::CREATED, "{promoted}");
    assert!(same_as_0079(&pool, promoted["id"].as_str().unwrap()).await);
    assert_eq!(promoted["render_document"]["amounts"]["discount"], "3.00");

    // A cashier gives line discounts plus a document discount; no promotion
    // token is needed because promotions are not evaluated at all.
    let main = json!({
        "idempotency_key": "ld-main", "period_id": "ld-period", "party_id": "ld-customer",
        "discount_amount": "5.00",
        "lines": [
            {"kind": "device", "device_id": device_a1, "unit_price": "1000.00",
             "discount_amount": "100.00"},
            {"kind": "accessory", "variant_id": case, "quantity": "2", "unit_price": "50.00",
             "discount_percent": "12.5"},
            {"kind": "service", "service_id": "ld-service", "unit_price": "30.00"}
        ],
        "settlements": [{"method": "cash", "amount": "12.50"},
                        {"method": "on_account", "amount": "1000.00"}]
    });
    let (status, sale) = call(&router, Method::POST, "/api/sales", main.clone(), &till).await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let render = &sale["render_document"];
    assert_eq!(
        render["amounts"],
        json!({"subtotal": "1130.00", "discount": "117.50", "tax": "0.00", "total": "1012.50"})
    );
    let lines = render["lines"].as_array().unwrap();
    assert_eq!(lines[0]["unit_price"], "1000.00");
    assert_eq!(lines[0]["gross_amount"], "1000.00");
    assert_eq!(lines[0]["line_discount_amount"], "100.00");
    assert!(lines[0].get("line_discount_percent").is_none());
    assert_eq!(lines[0]["net_amount"], "895.58");
    assert_eq!(lines[1]["line_discount_amount"], "12.50");
    assert_eq!(lines[1]["line_discount_percent"], "12.50");
    assert_eq!(lines[1]["net_amount"], "87.07");
    assert!(lines[2].get("line_discount_amount").is_none());
    assert_eq!(lines[2]["net_amount"], "29.85");
    let promotions: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_lines WHERE document_id=$1 AND pricing_snapshot ? 'promotion'",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(promotions, 0);
    assert!(!same_as_0079(&pool, &sale_id).await);
    let sealed_matches: bool = sqlx::query_scalar(
        "SELECT r.render_document = build_document_render_snapshot($1)
         FROM document_render_snapshots r WHERE r.document_id=$1",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(sealed_matches);
    // Journal: revenue at gross, contra-revenue for every discount, cost unchanged.
    let journal: Vec<(String, rust_decimal::Decimal, rust_decimal::Decimal)> = sqlx::query_as(
        "SELECT a.account_purpose, SUM(jl.debit_amount), SUM(jl.credit_amount)
         FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
         JOIN accounts a ON a.id=jl.account_id WHERE j.document_id=$1
         GROUP BY a.account_purpose ORDER BY a.account_purpose",
    )
    .bind(&sale_id)
    .fetch_all(&pool)
    .await
    .unwrap();
    let amount = |purpose: &str, debit: bool| -> String {
        let row = journal
            .iter()
            .find(|row| row.0 == purpose)
            .unwrap_or_else(|| panic!("{purpose} missing in {journal:?}"));
        crate::money::money_string(if debit { row.1 } else { row.2 })
    };
    assert_eq!(amount("contra_revenue_discounts", true), "117.50");
    assert_eq!(amount("revenue_device", false), "1000.00");
    assert_eq!(amount("revenue_accessory", false), "100.00");
    assert_eq!(amount("revenue_service", false), "30.00");
    assert_eq!(amount("cogs_device", true), "600.00");
    assert_eq!(amount("cogs_accessory", true), "40.00");
    let debits: rust_decimal::Decimal = journal.iter().map(|row| row.1).sum();
    let credits: rust_decimal::Decimal = journal.iter().map(|row| row.2).sum();
    assert_eq!(debits, credits);
    let (audit_actor, payload): (String, Value) = sqlx::query_as(
        "SELECT actor_user_id,payload FROM audit_events WHERE action='sale.line_discounts' AND entity_id=$1",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit_actor, till_id);
    assert_eq!(payload["total_line_discount"], "112.50");
    assert_eq!(payload["automatic_promotions_evaluated"], false);
    assert_eq!(payload["lines"][1]["discount_percent"], "12.50");
    let (status, replay) = call(&router, Method::POST, "/api/sales", main, &till).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replay["id"], sale_id.as_str());

    // Delivery facts and rendered HTML show the frozen line discount.
    let document: crate::domain::ledger::document_snapshot::RenderDocument =
        serde_json::from_value(render.clone()).unwrap();
    let facts = crate::document_delivery::snapshot_adapter::from_render_document(
        "legacy-public",
        &document,
    )
    .unwrap();
    assert_eq!(facts.lines[1].discount.as_deref(), Some("12.50 (12.50%)"));
    assert_eq!(facts.lines[1].amount, "87.07");
    let html = crate::document_delivery::render::render_html(
        &facts,
        &crate::document_delivery::contract::ArtifactSelection {
            template: crate::document_delivery::contract::Template::Detailed,
            template_version: 1,
            paper: crate::document_delivery::contract::Paper::A4,
        },
    )
    .unwrap();
    assert!(html.contains("Line discount QAR 100.00"));
    assert!(html.contains("Line discount QAR 12.50 (12.50%)"));

    // A cashier still cannot change a saved price; the line discount is separate.
    let saved = |key: &str, price: &str, discount: &str, cash: &str| {
        json!({"idempotency_key": key, "period_id": "ld-period", "party_id": "ld-customer",
               "lines": [{"kind": "service", "service_id": "ld-service", "unit_price": price,
                          "discount_amount": discount}],
               "settlements": [{"method": "cash", "amount": cash}]})
    };
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales",
        saved("ld-cashier-price", "25.00", "1.00", "24.00"),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, allowed) = call(
        &router,
        Method::POST,
        "/api/sales",
        saved("ld-cashier-discount", "30.00", "5.00", "25.00"),
        &till,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{allowed}");
    assert_eq!(allowed["render_document"]["amounts"]["total"], "25.00");

    // Invalid line discounts write nothing.
    let before = document_count(&pool).await;
    for (key, line_patch, extra) in [
        ("ld-over", json!({"discount_amount": "30.01"}), json!({})),
        ("ld-zero", json!({"discount_amount": "0.00"}), json!({})),
        (
            "ld-both",
            json!({"discount_amount": "1.00", "discount_percent": "5"}),
            json!({}),
        ),
        ("ld-pct-zero", json!({"discount_percent": "0"}), json!({})),
        (
            "ld-pct-over",
            json!({"discount_percent": "100.01"}),
            json!({}),
        ),
        (
            "ld-reason",
            json!({"discount_amount": "1.00"}),
            json!({"discount_amount": "1.00", "manual_discount_reason": "not a replacement"}),
        ),
    ] {
        let mut line =
            json!({"kind": "service", "service_id": "ld-service", "unit_price": "30.00"});
        for (field, value) in line_patch.as_object().unwrap() {
            line[field] = value.clone();
        }
        let mut body = json!({"idempotency_key": key, "period_id": "ld-period",
                              "party_id": "ld-customer", "lines": [line],
                              "settlements": [{"method": "cash", "amount": "28.00"}]});
        for (field, value) in extra.as_object().unwrap() {
            body[field] = value.clone();
        }
        let (status, error) = call(&router, Method::POST, "/api/sales", body, &till).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{key}: {error}");
    }
    assert_eq!(document_count(&pool).await, before);

    // Returns refund the net entitlement of a discounted line.
    let (status, preview) = call(
        &router,
        Method::POST,
        "/api/sales/returns/preview",
        json!({"original_sale_id": sale_id, "devices": [{"device_id": device_a1}]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{preview}");
    assert_eq!(preview["gross"], "1000.00");
    assert_eq!(preview["net"], "895.58");
    let (_, preview) = call(
        &router,
        Method::POST,
        "/api/sales/returns/preview",
        json!({"original_sale_id": sale_id,
               "accessories": [{"variant_id": case, "quantity": "1"}]}),
        &owner,
    )
    .await;
    assert_eq!(preview["net"], "43.54");
    let (status, returned) = call(
        &router,
        Method::POST,
        "/api/sales/returns",
        json!({"idempotency_key": "ld-return", "period_id": "ld-period",
               "original_sale_id": sale_id, "devices": [{"device_id": device_a1}],
               "settlements": [{"method": "on_account", "amount": "895.58"}]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{returned}");
    assert_eq!(returned["render_document"]["amounts"]["total"], "895.58");
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales/returns",
        json!({"idempotency_key": "ld-return-over", "period_id": "ld-period",
               "original_sale_id": sale_id,
               "accessories": [{"variant_id": case, "quantity": "2"}],
               "settlements": [{"method": "on_account", "amount": "100.00"}]}),
        &owner,
    )
    .await;
    assert!(
        status.is_client_error(),
        "gross refund of a discounted line"
    );

    // Credit notes are capped at the discounted line's net entitlement.
    let credit = |key: &str, amount: &str| {
        json!({"idempotency_key": key, "period_id": "ld-period", "original_sale_id": sale_id,
               "disposition": "reduce_receivable", "reason": "Goodwill allowance",
               "lines": [{"original_line_no": 3, "amount": amount}]})
    };
    let (status, over) = call(
        &router,
        Method::POST,
        "/api/credit-notes",
        credit("ld-credit-over", "29.86"),
        &owner,
    )
    .await;
    assert!(status.is_client_error(), "{status} {over}");
    let (status, draft) = call(
        &router,
        Method::POST,
        "/api/credit-notes",
        credit("ld-credit", "29.85"),
        &owner,
    )
    .await;
    assert!(status.is_success(), "{status} {draft}");
    assert_eq!(draft["lines"][0]["original_net_amount"], "29.85");

    // A discounted sale reverses cleanly, contra-revenue included.
    let reversible = json!({
        "idempotency_key": "ld-reverse", "period_id": "ld-period", "party_id": "ld-customer",
        "lines": [{"kind": "accessory", "variant_id": case, "quantity": "1", "unit_price": "50.00",
                   "discount_amount": "10.00"}],
        "settlements": [{"method": "cash", "amount": "40.00"}]
    });
    let (status, reversible) = call(&router, Method::POST, "/api/sales", reversible, &owner).await;
    assert_eq!(status, StatusCode::CREATED, "{reversible}");
    let (status, reversal) = call(
        &router,
        Method::POST,
        &format!(
            "/api/documents/{}/reverse",
            reversible["id"].as_str().unwrap()
        ),
        json!({"idempotency_key": "ld-reversal", "period_id": "ld-period"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{reversal}");
    let contra_net: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount),0)
         FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
         JOIN accounts a ON a.id=jl.account_id
         WHERE a.account_purpose='contra_revenue_discounts' AND j.document_id IN ($1,$2)",
    )
    .bind(reversible["id"].as_str().unwrap())
    .bind(reversal["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(contra_net, rust_decimal::Decimal::ZERO);
    assert_eq!(unbalanced_journals(&pool).await, 0);
}

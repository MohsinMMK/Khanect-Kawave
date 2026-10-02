use super::*;
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

fn profile_body() -> Value {
    json!({"display_name":"Commercial party","is_customer":true,"is_supplier":true})
}

#[test]
fn profile_write_distinguishes_omitted_null_blank_and_value() {
    let omitted: PartyWrite = serde_json::from_value(profile_body()).unwrap();
    assert!(omitted.legal_name.is_none());
    assert!(omitted.address.is_none());
    assert!(omitted.contact_name.is_none());
    let mut body = profile_body();
    body["legal_name"] = Value::Null;
    body["address"] = json!(" \r\n ");
    body["contact_name"] = json!("  Fatima Khan  ");
    let write: PartyWrite = serde_json::from_value(body).unwrap();
    assert_eq!(write.legal_name, Some(None));
    assert!(write.address.is_some());
    assert_eq!(normalized_profile_value(&write.address), None);
    assert_eq!(
        normalized_profile_value(&write.contact_name),
        Some("Fatima Khan")
    );
    assert!(validate(&write).is_ok());
    assert!(!has_control_write(&write));
}

#[test]
fn profile_limits_count_unicode_characters_and_reject_controls() {
    let mut body = profile_body();
    body["legal_name"] = json!("م".repeat(200));
    body["contact_name"] = json!("ع".repeat(200));
    body["address"] = json!("界".repeat(2000));
    assert!(validate(&serde_json::from_value(body.clone()).unwrap()).is_ok());
    for (field, limit) in [
        ("legal_name", 200),
        ("contact_name", 200),
        ("address", 2000),
    ] {
        let mut invalid = body.clone();
        invalid[field] = json!("م".repeat(limit + 1));
        let error = validate(&serde_json::from_value(invalid).unwrap()).unwrap_err();
        assert_eq!(error.code, "validation_failed");
        assert!(error.message.contains(field));
    }
    for field in ["legal_name", "contact_name", "address"] {
        let mut invalid = profile_body();
        invalid[field] = json!("A\u{0000}B");
        assert!(validate(&serde_json::from_value(invalid).unwrap()).is_err());
    }
    for field in ["legal_name", "contact_name"] {
        let mut invalid = profile_body();
        invalid[field] = json!("First\nSecond");
        assert!(validate(&serde_json::from_value(invalid).unwrap()).is_err());
    }
    let mut multiline = profile_body();
    multiline["address"] = json!("Building 1\r\nDoha, Qatar");
    assert!(validate(&serde_json::from_value(multiline).unwrap()).is_ok());
}

#[test]
fn profile_fields_reject_non_string_json() {
    for field in ["legal_name", "contact_name", "address"] {
        for value in [
            json!(false),
            json!(123),
            json!(["text"]),
            json!({"name":"text"}),
        ] {
            let mut body = profile_body();
            body[field] = value;
            assert!(serde_json::from_value::<PartyWrite>(body).is_err());
        }
    }
}

#[test]
fn public_profile_identity_is_optional_and_excludes_internal_facts() {
    use crate::domain::ledger::document_snapshot::DocumentIdentity;
    let old = json!({"name":"Display","address":null,"phone":null,"email":null});
    let identity: DocumentIdentity = serde_json::from_value(old.clone()).unwrap();
    assert_eq!(serde_json::to_value(identity).unwrap(), old);
    let rich: DocumentIdentity = serde_json::from_value(json!({
        "name":"Display","legal_name":"Declared Legal Co","contact_name":"Fatima",
        "address":"Doha","phone":null,"email":null,
        "notes":"Internal staff note","tax_id":"not in approved scope"
    }))
    .unwrap();
    let public = serde_json::to_value(rich).unwrap();
    assert_eq!(public["name"], "Display");
    assert_eq!(public["legal_name"], "Declared Legal Co");
    assert_eq!(public["contact_name"], "Fatima");
    assert!(public.get("notes").is_none());
    assert!(public.get("tax_id").is_none());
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

async fn write_profile(
    router: &axum::Router,
    cookies: &SessionCookies,
    method: Method,
    path: &str,
    body: Value,
    expected: StatusCode,
) -> Value {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    let body = json_body(response).await;
    assert_eq!(status, expected, "{path}: {body}");
    body
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; scheduled S2 owned DB slot only"]
async fn party_profile_http_roundtrip_clear_roles_and_legacy_migration() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    crate::bootstrap_owner(&pool, "owner", "party-profile-owner-pass")
        .await
        .unwrap();
    let owner = login(&router, "owner", "party-profile-owner-pass").await;
    let mut body = profile_body();
    body["legal_name"] = json!("  Declared Legal Company  ");
    body["address"] = json!("  Building 1\nDoha, Qatar  ");
    body["contact_name"] = json!("  Fatima Khan  ");
    body["phone"] = json!("5550000");
    body["email"] = json!("customer@example.invalid");
    body["customer_payment_terms_days"] = json!(30);
    body["customer_credit_limit"] = json!("1000.00");
    body["supplier_payment_terms_days"] = json!(14);
    let created = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        body,
        StatusCode::CREATED,
    )
    .await;
    let id = created["id"].as_str().unwrap();
    let path = format!("/api/parties/{id}");
    assert_eq!(created["legal_name"], "Declared Legal Company");
    assert_eq!(created["address"], "Building 1\nDoha, Qatar");
    assert_eq!(created["contact_name"], "Fatima Khan");
    assert_eq!(created["is_customer"], true);
    assert_eq!(created["is_supplier"], true);
    let got = json_body(get_authed(router.clone(), &path, &owner).await).await;
    assert_eq!(got, created);
    let listed = json_body(get_authed(router.clone(), "/api/parties", &owner).await).await;
    assert_eq!(
        listed
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == id)
            .unwrap(),
        &created
    );
    let bootstrap = json_body(get_authed(router.clone(), "/api/pos/bootstrap", &owner).await).await;
    assert_eq!(
        bootstrap["parties"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == id)
            .unwrap()["contact_name"],
        "Fatima Khan"
    );

    // Old clients omit all rich fields: no accidental profile clearing.
    let preserved = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        profile_body(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(preserved["legal_name"], created["legal_name"]);
    assert_eq!(preserved["address"], created["address"]);
    assert_eq!(preserved["contact_name"], created["contact_name"]);
    assert_eq!(preserved["customer_credit_limit"], "1000.00");
    let mut blank = profile_body();
    blank["legal_name"] = Value::Null;
    blank["address"] = json!("  \n ");
    let cleared = write_profile(&router, &owner, Method::PATCH, &path, blank, StatusCode::OK).await;
    assert!(cleared["legal_name"].is_null());
    assert!(cleared["address"].is_null());
    assert_eq!(cleared["contact_name"], "Fatima Khan");
    let mut contact_clear = profile_body();
    contact_clear["contact_name"] = Value::Null;
    let cleared = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        contact_clear,
        StatusCode::OK,
    )
    .await;
    assert!(cleared["contact_name"].is_null());

    let mut invalid = profile_body();
    invalid["legal_name"] = json!("X".repeat(201));
    let rejected = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        invalid,
        StatusCode::BAD_REQUEST,
    )
    .await;
    assert_eq!(rejected["error"]["code"], "validation_failed");
    assert_eq!(
        json_body(get_authed(router.clone(), &path, &owner).await).await,
        cleared
    );
    let old = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        profile_body(),
        StatusCode::CREATED,
    )
    .await;
    assert!(
        old["legal_name"].is_null() && old["address"].is_null() && old["contact_name"].is_null()
    );
    assert_eq!(old["email"], "");
    let mut supplier = profile_body();
    supplier["is_customer"] = json!(false);
    supplier["contact_name"] = json!("Supplier Contact");
    let supplier = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        supplier,
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(supplier["contact_name"], "Supplier Contact");
    assert_eq!(supplier["is_customer"], false);

    write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/users",
        json!({
            "username":"profile_till","password":"party-profile-cashier-pass","role":"cashier"
        }),
        StatusCode::CREATED,
    )
    .await;
    let cashier = login(&router, "profile_till", "party-profile-cashier-pass").await;
    let mut cashier_body = profile_body();
    cashier_body["contact_name"] = json!("New Contact");
    let cashier_party = write_profile(
        &router,
        &cashier,
        Method::PATCH,
        &path,
        cashier_body,
        StatusCode::OK,
    )
    .await;
    assert_eq!(cashier_party["contact_name"], "New Contact");
    assert!(cashier_party["customer_credit_limit"].is_null());
    assert!(cashier_party["customer_group_credit_limit"].is_null());
    assert!(cashier_party["effective_customer_credit_limit"].is_null());
    let mut forbidden = profile_body();
    forbidden["is_customer"] = json!(false);
    write_profile(
        &router,
        &cashier,
        Method::PATCH,
        &path,
        forbidden,
        StatusCode::FORBIDDEN,
    )
    .await;
    let mut forbidden = profile_body();
    forbidden["customer_credit_limit"] = json!("2000.00");
    write_profile(
        &router,
        &cashier,
        Method::PATCH,
        &path,
        forbidden,
        StatusCode::FORBIDDEN,
    )
    .await;
    let current = json_body(get_authed(router.clone(), &path, &owner).await).await;
    assert_eq!(current["customer_credit_limit"], "1000.00");
    assert_eq!(current["supplier_payment_terms_days"], 14);

    // Actual old row before 0070 on a separate owned rollback schema: no backfill.
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("CREATE SCHEMA profile_legacy_fixture")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SET LOCAL search_path TO profile_legacy_fixture,public")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("CREATE TABLE parties(id TEXT PRIMARY KEY,display_name TEXT NOT NULL)")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO parties VALUES('old-party','Original legacy name')")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!(
        "../../migrations/0070_party_commercial_profile.sql"
    ))
    .execute(&mut *tx)
    .await
    .unwrap();
    let legacy: (String, Option<String>, Option<String>, Option<String>) = sqlx::query_as(
        "SELECT display_name,legal_name,address,contact_name FROM parties WHERE id='old-party'",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    assert_eq!(legacy, ("Original legacy name".into(), None, None, None));
    sqlx::query("UPDATE parties SET legal_name=$1,contact_name=$1,address=$2 WHERE id='old-party'")
        .bind("م".repeat(200))
        .bind("界".repeat(2000))
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    // SQLx 0.9 accepts these static statements; only data is bound at runtime.
    for (statement, limit) in [
        ("UPDATE parties SET legal_name=$2 WHERE id=$1", 200),
        ("UPDATE parties SET contact_name=$2 WHERE id=$1", 200),
        ("UPDATE parties SET address=$2 WHERE id=$1", 2000),
    ] {
        let error = sqlx::query(statement)
            .bind(id)
            .bind("م".repeat(limit + 1))
            .execute(&pool)
            .await
            .unwrap_err();
        assert_eq!(
            error.as_database_error().unwrap().code().as_deref(),
            Some("23514")
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; scheduled S2 owned DB slot only"]
async fn party_profile_new_issue_history_archive_and_audit_rollback() {
    use crate::domain::ledger::load_document_pool;
    use crate::domain::sale::{SaleRequest, post_sale};
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    crate::bootstrap_owner(&pool, "owner", "party-profile-owner-pass")
        .await
        .unwrap();
    let owner = login(&router, "owner", "party-profile-owner-pass").await;
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mut body = profile_body();
    body["legal_name"] = json!("Original Legal Company");
    body["address"] = json!("Original Building\nDoha");
    body["contact_name"] = json!("Original Contact");
    body["notes"] = json!("Private note never rendered");
    let created = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        body,
        StatusCode::CREATED,
    )
    .await;
    let id = created["id"].as_str().unwrap();
    let path = format!("/api/parties/{id}");
    sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('profile-period','Profile period','2020-01-01','2100-12-31','open')").execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO services(id,name) VALUES('profile-service','Profile service')")
        .execute(&pool)
        .await
        .unwrap();
    let request = |key: &str, party_id: Option<&str>| -> SaleRequest {
        serde_json::from_value(json!({
            "idempotency_key":key,"period_id":"profile-period","party_id":party_id,
            "lines":[{"kind":"service","service_id":"profile-service","quantity":"1","unit_price":"10.00"}],
            "settlements":[{"method":"on_account","amount":"10.00"}]
        })).unwrap()
    };
    let sale = post_sale(&pool, &actor, true, request("profile-issued", Some(id)))
        .await
        .unwrap();
    let customer = sale.render_document.customer.as_ref().unwrap();
    assert_eq!(customer.name.as_deref(), Some("Commercial party"));
    assert_eq!(
        customer.legal_name.as_deref(),
        Some("Original Legal Company")
    );
    assert_eq!(customer.address.as_deref(), Some("Original Building\nDoha"));
    assert_eq!(customer.contact_name.as_deref(), Some("Original Contact"));
    assert!(
        !serde_json::to_string(&sale.render_document)
            .unwrap()
            .contains("Private note")
    );

    let mut changed = profile_body();
    changed["display_name"] = json!("Renamed profile");
    changed["legal_name"] = json!("Changed Legal Company");
    changed["address"] = json!("Changed Building");
    changed["contact_name"] = json!("Changed Contact");
    let changed = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        changed,
        StatusCode::OK,
    )
    .await;
    let history = load_document_pool(&pool, &sale.id).await.unwrap();
    assert_eq!(history.render_document, sale.render_document);
    assert_eq!(history.render_document_sha256, sale.render_document_sha256);
    let next = post_sale(&pool, &actor, true, request("profile-next", Some(id)))
        .await
        .unwrap();
    assert_eq!(
        next.render_document
            .customer
            .as_ref()
            .unwrap()
            .legal_name
            .as_deref(),
        Some("Changed Legal Company")
    );
    assert_ne!(next.render_document_sha256, sale.render_document_sha256);

    // Failure in required audit rolls profile mutation back, not a partial save.
    sqlx::raw_sql("CREATE FUNCTION profile_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='party.update' THEN RAISE EXCEPTION 'forced profile audit failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER profile_fail_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION profile_fail_audit();").execute(&pool).await.unwrap();
    let mut failed = profile_body();
    failed["display_name"] = json!("Must roll back");
    failed["legal_name"] = json!("Must roll back legal");
    write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        failed,
        StatusCode::INTERNAL_SERVER_ERROR,
    )
    .await;
    assert_eq!(
        json_body(get_authed(router.clone(), &path, &owner).await).await,
        changed
    );
    sqlx::query("DROP TRIGGER profile_fail_audit ON audit_events")
        .execute(&pool)
        .await
        .unwrap();
    let payload: Value = sqlx::query_scalar("SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.update' ORDER BY occurred_at DESC,id DESC LIMIT 1").bind(id).fetch_one(&pool).await.unwrap();
    assert_eq!(payload["before"]["legal_name"], "Original Legal Company");
    assert_eq!(payload["after"]["legal_name"], "Changed Legal Company");
    write_profile(
        &router,
        &owner,
        Method::POST,
        &format!("{path}/archive"),
        json!({
            "expected_name":"Renamed profile","reason":"Archived after profile change"
        }),
        StatusCode::OK,
    )
    .await;
    let history = load_document_pool(&pool, &sale.id).await.unwrap();
    assert_eq!(history.render_document_sha256, sale.render_document_sha256);
    assert_eq!(history.render_document, sale.render_document);

    // A paid walk-in sale still requires no customer profile or email. This
    // records a fictional bank tender locally; it invokes no payment provider.
    let mut walk_in = request("profile-walk-in", None);
    walk_in.settlements[0].method = "bank_transfer".into();
    let walk_in = post_sale(&pool, &actor, true, walk_in).await.unwrap();
    assert!(walk_in.render_document.customer.is_none());
    assert_eq!(walk_in.render_document.amounts.total, "10.00");
    assert_eq!(walk_in.render_document.original_on_account, "0.00");
}

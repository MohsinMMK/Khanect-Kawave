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
        assert!(error.message.contains(&field.replace('_', " ")));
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
        "name":"Display","entity_type":"company","legal_name":"Declared Legal Co","contact_name":"Fatima",
        "address":"Doha","phone":null,"email":null,
        "notes":"Internal staff note","tax_id":"not in approved scope",
        "contact_email":"profile-only@example.invalid","contact_role":"profile-only role"
    }))
    .unwrap();
    let public = serde_json::to_value(rich).unwrap();
    assert_eq!(public["entity_type"], "company");
    assert_eq!(public["name"], "Display");
    assert_eq!(public["legal_name"], "Declared Legal Co");
    assert_eq!(public["contact_name"], "Fatima");
    assert!(public.get("notes").is_none());
    assert!(public.get("tax_id").is_none());
    assert!(public.get("contact_email").is_none());
    assert!(public.get("contact_role").is_none());
}

#[test]
fn entity_type_is_explicit_with_legacy_compatibility_and_independent_roles() {
    for entity in ["person", "company", "unknown"] {
        for (customer, supplier) in [(true, false), (false, true), (true, true)] {
            let mut body = profile_body();
            body["entity_type"] = json!(entity);
            body["is_customer"] = json!(customer);
            body["is_supplier"] = json!(supplier);
            let write: PartyWrite = serde_json::from_value(body.clone()).unwrap();
            assert!(validate(&write).is_ok());
            assert!(!has_control_write(&write));
            assert_eq!(serde_json::to_value(write.entity_type).unwrap(), entity);
            body["display_name"] = json!(" ");
            body["contact_name"] = json!("Contact cannot replace buyer");
            body["legal_name"] = json!("Legal text cannot replace buyer");
            assert!(validate(&serde_json::from_value(body).unwrap()).is_err());
        }
    }
    for value in [
        json!("Company"),
        json!("corporation"),
        json!(123),
        json!(true),
    ] {
        let mut body = profile_body();
        body["entity_type"] = value;
        assert!(serde_json::from_value::<PartyWrite>(body).is_err());
    }
    for value in [None, Some(Value::Null)] {
        let mut body = profile_body();
        body["display_name"] = json!("Company-looking Incorporated");
        body["legal_name"] = json!("Registered-looking Legal Co");
        if let Some(value) = value {
            body["entity_type"] = value;
        }
        let write: PartyWrite = serde_json::from_value(body).unwrap();
        assert!(write.entity_type.is_none());
        assert_eq!(
            write.entity_type.unwrap_or_default(),
            PartyEntityType::Unknown
        );
    }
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

/// A party without its `updated_at`, which every saved edit moves on.
fn unversioned(party: &Value) -> Value {
    let mut party = party.clone();
    party.as_object_mut().unwrap().remove("updated_at");
    party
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
    cashier_body["entity_type"] = json!("company");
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
    assert_eq!(cashier_party["entity_type"], "company");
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
    sqlx::raw_sql(include_str!("../../migrations/0071_party_entity_type.sql"))
        .execute(&mut *tx)
        .await
        .unwrap();
    let legacy_type: Option<String> =
        sqlx::query_scalar("SELECT entity_type FROM parties WHERE id='old-party'")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
    assert!(legacy_type.is_none());
    tx.rollback().await.unwrap();
    let error = sqlx::query("UPDATE parties SET entity_type='corporation' WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap_err();
    assert_eq!(
        error.as_database_error().unwrap().code().as_deref(),
        Some("23514")
    );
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
    // Issue while the buyer is legacy/unknown, then explicitly classify it.
    let unknown_sale = post_sale(&pool, &actor, true, request("profile-unknown", Some(id)))
        .await
        .unwrap();
    assert!(
        unknown_sale
            .render_document
            .customer
            .as_ref()
            .unwrap()
            .entity_type
            .is_none()
    );
    let mut classified = profile_body();
    classified["entity_type"] = json!("company");
    write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        classified,
        StatusCode::OK,
    )
    .await;
    let unknown_history = load_document_pool(&pool, &unknown_sale.id).await.unwrap();
    assert_eq!(
        unknown_history.render_document,
        unknown_sale.render_document
    );
    assert_eq!(
        unknown_history.render_document_sha256,
        unknown_sale.render_document_sha256
    );
    let sale = post_sale(&pool, &actor, true, request("profile-issued", Some(id)))
        .await
        .unwrap();
    let customer = sale.render_document.customer.as_ref().unwrap();
    assert_eq!(customer.name.as_deref(), Some("Commercial party"));
    assert_eq!(customer.entity_type, Some(PartyEntityType::Company));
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
    changed["entity_type"] = json!("person");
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
    assert_eq!(
        next.render_document.customer.as_ref().unwrap().entity_type,
        Some(PartyEntityType::Person)
    );
    assert_eq!(
        next.render_document
            .customer
            .as_ref()
            .unwrap()
            .name
            .as_deref(),
        Some("Renamed profile")
    );
    assert_ne!(next.render_document_sha256, sale.render_document_sha256);

    // Failure in required audit rolls profile mutation back, not a partial save.
    sqlx::raw_sql("CREATE FUNCTION profile_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='party.update' THEN RAISE EXCEPTION 'forced profile audit failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER profile_fail_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION profile_fail_audit();").execute(&pool).await.unwrap();
    let mut failed = profile_body();
    failed["entity_type"] = json!("unknown");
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
    assert_eq!(payload["before"]["entity_type"], "company");
    assert_eq!(payload["after"]["entity_type"], "person");
    assert_eq!(payload["before"]["display_name"], "Commercial party");
    assert_eq!(payload["after"]["display_name"], "Renamed profile");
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

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; scheduled S2 owned DB slot only"]
async fn party_entity_type_http_roles_compatibility_and_explicit_unknown() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    crate::bootstrap_owner(&pool, "owner", "entity-type-owner-pass")
        .await
        .unwrap();
    let owner = login(&router, "owner", "entity-type-owner-pass").await;
    for entity in ["person", "company"] {
        for (customer, supplier) in [(true, false), (false, true), (true, true)] {
            let body = json!({"display_name":"Billed Buyer", "entity_type":entity,
                "is_customer":customer,"is_supplier":supplier,
                "legal_name":"Separate Legal Name","contact_name":"Separate Human Contact"});
            let created = write_profile(
                &router,
                &owner,
                Method::POST,
                "/api/parties",
                body.clone(),
                StatusCode::CREATED,
            )
            .await;
            let id = created["id"].as_str().unwrap();
            let path = format!("/api/parties/{id}");
            assert_eq!(created["entity_type"], entity);
            assert_eq!(created["display_name"], "Billed Buyer");
            assert_eq!(created["contact_name"], "Separate Human Contact");
            assert_eq!(created["is_customer"], customer);
            assert_eq!(created["is_supplier"], supplier);
            assert_eq!(
                json_body(get_authed(router.clone(), &path, &owner).await).await,
                created
            );
            for route in ["/api/parties", "/api/pos/bootstrap"] {
                let value = json_body(get_authed(router.clone(), route, &owner).await).await;
                let values = if route.ends_with("bootstrap") {
                    &value["parties"]
                } else {
                    &value
                };
                assert_eq!(
                    values
                        .as_array()
                        .unwrap()
                        .iter()
                        .find(|p| p["id"] == id)
                        .unwrap()["entity_type"],
                    entity
                );
            }
            for explicit_null in [false, true] {
                let mut compatible = body.clone();
                compatible.as_object_mut().unwrap().remove("entity_type");
                if explicit_null {
                    compatible["entity_type"] = Value::Null;
                }
                let result = write_profile(
                    &router,
                    &owner,
                    Method::PATCH,
                    &path,
                    compatible,
                    StatusCode::OK,
                )
                .await;
                assert_eq!(result["entity_type"], entity);
            }
            let mut corrected = body.clone();
            corrected["entity_type"] = json!(if entity == "person" {
                "company"
            } else {
                "person"
            });
            let result = write_profile(
                &router,
                &owner,
                Method::PATCH,
                &path,
                corrected.clone(),
                StatusCode::OK,
            )
            .await;
            assert_eq!(result["entity_type"], corrected["entity_type"]);
            assert_eq!(result["is_customer"], customer);
            assert_eq!(result["is_supplier"], supplier);
            corrected["entity_type"] = json!("unknown");
            let result = write_profile(
                &router,
                &owner,
                Method::PATCH,
                &path,
                corrected,
                StatusCode::OK,
            )
            .await;
            assert_eq!(result["entity_type"], "unknown");
            let stored: Option<String> =
                sqlx::query_scalar("SELECT entity_type FROM parties WHERE id=$1")
                    .bind(id)
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert!(stored.is_none());
            let audit: Value = sqlx::query_scalar(
                "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.create'",
            )
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
            assert_eq!(audit["entity_type"], entity);
            assert_eq!(audit["display_name"], "Billed Buyer");
        }
    }
    let legacy = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        profile_body(),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(legacy["entity_type"], "unknown");
}

#[test]
fn contact_fields_are_optional_nullable_bounded_and_not_auth_roles() {
    let missing: PartyWrite = serde_json::from_value(profile_body()).unwrap();
    assert!(missing.contact_email.is_none() && missing.contact_role.is_none());
    for value in [Value::Null, json!(" \n ")] {
        let mut body = profile_body();
        body["contact_email"] = value.clone();
        body["contact_role"] = value;
        let write: PartyWrite = serde_json::from_value(body).unwrap();
        assert!(write.contact_email.is_some() && write.contact_role.is_some());
        assert!(normalized_profile_value(&write.contact_email).is_none());
        assert!(normalized_profile_value(&write.contact_role).is_none());
        assert!(validate(&write).is_ok());
    }
    let notes = "  Existing notes\nContact: preserve verbatim 📝  ";
    let mut body = profile_body();
    body["contact_email"] = json!("  contact@example.invalid  ");
    body["contact_role"] = json!(" owner ");
    body["notes"] = json!(notes);
    let write: PartyWrite = serde_json::from_value(body.clone()).unwrap();
    assert_eq!(
        normalized_profile_value(&write.contact_email),
        Some("contact@example.invalid")
    );
    assert_eq!(normalized_profile_value(&write.contact_role), Some("owner"));
    assert_eq!(write.notes.as_deref(), Some(notes));
    assert!(validate(&write).is_ok());
    assert!(!has_control_write(&write));
    body["contact_role"] = json!("م".repeat(200));
    assert!(validate(&serde_json::from_value(body.clone()).unwrap()).is_ok());
    for role in [
        "م".repeat(201),
        "Accounts\nManager".into(),
        "A\u{0000}B".into(),
    ] {
        body["contact_role"] = json!(role);
        assert!(validate(&serde_json::from_value(body.clone()).unwrap()).is_err());
    }
    for field in ["contact_email", "contact_role"] {
        for invalid in [json!(123), json!(false), json!(["value"])] {
            let mut bad = profile_body();
            bad[field] = invalid;
            assert!(serde_json::from_value::<PartyWrite>(bad).is_err());
        }
    }
    for email in [
        "not-email".to_string(),
        "@domain.invalid".into(),
        "name@domain".into(),
        "a b@domain.invalid".into(),
        format!("{}@domain.invalid", "x".repeat(254)),
    ] {
        for field in ["email", "contact_email"] {
            let mut bad = profile_body();
            bad[field] = json!(email);
            assert!(validate(&serde_json::from_value(bad).unwrap()).is_err());
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs coordinator contacts 0074 owned DB slot only"]
async fn party_contact_details_roundtrip_preservation_clear_audit_and_no_backfill() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    crate::bootstrap_owner(&pool, "owner", "contact-owner-pass")
        .await
        .unwrap();
    let owner = login(&router, "owner", "contact-owner-pass").await;
    let notes = "  Existing notes\nContact: not parsed 📝  ";
    let body = json!({"display_name":"Billed Company","entity_type":"company",
        "is_customer":true,"is_supplier":true,"email":"billing@example.invalid",
        "contact_name":"Human Contact","contact_email":"  human@example.invalid  ",
        "contact_role":"  Accounts Manager  ","notes":notes});
    let created = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        body.clone(),
        StatusCode::CREATED,
    )
    .await;
    let id = created["id"].as_str().unwrap();
    let path = format!("/api/parties/{id}");
    assert_eq!(created["contact_email"], "human@example.invalid");
    assert_eq!(created["contact_role"], "Accounts Manager");
    assert_eq!(created["email"], "billing@example.invalid");
    assert_eq!(created["notes"], notes);
    assert_eq!(
        json_body(get_authed(router.clone(), &path, &owner).await).await,
        created
    );
    for route in ["/api/parties", "/api/pos/bootstrap"] {
        let value = json_body(get_authed(router.clone(), route, &owner).await).await;
        let values = if route.ends_with("bootstrap") {
            &value["parties"]
        } else {
            &value
        };
        let row = values
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == id)
            .unwrap();
        assert_eq!(row["contact_email"], "human@example.invalid");
        assert_eq!(row["contact_role"], "Accounts Manager");
    }
    let compatible = json!({"display_name":"Billed Company","is_customer":true,"is_supplier":true});
    let preserved = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        compatible.clone(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(unversioned(&preserved), unversioned(&created));
    let mut null_notes = compatible.clone();
    null_notes["notes"] = Value::Null;
    assert_eq!(
        unversioned(
            &write_profile(
                &router,
                &owner,
                Method::PATCH,
                &path,
                null_notes,
                StatusCode::OK
            )
            .await
        ),
        unversioned(&created)
    );
    // A full existing UI payload keeps primary email and notes byte-for-byte.
    let mut corrected = body.clone();
    corrected["contact_email"] = json!("new-contact@example.invalid");
    corrected["contact_role"] = json!("owner");
    let corrected = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        corrected,
        StatusCode::OK,
    )
    .await;
    assert_eq!(corrected["contact_role"], "owner");
    assert_eq!(corrected["is_customer"], true);
    assert_eq!(corrected["is_supplier"], true);
    assert_eq!(corrected["notes"], notes);
    assert_eq!(corrected["email"], "billing@example.invalid");
    write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/users",
        json!({"username":"contact_till","password":"contact-cashier-pass","role":"cashier"}),
        StatusCode::CREATED,
    )
    .await;
    let cashier = login(&router, "contact_till", "contact-cashier-pass").await;
    let mut cashier_write = compatible.clone();
    cashier_write["contact_role"] = json!("owner");
    write_profile(
        &router,
        &cashier,
        Method::PATCH,
        &path,
        cashier_write.clone(),
        StatusCode::OK,
    )
    .await;
    cashier_write["customer_credit_limit"] = json!("1000.00");
    write_profile(
        &router,
        &cashier,
        Method::PATCH,
        &path,
        cashier_write,
        StatusCode::FORBIDDEN,
    )
    .await;
    let actual_role: String =
        sqlx::query_scalar("SELECT role FROM users WHERE username='contact_till'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(actual_role, "cashier");
    let audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.create'",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit["contact_email"], "human@example.invalid");
    assert_eq!(audit["contact_role"], "Accounts Manager");
    let audits: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.update'",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(
        audits
            .iter()
            .any(|p| p["before"]["contact_role"] == "Accounts Manager"
                && p["after"]["contact_role"] == "owner")
    );
    let mut invalid = compatible.clone();
    invalid["contact_email"] = json!("not-an-email");
    write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        invalid,
        StatusCode::BAD_REQUEST,
    )
    .await;
    // The cashier's save above moved `updated_at`; every other fact is as corrected.
    let current = json_body(get_authed(router.clone(), &path, &owner).await).await;
    assert_eq!(unversioned(&current), unversioned(&corrected));
    // Required audit failure must roll back contact and notes together.
    sqlx::raw_sql("CREATE FUNCTION contact_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='party.update' THEN RAISE EXCEPTION 'forced contact audit failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER contact_fail_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION contact_fail_audit();").execute(&pool).await.unwrap();
    let mut failed = compatible.clone();
    failed["contact_email"] = json!("rollback@example.invalid");
    failed["notes"] = json!("must roll back");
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
        current
    );
    sqlx::query("DROP TRIGGER contact_fail_audit ON audit_events")
        .execute(&pool)
        .await
        .unwrap();
    let mut clearing = compatible.clone();
    clearing["contact_email"] = Value::Null;
    clearing["contact_role"] = json!(" \n ");
    let cleared = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        clearing,
        StatusCode::OK,
    )
    .await;
    assert!(cleared["contact_email"].is_null() && cleared["contact_role"].is_null());
    assert_eq!(cleared["notes"], notes);
    assert_eq!(cleared["email"], "billing@example.invalid");
    let mut empty_notes = compatible;
    empty_notes["notes"] = json!("");
    assert_eq!(
        write_profile(
            &router,
            &owner,
            Method::PATCH,
            &path,
            empty_notes,
            StatusCode::OK
        )
        .await["notes"],
        ""
    );
    let legacy = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        profile_body(),
        StatusCode::CREATED,
    )
    .await;
    assert!(legacy["contact_email"].is_null() && legacy["contact_role"].is_null());
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("CREATE SCHEMA contact_legacy_fixture")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SET LOCAL search_path TO contact_legacy_fixture,public")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("CREATE TABLE parties(id TEXT PRIMARY KEY,email TEXT,notes TEXT)")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("INSERT INTO parties VALUES('old','billing@example.invalid','Unparsed human@example.invalid, owner')").execute(&mut *tx).await.unwrap();
    sqlx::raw_sql(include_str!(
        "../../migrations/0074_party_contact_details.sql"
    ))
    .execute(&mut *tx)
    .await
    .unwrap();
    let row: (String, String, Option<String>, Option<String>) =
        sqlx::query_as("SELECT email,notes,contact_email,contact_role FROM parties WHERE id='old'")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
    assert_eq!(
        row,
        (
            "billing@example.invalid".into(),
            "Unparsed human@example.invalid, owner".into(),
            None,
            None
        )
    );
    tx.rollback().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; customer sheet 0085/0086/0088 owned DB slot only"]
async fn party_mobile_map_link_and_notes_roundtrip_permissions_and_audit() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    crate::bootstrap_owner(&pool, "owner", "sheet-owner-pass")
        .await
        .unwrap();
    let owner = login(&router, "owner", "sheet-owner-pass").await;
    let map = "https://maps.app.goo.gl/Abc123?g_st=ic";
    let created = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        json!({"display_name":"Sheet Company","entity_type":"company","is_customer":true,
            "is_supplier":false,"contact_name":"Day Contact","contact_phone":"  +974 5555 1234  ","map_url":map}),
        StatusCode::CREATED,
    )
    .await;
    let id = created["id"].as_str().unwrap();
    let path = format!("/api/parties/{id}");
    assert_eq!(created["contact_phone"], "+97455551234");
    assert_eq!(created["map_url"], map);
    let compatible = json!({"display_name":"Sheet Company","is_customer":true,"is_supplier":false});
    let saved = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        compatible.clone(),
        StatusCode::OK,
    )
    .await;
    assert_eq!(unversioned(&saved), unversioned(&created));
    // An edit that sends the version it opened is refused once someone else
    // has saved in between; the fresh version is accepted.
    let mut stale = compatible.clone();
    stale["expected_updated_at"] = created["updated_at"].clone();
    let refused = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        stale,
        StatusCode::CONFLICT,
    )
    .await;
    assert_eq!(refused["error"]["code"], "version_conflict");
    let mut fresh = compatible.clone();
    fresh["expected_updated_at"] = saved["updated_at"].clone();
    write_profile(&router, &owner, Method::PATCH, &path, fresh, StatusCode::OK).await;
    // The contact mobile is searchable in the customer register.
    let register = json_body(
        get_authed(
            router.clone(),
            "/api/parties/customers?search=55551234",
            &owner,
        )
        .await,
    )
    .await;
    assert!(
        register["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["id"] == id),
        "{register}"
    );
    for (field, value) in [
        ("map_url", json!("http://maps.example/place")),
        ("map_url", json!("https://maps.example/a b")),
        ("contact_phone", json!("12345")),
        ("contact_phone", json!("call me")),
    ] {
        let mut invalid = compatible.clone();
        invalid[field] = value;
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
    }
    let mut clear = compatible.clone();
    clear["map_url"] = Value::Null;
    clear["contact_phone"] = json!("  ");
    let cleared = write_profile(&router, &owner, Method::PATCH, &path, clear, StatusCode::OK).await;
    assert!(cleared["map_url"].is_null());
    assert!(cleared["contact_phone"].is_null());
    let audits: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.update'",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(audits.iter().any(|p| p["before"]["map_url"] == map
        && p["after"]["map_url"].is_null()
        && p["before"]["contact_phone"] == "+97455551234"));

    // Extra mobiles and emails: a list replaces, omitted keeps, empty clears.
    let mut extras = compatible.clone();
    extras["extra_phones"] = json!([" +966 55 123 4567 "]);
    extras["extra_emails"] = json!(["sales@sheet.example"]);
    extras["contact_extra_phones"] = json!(["+974 6666 7777", "+91 98765 43210"]);
    extras["contact_extra_emails"] = json!(["day@sheet.example"]);
    let listed = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        extras,
        StatusCode::OK,
    )
    .await;
    assert_eq!(listed["extra_phones"], json!(["+966551234567"]));
    assert_eq!(
        listed["contact_extra_phones"],
        json!(["+97466667777", "+919876543210"])
    );
    assert_eq!(
        write_profile(
            &router,
            &owner,
            Method::PATCH,
            &path,
            compatible.clone(),
            StatusCode::OK
        )
        .await["contact_extra_emails"],
        json!(["day@sheet.example"])
    );
    for (field, value) in [
        ("extra_phones", json!(["12345"])),
        ("extra_phones", json!(["  "])),
        ("contact_extra_emails", json!(["not-an-email"])),
        ("extra_emails", json!(vec!["a@b.example"; 11])),
    ] {
        let mut invalid = compatible.clone();
        invalid[field] = value;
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
    }
    let mut clear_extras = compatible.clone();
    clear_extras["extra_phones"] = json!([]);
    let cleared_extras = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        clear_extras,
        StatusCode::OK,
    )
    .await;
    assert_eq!(cleared_extras["extra_phones"], json!([]));
    assert_eq!(
        cleared_extras["extra_emails"],
        json!(["sales@sheet.example"])
    );
    let stored: Option<Vec<String>> =
        sqlx::query_scalar("SELECT extra_phones FROM parties WHERE id=$1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(stored.is_none());
    let extra_audits: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.update'",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(
        extra_audits
            .iter()
            .any(|p| p["before"]["extra_phones"] == json!(["+966551234567"])
                && p["after"]["extra_phones"].is_null())
    );

    // Repeats of the main value are dropped against the value that will be
    // saved: an omitted main phone uses the stored one, and a changed main
    // phone re-checks the stored list even when the list is omitted.
    let mut main_phone = compatible.clone();
    main_phone["phone"] = json!("+974 4444 1234");
    main_phone["extra_phones"] = json!(["+974 3333 1234"]);
    let with_main = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        main_phone,
        StatusCode::OK,
    )
    .await;
    assert_eq!(with_main["extra_phones"], json!(["+97433331234"]));
    let mut repeat_stored = compatible.clone();
    repeat_stored["extra_phones"] = json!(["974-4444-1234", "+974 3333 1234"]);
    let deduped = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        repeat_stored,
        StatusCode::OK,
    )
    .await;
    assert_eq!(deduped["extra_phones"], json!(["+97433331234"]));
    let mut promote = compatible.clone();
    promote["phone"] = json!("+974 3333 1234");
    let promoted = write_profile(
        &router,
        &owner,
        Method::PATCH,
        &path,
        promote,
        StatusCode::OK,
    )
    .await;
    assert_eq!(promoted["phone"], "+97433331234");
    assert_eq!(promoted["extra_phones"], json!([]));
    let stored: Option<Vec<String>> =
        sqlx::query_scalar("SELECT extra_phones FROM parties WHERE id=$1")
            .bind(id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(stored.is_none());
    // The party audit carries the main phone, email and notes.
    let phone_audits: Vec<Value> = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.update'",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(
        phone_audits
            .iter()
            .any(|p| p["before"]["phone"] == "+97444441234"
                && p["after"]["phone"] == "+97433331234"
                && p["after"]["notes"].is_string()),
        "{phone_audits:?}"
    );
    let create_audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE entity_id=$1 AND action='party.create'",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(
        create_audit["phone"].is_string()
            && create_audit["email"].is_string()
            && create_audit["notes"].is_string(),
        "{create_audit}"
    );

    // Notes: newest first, follow-ups can be done and reopened, removal hides.
    let notes_path = format!("{path}/notes");
    let plain = write_profile(
        &router,
        &owner,
        Method::POST,
        &notes_path,
        json!({"body":"  Prefers WhatsApp  ","idempotency_key":"note-plain"}),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(plain["body"], "Prefers WhatsApp");
    // A retry with the same key returns the saved note instead of a copy; the
    // same key with other text is refused, and a request without a key too.
    let replay = write_profile(
        &router,
        &owner,
        Method::POST,
        &notes_path,
        json!({"body":"Prefers WhatsApp","idempotency_key":"note-plain"}),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(replay["id"], plain["id"]);
    let mismatch = write_profile(
        &router,
        &owner,
        Method::POST,
        &notes_path,
        json!({"body":"Prefers calls","idempotency_key":"note-plain"}),
        StatusCode::CONFLICT,
    )
    .await;
    assert_eq!(mismatch["error"]["code"], "idempotency_mismatch");
    write_profile(
        &router,
        &owner,
        Method::POST,
        &notes_path,
        json!({"body":"Prefers calls"}),
        StatusCode::BAD_REQUEST,
    )
    .await;
    assert!(plain["follow_up_on"].is_null());
    assert_eq!(plain["created_by_name"], "owner");
    let follow_up = write_profile(
        &router,
        &owner,
        Method::POST,
        &notes_path,
        json!({"body":"Send the revised quote","follow_up_on":"2026-10-25",
            "idempotency_key":"note-follow-up"}),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(follow_up["follow_up_on"], "2026-10-25");
    let listed = json_body(get_authed(router.clone(), &notes_path, &owner).await).await;
    let ids: Vec<&str> = listed["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [
            follow_up["id"].as_str().unwrap(),
            plain["id"].as_str().unwrap()
        ]
    );
    for body in [
        json!({"body":"  ","idempotency_key":"note-bad-1"}),
        json!({"body":"a","follow_up_on":"2026-02-30","idempotency_key":"note-bad-2"}),
        json!({"body":"a","extra":true,"idempotency_key":"note-bad-3"}),
    ] {
        let response = send(
            router.clone(),
            json_request(Method::POST, &notes_path, body, Some(&owner), true),
        )
        .await;
        assert!(response.status().is_client_error());
    }
    let done_path = format!("{notes_path}/{}/done", follow_up["id"].as_str().unwrap());
    let done = write_profile(
        &router,
        &owner,
        Method::POST,
        &done_path,
        json!({"done":true}),
        StatusCode::OK,
    )
    .await;
    assert!(done["done_at"].is_string());
    assert_eq!(done["done_by_name"], "owner");
    let again = write_profile(
        &router,
        &owner,
        Method::POST,
        &done_path,
        json!({"done":true}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(again["done_at"], done["done_at"]);
    let reopened = write_profile(
        &router,
        &owner,
        Method::POST,
        &done_path,
        json!({"done":false}),
        StatusCode::OK,
    )
    .await;
    assert!(reopened["done_at"].is_null());
    write_profile(
        &router,
        &owner,
        Method::POST,
        &format!("{notes_path}/{}/done", plain["id"].as_str().unwrap()),
        json!({"done":true}),
        StatusCode::BAD_REQUEST,
    )
    .await;

    // A cashier may add notes but only remove their own.
    write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/users",
        json!({"username":"sheet_till","password":"sheet-cashier-pass","role":"cashier"}),
        StatusCode::CREATED,
    )
    .await;
    let cashier = login(&router, "sheet_till", "sheet-cashier-pass").await;
    let own = write_profile(
        &router,
        &cashier,
        Method::POST,
        &notes_path,
        json!({"body":"Asked for delivery on Sunday","idempotency_key":"note-own"}),
        StatusCode::CREATED,
    )
    .await;
    // The author or the owner may edit; a new follow-up date opens it again.
    let edit = |note: &Value| format!("{notes_path}/{}/edit", note["id"].as_str().unwrap());
    write_profile(
        &router,
        &cashier,
        Method::POST,
        &edit(&plain),
        json!({"body":"Not mine"}),
        StatusCode::FORBIDDEN,
    )
    .await;
    let own_edited = write_profile(
        &router,
        &cashier,
        Method::POST,
        &edit(&own),
        json!({"body":"  Asked for delivery on Monday ","follow_up_on":null}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(own_edited["body"], "Asked for delivery on Monday");
    assert!(own_edited["edited_at"].is_string());
    assert!(own["edited_at"].is_null());
    write_profile(
        &router,
        &owner,
        Method::POST,
        &done_path,
        json!({"done":true}),
        StatusCode::OK,
    )
    .await;
    let reworded = write_profile(
        &router,
        &owner,
        Method::POST,
        &edit(&follow_up),
        json!({"body":"Send the revised quote by email","follow_up_on":"2026-10-25"}),
        StatusCode::OK,
    )
    .await;
    assert!(reworded["done_at"].is_string());
    let moved = write_profile(
        &router,
        &owner,
        Method::POST,
        &edit(&follow_up),
        json!({"body":"Send the revised quote by email","follow_up_on":"2026-10-28"}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(moved["follow_up_on"], "2026-10-28");
    assert!(moved["done_at"].is_null());
    write_profile(
        &router,
        &owner,
        Method::POST,
        &edit(&follow_up),
        json!({"body":" "}),
        StatusCode::BAD_REQUEST,
    )
    .await;
    let remove = |note: &Value| format!("{notes_path}/{}/remove", note["id"].as_str().unwrap());
    write_profile(
        &router,
        &cashier,
        Method::POST,
        &remove(&plain),
        json!({}),
        StatusCode::FORBIDDEN,
    )
    .await;
    for (cookies, note) in [(&cashier, &own), (&owner, &plain)] {
        let response = send(
            router.clone(),
            json_request(Method::POST, &remove(note), json!({}), Some(cookies), true),
        )
        .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
    }
    write_profile(
        &router,
        &owner,
        Method::POST,
        &remove(&plain),
        json!({}),
        StatusCode::NOT_FOUND,
    )
    .await;
    let listed = json_body(get_authed(router.clone(), &notes_path, &owner).await).await;
    assert_eq!(listed["rows"].as_array().unwrap().len(), 1);
    assert_eq!(listed["rows"][0]["id"], follow_up["id"]);
    let missing = get_authed(router.clone(), "/api/parties/missing/notes", &owner).await;
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);

    // Another staff member may not reword the owner's note.
    write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/users",
        json!({"username":"sheet_books","password":"sheet-books-pass","role":"accountant"}),
        StatusCode::CREATED,
    )
    .await;
    let accountant = login(&router, "sheet_books", "sheet-books-pass").await;
    write_profile(
        &router,
        &accountant,
        Method::POST,
        &edit(&follow_up),
        json!({"body":"Not mine either"}),
        StatusCode::FORBIDDEN,
    )
    .await;

    // A cashier may set a picture until the owner takes party changes away;
    // an unknown customer is not found.
    {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let mut webp = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        webp.resize(2048, 7);
        let picture = json!({"bytes_base64": STANDARD.encode(&webp), "mime": "image/webp"});
        let avatar_path = format!("{path}/avatar");
        write_profile(
            &router,
            &cashier,
            Method::POST,
            &avatar_path,
            picture.clone(),
            StatusCode::OK,
        )
        .await;
        write_profile(
            &router,
            &owner,
            Method::POST,
            "/api/parties/missing/avatar",
            picture.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
        let cashier_id =
            sqlx::query_scalar::<_, String>("SELECT id FROM users WHERE username = 'sheet_till'")
                .fetch_one(&pool)
                .await
                .unwrap();
        write_profile(
            &router,
            &owner,
            Method::PUT,
            &format!("/api/business/staff/{cashier_id}/permissions"),
            json!({"overrides":{"party_write":false},"expected_permissions_version":1,
                "current_password":"sheet-owner-pass"}),
            StatusCode::OK,
        )
        .await;
        write_profile(
            &router,
            &cashier,
            Method::POST,
            &avatar_path,
            picture,
            StatusCode::FORBIDDEN,
        )
        .await;
    }

    // An archived customer's notes and picture are read-only until restored.
    write_profile(
        &router,
        &owner,
        Method::POST,
        &format!("{path}/archive"),
        json!({"expected_name":"Sheet Company","reason":"Closed the account for now"}),
        StatusCode::OK,
    )
    .await;
    {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let mut webp = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        webp.resize(2048, 7);
        let picture = json!({"bytes_base64": STANDARD.encode(&webp), "mime": "image/webp"});
        for (method, route, body) in [
            (
                Method::POST,
                notes_path.clone(),
                json!({"body":"Too late","idempotency_key":"note-archived"}),
            ),
            (Method::POST, edit(&follow_up), json!({"body":"Too late"})),
            (Method::POST, done_path.clone(), json!({"done":true})),
            (Method::POST, remove(&follow_up), json!({})),
            (Method::POST, format!("{path}/avatar"), picture),
            (Method::DELETE, format!("{path}/avatar"), json!({})),
        ] {
            let refused =
                write_profile(&router, &owner, method, &route, body, StatusCode::CONFLICT).await;
            assert_eq!(refused["error"]["code"], "party_archived", "{route}");
        }
    }

    // Stored rows are never deleted, and text never changes without an edit record.
    assert!(
        sqlx::query("DELETE FROM party_notes WHERE id = $1")
            .bind(plain["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE party_notes SET body = 'changed' WHERE id = $1")
            .bind(follow_up["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .is_err()
    );
    let actions: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM audit_events WHERE entity_id=$1 AND action LIKE 'party_note.%'
         ORDER BY occurred_at, id",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    for action in [
        "party_note.create",
        "party_note.done",
        "party_note.reopen",
        "party_note.edit",
        "party_note.remove",
    ] {
        assert!(actions.iter().any(|value| value == action), "{actions:?}");
    }
    assert_eq!(
        actions
            .iter()
            .filter(|value| *value == "party_note.done")
            .count(),
        2
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; customer sheet 0087 owned DB slot only"]
async fn party_avatar_upload_read_replace_remove_and_audit() {
    use base64::{Engine, engine::general_purpose::STANDARD};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    crate::bootstrap_owner(&pool, "owner", "avatar-owner-pass")
        .await
        .unwrap();
    let owner = login(&router, "owner", "avatar-owner-pass").await;
    let created = write_profile(
        &router,
        &owner,
        Method::POST,
        "/api/parties",
        json!({"display_name":"Avatar Customer","is_customer":true,"is_supplier":false}),
        StatusCode::CREATED,
    )
    .await;
    let id = created["id"].as_str().unwrap();
    assert!(created["avatar_version"].is_null());
    let avatar_path = format!("/api/parties/{id}/avatar");
    assert_eq!(
        get_authed(router.clone(), &avatar_path, &owner)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );

    let mut webp = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
    webp.resize(2048, 7);
    let set = write_profile(
        &router,
        &owner,
        Method::POST,
        &avatar_path,
        json!({"bytes_base64": STANDARD.encode(&webp), "mime": "image/webp"}),
        StatusCode::OK,
    )
    .await;
    let version = set["avatar_version"].as_str().unwrap().to_owned();
    assert_eq!(version.len(), 16);
    let image = get_authed(router.clone(), &avatar_path, &owner).await;
    assert_eq!(image.status(), StatusCode::OK);
    assert_eq!(image.headers()["content-type"], "image/webp");
    let register = json_body(
        get_authed(
            router.clone(),
            &format!("/api/parties/customers?id={id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(register["rows"][0]["avatar_version"], version.as_str());

    // A mismatched type, a vector image and an oversized picture are refused
    // and leave the saved one in place.
    for body in [
        json!({"bytes_base64": STANDARD.encode(&webp), "mime": "image/png"}),
        json!({"bytes_base64": STANDARD.encode(b"<svg/>"), "mime": "image/svg+xml"}),
        json!({"bytes_base64": STANDARD.encode(vec![0xffu8; 140 * 1024]), "mime": "image/jpeg"}),
    ] {
        let response = send(
            router.clone(),
            json_request(Method::POST, &avatar_path, body, Some(&owner), true),
        )
        .await;
        assert!(response.status().is_client_error(), "{}", response.status());
    }
    let party =
        json_body(get_authed(router.clone(), &format!("/api/parties/{id}"), &owner).await).await;
    assert_eq!(party["avatar_version"], version.as_str());

    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    png.resize(1024, 3);
    let replaced = write_profile(
        &router,
        &owner,
        Method::POST,
        &avatar_path,
        json!({"bytes_base64": STANDARD.encode(&png), "mime": "image/png"}),
        StatusCode::OK,
    )
    .await;
    assert_ne!(replaced["avatar_version"], version.as_str());

    let removed = write_profile(
        &router,
        &owner,
        Method::DELETE,
        &avatar_path,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert!(removed["avatar_version"].is_null());
    assert_eq!(
        get_authed(router.clone(), &avatar_path, &owner)
            .await
            .status(),
        StatusCode::NOT_FOUND
    );
    let actions: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM audit_events WHERE entity_id=$1 AND action LIKE 'party.avatar_%'
         ORDER BY occurred_at, id",
    )
    .bind(id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        actions,
        [
            "party.avatar_set",
            "party.avatar_set",
            "party.avatar_remove"
        ]
    );
}

#[test]
fn extra_contact_lists_preserve_replace_and_validate() {
    let omitted: PartyWrite = serde_json::from_value(profile_body()).unwrap();
    assert!(omitted.extra_phones.is_none());
    assert_eq!(stored_list(&omitted.extra_phones, None), None);
    let mut body = profile_body();
    body["extra_phones"] = Value::Null;
    body["contact_extra_emails"] = json!([" a@b.example "]);
    let write: PartyWrite = serde_json::from_value(body).unwrap();
    assert!(write.extra_phones.is_none());
    assert_eq!(
        stored_list(&write.contact_extra_emails, None),
        Some(vec!["a@b.example".to_owned()])
    );
    assert!(validate(&write).is_ok());
    let mut empty = profile_body();
    empty["extra_emails"] = json!([]);
    let write: PartyWrite = serde_json::from_value(empty).unwrap();
    assert_eq!(write.extra_emails, Some(vec![]));
    assert_eq!(stored_list(&write.extra_emails, None), None);
    // Repeats, and the main mobile or email again, are stored once.
    let mut repeated = profile_body();
    repeated["phone"] = json!("+974 5555 1234");
    repeated["email"] = json!("a@b.example");
    repeated["extra_phones"] = json!(["+97455551234", "+974 6666 1234", "+974-6666-1234"]);
    repeated["extra_emails"] = json!(["A@b.example"]);
    repeated["contact_phone"] = json!("+974 7777 1234");
    repeated["contact_extra_phones"] = json!(["+974 7777 1234", "+974 8888 1234"]);
    let write: PartyWrite = serde_json::from_value(repeated).unwrap();
    assert_eq!(
        stored_lists(&write),
        [
            Some(vec!["+974 6666 1234".to_owned()]),
            None,
            Some(vec!["+974 8888 1234".to_owned()]),
            None,
        ]
    );
    for (field, value) in [
        ("extra_phones", json!(["55"])),
        ("contact_extra_phones", json!([""])),
        ("extra_emails", json!(["no-at-sign"])),
        ("contact_extra_phones", json!(vec!["+974 5555 1234"; 11])),
    ] {
        let mut invalid = profile_body();
        invalid[field] = value;
        assert!(validate(&serde_json::from_value(invalid).unwrap()).is_err());
    }
}

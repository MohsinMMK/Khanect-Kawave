//! Per-person staff permissions (migration 0083) on owned disposable
//! PostgreSQL only. Never run against a developer or production database:
//! `cargo test live_tests_staff_permissions -- --ignored --test-threads=1`.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::time::Duration;

use crate::auth::session::{CSRF_COOKIE, SESSION_COOKIE, hash_token, random_token};
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
};
use crate::{AppState, app, bootstrap_owner};

const OWNER_PASSWORD: &str = "correct-horse-battery";
pub(crate) const STAFF_PASSWORD: &str = "staff-permission-1";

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

fn capabilities(me: &Value) -> Vec<String> {
    me["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap().to_string())
        .collect()
}

fn permission<'a>(person: &'a Value, key: &str) -> &'a Value {
    person["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["key"] == key)
        .unwrap_or_else(|| panic!("{key} missing in {person}"))
}

fn sale(key: &str, price: &str, date: Option<&str>) -> Value {
    let mut body = json!({"idempotency_key":key,"period_id":"perm-period","party_id":"perm-customer",
        "lines":[{"kind":"service","service_id":"perm-service","unit_price":price}],
        "settlements":[{"method":"bank_transfer","amount":price}]});
    if let Some(date) = date {
        body["transaction_date"] = json!(date);
        body["backdate_reason"] = json!("Paper receipt entered late");
    }
    body
}

async fn audit_count(pool: &PgPool, target: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action='staff.permissions_update' AND entity_id=$1",
    )
    .bind(target)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn legacy_fixture(pool: &PgPool) {
    bootstrap_owner(pool, "owner", OWNER_PASSWORD)
        .await
        .unwrap();
    fixture_rows(pool).await;
}

/// The period, parties and service the sales here use.
async fn fixture_rows(pool: &PgPool) {
    sqlx::raw_sql("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('perm-period','Perm','1900-01-01','2200-12-31','open');
        INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('perm-customer','Perm Customer',TRUE,FALSE,TRUE);
        INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('perm-supplier','Perm Supplier',FALSE,TRUE,TRUE);
        INSERT INTO services(id,name,is_active,base_selling_price) VALUES('perm-service','Perm service',TRUE,100.00);")
        .execute(pool).await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable staff-permission integrations"]
async fn legacy_owner_grants_and_restricts_staff_permissions() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    legacy_fixture(&pool).await;
    let owner = login(&router, "owner", OWNER_PASSWORD).await;
    for (name, role) in [("till", "cashier"), ("books", "accountant")] {
        let (status, body) = call(
            &router,
            Method::POST,
            "/api/users",
            json!({"username":name,"password":STAFF_PASSWORD,"role":role}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let id_of = |name: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, String>("SELECT id FROM users WHERE username=$1")
                .bind(name)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    let (owner_id, cashier_id, accountant_id) = (
        id_of("owner").await,
        id_of("till").await,
        id_of("books").await,
    );
    let cashier = login(&router, "till", STAFF_PASSWORD).await;
    let accountant = login(&router, "books", STAFF_PASSWORD).await;

    // Lists carry each person's permissions and version.
    let (status, users) = get(&router, "/api/users", &owner).await;
    assert_eq!(status, StatusCode::OK, "{users}");
    let row = |id: &str| {
        users
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == id)
            .unwrap()
            .clone()
    };
    let owner_row = row(&owner_id);
    assert_eq!(owner_row["permissions_version"], 1);
    assert_eq!(owner_row["permissions"].as_array().unwrap().len(), 17);
    assert!(
        owner_row["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .all(|p| p["allowed"] == true && p["adjustable"] == false)
    );
    let cashier_row = row(&cashier_id);
    assert_eq!(
        permission(&cashier_row, "price_override"),
        &json!({"key":"price_override","allowed":false,"default":false,"adjustable":true})
    );
    assert_eq!(
        permission(&cashier_row, "correction_issue")["adjustable"],
        false
    );

    // Role defaults: a cashier cannot change a price or post an earlier date.
    let yesterday: String = sqlx::query_scalar(
        "SELECT to_char((clock_timestamp() AT TIME ZONE business_time_zone())::date - 1, 'YYYY-MM-DD')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("cash-price-denied", "90.00", None),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("cash-date-denied", "100.00", Some(&yesterday)),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (_, readiness) = get(&router, "/api/transaction-date", &cashier).await;
    assert_eq!(readiness["can_post_historical"], false);

    let path = format!("/api/business/staff/{cashier_id}/permissions");
    let grant = json!({"overrides":{"price_override":true,"backdate":true,"sale_return":false},
        "expected_permissions_version":1,"current_password":OWNER_PASSWORD});
    // Wrong password, non-owner, unknown key, non-adjustable key and owner
    // target are all refused without a change.
    let mut wrong = grant.clone();
    wrong["current_password"] = json!("not the owner password");
    let (status, body) = call(&router, Method::PUT, &path, wrong, &owner).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    let mut by_accountant = grant.clone();
    by_accountant["current_password"] = json!(STAFF_PASSWORD);
    let (status, _) = call(&router, Method::PUT, &path, by_accountant, &accountant).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = call(
        &router,
        Method::PUT,
        &path,
        json!({"overrides":{"teleport":true},"expected_permissions_version":1,"current_password":OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["details"]["fields"]["teleport"], "unknown");
    let (status, body) = call(
        &router,
        Method::PUT,
        &path,
        json!({"overrides":{"correction_issue":true},"expected_permissions_version":1,"current_password":OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        body["error"]["details"]["fields"]["correction_issue"],
        "not_adjustable"
    );
    let (status, body) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{owner_id}/permissions"),
        json!({"overrides":{"price_override":false},"expected_permissions_version":1,"current_password":OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        body["error"]["details"]["fields"]["user_id"],
        "owner_target"
    );
    let (status, _) = call(
        &router,
        Method::PUT,
        "/api/business/staff/no-such-user/permissions",
        grant.clone(),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(audit_count(&pool, &cashier_id).await, 0);

    // The owner grants price changes and earlier dates, and removes returns.
    let (status, saved) = call(&router, Method::PUT, &path, grant.clone(), &owner).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["user_id"], cashier_id.as_str());
    assert_eq!(saved["permissions_version"], 2);
    assert_eq!(permission(&saved, "price_override")["allowed"], true);
    assert_eq!(permission(&saved, "backdate")["allowed"], true);
    assert_eq!(permission(&saved, "sale_return")["allowed"], false);
    assert_eq!(audit_count(&pool, &cashier_id).await, 1);
    let audit: Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events WHERE action='staff.permissions_update' AND entity_id=$1",
    )
    .bind(&cashier_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit["prior_version"], 1);
    assert_eq!(audit["version"], 2);
    assert_eq!(
        audit["overrides"],
        json!({"backdate":true,"price_override":true,"sale_return":false})
    );
    assert!(!audit.to_string().contains(OWNER_PASSWORD));

    // Same content again (a retry with the old version) is a no-op 200.
    let (status, retry) = call(&router, Method::PUT, &path, grant.clone(), &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(retry, saved);
    assert_eq!(audit_count(&pool, &cashier_id).await, 1);
    // Different content on the stale version conflicts.
    let (status, body) = call(
        &router,
        Method::PUT,
        &path,
        json!({"overrides":{},"expected_permissions_version":1,"current_password":OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "version_conflict");
    assert_eq!(body["error"]["details"]["current_version"], 2);

    // The cashier's existing session sees the change on its next request.
    let (_, me) = get(&router, "/api/auth/me", &cashier).await;
    let caps = capabilities(&me);
    assert!(caps.contains(&"price_override".into()));
    assert!(caps.contains(&"backdate".into()));
    assert!(!caps.contains(&"sale_return".into()));
    assert!(!caps.contains(&"correction_issue".into()));
    let (_, readiness) = get(&router, "/api/transaction-date", &cashier).await;
    assert_eq!(readiness["can_post_historical"], true);
    // Earlier date first: chronology refuses a past date after a newer post.
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("cash-date-granted", "100.00", Some(&yesterday)),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (status, overridden) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("cash-price-granted", "90.00", None),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{overridden}");
    let sale_id = overridden["id"].as_str().unwrap().to_string();
    assert_eq!(overridden["lines"][0]["unit_price"], "90.00");
    assert_eq!(overridden["lines"][0]["pricing"]["overridden"], true);
    // Cost redaction stays role-based for a cashier with a price grant.
    assert!(overridden["lines"][0]["unit_cost"].is_null());
    // Returns were turned off for this cashier.
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales/returns",
        json!({"idempotency_key":"cash-return","period_id":"perm-period","original_sale_id":sale_id,"settlements":[]}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales/returns/preview",
        json!({"original_sale_id":sale_id}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The owner restricts the accountant.
    let accountant_path = format!("/api/business/staff/{accountant_id}/permissions");
    let (status, body) = call(
        &router,
        Method::PUT,
        &accountant_path,
        json!({"overrides":{"document_reverse":false,"purchase_record":false,"catalog_write":false,"delivery_request":false,"customer_payment_record":false},
            "expected_permissions_version":1,"current_password":OWNER_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _) = call(
        &router,
        Method::POST,
        &format!("/api/documents/{sale_id}/reverse"),
        json!({"idempotency_key":"acct-reverse","period_id":"perm-period"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/purchases",
        json!({"idempotency_key":"acct-purchase","period_id":"perm-period","party_id":"perm-supplier",
            "source":"supplier","settlements":[]}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // Trade-ins record a purchase, so they follow `purchase_record` too.
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/trade-ins",
        json!({"idempotency_key":"acct-trade-in","period_id":"perm-period","party_id":"perm-customer",
            "offset_amount":"10.00",
            "purchase":{"idempotency_key":"acct-trade-in-p","period_id":"perm-period","party_id":"perm-customer",
                "source":"individual","settlements":[]},
            "sale":sale("acct-trade-in-s", "100.00", None)}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    // Deposit refunds follow `customer_payment_record`.
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/deposits/refunds",
        json!({"idempotency_key":"acct-deposit-refund","period_id":"perm-period","party_id":"perm-customer",
            "settlements":[{"method":"cash","amount":"5.00"}]}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, body) = call(
        &router,
        Method::POST,
        "/api/receipts",
        json!({"idempotency_key":"acct-receipt","period_id":"perm-period","party_id":"perm-customer",
            "settlements":[{"method":"cash","amount":"5.00"}]}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/catalog/categories",
        json!({"name":"Blocked"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // Reading stays role-based.
    let (status, _) = get(&router, "/api/catalog/categories", &accountant).await;
    assert_eq!(status, StatusCode::OK);
    // Sending is gated by `delivery_request` (reminder list included).
    let (status, _) = get(
        &router,
        &format!("/api/documents/{sale_id}/reminders"),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = get(
        &router,
        &format!("/api/documents/{sale_id}/reminders"),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, me) = get(&router, "/api/auth/me", &accountant).await;
    let caps = capabilities(&me);
    assert!(!caps.contains(&"document_reverse".into()));
    assert!(caps.contains(&"financial_export".into()));
    // The owner keeps reversing, and ignores any stored row.
    sqlx::query("INSERT INTO staff_permission_overrides(user_id,permission,allowed,updated_by) VALUES($1,'catalog_write',FALSE,$1)")
        .bind(&owner_id)
        .execute(&pool)
        .await
        .unwrap();
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/catalog/categories",
        json!({"name":"Owner still edits"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, me) = get(&router, "/api/auth/me", &owner).await;
    assert!(capabilities(&me).contains(&"catalog_write".into()));

    // Legacy sessions have no profile name.
    let (status, body) = call(
        &router,
        Method::PATCH,
        "/api/auth/profile",
        json!({"display_name":"Owner"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["code"], "profile_not_editable");
}

pub(crate) struct Member {
    pub(crate) id: String,
    pub(crate) cookies: SessionCookies,
}

pub(crate) async fn managed_member(
    state: &AppState,
    business: &str,
    email: &str,
    role: CanonicalRole,
) -> Member {
    let control = crate::db::require_pool(&state.control).unwrap();
    let base = state.database_url.as_deref().unwrap().parse().unwrap();
    let lease = state
        .tenants
        .acquire(control, &base, business)
        .await
        .unwrap();
    let identity = uuid::Uuid::new_v4().to_string();
    let hash = crate::auth::password::hash_password(STAFF_PASSWORD).unwrap();
    sqlx::query("INSERT INTO kawave_control.identities(identity_id,email_normalized,password_hash,email_verified_at,password_set_at) VALUES($1,$2,$3,clock_timestamp(),clock_timestamp())")
        .bind(&identity).bind(email).bind(hash).execute(control).await.unwrap();
    crate::tenancy::project_actor(lease.pool(), &identity, role)
        .await
        .unwrap();
    sqlx::query("INSERT INTO kawave_control.memberships(business_id,identity_id,canonical_role,actor_user_id) VALUES($1,$2,$3,$2)")
        .bind(business).bind(&identity).bind(role.as_str()).execute(control).await.unwrap();
    let raw = random_token();
    let csrf = random_token();
    crate::tenancy::register_managed_session(
        control,
        &uuid::Uuid::new_v4().to_string(),
        &hash_token(&raw),
        &csrf,
        &identity,
        business,
        &identity,
        1,
        1,
        Duration::from_secs(3600),
    )
    .await
    .unwrap();
    Member {
        id: identity,
        cookies: SessionCookies {
            cookie_header: format!("{SESSION_COOKIE}={raw}; {CSRF_COOKIE}={csrf}"),
            csrf,
        },
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable staff-permission integrations"]
async fn managed_admin_adjusts_member_permissions_role_change_clears_and_profile_renames() {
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
            "Permissions shop",
            &state.tenants,
        )
        .await
        .unwrap();
    }
    let admin = managed_member(&state, &business, "admin@example.com", CanonicalRole::Admin).await;
    let cashier = managed_member(
        &state,
        &business,
        "cashier@example.com",
        CanonicalRole::Cashier,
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

    let (status, team) = get(&router, "/api/business/team", &admin.cookies).await;
    assert_eq!(status, StatusCode::OK, "{team}");
    let member = team["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["identity_id"] == cashier.id.as_str())
        .unwrap()
        .clone();
    assert_eq!(member["permissions_version"], 1);
    assert_eq!(member["role"], "cashier");
    assert_eq!(permission(&member, "price_override")["adjustable"], true);

    let path = format!("/api/business/staff/{}/permissions", cashier.id);
    let grant = json!({"overrides":{"price_override":true},"expected_permissions_version":1,
        "current_password":STAFF_PASSWORD});
    let mut wrong = grant.clone();
    wrong["current_password"] = json!("definitely not the admin password");
    let (status, _) = call(&router, Method::PUT, &path, wrong, &admin.cookies).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = call(&router, Method::PUT, &path, grant.clone(), &cashier.cookies).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{}/permissions", admin.id),
        json!({"overrides":{},"expected_permissions_version":1,"current_password":STAFF_PASSWORD}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, saved) = call(&router, Method::PUT, &path, grant.clone(), &admin.cookies).await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["permissions_version"], 2);
    let (status, retry) = call(&router, Method::PUT, &path, grant.clone(), &admin.cookies).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(retry, saved);
    // The path ID is canonicalised, and a person outside this business is 404.
    let upper = format!(
        "/api/business/staff/{}/permissions",
        cashier.id.to_uppercase()
    );
    let (status, retry) = call(&router, Method::PUT, &upper, grant.clone(), &admin.cookies).await;
    assert_eq!(status, StatusCode::OK, "{retry}");
    assert_eq!(retry, saved);
    let (status, _) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{}/permissions", uuid::Uuid::new_v4()),
        grant.clone(),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action='staff.permissions_update' AND entity_id=$1 AND payload->>'business_id'=$2",
    )
    .bind(&cashier.id)
    .bind(&business)
    .fetch_one(&tenant)
    .await
    .unwrap();
    assert_eq!(audits, 1);
    let (status, me) = get(&router, "/api/auth/me", &cashier.cookies).await;
    assert_eq!(status, StatusCode::OK);
    assert!(capabilities(&me).contains(&"price_override".into()));

    // A job default needs the same step-up: the admin's own password.
    let job = json!({"grants":{"waiter":{"sale_return":true}},"expected_version":1});
    let (status, _) = call(
        &router,
        Method::PUT,
        "/api/business/job-permissions",
        job.clone(),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let mut stepped = job;
    stepped["current_password"] = json!(STAFF_PASSWORD);
    let (status, body) = call(
        &router,
        Method::PUT,
        "/api/business/job-permissions",
        stepped,
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["version"], 2);

    // A role change clears adjustments and bumps the version atomically.
    let (status, body) = call(
        &router,
        Method::PATCH,
        &format!("/api/business/members/{}", cashier.id),
        json!({"role":"accountant","expected_membership_version":1,"idempotency_key":"promote",
            "current_password":STAFF_PASSWORD}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (rows, version): (i64, i32) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM staff_permission_overrides WHERE user_id=$1), permissions_version FROM users WHERE id=$1",
    )
    .bind(&cashier.id)
    .fetch_one(&tenant)
    .await
    .unwrap();
    assert_eq!((rows, version), (0, 3));
    let (status, body) = call(
        &router,
        Method::PUT,
        &path,
        json!({"overrides":{"catalog_write":false},"expected_permissions_version":2,
            "current_password":STAFF_PASSWORD}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["details"]["current_version"], 3);

    // Profile name: managed identities rename themselves, validated.
    for bad in ["   ", "line\nbreak", &"x".repeat(81)] {
        let (status, _) = call(
            &router,
            Method::PATCH,
            "/api/auth/profile",
            json!({"display_name":bad}),
            &admin.cookies,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad:?}");
    }
    let (status, me) = call(
        &router,
        Method::PATCH,
        "/api/auth/profile",
        json!({"display_name":"  Mona Al-Kuwari  "}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{me}");
    assert_eq!(me["identity"]["display_name"], "Mona Al-Kuwari");
    assert_eq!(me["identity"]["kind"], "managed");
    let (_, again) = get(&router, "/api/auth/me", &admin.cookies).await;
    assert_eq!(again["identity"]["display_name"], "Mona Al-Kuwari");
    assert_eq!(again["job"], "owner");

    // A job sits on the role: Manager keeps the accountant role and starts
    // again from the job's defaults; a job from another role is refused.
    let member_path = format!("/api/business/members/{}", cashier.id);
    let change = |role: Option<&str>, job: &str, version: i32, key: &str| {
        let mut body = json!({"job":job,"expected_membership_version":version,
            "idempotency_key":key,"current_password":STAFF_PASSWORD});
        if let Some(role) = role {
            body["role"] = json!(role);
        }
        body
    };
    let (status, _) = call(
        &router,
        Method::PATCH,
        &member_path,
        change(None, "waiter", 2, "wrong-job"),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let off = |key: &str, version: i32| {
        json!({"overrides":{key:false},"expected_permissions_version":version,
            "current_password":STAFF_PASSWORD})
    };
    let (status, body) = call(
        &router,
        Method::PUT,
        &path,
        off("catalog_write", 3),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = call(
        &router,
        Method::PATCH,
        &member_path,
        change(None, "manager", 2, "manager"),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        (&body["role"], &body["job"]),
        (&json!("accountant"), &json!("manager"))
    );
    let overrides = "SELECT count(*) FROM staff_permission_overrides WHERE user_id=$1";
    let left: i64 = sqlx::query_scalar(overrides)
        .bind(&cashier.id)
        .fetch_one(&tenant)
        .await
        .unwrap();
    assert_eq!(left, 0, "a new job clears adjustments");

    // A Waiter's own defaults survive a save that changes nothing.
    let (status, body) = call(
        &router,
        Method::PATCH,
        &member_path,
        change(Some("cashier"), "waiter", 3, "waiter"),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        (&body["role"], &body["job"]),
        (&json!("cashier"), &json!("waiter"))
    );
    let (_, team) = get(&router, "/api/business/team", &admin.cookies).await;
    let waiter = team["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["identity_id"] == cashier.id.as_str())
        .unwrap()
        .clone();
    assert_eq!(waiter["job"], "waiter");
    assert_eq!(
        permission(&waiter, "sales_document_issue"),
        &json!({"key":"sales_document_issue","allowed":false,"default":false,"adjustable":true})
    );
    let version = waiter["permissions_version"].as_i64().unwrap() as i32;
    let (status, saved) = call(
        &router,
        Method::PUT,
        &path,
        off("sales_document_issue", version),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["permissions_version"], version);
    assert_eq!(permission(&saved, "sales_document_issue")["allowed"], false);

    // Leaving the role drops its job with it.
    let (status, body) = call(
        &router,
        Method::PATCH,
        &member_path,
        json!({"role":"accountant","expected_membership_version":4,"idempotency_key":"back",
            "current_password":STAFF_PASSWORD}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["job"], "accountant");
    let profile_audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action='identity.profile_update' AND entity_id=$1",
    )
    .bind(&admin.id)
    .fetch_one(&tenant)
    .await
    .unwrap();
    assert_eq!(profile_audits, 1);
}

/// A managed member's actions show their profile name, or their sign-in
/// email when they have none, never the internal `managed-<id>` username.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable staff-permission integrations"]
async fn managed_staff_names_show_profile_name_or_email() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let business = uuid::Uuid::new_v4().to_string();
    let control = crate::db::require_pool(&state.control).unwrap().clone();
    let base = state.database_url.as_deref().unwrap().parse().unwrap();
    crate::tenancy::provision_business_with_id(
        &control,
        &base,
        &business,
        "Names shop",
        &state.tenants,
    )
    .await
    .unwrap();
    let admin = managed_member(&state, &business, "admin@example.com", CanonicalRole::Admin).await;
    let cashier = managed_member(
        &state,
        &business,
        "till@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    let tenant: PgPool = state
        .tenants
        .acquire(&control, &base, &business)
        .await
        .unwrap()
        .pool()
        .clone();
    fixture_rows(&tenant).await;
    let router = app(state.clone());
    let (status, me) = call(
        &router,
        Method::PATCH,
        "/api/auth/profile",
        json!({"display_name":"Aisha Admin"}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{me}");

    // Document activity: the admin's on-account sale and receipt, and the
    // cashier's own sale.
    let mut on_account = sale("names-admin-sale", "100.00", None);
    on_account["settlements"] = json!([{"method":"on_account","amount":"100.00"}]);
    let (status, admin_sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        on_account,
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{admin_sale}");
    let admin_sale_id = admin_sale["id"].as_str().unwrap().to_string();
    let (status, receipt) = call(
        &router,
        Method::POST,
        "/api/receipts",
        json!({"idempotency_key":"names-receipt","period_id":"perm-period","party_id":"perm-customer",
            "settlements":[{"method":"bank_transfer","amount":"100.00"}],
            "allocations":[{"document_id":admin_sale_id,"amount":"100.00"}]}),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{receipt}");
    let (status, cashier_sale) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale("names-cashier-sale", "100.00", None),
        &cashier.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{cashier_sale}");

    let actors = |events: &Value| -> Vec<String> {
        events
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|event| event["actor_name"].as_str().map(str::to_string))
            .collect()
    };
    let (status, events) = get(
        &router,
        &format!("/api/documents/{admin_sale_id}/activity"),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{events}");
    let saved = events
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["kind"] == "posted")
        .unwrap_or_else(|| panic!("no posted event in {events}"));
    assert_eq!(saved["actor_name"], "Aisha Admin", "{events}");
    let names = actors(&events);
    assert!(names.len() >= 2, "{events}");
    assert!(names.iter().all(|name| name == "Aisha Admin"), "{events}");
    let (status, events) = get(
        &router,
        &format!(
            "/api/documents/{}/activity",
            cashier_sale["id"].as_str().unwrap()
        ),
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{events}");
    assert_eq!(actors(&events), ["till@example.com"], "{events}");

    // Payment register.
    let (status, payments) = get(&router, "/api/payments", &admin.cookies).await;
    assert_eq!(status, StatusCode::OK, "{payments}");
    assert_eq!(payments["rows"][0]["id"], receipt["id"], "{payments}");
    assert_eq!(payments["rows"][0]["staff_name"], "Aisha Admin");

    // Held carts: the list, the record and search by the shown name.
    let (status, cart) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key":"names-cart","content":{"schema_version":1,
            "party_id":"perm-customer","lines":[{"client_line_id":"line-1","kind":"service",
            "service_id":"perm-service","unit_price":"100.00","quantity":"1"}]}}),
        &cashier.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{cart}");
    assert_eq!(cart["created_by_name"], "till@example.com", "{cart}");
    for path in [
        "/api/pos-held-carts/page",
        "/api/pos-held-carts/page?search=till%40example",
    ] {
        let (status, page) = get(&router, path, &admin.cookies).await;
        assert_eq!(status, StatusCode::OK, "{page}");
        assert_eq!(page["items"].as_array().unwrap().len(), 1, "{path}: {page}");
        assert_eq!(page["items"][0]["created_by_name"], "till@example.com");
    }
    let (status, page) = get(
        &router,
        "/api/pos-held-carts/page?search=managed-",
        &admin.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["items"], json!([]), "{page}");
}

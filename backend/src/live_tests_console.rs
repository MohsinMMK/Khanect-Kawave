//! Console proofs (`docs/specs/platform.md`, Console). Ignored tests own
//! disposable databases; run
//! `cargo test live_tests_console -- --ignored --test-threads=1`.
//!
//! Covers: non-owners and a switched-off Console see `404 not_found` on every
//! route and `identity.console = false`; the owner sees `true`; the waiting
//! count, list order and row/detail shapes; setup details and members; the
//! approve step-up (CSRF, no proof, wrong password, bogus Google
//! confirmation) leaving the shop waiting; one approval recorded as
//! `command` with the hashes cleared; a repeat approve, or one for a shop
//! still in setup, returning `approved: false`; the in-transaction recheck
//! of the session, credential, password and owner email after the step-up
//! was prepared; and the owner using the Console while their own shop
//! waits. A Google-confirmed approval is in `live_tests_google`. Fictional
//! fixture identities only.
use axum::http::{Method, StatusCode};

use crate::auth::console::{self, ConsoleOwner};
use crate::domain::business_access::StepUp;
use crate::error::AppError;
use crate::live_tests_business_access::{PASSWORD, business, fixture};
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, get_authed, json_body, json_request, send,
};
use crate::{AppState, app};

const OWNER_EMAIL: &str = "console.owner@example.com";
/// Stand-in hashes: exactly 64 characters, as the table requires, and
/// distinct per shop (the link hash is unique).
fn code_hash(business: &str) -> String {
    business.replace('-', "").repeat(2)
}

fn link_hash(business: &str) -> String {
    business
        .replace('-', "")
        .chars()
        .rev()
        .collect::<String>()
        .repeat(2)
}

async fn state_with_owner(db: &OwnedTestPostgres, owner: Option<&str>) -> (AppState, sqlx::PgPool) {
    let pool = db.migrated_pool().await;
    let mut state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    state.lifecycle.console_owner = owner.map(str::to_string);
    (state, pool)
}

/// A ready shop with one admin; returns (business id, admin cookies).
async fn shop_with_admin(
    state: &AppState,
    name: &str,
    admin_email: &str,
) -> (String, SessionCookies) {
    let id = business(state, name).await;
    let admin = fixture(state, &id, admin_email, CanonicalRole::Admin).await;
    (id, admin.cookies)
}

async fn make_waiting(pool: &sqlx::PgPool, business: &str, requested_ago_minutes: i32) {
    sqlx::query(
        "UPDATE kawave_control.businesses
         SET access_status = 'pending', access_code_hash = $2, access_link_hash = $3,
             access_requested_at = clock_timestamp() - make_interval(mins => $4)
         WHERE business_id = $1",
    )
    .bind(business)
    .bind(code_hash(business))
    .bind(link_hash(business))
    .bind(requested_ago_minutes)
    .execute(pool)
    .await
    .expect("make waiting");
}

async fn make_in_setup(pool: &sqlx::PgPool, business: &str) {
    sqlx::query(
        "UPDATE kawave_control.businesses SET access_status = 'pending' WHERE business_id = $1",
    )
    .bind(business)
    .execute(pool)
    .await
    .expect("make in setup");
}

async fn get(
    router: &axum::Router,
    path: &str,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = get_authed(router.clone(), path, cookies).await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn post(
    router: &axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router.clone(),
        json_request(Method::POST, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn me_console(router: &axum::Router, cookies: &SessionCookies) -> serde_json::Value {
    let (status, body) = get(router, "/api/auth/me", cookies).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["identity"]["console"].clone()
}

async fn access_row(
    pool: &sqlx::PgPool,
    business: &str,
) -> (String, Option<String>, Option<String>, Option<String>) {
    sqlx::query_as(
        "SELECT access_status, access_approved_via, access_code_hash, access_link_hash
         FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business)
    .fetch_one(pool)
    .await
    .expect("access row")
}

fn is_not_found(status: StatusCode, body: &serde_json::Value) -> bool {
    status == StatusCode::NOT_FOUND && body["error"]["code"] == "not_found"
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn non_owners_and_a_switched_off_console_see_not_found_everywhere() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = state_with_owner(&db, Some(OWNER_EMAIL)).await;
    let (owner_shop, owner_cookies) = shop_with_admin(&state, "Owner Shop", OWNER_EMAIL).await;
    let (other_shop, other_cookies) =
        shop_with_admin(&state, "Other Shop", "other@example.com").await;
    make_waiting(&pool, &other_shop, 5).await;
    let router = app(state);

    // The owner is recognised.
    assert_eq!(me_console(&router, &owner_cookies).await, true);

    // Another signed-in person is not, and every route hides itself.
    assert_eq!(me_console(&router, &other_cookies).await, false);
    for path in [
        "/api/console/summary".to_string(),
        "/api/console/shops".to_string(),
        format!("/api/console/shops/{owner_shop}"),
        "/api/console/shops/not-a-uuid".to_string(),
    ] {
        let (status, body) = get(&router, &path, &other_cookies).await;
        assert!(is_not_found(status, &body), "{path}: {status} {body}");
    }
    // The right password and a broken body both stay hidden from a stranger.
    let approve = format!("/api/console/shops/{other_shop}/approve");
    let (status, body) = post(
        &router,
        &approve,
        serde_json::json!({"current_password": PASSWORD}),
        &other_cookies,
    )
    .await;
    assert!(is_not_found(status, &body), "{status} {body}");
    let response = send(
        router.clone(),
        axum::http::Request::builder()
            .method(Method::POST)
            .uri(&approve)
            .header(axum::http::header::CONTENT_TYPE, "application/json")
            .header(axum::http::header::ORIGIN, crate::test_support::TEST_ORIGIN)
            .header(axum::http::header::COOKIE, &other_cookies.cookie_header)
            .header("x-csrf-token", &other_cookies.csrf)
            .body(axum::body::Body::from("{not json"))
            .unwrap(),
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(access_row(&pool, &other_shop).await.0, "pending");

    // Signed out: the usual 401, not a hint about the Console.
    let response = crate::test_support::call(router.clone(), "/api/console/summary").await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);

    // Console off: even the would-be owner gets 404 and console=false.
    let off_db = OwnedTestPostgres::spawn();
    let (off_state, _off_pool) = state_with_owner(&off_db, None).await;
    let (_off_shop, off_cookies) = shop_with_admin(&off_state, "Off Shop", OWNER_EMAIL).await;
    let off_router = app(off_state);
    assert_eq!(me_console(&off_router, &off_cookies).await, false);
    let (status, body) = get(&off_router, "/api/console/summary", &off_cookies).await;
    assert!(is_not_found(status, &body), "{status} {body}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn owner_reads_summary_list_and_detail_while_their_own_shop_waits() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = state_with_owner(&db, Some(OWNER_EMAIL)).await;
    let (own, owner_cookies) = shop_with_admin(&state, "Own Shop", OWNER_EMAIL).await;
    let (waiting, _) = shop_with_admin(&state, "Waiting Shop", "w.admin@example.com").await;
    let (in_setup, _) = shop_with_admin(&state, "Setup Shop", "s.admin@example.com").await;
    let (open, _) = shop_with_admin(&state, "Open Shop", "o.admin@example.com").await;
    let (suspended, _) = shop_with_admin(&state, "Suspended Shop", "x.admin@example.com").await;
    // A second person in the waiting shop, suspended, joined after the admin.
    let waiting_cashier = fixture(
        &state,
        &waiting,
        "w.cashier@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    sqlx::query(
        "UPDATE kawave_control.memberships SET status = 'suspended'
         WHERE business_id = $1 AND canonical_role = 'cashier'",
    )
    .bind(&waiting)
    .execute(&pool)
    .await
    .unwrap();
    drop(waiting_cashier);
    sqlx::query("UPDATE kawave_control.businesses SET status = 'suspended' WHERE business_id = $1")
        .bind(&suspended)
        .execute(&pool)
        .await
        .unwrap();
    // The owner's own shop waits too, and asked first.
    make_waiting(&pool, &own, 120).await;
    make_waiting(&pool, &waiting, 60).await;
    make_in_setup(&pool, &in_setup).await;
    let router = app(state);

    // The owner's own shop is held: ordinary routes refuse, the Console works.
    let (status, body) = get(&router, "/api/settings", &owner_cookies).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["code"], "access_pending");
    assert_eq!(me_console(&router, &owner_cookies).await, true);

    let (status, body) = get(&router, "/api/console/summary", &owner_cookies).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, serde_json::json!({"waiting": 2}));

    let (status, body) = get(&router, "/api/console/shops", &owner_cookies).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let shops = body["shops"].as_array().expect("shops array");
    assert_eq!(shops.len(), 5);
    let order: Vec<&str> = shops
        .iter()
        .map(|shop| shop["business_id"].as_str().unwrap())
        .collect();
    // Waiting with a request (oldest first), then in setup, then the rest.
    assert_eq!(order[0], own);
    assert_eq!(order[1], waiting);
    assert_eq!(order[2], in_setup);
    assert!(order[3..].contains(&open.as_str()) && order[3..].contains(&suspended.as_str()));

    let row = &shops[1];
    assert_eq!(row["shop_name"], "Waiting Shop");
    assert_eq!(row["status"], "ready");
    assert_eq!(row["access_status"], "pending");
    assert_eq!(row["setup_finished"], true);
    assert_eq!(row["owner_email"], "w.admin@example.com");
    assert_eq!(row["owner_name"], "");
    assert_eq!(row["members_active"], 1);
    assert_eq!(row["members_total"], 2);
    assert!(row["created_at"].is_string());
    assert!(row["requested_at"].is_string());
    assert!(row["approved_at"].is_null());
    assert!(row["approved_via"].is_null());
    assert!(row["last_seen_at"].is_string());
    assert_eq!(shops[2]["setup_finished"], false);
    assert!(shops[2]["requested_at"].is_null());
    let open_row = shops
        .iter()
        .find(|shop| shop["business_id"] == open.as_str())
        .unwrap();
    assert_eq!(open_row["access_status"], "approved");
    assert_eq!(open_row["setup_finished"], true);
    let suspended_row = shops
        .iter()
        .find(|shop| shop["business_id"] == suspended.as_str())
        .unwrap();
    assert_eq!(suspended_row["status"], "suspended");
    // Secrets never leave the server.
    let text = body.to_string();
    for business in [&own, &waiting] {
        assert!(!text.contains(&code_hash(business)) && !text.contains(&link_hash(business)));
    }
    assert!(!text.contains("access_code_hash") && !text.contains("access_link_hash"));

    // Detail: shop row, setup from the shop's own settings, people in join order.
    let (status, detail) = get(
        &router,
        &format!("/api/console/shops/{waiting}"),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert_eq!(detail["shop"]["business_id"], waiting.as_str());
    assert_eq!(detail["shop"]["members_total"], 2);
    let setup = &detail["setup"];
    assert!(
        matches!(
            setup["business_profile"].as_str(),
            Some("electronics" | "general_retail")
        ),
        "{setup}"
    );
    assert!(
        setup["base_currency"]
            .as_str()
            .is_some_and(|c| !c.is_empty())
    );
    assert!(setup["tax_status"].as_str().is_some_and(|c| !c.is_empty()));
    for key in [
        "business_address",
        "business_phone",
        "business_email",
        "onboarding_completed_at",
    ] {
        assert!(setup.get(key).is_some(), "setup has {key}");
    }
    let members = detail["members"].as_array().expect("members");
    assert_eq!(members.len(), 2);
    assert_eq!(members[0]["email"], "w.admin@example.com");
    assert_eq!(members[0]["role"], "admin");
    assert_eq!(members[0]["status"], "active");
    assert!(members[0]["identity_id"].is_string());
    assert_eq!(members[0]["display_name"], "");
    assert!(members[0]["joined_at"].is_string());
    assert!(members[0]["last_seen_at"].is_string());
    assert_eq!(members[1]["email"], "w.cashier@example.com");
    assert_eq!(members[1]["role"], "cashier");
    assert_eq!(members[1]["status"], "suspended");

    // A shop that is not ready has no setup details; the request still works.
    let (status, detail) = get(
        &router,
        &format!("/api/console/shops/{suspended}"),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert!(detail["setup"].is_null());
    assert_eq!(detail["members"].as_array().unwrap().len(), 1);

    // Unknown and malformed ids are plain 404s.
    for path in [
        format!("/api/console/shops/{}", uuid::Uuid::new_v4()),
        "/api/console/shops/not-a-uuid".to_string(),
        format!("/api/console/shops/{}", waiting.to_uppercase()),
    ] {
        let (status, body) = get(&router, &path, &owner_cookies).await;
        assert!(is_not_found(status, &body), "{path}: {status} {body}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn approving_needs_step_up_and_is_recorded_once_as_command() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = state_with_owner(&db, Some(OWNER_EMAIL)).await;
    let (_own, owner_cookies) = shop_with_admin(&state, "Own Shop", OWNER_EMAIL).await;
    let (waiting, _) = shop_with_admin(&state, "Waiting Shop", "w.admin@example.com").await;
    let (in_setup, _) = shop_with_admin(&state, "Setup Shop", "s.admin@example.com").await;
    make_waiting(&pool, &waiting, 10).await;
    make_in_setup(&pool, &in_setup).await;
    let router = app(state);
    let path = format!("/api/console/shops/{waiting}/approve");

    // No proof, an empty one, a wrong password and a made-up Google
    // confirmation all fail with 401 and leave the shop waiting.
    for body in [
        serde_json::json!({}),
        serde_json::json!({"current_password": ""}),
        serde_json::json!({"current_password": "not the password at all"}),
        serde_json::json!({"google_confirmation": "0123456789abcdef0123456789abcdef"}),
        serde_json::json!({"current_password": PASSWORD, "google_confirmation": "x"}),
    ] {
        let (status, response) = post(&router, &path, body.clone(), &owner_cookies).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}: {response}");
        assert_eq!(response["error"]["code"], "unauthenticated");
    }
    // Unknown fields are refused, and a missing CSRF token is refused.
    let (status, _) = post(
        &router,
        &path,
        serde_json::json!({"current_password": PASSWORD, "approve_all": true}),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let no_csrf = SessionCookies {
        cookie_header: owner_cookies.cookie_header.clone(),
        csrf: "not-the-csrf-token".to_string(),
    };
    let (status, response) = post(
        &router,
        &path,
        serde_json::json!({"current_password": PASSWORD}),
        &no_csrf,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{response}");
    assert_eq!(response["error"]["code"], "csrf_rejected");
    let (status, _, code_hash, link_hash) = access_row(&pool, &waiting).await;
    assert_eq!(status, "pending");
    assert!(code_hash.is_some() && link_hash.is_some());

    // The right password lets the shop in, once.
    let (status, response) = post(
        &router,
        &path,
        serde_json::json!({"current_password": PASSWORD}),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert_eq!(response, serde_json::json!({"approved": true}));
    let (status, via, code_hash, link_hash) = access_row(&pool, &waiting).await;
    assert_eq!(status, "approved");
    assert_eq!(via.as_deref(), Some("command"));
    assert!(code_hash.is_none() && link_hash.is_none());
    let approved_at: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar(
        "SELECT access_approved_at FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(&waiting)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(approved_at.is_some());

    // The summary and the row follow; a second approve changes nothing.
    let (_, summary) = get(&router, "/api/console/summary", &owner_cookies).await;
    assert_eq!(summary, serde_json::json!({"waiting": 0}));
    let (status, response) = post(
        &router,
        &path,
        serde_json::json!({"current_password": PASSWORD}),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert_eq!(response, serde_json::json!({"approved": false}));
    let (_, detail) = get(
        &router,
        &format!("/api/console/shops/{waiting}"),
        &owner_cookies,
    )
    .await;
    assert_eq!(detail["shop"]["access_status"], "approved");
    assert_eq!(detail["shop"]["approved_via"], "command");

    // A shop still in setup is not waiting yet: nothing changes. An unknown
    // shop is a 404 (the proof is checked first, so a wrong one is still 401).
    let (status, response) = post(
        &router,
        &format!("/api/console/shops/{in_setup}/approve"),
        serde_json::json!({"current_password": PASSWORD}),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert_eq!(response, serde_json::json!({"approved": false}));
    let (status, via, _, _) = access_row(&pool, &in_setup).await;
    assert_eq!(status, "pending");
    assert!(via.is_none());
    let unknown = format!("/api/console/shops/{}/approve", uuid::Uuid::new_v4());
    let (status, response) = post(
        &router,
        &unknown,
        serde_json::json!({"current_password": PASSWORD}),
        &owner_cookies,
    )
    .await;
    assert!(is_not_found(status, &response), "{status} {response}");
    let (status, response) = post(
        &router,
        &unknown,
        serde_json::json!({"current_password": "not the password at all"}),
        &owner_cookies,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{response}");
    // A malformed id is 404 before the proof is checked, wrong proof or not.
    for password in [PASSWORD, "not the password at all"] {
        let (status, _) = post(
            &router,
            "/api/console/shops/not-a-uuid/approve",
            serde_json::json!({"current_password": password}),
            &owner_cookies,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{password}");
    }
}

/// A fresh password step-up for the Console owner, prepared before any lock
/// as the route does.
async fn proof(state: &AppState, owner: &ConsoleOwner) -> StepUp {
    console::prepare_step_up(state, owner, PASSWORD, None)
        .await
        .expect("step-up")
}

/// The approval must fail with `code` and leave the shop waiting.
async fn refused(
    result: Result<bool, AppError>,
    code: &str,
    pool: &sqlx::PgPool,
    business: &str,
    what: &str,
) {
    match result {
        Err(error) => assert_eq!(error.code, code, "{what}"),
        Ok(approved) => panic!("{what}: expected {code}, got approved={approved}"),
    }
    let (status, via, code_hash, _) = access_row(pool, business).await;
    assert_eq!(status, "pending", "{what}");
    assert!(via.is_none() && code_hash.is_some(), "{what}");
}

async fn control_exec(pool: &sqlx::PgPool, sql: &'static str, bind: &str) {
    let done = sqlx::query(sql).bind(bind).execute(pool).await.expect(sql);
    assert_eq!(done.rows_affected(), 1, "{sql}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn approval_rechecks_the_owner_and_credential_inside_the_transaction() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = state_with_owner(&db, Some(OWNER_EMAIL)).await;
    let own = business(&state, "Own Shop").await;
    let owner_fixture = fixture(&state, &own, OWNER_EMAIL, CanonicalRole::Admin).await;
    let (waiting, _) = shop_with_admin(&state, "Waiting Shop", "w.admin@example.com").await;
    make_waiting(&pool, &waiting, 10).await;
    let owner = console::require_owner(&state, &owner_fixture.user)
        .await
        .expect("console owner");
    let session = owner.session_id.as_str();
    let identity = owner.identity_id.as_str();

    // Every change below lands after the step-up was prepared (and after the
    // session extractor would have let the request in), so only the recheck
    // inside the approval transaction can catch it.

    // The session is signed out elsewhere.
    let step_up = proof(&state, &owner).await;
    control_exec(
        &pool,
        "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp() WHERE session_id = $1",
        session,
    )
    .await;
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(
        result,
        "unauthenticated",
        &pool,
        &waiting,
        "revoked session",
    )
    .await;
    control_exec(
        &pool,
        "UPDATE kawave_control.sessions SET revoked_at = NULL WHERE session_id = $1",
        session,
    )
    .await;

    // The session runs out.
    let step_up = proof(&state, &owner).await;
    control_exec(
        &pool,
        "UPDATE kawave_control.sessions SET expires_at = clock_timestamp() - interval '1 minute'
         WHERE session_id = $1",
        session,
    )
    .await;
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(
        result,
        "unauthenticated",
        &pool,
        &waiting,
        "expired session",
    )
    .await;
    control_exec(
        &pool,
        "UPDATE kawave_control.sessions SET expires_at = clock_timestamp() + interval '1 hour'
         WHERE session_id = $1",
        session,
    )
    .await;

    // The credential changes (password change or reset elsewhere): this
    // session is from the old credential.
    let step_up = proof(&state, &owner).await;
    control_exec(
        &pool,
        "UPDATE kawave_control.identities SET credential_version = credential_version + 1
         WHERE identity_id = $1",
        identity,
    )
    .await;
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(
        result,
        "unauthenticated",
        &pool,
        &waiting,
        "stale session credential",
    )
    .await;

    // The session follows the new credential but the proof was taken
    // before it: the proof's version no longer matches.
    control_exec(
        &pool,
        "UPDATE kawave_control.sessions
         SET credential_version = (SELECT credential_version FROM kawave_control.identities
                                   WHERE identity_id = sessions.identity_id)
         WHERE session_id = $1",
        session,
    )
    .await;
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(
        result,
        "unauthenticated",
        &pool,
        &waiting,
        "stale proof version",
    )
    .await;

    // The password hash is replaced at the same version: the proven hash no
    // longer matches the live one.
    let step_up = proof(&state, &owner).await;
    let original_hash: String = sqlx::query_scalar(
        "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE kawave_control.identities SET password_hash = $2 WHERE identity_id = $1")
        .bind(identity)
        .bind(crate::auth::password::hash_password("another password entirely").unwrap())
        .execute(&pool)
        .await
        .unwrap();
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(
        result,
        "unauthenticated",
        &pool,
        &waiting,
        "replaced password",
    )
    .await;
    sqlx::query("UPDATE kawave_control.identities SET password_hash = $2 WHERE identity_id = $1")
        .bind(identity)
        .bind(&original_hash)
        .execute(&pool)
        .await
        .unwrap();

    // The identity's email changes: it is no longer the Console owner.
    let step_up = proof(&state, &owner).await;
    control_exec(
        &pool,
        "UPDATE kawave_control.identities SET email_normalized = 'not.the.owner@example.com'
         WHERE identity_id = $1",
        identity,
    )
    .await;
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(result, "not_found", &pool, &waiting, "owner email changed").await;
    sqlx::query(
        "UPDATE kawave_control.identities SET email_normalized = $2 WHERE identity_id = $1",
    )
    .bind(identity)
    .bind(OWNER_EMAIL)
    .execute(&pool)
    .await
    .unwrap();

    // The identity is deactivated.
    let step_up = proof(&state, &owner).await;
    control_exec(
        &pool,
        "UPDATE kawave_control.identities SET is_active = false WHERE identity_id = $1",
        identity,
    )
    .await;
    let result = console::approve_shop(&state, &owner, &waiting, &step_up).await;
    refused(
        result,
        "unauthenticated",
        &pool,
        &waiting,
        "deactivated identity",
    )
    .await;
    control_exec(
        &pool,
        "UPDATE kawave_control.identities SET is_active = true WHERE identity_id = $1",
        identity,
    )
    .await;

    // The Console is switched off.
    let step_up = proof(&state, &owner).await;
    let mut off = state.clone();
    off.lifecycle.console_owner = None;
    let result = console::approve_shop(&off, &owner, &waiting, &step_up).await;
    refused(result, "not_found", &pool, &waiting, "console off").await;

    // With everything back in place the same kind of proof lets the shop in.
    let step_up = proof(&state, &owner).await;
    assert!(
        console::approve_shop(&state, &owner, &waiting, &step_up)
            .await
            .expect("approve")
    );
    let (status, via, code_hash, link_hash) = access_row(&pool, &waiting).await;
    assert_eq!(status, "approved");
    assert_eq!(via.as_deref(), Some("command"));
    assert!(code_hash.is_none() && link_hash.is_none());
}

//! Console proofs (`docs/specs/platform.md`, Approved Console contract).
//! Ignored tests own disposable databases; run
//! `cargo test live_tests_console -- --ignored --test-threads=1`.
//!
//! Covers: a shop session, no session and a switched-off Console see `404
//! not_found` on every Console route (`me` answers `401`), and a Console
//! session is `401` on shop routes; the setup link, password and first code;
//! sign-in with a code, a reused code, a recovery code, the wrong-code lock
//! and the email and address throttles; the idle lock, the 12-hour limit,
//! sign-out and a password change ending every session; the Console working
//! with zero shops; the waiting count, list order and row/detail shapes;
//! approval needing a recent code, a reason and a request key, recorded
//! once as `console` with a "you're in" email, replayed by its key; the
//! `khanect-console` account commands; decline with ask-again once and a
//! final second decline, asking for details and a new approver code;
//! suspend ending sessions and refusing sign-in until reactivated, a closed
//! shop staying closed; notes kept and audited without their text, the
//! Internal tag, retrying a failed creation and the one setup reminder;
//! people help (unlock leaving Console throttles alone, sign out, reset and
//! setup links, the authenticator, suspend refused for a sole owner,
//! reactivate, an email change confirmed once from the new inbox) and a
//! person's place in a shop (role, permissions, remove, make owner with the
//! old owner stepping down, invitations resent and cancelled) under the
//! shop's own team rules; the Overview's counts against direct counts, the
//! Activity log's filters, pages and CSV, the sign-in watch, signing a
//! whole shop out, the operator's email choices, Console notices sent once
//! and daily totals collected once; the Email page's counts and failed
//! emails with their shop, the test email, and the System page; sign-up and
//! access settings (a blocked email domain, a closed country, approval off,
//! the maintenance window), announcements shown, hidden and ended, roles
//! limiting what Support and Viewer may change, and the Console team;
//! support requests sent, limited, listed and marked done, an owner's
//! records download without secrets once per cooldown, offering that
//! download by email, and closing a shop by its exact name only once it is
//! suspended; a request key sent again with other details refused; ended
//! sign-ins deleted after the retention, keeping each newest one.
//! Fictional fixture identities only.
use std::collections::HashMap;
use std::path::PathBuf;

use axum::http::{Method, StatusCode, header};

use crate::auth::console::{mail, operators};
use crate::auth::two_factor::app_code_for_tests;
use crate::email::EmailConfig;
use crate::live_tests_business_access::{business, fixture};
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, json_body, json_request, send,
};
use crate::{AppState, app};

const KEY: [u8; 32] = [7; 32];
pub(crate) const OPERATOR_EMAIL: &str = "ops@example.com";
const OPERATOR_PASSWORD: &str = "a long console passphrase for tests";
const NEW_PASSWORD: &str = "another long console passphrase here";

pub(crate) struct SpoolGuard(PathBuf);

impl Drop for SpoolGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Local delivery into a temporary spool, as in `live_tests_lifecycle`.
/// Shop registration stays closed: Console mail does not depend on it.
pub(crate) fn with_mail(state: &mut AppState) -> SpoolGuard {
    use base64::Engine;
    let spool = std::env::temp_dir().join(format!("kawave-console-spool-{}", uuid::Uuid::new_v4()));
    let pairs = [
        ("KHANECT_EMAIL_MODE", "local".to_string()),
        (
            "KHANECT_PUBLIC_APP_URL",
            "http://127.0.0.1:5173".to_string(),
        ),
        (
            "KHANECT_EMAIL_FROM",
            "Kawave Notify <notify@example.com>".to_string(),
        ),
        (
            "KHANECT_EMAIL_OUTBOX_KEY",
            base64::engine::general_purpose::STANDARD.encode([9u8; 32]),
        ),
        (
            "KHANECT_EMAIL_SPOOL_DIR",
            spool.to_string_lossy().to_string(),
        ),
    ];
    let map: HashMap<String, String> = pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    state.lifecycle.email = EmailConfig::from_map(&|key| map.get(key).cloned(), false).unwrap();
    state.lifecycle.email_error = None;
    state.lifecycle.registration_enabled = false;
    assert!(state.lifecycle.resolve_console_mail().is_some());
    SpoolGuard(spool)
}

/// A state with the Console on.
pub(crate) async fn console_state(db: &OwnedTestPostgres) -> (AppState, sqlx::PgPool) {
    let pool = db.migrated_pool().await;
    let mut state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    state.lifecycle.console_key = Some(KEY);
    (state, pool)
}

struct Reply {
    status: StatusCode,
    body: serde_json::Value,
    set_cookies: Vec<String>,
}

async fn call(
    router: &axum::Router,
    method: Method,
    path: &str,
    body: serde_json::Value,
    cookies: Option<&SessionCookies>,
) -> Reply {
    let response = send(
        router.clone(),
        json_request(method, path, body, cookies, true),
    )
    .await;
    let status = response.status();
    let set_cookies = response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok().map(str::to_string))
        .collect();
    Reply {
        status,
        body: json_body(response).await,
        set_cookies,
    }
}

async fn get(router: &axum::Router, path: &str, cookies: Option<&SessionCookies>) -> Reply {
    call(router, Method::GET, path, serde_json::Value::Null, cookies).await
}

async fn post(
    router: &axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: Option<&SessionCookies>,
) -> Reply {
    call(router, Method::POST, path, body, cookies).await
}

fn is_not_found(reply: &Reply) -> bool {
    reply.status == StatusCode::NOT_FOUND && reply.body["error"]["code"] == "not_found"
}

fn error_code(reply: &Reply) -> &str {
    reply.body["error"]["code"].as_str().unwrap_or("")
}

/// The Console cookies a sign-in set, sent back as a browser would.
fn console_cookies(reply: &Reply) -> SessionCookies {
    let mut session = String::new();
    let mut csrf = String::new();
    for raw in &reply.set_cookies {
        if let Some(part) = raw.split(';').next() {
            if let Some(value) = part.strip_prefix("khanect_console_session=") {
                session = value.to_string();
            }
            if let Some(value) = part.strip_prefix("khanect_console_csrf=") {
                csrf = value.to_string();
            }
        }
    }
    assert!(
        !session.is_empty() && !csrf.is_empty(),
        "{:?}",
        reply.set_cookies
    );
    SessionCookies {
        cookie_header: format!("khanect_console_session={session}; khanect_console_csrf={csrf}"),
        csrf,
    }
}

pub(crate) async fn operator_id(pool: &sqlx::PgPool, email: &str) -> String {
    sqlx::query_scalar(
        "SELECT operator_id FROM kawave_control.console_operators WHERE email_normalized = $1",
    )
    .bind(email)
    .fetch_one(pool)
    .await
    .expect("operator")
}

/// A fresh setup link for a pending operator; the raw token, as the email
/// would carry it.
async fn setup_link(pool: &sqlx::PgPool, email: &str) -> String {
    let id = operator_id(pool, email).await;
    let mut tx = pool.begin().await.unwrap();
    let token = mail::mint_link_tx(&mut tx, &id, "setup", None)
        .await
        .expect("link");
    tx.commit().await.unwrap();
    token
}

/// Let the current app code count again: tests sign in more often than
/// once per 30-second step.
async fn forget_step(pool: &sqlx::PgPool, email: &str) {
    sqlx::query(
        "UPDATE kawave_control.console_operator_two_factor SET last_step = NULL
         WHERE operator_id = $1",
    )
    .bind(operator_id(pool, email).await)
    .execute(pool)
    .await
    .unwrap();
}

/// Make and set up an active operator through the routes; returns the
/// authenticator secret and the recovery codes.
pub(crate) async fn ready_operator(
    router: &axum::Router,
    pool: &sqlx::PgPool,
    email: &str,
) -> (String, Vec<String>) {
    operators::create(pool, email, "Ops Person")
        .await
        .expect("create");
    let token = setup_link(pool, email).await;
    let reply = post(
        router,
        "/api/console/auth/setup/password",
        serde_json::json!({"token": token, "password": OPERATOR_PASSWORD}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let secret = reply.body["secret"].as_str().expect("secret").to_string();
    let reply = post(
        router,
        "/api/console/auth/setup/finish",
        serde_json::json!({"token": token, "code": app_code_for_tests(&secret, 0)}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let codes = reply.body["recovery_codes"]
        .as_array()
        .expect("codes")
        .iter()
        .map(|code| code.as_str().unwrap().to_string())
        .collect();
    (secret, codes)
}

pub(crate) async fn sign_in(
    router: &axum::Router,
    pool: &sqlx::PgPool,
    email: &str,
    secret: &str,
) -> SessionCookies {
    forget_step(pool, email).await;
    let reply = post(
        router,
        "/api/console/auth/sign-in",
        serde_json::json!({
            "email": email,
            "password": OPERATOR_PASSWORD,
            "code": app_code_for_tests(secret, 0),
        }),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    console_cookies(&reply)
}

async fn step_up(
    router: &axum::Router,
    pool: &sqlx::PgPool,
    cookies: &SessionCookies,
    secret: &str,
) {
    forget_step(pool, OPERATOR_EMAIL).await;
    let reply = post(
        router,
        "/api/console/auth/step-up",
        serde_json::json!({"code": app_code_for_tests(secret, 0)}),
        Some(cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(reply.body["stepped_up_until"].is_string());
}

async fn revoked_reason(pool: &sqlx::PgPool, email: &str) -> Vec<Option<String>> {
    sqlx::query_scalar(
        "SELECT revoked_reason FROM kawave_control.console_sessions
         WHERE operator_id = $1 ORDER BY created_at",
    )
    .bind(operator_id(pool, email).await)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn outbox_count(pool: &sqlx::PgPool, purpose: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM kawave_control.email_outbox WHERE purpose = $1")
        .bind(purpose)
        .fetch_one(pool)
        .await
        .unwrap()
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

/// Every signed-in Console route, one request each.
fn console_routes(business: &str) -> Vec<(Method, String, serde_json::Value)> {
    let none = serde_json::Value::Null;
    vec![
        (Method::GET, "/api/console/summary".into(), none.clone()),
        (Method::GET, "/api/console/overview".into(), none.clone()),
        (Method::GET, "/api/console/activity".into(), none.clone()),
        (
            Method::GET,
            "/api/console/activity/export".into(),
            none.clone(),
        ),
        (Method::GET, "/api/console/operators".into(), none.clone()),
        (Method::GET, "/api/console/sign-ins".into(), none.clone()),
        (
            Method::POST,
            format!("/api/console/shops/{business}/sign-out"),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/close"),
            serde_json::json!({"confirm_name": "x", "reason": "checked", "idempotency_key": "key-0002"}),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/offer-export"),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0003"}),
        ),
        (Method::GET, "/api/console/ai".into(), none.clone()),
        (
            Method::PUT,
            "/api/console/ai/service".into(),
            serde_json::json!({"paused": true, "how_to_pay": "", "daily_questions": 1, "expected_version": 1, "reason": "checked", "idempotency_key": "key-0004"}),
        ),
        (
            Method::POST,
            "/api/console/ai/plans".into(),
            serde_json::json!({"kind": "plan", "name": "x", "questions": 1, "currency": "QAR", "offered": false, "position": 0, "reason": "checked", "idempotency_key": "key-0005"}),
        ),
        (
            Method::PATCH,
            "/api/console/ai/plans/x".into(),
            serde_json::json!({"kind": "plan", "name": "x", "questions": 1, "currency": "QAR", "offered": false, "position": 0, "expected_version": 1, "reason": "checked", "idempotency_key": "key-0006"}),
        ),
        (
            Method::GET,
            format!("/api/console/shops/{business}/ai"),
            none.clone(),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/ai/payments"),
            serde_json::json!({"plan_id": "x", "months": 1, "amount": "1.00", "currency": "QAR", "method": "cash", "reference": "", "received_on": "2026-01-01", "start": "now", "reason": "checked", "idempotency_key": "key-0007"}),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/ai/payments/x/reverse"),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0008"}),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/ai/gift"),
            serde_json::json!({"questions": 1, "days": 1, "reason": "checked", "idempotency_key": "key-0009"}),
        ),
        (Method::GET, "/api/console/support".into(), none.clone()),
        (
            Method::POST,
            format!("/api/console/support/{}/done", uuid::Uuid::new_v4()),
            serde_json::json!({"idempotency_key": "key-0004"}),
        ),
        (
            Method::PATCH,
            "/api/console/account/notifications".into(),
            serde_json::json!({"daily_summary": true}),
        ),
        (Method::GET, "/api/console/shops".into(), none.clone()),
        (Method::GET, "/api/console/settings".into(), none.clone()),
        (
            Method::PUT,
            "/api/console/settings".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::GET,
            "/api/console/announcements".into(),
            none.clone(),
        ),
        (
            Method::POST,
            "/api/console/announcements/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/end".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (Method::GET, "/api/console/team".into(), none.clone()),
        (
            Method::POST,
            "/api/console/team/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/disable".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::GET,
            format!("/api/console/shops/{business}"),
            none.clone(),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/approve"),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/unlock".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/sign-out".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/reset-password".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/resend-setup".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/reset-authenticator".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/suspend".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/reactivate".into(),
            serde_json::json!({"reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/email".into(),
            serde_json::json!({"new_email": "x@example.com", "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!(
                "/api/console/shops/{business}/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/role"
            ),
            serde_json::json!({"role": "cashier", "expected_membership_version": 1, "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!(
                "/api/console/shops/{business}/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/permissions"
            ),
            serde_json::json!({"overrides": {}, "expected_permissions_version": 1, "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!(
                "/api/console/shops/{business}/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/remove"
            ),
            serde_json::json!({"expected_version": 1, "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!(
                "/api/console/shops/{business}/people/8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55/make-owner"
            ),
            serde_json::json!({"expected_membership_version": 1, "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/invitations/inv-1/resend"),
            serde_json::json!({"expected_version": 1, "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            format!("/api/console/shops/{business}/invitations/inv-1/revoke"),
            serde_json::json!({"expected_version": 1, "reason": "checked", "idempotency_key": "key-0001"}),
        ),
        (
            Method::POST,
            "/api/console/auth/step-up".into(),
            serde_json::json!({"code": "123456"}),
        ),
        (
            Method::PATCH,
            "/api/console/account/profile".into(),
            serde_json::json!({"display_name": "Someone"}),
        ),
        (
            Method::GET,
            "/api/console/account/photo".into(),
            none.clone(),
        ),
        (
            Method::DELETE,
            "/api/console/account/photo".into(),
            none.clone(),
        ),
        (
            Method::POST,
            "/api/console/account/email".into(),
            serde_json::json!({"new_email": "x@example.com", "current_password": "x"}),
        ),
        (
            Method::GET,
            "/api/console/account/security".into(),
            none.clone(),
        ),
        (
            Method::POST,
            "/api/console/account/password".into(),
            serde_json::json!({"current_password": "x", "new_password": "y"}),
        ),
        (
            Method::POST,
            "/api/console/account/authenticator/start".into(),
            none.clone(),
        ),
        (
            Method::POST,
            "/api/console/account/recovery-codes".into(),
            none.clone(),
        ),
        (
            Method::POST,
            "/api/console/account/sessions/sign-out-others".into(),
            none.clone(),
        ),
        (
            Method::DELETE,
            format!("/api/console/account/sessions/{}", uuid::Uuid::new_v4()),
            none,
        ),
    ]
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn console_and_shop_sessions_never_open_each_others_routes() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = console_state(&db).await;
    let (shop, admin_cookies) = shop_with_admin(&state, "Isolated Shop", OPERATOR_EMAIL).await;
    let router = app(state.clone());
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let console = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;

    // A shop session (same email, even) and no session see only 404.
    for cookies in [Some(&admin_cookies), None] {
        for (method, path, body) in console_routes(&shop) {
            let reply = call(&router, method.clone(), &path, body, cookies).await;
            assert!(
                is_not_found(&reply),
                "{method} {path}: {} {}",
                reply.status,
                reply.body
            );
        }
        let reply = get(&router, "/api/console/auth/me", cookies).await;
        assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{}", reply.body);
        assert_eq!(error_code(&reply), "unauthenticated");
    }
    // The shop token under the Console cookie name opens nothing either.
    let shop_token = admin_cookies
        .cookie_header
        .split("; ")
        .find_map(|part| part.strip_prefix("khanect_session="))
        .unwrap()
        .to_string();
    let swapped = SessionCookies {
        cookie_header: format!(
            "khanect_console_session={shop_token}; khanect_console_csrf={}",
            admin_cookies.csrf
        ),
        csrf: admin_cookies.csrf.clone(),
    };
    assert!(is_not_found(
        &get(&router, "/api/console/summary", Some(&swapped)).await
    ));

    // A Console session is signed out on shop routes, under either name.
    let console_token = console
        .cookie_header
        .split("; ")
        .find_map(|part| part.strip_prefix("khanect_console_session="))
        .unwrap()
        .to_string();
    let as_shop = SessionCookies {
        cookie_header: format!(
            "khanect_session={console_token}; khanect_csrf={}",
            console.csrf
        ),
        csrf: console.csrf.clone(),
    };
    for cookies in [&console, &as_shop] {
        for path in ["/api/auth/me", "/api/settings"] {
            let reply = get(&router, path, Some(cookies)).await;
            assert_eq!(
                reply.status,
                StatusCode::UNAUTHORIZED,
                "{path}: {}",
                reply.body
            );
        }
    }
    // The shop session still works beside it, and the Console still works.
    assert_eq!(
        get(&router, "/api/auth/me", Some(&admin_cookies))
            .await
            .status,
        StatusCode::OK
    );
    assert_eq!(
        get(&router, "/api/console/summary", Some(&console))
            .await
            .status,
        StatusCode::OK
    );

    // The Console off: every route, the public ones and `me` included, is 404.
    let mut off = state.clone();
    off.lifecycle.console_key = None;
    let off_router = app(off);
    for (method, path, body) in console_routes(&shop) {
        let reply = call(&off_router, method, &path, body, Some(&console)).await;
        assert!(
            is_not_found(&reply),
            "{path}: {} {}",
            reply.status,
            reply.body
        );
    }
    for (path, body) in [
        (
            "/api/console/auth/sign-in",
            serde_json::json!({"email": OPERATOR_EMAIL, "password": OPERATOR_PASSWORD}),
        ),
        (
            "/api/console/auth/setup/inspect",
            serde_json::json!({"token": "x"}),
        ),
        (
            "/api/console/auth/confirm-email",
            serde_json::json!({"token": "x"}),
        ),
    ] {
        let reply = post(&off_router, path, body, None).await;
        assert!(
            is_not_found(&reply),
            "{path}: {} {}",
            reply.status,
            reply.body
        );
    }
    assert!(is_not_found(
        &get(&off_router, "/api/console/auth/me", Some(&console)).await
    ));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn setup_and_sign_in_follow_the_contract_with_zero_shops() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let router = app(state.clone());

    // The command makes a pending account; the worker mails its link once.
    operators::create(&pool, "  OPS@Example.com ", "Ops Person")
        .await
        .expect("create");
    let mail_ctx = state.lifecycle.resolve_console_mail().unwrap();
    assert_eq!(
        mail::send_due_setup_links(&pool, &mail_ctx).await.unwrap(),
        1
    );
    assert_eq!(
        mail::send_due_setup_links(&pool, &mail_ctx).await.unwrap(),
        0
    );
    assert_eq!(outbox_count(&pool, "console_setup").await, 1);

    // A pending account cannot sign in.
    let reply = post(
        &router,
        "/api/console/auth/sign-in",
        serde_json::json!({"email": OPERATOR_EMAIL, "password": OPERATOR_PASSWORD}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert_eq!(error_code(&reply), "unauthenticated");

    // Setup: a bad link is refused, a good one names the account.
    let token = setup_link(&pool, OPERATOR_EMAIL).await;
    let reply = post(
        &router,
        "/api/console/auth/setup/inspect",
        serde_json::json!({"token": "not-a-real-token"}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    assert_eq!(error_code(&reply), "console_link_invalid");
    let reply = post(
        &router,
        "/api/console/auth/setup/inspect",
        serde_json::json!({"token": token}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        reply.body,
        serde_json::json!({"email": OPERATOR_EMAIL, "display_name": "Ops Person", "password_set": false})
    );
    // A short password is refused; finishing before a password is refused.
    let reply = post(
        &router,
        "/api/console/auth/setup/password",
        serde_json::json!({"token": token, "password": "too short"}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let reply = post(
        &router,
        "/api/console/auth/setup/finish",
        serde_json::json!({"token": token, "code": "123456"}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    let reply = post(
        &router,
        "/api/console/auth/setup/password",
        serde_json::json!({"token": token, "password": OPERATOR_PASSWORD}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let secret = reply.body["secret"].as_str().unwrap().to_string();
    let uri = reply.body["otpauth_uri"].as_str().unwrap();
    assert!(
        uri.starts_with("otpauth://totp/") && uri.contains(&secret),
        "{uri}"
    );
    // The secret is stored sealed, never as given.
    let sealed: String =
        sqlx::query_scalar("SELECT sealed_secret FROM kawave_control.console_operator_two_factor")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(!sealed.contains(&secret));
    // A wrong first code fails; the right one finishes and spends the link.
    let wrong = if app_code_for_tests(&secret, 0) == "000000" {
        "111111"
    } else {
        "000000"
    };
    let reply = post(
        &router,
        "/api/console/auth/setup/finish",
        serde_json::json!({"token": token, "code": wrong}),
        None,
    )
    .await;
    assert_eq!(error_code(&reply), "two_factor_invalid");
    let first_code = app_code_for_tests(&secret, 0);
    let reply = post(
        &router,
        "/api/console/auth/setup/finish",
        serde_json::json!({"token": token, "code": first_code}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let recovery: Vec<String> = reply.body["recovery_codes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|code| code.as_str().unwrap().to_string())
        .collect();
    assert_eq!(recovery.len(), 10);
    let reply = post(
        &router,
        "/api/console/auth/setup/inspect",
        serde_json::json!({"token": token}),
        None,
    )
    .await;
    assert_eq!(error_code(&reply), "console_link_invalid");

    // Sign-in: no code makes no session; the code setup just used is spent.
    let no_code = post(
        &router,
        "/api/console/auth/sign-in",
        serde_json::json!({"email": OPERATOR_EMAIL, "password": OPERATOR_PASSWORD}),
        None,
    )
    .await;
    assert_eq!(error_code(&no_code), "two_factor_required");
    assert!(no_code.set_cookies.is_empty());
    let reused = post(
        &router,
        "/api/console/auth/sign-in",
        serde_json::json!({"email": OPERATOR_EMAIL, "password": OPERATOR_PASSWORD, "code": first_code}),
        None,
    )
    .await;
    assert_eq!(error_code(&reused), "two_factor_invalid", "{}", reused.body);
    assert!(revoked_reason(&pool, OPERATOR_EMAIL).await.is_empty());

    // A recovery code signs in once.
    let recovery_sign_in = |code: String| {
        let router = router.clone();
        async move {
            post(
                &router,
                "/api/console/auth/sign-in",
                serde_json::json!({"email": OPERATOR_EMAIL, "password": OPERATOR_PASSWORD, "code": code}),
                None,
            )
            .await
        }
    };
    let reply = recovery_sign_in(recovery[0].clone()).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    let session_cookie = reply
        .set_cookies
        .iter()
        .find(|raw| raw.starts_with("khanect_console_session="))
        .unwrap();
    assert!(
        session_cookie.contains("Path=/api/console"),
        "{session_cookie}"
    );
    assert!(session_cookie.contains("HttpOnly"));
    assert!(session_cookie.contains("SameSite=Strict"));
    let cookies = console_cookies(&reply);
    let reply = recovery_sign_in(recovery[0].clone()).await;
    assert_eq!(error_code(&reply), "two_factor_invalid");

    // The Console works with zero shops.
    let reply = get(&router, "/api/console/auth/me", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["operator"]["email"], OPERATOR_EMAIL);
    assert_eq!(reply.body["operator"]["display_name"], "Ops Person");
    let reply = get(&router, "/api/console/summary", Some(&cookies)).await;
    assert_eq!(reply.body, serde_json::json!({"waiting": 0}));
    let reply = get(&router, "/api/console/shops", Some(&cookies)).await;
    assert_eq!(reply.body, serde_json::json!({"shops": []}));
    let reply = get(&router, "/api/console/account/security", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["authenticator"]["recovery_codes_left"], 9);
    assert_eq!(reply.body["sessions"].as_array().unwrap().len(), 1);

    // A write needs the CSRF token.
    let no_csrf = SessionCookies {
        cookie_header: cookies.cookie_header.clone(),
        csrf: "not-the-csrf-token".to_string(),
    };
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/account/profile",
        serde_json::json!({"display_name": "Changed"}),
        Some(&no_csrf),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    assert_eq!(error_code(&reply), "csrf_rejected");

    // 30 idle minutes end the session.
    sqlx::query(
        "UPDATE kawave_control.console_sessions
         SET last_seen_at = now() - interval '31 minutes' WHERE revoked_at IS NULL",
    )
    .execute(&pool)
    .await
    .unwrap();
    let reply = get(&router, "/api/console/auth/me", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert_eq!(
        revoked_reason(&pool, OPERATOR_EMAIL).await,
        [Some("idle".to_string())]
    );

    // 12 hours end it whatever the use.
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    sqlx::query(
        "UPDATE kawave_control.console_sessions
         SET expires_at = now() - interval '1 second' WHERE revoked_at IS NULL",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(
        get(&router, "/api/console/auth/me", Some(&cookies))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );

    // Sign-out ends the session and clears both cookies.
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let reply = post(
        &router,
        "/api/console/auth/sign-out",
        serde_json::Value::Null,
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    for name in ["khanect_console_session=", "khanect_console_csrf="] {
        let cleared = reply
            .set_cookies
            .iter()
            .find(|raw| raw.starts_with(name))
            .unwrap();
        assert!(cleared.contains("Max-Age=0"), "{cleared}");
    }
    assert_eq!(
        get(&router, "/api/console/auth/me", Some(&cookies))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        revoked_reason(&pool, OPERATOR_EMAIL)
            .await
            .last()
            .unwrap()
            .as_deref(),
        Some("signed_out")
    );

    // A password change ends every session, this one too.
    let first = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let second = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let reply = post(
        &router,
        "/api/console/account/password",
        serde_json::json!({"current_password": "not the password", "new_password": NEW_PASSWORD}),
        Some(&first),
    )
    .await;
    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.body
    );
    let reply = post(
        &router,
        "/api/console/account/password",
        serde_json::json!({"current_password": OPERATOR_PASSWORD, "new_password": NEW_PASSWORD}),
        Some(&first),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    for cookies in [&first, &second] {
        assert_eq!(
            get(&router, "/api/console/auth/me", Some(cookies))
                .await
                .status,
            StatusCode::UNAUTHORIZED
        );
    }
    forget_step(&pool, OPERATOR_EMAIL).await;
    let reply = post(
        &router,
        "/api/console/auth/sign-in",
        serde_json::json!({"email": OPERATOR_EMAIL, "password": NEW_PASSWORD, "code": app_code_for_tests(&secret, 0)}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);

    // The audit log names what happened, and never a secret.
    let actions: Vec<String> =
        sqlx::query_scalar("SELECT action FROM kawave_control.console_audit ORDER BY occurred_at")
            .fetch_all(&pool)
            .await
            .unwrap();
    for action in [
        "operator.create",
        "operator.setup_link_sent",
        "setup.password",
        "setup.finish",
        "sign_in",
        "sign_in.failed",
        "sign_out",
        "security.password_change",
    ] {
        assert!(
            actions.iter().any(|a| a == action),
            "{action} in {actions:?}"
        );
    }
    let dump: String = sqlx::query_scalar(
        "SELECT COALESCE(string_agg(row_to_json(a)::text, ''), '')
         FROM kawave_control.console_audit a",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!dump.contains(&secret) && !dump.contains(&token) && !dump.contains(OPERATOR_PASSWORD));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn wrong_passwords_and_codes_are_throttled_and_locked() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = console_state(&db).await;
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let attempt = |password: &'static str, code: Option<String>| {
        let router = router.clone();
        async move {
            post(
                &router,
                "/api/console/auth/sign-in",
                serde_json::json!({"email": OPERATOR_EMAIL, "password": password, "code": code}),
                None,
            )
            .await
        }
    };

    // Eight tries in 15 minutes per email (and address), as for shop
    // sign-in: seven wrong ones, then the eighth is held even with the right
    // password and code.
    for _ in 0..7 {
        let reply = attempt("not the password at all", None).await;
        assert_eq!(error_code(&reply), "unauthenticated", "{}", reply.body);
    }
    forget_step(&pool, OPERATOR_EMAIL).await;
    let reply = attempt(OPERATOR_PASSWORD, Some(app_code_for_tests(&secret, 0))).await;
    assert_eq!(reply.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(error_code(&reply), "rate_limited");
    // The address key holds another email from the same address too.
    let reply = post(
        &router,
        "/api/console/auth/sign-in",
        serde_json::json!({"email": "other@example.com", "password": "whatever it is"}),
        None,
    )
    .await;
    assert_eq!(error_code(&reply), "rate_limited");
    // Console keys never touch shop sign-in keys (setup used the shared
    // public-route guard).
    let shop_keys: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.login_throttle
         WHERE throttle_key NOT LIKE 'console:%' AND throttle_key NOT LIKE 'public-route%'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(shop_keys, 0);
    sqlx::query("DELETE FROM kawave_control.login_throttle")
        .execute(&pool)
        .await
        .unwrap();

    // Five wrong codes in a row lock the code step for 15 minutes; then even
    // the right code waits.
    let wrong = |n: i64| {
        let right = app_code_for_tests(&secret, 0);
        let candidate = format!("{:06}", (right.parse::<i64>().unwrap() + n) % 1_000_000);
        if [-1, 0, 1]
            .iter()
            .any(|ahead| app_code_for_tests(&secret, *ahead) == candidate)
        {
            format!(
                "{:06}",
                (right.parse::<i64>().unwrap() + n + 500_000) % 1_000_000
            )
        } else {
            candidate
        }
    };
    for n in 1..=4 {
        let reply = attempt(OPERATOR_PASSWORD, Some(wrong(n))).await;
        assert_eq!(error_code(&reply), "two_factor_invalid", "{}", reply.body);
    }
    let reply = attempt(OPERATOR_PASSWORD, Some(wrong(5))).await;
    assert_eq!(error_code(&reply), "two_factor_locked", "{}", reply.body);
    forget_step(&pool, OPERATOR_EMAIL).await;
    let reply = attempt(OPERATOR_PASSWORD, Some(app_code_for_tests(&secret, 0))).await;
    assert_eq!(error_code(&reply), "two_factor_locked");
    // Once the lock passes, the right code signs in and clears the throttle.
    sqlx::query(
        "UPDATE kawave_control.console_operator_two_factor SET locked_until = now() - interval '1 second'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let reply = attempt(OPERATOR_PASSWORD, Some(app_code_for_tests(&secret, 0))).await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.login_throttle")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    let failed: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.console_audit WHERE action = 'sign_in.failed'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(failed >= 12, "{failed}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn operators_read_summary_list_and_detail() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = console_state(&db).await;
    let (waiting, _) = shop_with_admin(&state, "Waiting Shop", "w.admin@example.com").await;
    let (later, _) = shop_with_admin(&state, "Later Shop", "l.admin@example.com").await;
    let (in_setup, _) = shop_with_admin(&state, "Setup Shop", "s.admin@example.com").await;
    let (open, _) = shop_with_admin(&state, "Open Shop", "o.admin@example.com").await;
    let (suspended, _) = shop_with_admin(&state, "Suspended Shop", "x.admin@example.com").await;
    // A second person in the waiting shop, suspended, joined after the admin.
    let cashier = fixture(
        &state,
        &waiting,
        "w.cashier@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    drop(cashier);
    sqlx::query(
        "UPDATE kawave_control.memberships SET status = 'suspended'
         WHERE business_id = $1 AND canonical_role = 'cashier'",
    )
    .bind(&waiting)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE kawave_control.businesses SET status = 'suspended' WHERE business_id = $1")
        .bind(&suspended)
        .execute(&pool)
        .await
        .unwrap();
    make_waiting(&pool, &waiting, 120).await;
    make_waiting(&pool, &later, 60).await;
    make_in_setup(&pool, &in_setup).await;
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;

    let reply = get(&router, "/api/console/summary", Some(&cookies)).await;
    assert_eq!(reply.body, serde_json::json!({"waiting": 2}));

    let reply = get(&router, "/api/console/shops", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let shops = reply.body["shops"].as_array().expect("shops array");
    assert_eq!(shops.len(), 5);
    let order: Vec<&str> = shops
        .iter()
        .map(|shop| shop["business_id"].as_str().unwrap())
        .collect();
    // Waiting with a request (oldest first), then in setup, then the rest.
    assert_eq!(order[0], waiting);
    assert_eq!(order[1], later);
    assert_eq!(order[2], in_setup);
    assert!(order[3..].contains(&open.as_str()) && order[3..].contains(&suspended.as_str()));

    let row = &shops[0];
    assert_eq!(row["shop_name"], "Waiting Shop");
    assert_eq!(row["status"], "ready");
    assert_eq!(row["access_status"], "pending");
    assert_eq!(row["setup_finished"], true);
    assert_eq!(row["owner_email"], "w.admin@example.com");
    assert_eq!(row["members_active"], 1);
    assert_eq!(row["members_total"], 2);
    assert!(row["requested_at"].is_string());
    assert!(row["approved_at"].is_null());
    assert!(row["approved_via"].is_null());
    assert_eq!(shops[2]["setup_finished"], false);
    assert!(shops[2]["requested_at"].is_null());
    let suspended_row = shops
        .iter()
        .find(|shop| shop["business_id"] == suspended.as_str())
        .unwrap();
    assert_eq!(suspended_row["status"], "suspended");
    // Secrets never leave the server; the operator is no shop's member.
    let text = reply.body.to_string();
    for business in [&waiting, &later] {
        assert!(!text.contains(&code_hash(business)) && !text.contains(&link_hash(business)));
    }
    assert!(!text.contains("access_code_hash") && !text.contains(OPERATOR_EMAIL));

    let reply = get(
        &router,
        &format!("/api/console/shops/{waiting}"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let detail = reply.body;
    assert_eq!(detail["shop"]["business_id"], waiting.as_str());
    assert!(
        detail["setup"]["base_currency"]
            .as_str()
            .is_some_and(|c| !c.is_empty())
    );
    let members = detail["members"].as_array().expect("members");
    assert_eq!(members.len(), 2);
    assert_eq!(members[0]["email"], "w.admin@example.com");
    assert_eq!(members[0]["role"], "admin");
    assert_eq!(members[1]["status"], "suspended");

    let reply = get(
        &router,
        &format!("/api/console/shops/{suspended}"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert!(reply.body["setup"].is_null());

    for path in [
        format!("/api/console/shops/{}", uuid::Uuid::new_v4()),
        "/api/console/shops/not-a-uuid".to_string(),
        format!("/api/console/shops/{}", waiting.to_uppercase()),
    ] {
        let reply = get(&router, &path, Some(&cookies)).await;
        assert!(
            is_not_found(&reply),
            "{path}: {} {}",
            reply.status,
            reply.body
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn approving_needs_a_recent_code_a_reason_and_a_request_key() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let (waiting, _) = shop_with_admin(&state, "Waiting Shop", "w.admin@example.com").await;
    let (other, _) = shop_with_admin(&state, "Other Shop", "t.admin@example.com").await;
    let (in_setup, _) = shop_with_admin(&state, "Setup Shop", "s.admin@example.com").await;
    make_waiting(&pool, &waiting, 10).await;
    make_waiting(&pool, &other, 5).await;
    make_in_setup(&pool, &in_setup).await;
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let path = format!("/api/console/shops/{waiting}/approve");
    let good = serde_json::json!({"reason": "Checked the shop's details", "idempotency_key": "approve-0001"});

    // The sign-in code counts for 10 minutes; after that a new code is
    // needed.
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '11 minutes'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let reply = post(&router, &path, good.clone(), Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);
    assert_eq!(error_code(&reply), "step_up_required");
    step_up(&router, &pool, &cookies, &secret).await;

    // A reason and a sound key are needed; unknown fields and a missing
    // CSRF token are refused. None of it lets the shop in.
    for body in [
        serde_json::json!({"reason": "  ", "idempotency_key": "approve-0002"}),
        serde_json::json!({"reason": "ok", "idempotency_key": "short"}),
    ] {
        let reply = post(&router, &path, body.clone(), Some(&cookies)).await;
        assert_eq!(
            reply.status,
            StatusCode::BAD_REQUEST,
            "{body}: {}",
            reply.body
        );
    }
    let reply = post(
        &router,
        &path,
        serde_json::json!({"reason": "ok", "idempotency_key": "approve-0003", "approve_all": true}),
        Some(&cookies),
    )
    .await;
    assert!(reply.status.is_client_error(), "{}", reply.body);
    let no_csrf = SessionCookies {
        cookie_header: cookies.cookie_header.clone(),
        csrf: "not-the-csrf-token".to_string(),
    };
    let reply = post(&router, &path, good.clone(), Some(&no_csrf)).await;
    assert_eq!(error_code(&reply), "csrf_rejected");
    assert_eq!(access_row(&pool, &waiting).await.0, "pending");

    // Approved once, recorded as `console`, with the "you're in" email.
    let reply = post(&router, &path, good.clone(), Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body, serde_json::json!({"approved": true}));
    let (status, via, code, link) = access_row(&pool, &waiting).await;
    assert_eq!(status, "approved");
    assert_eq!(via.as_deref(), Some("console"));
    assert!(code.is_none() && link.is_none());
    assert_eq!(outbox_count(&pool, "shop_approved").await, 1);
    let (actor_kind, actor_id, reason, business_id, key): (
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    ) = sqlx::query_as(
        "SELECT actor_kind, actor_id, reason, business_id, idempotency_key
         FROM kawave_control.console_audit WHERE action = 'shop.approve'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(actor_kind, "operator");
    assert_eq!(actor_id, Some(operator_id(&pool, OPERATOR_EMAIL).await));
    assert_eq!(reason.as_deref(), Some("Checked the shop's details"));
    assert_eq!(business_id.as_deref(), Some(waiting.as_str()));
    assert_eq!(key.as_deref(), Some("approve-0001"));

    // The same key replays the first answer and changes nothing; on
    // another shop it is refused. A new key on the same shop is a no-op.
    let reply = post(&router, &path, good.clone(), Some(&cookies)).await;
    assert_eq!(reply.body, serde_json::json!({"approved": true}));
    // The same key with other details is refused, not replayed.
    let reply = post(
        &router,
        &path,
        serde_json::json!({"reason": "Different details", "idempotency_key": "approve-0001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(error_code(&reply), "idempotency_mismatch");
    let reply = post(
        &router,
        &format!("/api/console/shops/{other}/approve"),
        good.clone(),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(access_row(&pool, &other).await.0, "pending");
    let reply = post(
        &router,
        &path,
        serde_json::json!({"reason": "Again", "idempotency_key": "approve-0004"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body, serde_json::json!({"approved": false}));
    let approvals: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.console_audit WHERE action = 'shop.approve'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(approvals, 2);
    assert_eq!(outbox_count(&pool, "shop_approved").await, 1);

    // A shop still in setup is not waiting: nothing changes. Unknown and
    // malformed ids are 404.
    let reply = post(
        &router,
        &format!("/api/console/shops/{in_setup}/approve"),
        serde_json::json!({"reason": "Early", "idempotency_key": "approve-0005"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body, serde_json::json!({"approved": false}));
    assert!(access_row(&pool, &in_setup).await.1.is_none());
    for target in [uuid::Uuid::new_v4().to_string(), "not-a-uuid".to_string()] {
        let reply = post(
            &router,
            &format!("/api/console/shops/{target}/approve"),
            serde_json::json!({"reason": "Unknown", "idempotency_key": format!("approve-{target}")}),
            Some(&cookies),
        )
        .await;
        assert!(
            is_not_found(&reply),
            "{target}: {} {}",
            reply.status,
            reply.body
        );
    }

    // After 10 minutes the code must be entered again.
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '11 minutes'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let reply = post(
        &router,
        &format!("/api/console/shops/{other}/approve"),
        serde_json::json!({"reason": "Later", "idempotency_key": "approve-0006"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "step_up_required");

    // Turning the account off ends its session at once.
    assert!(operators::disable(&pool, OPERATOR_EMAIL).await.unwrap());
    assert!(is_not_found(
        &get(&router, "/api/console/summary", Some(&cookies)).await
    ));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn account_commands_make_reset_and_turn_accounts_off_and_on() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = console_state(&db).await;
    let router = app(state);

    // Bad input and a second account with the same email are refused.
    assert!(
        operators::create(&pool, "not an email", "Ops")
            .await
            .is_err()
    );
    assert!(
        operators::create(&pool, OPERATOR_EMAIL, "  ")
            .await
            .is_err()
    );
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let error = operators::create(&pool, "OPS@example.com", "Again")
        .await
        .unwrap_err();
    assert_eq!(error.status, StatusCode::CONFLICT);
    operators::create(&pool, "second@example.com", "Second")
        .await
        .unwrap();

    let rows = operators::list(&pool).await.unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].email, OPERATOR_EMAIL);
    assert_eq!(rows[0].role, "super_admin");
    assert_eq!(rows[0].status, "active");
    assert!(rows[0].has_authenticator && !rows[0].setup_mail_due);
    assert_eq!(rows[1].status, "pending");
    assert!(!rows[1].has_authenticator && rows[1].setup_mail_due);
    assert!(
        operators::disable(&pool, "nobody@example.com")
            .await
            .is_err()
    );

    // Reset: the authenticator goes, every session ends, setup asks for the
    // password that stays.
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    operators::reset_two_factor(&pool, OPERATOR_EMAIL)
        .await
        .unwrap();
    assert!(is_not_found(
        &get(&router, "/api/console/summary", Some(&cookies)).await
    ));
    let row = &operators::list(&pool).await.unwrap()[0];
    assert_eq!(row.status, "pending");
    assert!(!row.has_authenticator && row.setup_mail_due);
    let token = setup_link(&pool, OPERATOR_EMAIL).await;
    let reply = post(
        &router,
        "/api/console/auth/setup/inspect",
        serde_json::json!({"token": token}),
        None,
    )
    .await;
    assert_eq!(reply.body["password_set"], true);
    let reply = post(
        &router,
        "/api/console/auth/setup/password",
        serde_json::json!({"token": token, "current_password": "not the password"}),
        None,
    )
    .await;
    assert_eq!(
        reply.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        reply.body
    );
    let reply = post(
        &router,
        "/api/console/auth/setup/password",
        serde_json::json!({"token": token, "current_password": OPERATOR_PASSWORD}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let secret = reply.body["secret"].as_str().unwrap().to_string();
    let reply = post(
        &router,
        "/api/console/auth/setup/finish",
        serde_json::json!({"token": token, "code": app_code_for_tests(&secret, 0)}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);

    // Off: no sign-in; off again changes nothing; a reset waits until on.
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    assert!(operators::disable(&pool, OPERATOR_EMAIL).await.unwrap());
    assert!(!operators::disable(&pool, OPERATOR_EMAIL).await.unwrap());
    assert!(is_not_found(
        &get(&router, "/api/console/summary", Some(&cookies)).await
    ));
    forget_step(&pool, OPERATOR_EMAIL).await;
    let reply = post(
        &router,
        "/api/console/auth/sign-in",
        serde_json::json!({"email": OPERATOR_EMAIL, "password": OPERATOR_PASSWORD, "code": app_code_for_tests(&secret, 0)}),
        None,
    )
    .await;
    assert_eq!(error_code(&reply), "unauthenticated");
    assert_eq!(
        operators::reset_two_factor(&pool, OPERATOR_EMAIL)
            .await
            .unwrap_err()
            .status,
        StatusCode::CONFLICT
    );

    // On: a set-up account is active again, one never set up is pending.
    assert_eq!(
        operators::enable(&pool, OPERATOR_EMAIL)
            .await
            .unwrap()
            .as_deref(),
        Some("active")
    );
    assert_eq!(
        operators::enable(&pool, OPERATOR_EMAIL).await.unwrap(),
        None
    );
    sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    assert!(
        operators::disable(&pool, "second@example.com")
            .await
            .unwrap()
    );
    assert_eq!(
        operators::enable(&pool, "second@example.com")
            .await
            .unwrap()
            .as_deref(),
        Some("pending")
    );

    // Every command change is audited as `command`.
    let commands: Vec<String> = sqlx::query_scalar(
        "SELECT action FROM kawave_control.console_audit WHERE actor_kind = 'command'
         ORDER BY occurred_at",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    for action in [
        "operator.create",
        "operator.reset_two_factor",
        "operator.disable",
        "operator.enable",
    ] {
        assert!(
            commands.iter().any(|a| a == action),
            "{action} in {commands:?}"
        );
    }
}

/// Fields of a shop's row the CON-3 actions change.
async fn shop_state(pool: &sqlx::PgPool, business: &str) -> (String, i32, bool, bool, bool) {
    sqlx::query_as(
        "SELECT access_status, access_rerequest_count, access_info_requested_at IS NOT NULL,
                suspended_at IS NOT NULL, internal
         FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business)
    .fetch_one(pool)
    .await
    .expect("shop state")
}

async fn audit_count(pool: &sqlx::PgPool, action: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM kawave_control.console_audit WHERE action = $1")
        .bind(action)
        .fetch_one(pool)
        .await
        .unwrap()
}

fn act(reason: &str, key: &str) -> serde_json::Value {
    serde_json::json!({"reason": reason, "idempotency_key": key})
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn declining_asking_again_and_asking_for_details_follow_the_contract() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    // The approver email goes out only while shop registration is open.
    state.lifecycle.registration_enabled = true;
    state.lifecycle.access_approver = Some("approver@example.com".to_string());
    let (shop, owner) = shop_with_admin(&state, "Declined Shop", "d.admin@example.com").await;
    let (in_setup, _) = shop_with_admin(&state, "Early Shop", "e.admin@example.com").await;
    make_waiting(&pool, &shop, 10).await;
    make_in_setup(&pool, &in_setup).await;
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let base = format!("/api/console/shops/{shop}");

    // Declining needs a code in the last 10 minutes.
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '11 minutes'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let reason = "Add the trade licence number to the shop details";
    let reply = post(
        &router,
        &format!("{base}/decline"),
        act(reason, "decline-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "step_up_required");
    step_up(&router, &pool, &cookies, &secret).await;

    // Asking for details emails the owner and keeps the shop waiting.
    let reply = post(
        &router,
        &format!("{base}/ask-details"),
        act("Which city is the shop in?", "details-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"asked": true}),
        "{}",
        reply.body
    );
    assert_eq!(outbox_count(&pool, "shop_info_request").await, 1);
    assert_eq!(
        shop_state(&pool, &shop).await,
        ("pending".into(), 0, true, false, false)
    );

    // A new approver code replaces the old one.
    let (_, _, old_code, _) = access_row(&pool, &shop).await;
    let reply = post(
        &router,
        &format!("{base}/resend-approver"),
        act("The approver lost the email", "resend-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"sent": true}),
        "{}",
        reply.body
    );
    let (_, _, new_code, _) = access_row(&pool, &shop).await;
    assert!(new_code.is_some() && new_code != old_code);

    // Declined with the reason the owner reads; the codes stop working.
    let reply = post(
        &router,
        &format!("{base}/decline"),
        act(reason, "decline-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"declined": true, "can_ask_again": true}),
        "{}",
        reply.body
    );
    let (status, _, code, link) = access_row(&pool, &shop).await;
    assert_eq!(status, "declined");
    assert!(code.is_none() && link.is_none());
    assert_eq!(outbox_count(&pool, "shop_declined").await, 1);
    let reply = get(&router, "/api/auth/me", Some(&owner)).await;
    assert!(reply.body.to_string().contains(reason), "{}", reply.body);

    // Replayed by its key; nothing more is sent.
    let reply = post(
        &router,
        &format!("{base}/decline"),
        act(reason, "decline-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["declined"], true);
    assert_eq!(audit_count(&pool, "shop.decline").await, 1);
    assert_eq!(outbox_count(&pool, "shop_declined").await, 1);

    // The owner asks again once: the shop waits with a new code.
    let reply = post(
        &router,
        "/api/business/access/ask-again",
        serde_json::json!({}),
        Some(&owner),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        shop_state(&pool, &shop).await,
        ("pending".into(), 1, false, false, false)
    );
    assert!(access_row(&pool, &shop).await.2.is_some());

    // The second decline is final.
    let reply = post(
        &router,
        &format!("{base}/decline"),
        act("Still no licence number", "decline-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"declined": true, "can_ask_again": false})
    );
    let reply = post(
        &router,
        "/api/business/access/ask-again",
        serde_json::json!({}),
        Some(&owner),
    )
    .await;
    assert_eq!(
        error_code(&reply),
        "access_declined_final",
        "{}",
        reply.body
    );
    assert_eq!(shop_state(&pool, &shop).await.0, "declined");

    // A shop still in setup is not waiting: nothing changes or is sent.
    let early = format!("/api/console/shops/{in_setup}");
    let reply = post(
        &router,
        &format!("{early}/decline"),
        act("No", "decline-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["declined"], false);
    let reply = post(
        &router,
        &format!("{early}/ask-details"),
        act("Hi", "details-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body, serde_json::json!({"asked": false}));
    let reply = post(
        &router,
        &format!("{early}/resend-approver"),
        act("Hi", "resend-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body, serde_json::json!({"sent": false}));
    assert_eq!(shop_state(&pool, &in_setup).await.0, "pending");
    assert_eq!(outbox_count(&pool, "shop_info_request").await, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn suspending_pauses_a_shop_until_it_is_reactivated() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let (shop, owner) = shop_with_admin(&state, "Paused Shop", "p.admin@example.com").await;
    let check = state.clone();
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let base = format!("/api/console/shops/{shop}");
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner)).await.status,
        StatusCode::OK
    );
    let login = serde_json::json!({
        "username": "p.admin@example.com",
        "password": crate::live_tests_business_access::PASSWORD,
    });

    // Suspended: the open session ends, sign-in and staff routes refuse.
    let reply = post(
        &router,
        &format!("{base}/suspend"),
        act("Unpaid plan", "suspend-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["suspended"], true, "{}", reply.body);
    assert!(reply.body["sessions_ended"].as_u64().unwrap() >= 1);
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner)).await.status,
        StatusCode::UNAUTHORIZED
    );
    let reply = post(&router, "/api/auth/login", login.clone(), None).await;
    assert_eq!(error_code(&reply), "shop_suspended", "{}", reply.body);
    assert!(
        crate::tenancy::business_suspended(&check, &shop)
            .await
            .unwrap()
    );
    assert_eq!(outbox_count(&pool, "shop_suspended").await, 1);

    // Suspending again changes nothing; the detail shows the reason.
    let reply = post(
        &router,
        &format!("{base}/suspend"),
        act("Again", "suspend-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"suspended": false, "sessions_ended": 0})
    );
    let reply = get(&router, &base, Some(&cookies)).await;
    assert!(
        reply.body.to_string().contains("Unpaid plan"),
        "{}",
        reply.body
    );

    // Reactivated: people sign in again.
    let reply = post(
        &router,
        &format!("{base}/reactivate"),
        act("Paid", "reactivate-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"reactivated": true}),
        "{}",
        reply.body
    );
    let reply = post(&router, "/api/auth/login", login, None).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(outbox_count(&pool, "shop_reactivated").await, 1);

    // A closed shop stays closed.
    let reply = post(
        &router,
        &format!("{base}/suspend"),
        act("Closing", "suspend-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["suspended"], true);
    sqlx::query("UPDATE kawave_control.businesses SET closed_at = now() WHERE business_id = $1")
        .bind(&shop)
        .execute(&pool)
        .await
        .unwrap();
    let reply = post(
        &router,
        &format!("{base}/reactivate"),
        act("Open", "reactivate-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert!(shop_state(&pool, &shop).await.3);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn notes_the_internal_tag_retry_and_the_setup_nudge() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let mail_ctx = state.lifecycle.resolve_console_mail().unwrap();
    let (shop, _) = shop_with_admin(&state, "Noted Shop", "n.admin@example.com").await;
    let (slow, _) = shop_with_admin(&state, "Slow Shop", "s.admin@example.com").await;
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let base = format!("/api/console/shops/{shop}");

    // Notes: added, listed, pinned; the audit keeps the length, not the
    // text; notes are never deleted or rewritten.
    let text = "Owner prefers a call after 4pm";
    let reply = post(
        &router,
        &format!("{base}/notes"),
        serde_json::json!({"body": "  ", "idempotency_key": "note-0000"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let reply = post(
        &router,
        &format!("{base}/notes"),
        serde_json::json!({"body": text, "idempotency_key": "note-0001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let note_id = reply.body["note_id"].as_str().unwrap().to_string();
    let reply = post(
        &router,
        &format!("{base}/notes/{note_id}/pin"),
        serde_json::json!({"pinned": true, "idempotency_key": "pin-0001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"pinned": true}),
        "{}",
        reply.body
    );
    let reply = get(&router, &format!("{base}/notes"), Some(&cookies)).await;
    let notes = reply.body["notes"].as_array().expect("notes");
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0]["body"], text);
    assert_eq!(notes[0]["pinned"], true);
    assert_eq!(notes[0]["author_name"], "Ops Person");
    let audit: String = sqlx::query_scalar(
        "SELECT row_to_json(a)::text FROM kawave_control.console_audit a WHERE action = 'shop.note'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!audit.contains("4pm"), "{audit}");
    assert!(
        sqlx::query("DELETE FROM kawave_control.console_shop_notes")
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE kawave_control.console_shop_notes SET body = 'changed'")
            .execute(&pool)
            .await
            .is_err()
    );

    // The Internal tag.
    let reply = post(
        &router,
        &format!("{base}/internal"),
        serde_json::json!({"internal": true, "reason": "Our test shop", "idempotency_key": "internal-0001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"internal": true}),
        "{}",
        reply.body
    );
    assert!(shop_state(&pool, &shop).await.4);

    // Retry on a ready shop changes nothing; on a failed one it reruns
    // creation and the shop is ready again.
    let reply = post(
        &router,
        &format!("{base}/retry-creation"),
        serde_json::json!({"idempotency_key": "retry-0001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["retried"], false, "{}", reply.body);
    assert_eq!(reply.body["status"], "ready");
    sqlx::query(
        "UPDATE kawave_control.businesses SET status = 'failed', last_error = 'schema'
         WHERE business_id = $1",
    )
    .bind(&shop)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE kawave_control.provisions SET state = 'failed' WHERE business_id = $1")
        .bind(&shop)
        .execute(&pool)
        .await
        .unwrap();
    let reply = post(
        &router,
        &format!("{base}/retry-creation"),
        serde_json::json!({"idempotency_key": "retry-0002"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["retried"], true, "{}", reply.body);
    assert_eq!(reply.body["status"], "ready", "{}", reply.body);
    assert_eq!(audit_count(&pool, "shop.retry_creation").await, 2);

    // A shop still in setup after 7 days gets one "finish your setup"
    // email; a suspended one gets none.
    make_in_setup(&pool, &slow).await;
    make_in_setup(&pool, &shop).await;
    sqlx::query(
        "UPDATE kawave_control.businesses SET created_at = now() - interval '8 days'
         WHERE business_id IN ($1, $2)",
    )
    .bind(&slow)
    .bind(&shop)
    .execute(&pool)
    .await
    .unwrap();
    let reply = post(
        &router,
        &format!("{base}/suspend"),
        act("Paused", "suspend-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["suspended"], true, "{}", reply.body);
    assert_eq!(mail::send_setup_nudges(&pool, &mail_ctx).await.unwrap(), 1);
    assert_eq!(mail::send_setup_nudges(&pool, &mail_ctx).await.unwrap(), 0);
    assert_eq!(outbox_count(&pool, "setup_nudge").await, 1);
    assert_eq!(audit_count(&pool, "shop.setup_nudge").await, 1);
}

/// Link tokens in delivered mail whose body mentions `page`.
fn spool_links(spool: &std::path::Path, page: &str) -> Vec<String> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(spool) else {
        return out;
    };
    for entry in entries.flatten() {
        let body = std::fs::read_to_string(entry.path()).unwrap_or_default();
        for part in body.split(&format!("{page}#t=")).skip(1) {
            let token: String = part
                .chars()
                .take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
                .collect();
            if !token.is_empty() && !out.contains(&token) {
                out.push(token);
            }
        }
    }
    out
}

async fn login_status(router: &axum::Router, email: &str) -> (StatusCode, String) {
    let reply = post(
        router,
        "/api/auth/login",
        serde_json::json!({
            "username": email,
            "password": crate::live_tests_business_access::PASSWORD,
        }),
        None,
    )
    .await;
    (reply.status, error_code(&reply).to_string())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn people_actions_help_with_sign_in_and_whole_accounts() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let spool = with_mail(&mut state);
    let shop = business(&state, "People Shop").await;
    let owner = fixture(&state, &shop, "o.people@example.com", CanonicalRole::Admin).await;
    let cashier = fixture(
        &state,
        &shop,
        "c.people@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    let owner_id = owner.actor.meta.identity_id.clone();
    let cashier_id = cashier.actor.meta.identity_id.clone();
    let drain_state = state.clone();
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let person = |id: &str, action: &str| format!("/api/console/people/{id}/{action}");

    // Unknown or non-canonical ids are simply not found.
    for id in ["not-a-person", &cashier_id.to_uppercase()] {
        let reply = post(
            &router,
            &person(id, "unlock"),
            act("Locked", "unlock-0000"),
            Some(&cookies),
        )
        .await;
        assert!(is_not_found(&reply), "{}", reply.body);
    }

    // The detail shows each person's sign-in state and permissions.
    let reply = get(
        &router,
        &format!("/api/console/shops/{shop}"),
        Some(&cookies),
    )
    .await;
    let members = reply.body["members"].as_array().expect("members").clone();
    let row = members
        .iter()
        .find(|m| m["identity_id"] == cashier_id.as_str())
        .expect("cashier row");
    assert_eq!(row["account_active"], true);
    assert_eq!(row["setup_pending"], false);
    assert_eq!(row["two_factor_on"], false);
    assert_eq!(row["sign_in_locked"], false);
    assert!(row["sessions_open"].as_i64().unwrap() >= 1);
    assert!(row["permissions"]["permissions"].is_array(), "{row}");
    assert!(reply.body["invitations"].is_array());

    // Unlock clears shop sign-in throttles, never a Console one.
    for key in [
        "10.0.0.1\nc.people@example.com",
        "10.0.0.2\nc.people@example.com",
        "console:10.0.0.1\nc.people@example.com",
        "10.0.0.1\nxc.people@example.com",
    ] {
        sqlx::query(
            "INSERT INTO kawave_control.login_throttle
             (throttle_key, failure_count, window_started_at, blocked_until)
             VALUES ($1, 9, now(), now() + interval '1 hour')",
        )
        .bind(key)
        .execute(&pool)
        .await
        .unwrap();
    }
    let reply = get(
        &router,
        &format!("/api/console/shops/{shop}"),
        Some(&cookies),
    )
    .await;
    assert!(reply.body.to_string().contains("\"sign_in_locked\":true"));
    let reply = post(
        &router,
        &person(&cashier_id, "unlock"),
        act("Locked out", "unlock-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"unlocked": true}),
        "{}",
        reply.body
    );
    let left: Vec<String> = sqlx::query_scalar(
        "SELECT throttle_key FROM kawave_control.login_throttle
             WHERE throttle_key LIKE '%people@example.com' ORDER BY 1",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        left,
        vec![
            "10.0.0.1\nxc.people@example.com".to_string(),
            "console:10.0.0.1\nc.people@example.com".to_string(),
        ]
    );
    // The same key answers the same; a new key finds nothing to clear.
    let again = post(
        &router,
        &person(&cashier_id, "unlock"),
        act("Locked out", "unlock-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(again.body, reply.body);
    assert_eq!(audit_count(&pool, "person.unlock").await, 1);
    let reply = post(
        &router,
        &person(&cashier_id, "unlock"),
        act("Again", "unlock-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body, serde_json::json!({"unlocked": false}));
    assert_eq!(outbox_count(&pool, "person_unlocked").await, 1);

    // Sign out ends the person's sessions.
    let reply = post(
        &router,
        &person(&cashier_id, "sign-out"),
        act("Lost phone", "signout-0001"),
        Some(&cookies),
    )
    .await;
    assert!(
        reply.body["sessions_ended"].as_u64().unwrap() >= 1,
        "{}",
        reply.body
    );
    assert_eq!(
        get(&router, "/api/auth/me", Some(&cashier.cookies))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );

    // A reset link for a ready person; nothing to resend for setup.
    let reply = post(
        &router,
        &person(&cashier_id, "reset-password"),
        act("Forgot", "reset-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"sent": true}),
        "{}",
        reply.body
    );
    let reply = post(
        &router,
        &person(&cashier_id, "resend-setup"),
        act("Asked", "setup-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "nothing_pending", "{}", reply.body);

    // No authenticator to turn off: nothing changes.
    let reply = post(
        &router,
        &person(&cashier_id, "reset-authenticator"),
        act("Lost phone", "factor-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"reset": false, "sessions_ended": 0}),
        "{}",
        reply.body
    );

    // The only owner of an open shop cannot be suspended.
    let reply = post(
        &router,
        &person(&owner_id, "suspend"),
        act("Unpaid", "suspend-p001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "last_active_admin", "{}", reply.body);
    assert!(reply.body.to_string().contains("People Shop"));
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner.cookies))
            .await
            .status,
        StatusCode::OK
    );

    // A suspended account cannot sign in until reactivated.
    let reply = post(
        &router,
        &person(&cashier_id, "suspend"),
        act("Left the job", "suspend-p002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["suspended"], true, "{}", reply.body);
    assert_ne!(
        login_status(&router, "c.people@example.com").await.0,
        StatusCode::OK
    );
    let reply = post(
        &router,
        &person(&cashier_id, "suspend"),
        act("Again", "suspend-p003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["suspended"], false);
    let reply = post(
        &router,
        &person(&cashier_id, "reactivate"),
        act("Back", "react-p001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"reactivated": true}),
        "{}",
        reply.body
    );
    assert_eq!(
        login_status(&router, "c.people@example.com").await.0,
        StatusCode::OK
    );
    assert_eq!(outbox_count(&pool, "person_suspended").await, 1);
    assert_eq!(outbox_count(&pool, "person_reactivated").await, 1);

    // Email change: a taken address is refused; otherwise nothing changes
    // until the new inbox opens the link.
    let body = |email: &str, key: &str| serde_json::json!({"new_email": email, "reason": "New inbox", "idempotency_key": key});
    let reply = post(
        &router,
        &person(&cashier_id, "email"),
        body("O.People@example.com", "email-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "email_taken", "{}", reply.body);
    let reply = post(
        &router,
        &person(&cashier_id, "email"),
        body("c.people@example.com", "email-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let reply = post(
        &router,
        &person(&cashier_id, "email"),
        body("c.new@example.com", "email-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"sent": true}),
        "{}",
        reply.body
    );
    assert_eq!(outbox_count(&pool, "person_email_change").await, 1);
    assert_eq!(
        login_status(&router, "c.people@example.com").await.0,
        StatusCode::OK
    );
    crate::auth::lifecycle::drain_lifecycle_once(&drain_state)
        .await
        .expect("drain");
    let links = spool_links(&spool.0, "/confirm-email");
    assert_eq!(links.len(), 1, "{links:?}");
    let reply = post(
        &router,
        "/api/auth/email-change/confirm",
        serde_json::json!({"token": links[0]}),
        None,
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["confirmed"], true);
    assert_eq!(
        login_status(&router, "c.new@example.com").await.0,
        StatusCode::OK
    );
    assert_ne!(
        login_status(&router, "c.people@example.com").await.0,
        StatusCode::OK
    );
    // The link works once.
    let reply = post(
        &router,
        "/api/auth/email-change/confirm",
        serde_json::json!({"token": links[0]}),
        None,
    )
    .await;
    assert!(reply.status.is_client_error(), "{}", reply.body);
    assert_eq!(audit_count(&pool, "person.email_change").await, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn shop_people_actions_follow_the_team_rules() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    // Shop mail on too, so the owner can invite someone.
    state.lifecycle.registration_enabled = true;
    let shop = business(&state, "Team Shop").await;
    let owner = fixture(&state, &shop, "o.team@example.com", CanonicalRole::Admin).await;
    let cashier = fixture(&state, &shop, "c.team@example.com", CanonicalRole::Cashier).await;
    let owner_id = owner.actor.meta.identity_id.clone();
    let cashier_id = cashier.actor.meta.identity_id.clone();
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let member = |id: &str, action: &str| format!("/api/console/shops/{shop}/people/{id}/{action}");
    let versioned = |version: i32, key: &str| serde_json::json!({"expected_version": version, "reason": "Owner asked", "idempotency_key": key});

    // The owner invites someone; the Console can resend and cancel it.
    let reply = post(
        &router,
        "/api/business/invitations",
        serde_json::json!({
            "email": "new.team@example.com",
            "role": "cashier",
            "idempotency_key": "invite-0001",
            "current_password": crate::live_tests_business_access::PASSWORD,
        }),
        Some(&owner.cookies),
    )
    .await;
    assert!(reply.status.is_success(), "{}", reply.body);
    let reply = get(
        &router,
        &format!("/api/console/shops/{shop}"),
        Some(&cookies),
    )
    .await;
    let invitation = reply.body["invitations"][0].clone();
    assert_eq!(invitation["status"], "pending", "{}", reply.body);
    let invitation_id = invitation["invitation_id"].as_str().unwrap().to_string();
    let version = invitation["version"].as_i64().unwrap() as i32;
    let invitations = format!("/api/console/shops/{shop}/invitations/{invitation_id}");
    let reply = post(
        &router,
        &format!("{invitations}/resend"),
        versioned(version, "inv-resend-1"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let version = reply.body["invitation"]["version"].as_i64().unwrap() as i32;
    let reply = post(
        &router,
        &format!("{invitations}/revoke"),
        versioned(version, "inv-revoke-1"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body["invitation"]["status"], "revoked",
        "{}",
        reply.body
    );
    let reply = post(
        &router,
        &format!("/api/console/shops/{shop}/invitations/nope/revoke"),
        versioned(1, "inv-revoke-2"),
        Some(&cookies),
    )
    .await;
    assert!(is_not_found(&reply), "{}", reply.body);

    // Role: a stale version is refused; the same role changes nothing.
    let role = |role: &str, version: i32, key: &str| serde_json::json!({"role": role, "expected_membership_version": version, "reason": "Owner asked", "idempotency_key": key});
    let reply = post(
        &router,
        &member(&cashier_id, "role"),
        role("accountant", 7, "role-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "version_conflict", "{}", reply.body);
    let reply = post(
        &router,
        &member(&cashier_id, "role"),
        role("accountant", 1, "role-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["changed"], true, "{}", reply.body);
    assert_eq!(reply.body["member"]["role"], "accountant");
    let version = reply.body["member"]["membership_version"].as_i64().unwrap() as i32;
    let reply = post(
        &router,
        &member(&cashier_id, "role"),
        role("accountant", version, "role-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["changed"], false, "{}", reply.body);
    assert_eq!(reply.body["member"]["job"], "accountant");
    assert_eq!(
        outbox_count(&pool, "member_role").await,
        2,
        "person and owner"
    );
    // The only owner cannot be moved off owner.
    let reply = post(
        &router,
        &member(&owner_id, "role"),
        role("cashier", 1, "role-0004"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "last_active_admin", "{}", reply.body);

    // Permissions: replaced with the shop's own rules and versions.
    let reply = get(
        &router,
        &format!("/api/console/shops/{shop}"),
        Some(&cookies),
    )
    .await;
    let row = reply.body["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["identity_id"] == cashier_id.as_str())
        .unwrap()
        .clone();
    let adjustable = row["permissions"]["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["adjustable"] == true)
        .expect("an adjustable permission")
        .clone();
    let key = adjustable["key"].as_str().unwrap();
    let allowed = !adjustable["allowed"].as_bool().unwrap();
    let permissions_version = row["permissions"]["permissions_version"].as_i64().unwrap() as i32;
    let reply = post(
        &router,
        &member(&cashier_id, "permissions"),
        serde_json::json!({
            "overrides": {key: allowed},
            "expected_permissions_version": permissions_version,
            "reason": "Owner asked",
            "idempotency_key": "perm-0001",
        }),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let changed = reply.body["permissions"]["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["key"] == key)
        .unwrap()
        .clone();
    assert_eq!(changed["allowed"], allowed, "{}", reply.body);

    // The last owner cannot be removed; making someone else owner while
    // the old owner steps down, then removing them, works.
    let reply = post(
        &router,
        &member(&owner_id, "remove"),
        versioned(1, "remove-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "last_active_admin", "{}", reply.body);
    let reply = post(
        &router,
        &member(&cashier_id, "make-owner"),
        serde_json::json!({
            "expected_membership_version": version,
            "former_owner": {"identity_id": owner_id, "role": "cashier", "expected_membership_version": 1},
            "reason": "The owner sold the shop",
            "idempotency_key": "owner-0001",
        }),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["member"]["role"], "admin");
    assert_eq!(reply.body["former_owner"]["role"], "cashier");
    let former_version = reply.body["former_owner"]["membership_version"]
        .as_i64()
        .unwrap() as i32;
    let reply = post(
        &router,
        &member(&owner_id, "remove"),
        versioned(former_version, "remove-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"removed": true}),
        "{}",
        reply.body
    );
    let reply = post(
        &router,
        &member(&owner_id, "remove"),
        versioned(former_version + 1, "remove-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"removed": false}),
        "{}",
        reply.body
    );
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner.cookies))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    // The shop's own audit trail says the Console did it.
    let shop_audit: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.console_audit WHERE business_id = $1",
    )
    .bind(&shop)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(shop_audit >= 6, "{shop_audit}");
}

async fn shop_plan(pool: &sqlx::PgPool, business: &str) -> String {
    sqlx::query_scalar("SELECT plan_id FROM kawave_control.business_plans WHERE business_id = $1")
        .bind(business)
        .fetch_one(pool)
        .await
        .unwrap()
}

fn limit_row<'a>(detail: &'a serde_json::Value, limit: &str) -> &'a serde_json::Value {
    detail["limits"]["limits"]
        .as_array()
        .expect("limits")
        .iter()
        .find(|row| row["limit"] == limit)
        .expect("limit row")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn plans_set_limits_that_shops_meet_when_adding() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    state.lifecycle.registration_enabled = true;
    let router = app(state.clone());
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;

    // Test databases start new shops on Unlimited; Starter takes the
    // default back through the Console, as the migration ships it.
    let reply = get(&router, "/api/console/plans", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let names: Vec<&str> = reply.body["plans"]
        .as_array()
        .unwrap()
        .iter()
        .map(|plan| plan["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Unlimited", "Starter"], "{}", reply.body);
    assert_eq!(reply.body["plans"][1]["max_members"], 3);
    let starter_version = reply.body["plans"][1]["version"].as_i64().unwrap();
    let starter_default = serde_json::json!({
        "name": "Starter", "max_members": 3, "max_owners": 1, "max_accountants": null,
        "max_cashiers": null, "max_locations": 1, "max_products": null,
        "max_document_emails_per_day": null, "ai_questions_per_month": 0, "features": ["document_email"],
        "is_default": true, "expected_version": starter_version,
        "reason": "Shipped default", "idempotency_key": "plan-default-1",
    });
    // Plan writes need a recent code; the sign-in code ages out first.
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '11 minutes'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/plans/starter",
        starter_default.clone(),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "step_up_required", "{}", reply.body);
    step_up(&router, &pool, &cookies, &secret).await;
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/plans/starter",
        starter_default,
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["is_default"], true, "{}", reply.body);

    // A new shop starts on the default plan.
    let (shop, owner) = shop_with_admin(&state, "Plan Shop", "p.owner@example.com").await;
    assert_eq!(shop_plan(&pool, &shop).await, "starter");
    let reply = get(&router, "/api/console/plans", Some(&cookies)).await;
    assert_eq!(reply.body["plans"][0]["name"], "Starter", "{}", reply.body);
    assert_eq!(reply.body["plans"][0]["shop_count"], 1);

    // Seats: the owner plus two invitations fill Starter's three people.
    let invite = |email: &str, key: &str| {
        serde_json::json!({
            "email": email,
            "role": "cashier",
            "idempotency_key": key,
            "current_password": crate::live_tests_business_access::PASSWORD,
        })
    };
    for (email, key) in [
        ("a.plan@example.com", "plan-inv-1"),
        ("b.plan@example.com", "plan-inv-2"),
    ] {
        let reply = post(
            &router,
            "/api/business/invitations",
            invite(email, key),
            Some(&owner),
        )
        .await;
        assert!(reply.status.is_success(), "{}", reply.body);
    }
    let reply = post(
        &router,
        "/api/business/invitations",
        invite("c.plan@example.com", "plan-inv-3"),
        Some(&owner),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(error_code(&reply), "plan_limit_reached");
    assert_eq!(reply.body["error"]["details"]["limit"], "members");
    assert_eq!(reply.body["error"]["details"]["allowed"], 3);
    assert_eq!(reply.body["error"]["details"]["used"], 3);
    let reply = get(&router, "/api/business/team", Some(&owner)).await;
    assert_eq!(reply.body["people_limit"]["allowed"], 3, "{}", reply.body);
    assert_eq!(reply.body["people_limit"]["used"], 3);

    // Locations: Starter's one location is the shop's first.
    let reply = post(
        &router,
        "/api/inventory/locations",
        serde_json::json!({"code": "STORE2", "name": "Second store"}),
        Some(&owner),
    )
    .await;
    assert_eq!(error_code(&reply), "plan_limit_reached", "{}", reply.body);
    assert_eq!(reply.body["error"]["details"]["limit"], "locations");

    let growth = |name: &str, key: &str| {
        serde_json::json!({
            "name": name, "max_members": 5, "max_owners": 2, "max_accountants": null,
            "max_cashiers": null, "max_locations": 2, "max_products": null,
            "max_document_emails_per_day": 50, "ai_questions_per_month": 0, "features": ["document_email"],
            "is_default": false, "expected_version": null,
            "reason": "Bigger shops", "idempotency_key": key,
        })
    };
    let reply = post(
        &router,
        "/api/console/plans",
        growth("Growth", "plan-new-01"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let growth_id = reply.body["plan_id"].as_str().unwrap().to_string();
    let replay = post(
        &router,
        "/api/console/plans",
        growth("Growth", "plan-new-01"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        replay.body["plan_id"],
        growth_id.as_str(),
        "{}",
        replay.body
    );
    let reply = post(
        &router,
        "/api/console/plans",
        growth("growth", "plan-new-02"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "conflict", "{}", reply.body);
    let mut bad = growth("Odd", "plan-new-03");
    bad["features"] = serde_json::json!(["teleport"]);
    let reply = post(&router, "/api/console/plans", bad, Some(&cookies)).await;
    assert_eq!(error_code(&reply), "validation_failed", "{}", reply.body);
    assert_eq!(audit_count(&pool, "plan.create").await, 1);

    // The default plan stays default until another takes it.
    let mut starter = growth("Starter", "plan-edit-1");
    starter["max_members"] = serde_json::json!(3);
    starter["max_owners"] = serde_json::json!(1);
    starter["max_locations"] = serde_json::json!(1);
    starter["max_document_emails_per_day"] = serde_json::Value::Null;
    starter["expected_version"] = serde_json::json!(starter_version + 1);
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/plans/starter",
        starter.clone(),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "validation_failed", "{}", reply.body);
    starter["is_default"] = serde_json::json!(true);
    starter["expected_version"] = serde_json::json!(9);
    starter["idempotency_key"] = serde_json::json!("plan-edit-2");
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/plans/starter",
        starter,
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "version_conflict", "{}", reply.body);

    // A shop's own allowance lifts one limit.
    let allowance = format!("/api/console/shops/{shop}/allowances/members");
    let reply = call(
        &router,
        Method::PUT,
        &allowance,
        serde_json::json!({"extra": 1, "ends_at": null, "reason": "Busy season", "idempotency_key": "allow-0001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = post(
        &router,
        "/api/business/invitations",
        invite("c.plan@example.com", "plan-inv-4"),
        Some(&owner),
    )
    .await;
    assert!(reply.status.is_success(), "{}", reply.body);
    let detail = get(
        &router,
        &format!("/api/console/shops/{shop}"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        detail.body["limits"]["plan"]["plan_id"], "starter",
        "{}",
        detail.body
    );
    let members = limit_row(&detail.body, "members");
    assert_eq!(
        (
            members["allowed"].as_i64(),
            members["used"].as_i64(),
            members["extra"].as_i64()
        ),
        (Some(4), Some(4), Some(1))
    );
    assert_eq!(limit_row(&detail.body, "locations")["used"], 1);
    assert!(limit_row(&detail.body, "products")["allowed"].is_null());

    // Moving the shop to Growth, on a trial, gives a second location.
    let trial_end = (chrono::Utc::now() + chrono::Duration::days(14)).to_rfc3339();
    let reply = post(
        &router,
        &format!("/api/console/plans/{growth_id}/assign"),
        serde_json::json!({"business_ids": [shop], "trial_ends_at": trial_end, "reason": "Trial", "idempotency_key": "assign-001"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["moved"], 1, "{}", reply.body);
    assert_eq!(shop_plan(&pool, &shop).await, growth_id);
    assert_eq!(audit_count(&pool, "shop.plan").await, 1);
    // The owner heard of the extra room and of the new plan.
    assert_eq!(outbox_count(&pool, "shop_plan_changed").await, 2);
    // Ending room that was never given tells no one.
    let reply = call(
        &router,
        Method::PUT,
        &format!("/api/console/shops/{shop}/allowances/products"),
        serde_json::json!({"extra": null, "ends_at": null, "reason": "Tidy", "idempotency_key": "allow-0002"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(outbox_count(&pool, "shop_plan_changed").await, 2);
    let reply = post(
        &router,
        "/api/inventory/locations",
        serde_json::json!({"code": "STORE2", "name": "Second store"}),
        Some(&owner),
    )
    .await;
    assert!(reply.status.is_success(), "{}", reply.body);
    let reply = post(
        &router,
        &format!("/api/console/plans/{growth_id}/assign"),
        serde_json::json!({"business_ids": [shop], "trial_ends_at": "2020-01-01T00:00:00Z", "reason": "Trial", "idempotency_key": "assign-002"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "validation_failed", "{}", reply.body);

    // When the trial ends the shop is on the default plan again; what it
    // added stays, new additions are refused.
    sqlx::query("UPDATE kawave_control.business_plans SET trial_ends_at = clock_timestamp() - interval '1 minute' WHERE business_id = $1")
        .bind(&shop)
        .execute(&pool)
        .await
        .unwrap();
    let detail = get(
        &router,
        &format!("/api/console/shops/{shop}"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        detail.body["limits"]["plan"]["plan_id"], "starter",
        "{}",
        detail.body
    );
    assert_eq!(detail.body["limits"]["plan"]["trial_ended"], true);
    assert_eq!(limit_row(&detail.body, "locations")["used"], 2);
    let reply = post(
        &router,
        "/api/inventory/locations",
        serde_json::json!({"code": "STORE3", "name": "Third store"}),
        Some(&owner),
    )
    .await;
    assert_eq!(error_code(&reply), "plan_limit_reached", "{}", reply.body);

    // Support and viewer operators read plans but cannot change them.
    sqlx::query("UPDATE kawave_control.console_operators SET role = 'support'")
        .execute(&pool)
        .await
        .unwrap();
    let reply = get(&router, "/api/console/plans", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = post(
        &router,
        "/api/console/plans",
        growth("Other", "plan-new-04"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);
}

async fn scalar(pool: &sqlx::PgPool, query: &'static str) -> i64 {
    sqlx::query_scalar(query).fetch_one(pool).await.unwrap()
}

async fn notice_count(pool: &sqlx::PgPool, kind: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM kawave_control.console_notices WHERE kind = $1")
        .bind(kind)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn overview_activity_and_sign_in_watch_match_the_database() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let (open, owner) = shop_with_admin(&state, "Open Shop", "o.admin@example.com").await;
    let (waiting, _) = shop_with_admin(&state, "Waiting Shop", "w.admin@example.com").await;
    let (long_wait, _) = shop_with_admin(&state, "Long Wait Shop", "lw.admin@example.com").await;
    let (stalled, _) = shop_with_admin(&state, "Stalled Shop", "st.admin@example.com").await;
    let (failed, _) = shop_with_admin(&state, "Failed Shop", "f.admin@example.com").await;
    let (internal, _) = shop_with_admin(&state, "Our Test Shop", "t.admin@example.com").await;
    make_waiting(&pool, &waiting, 30).await;
    make_waiting(&pool, &long_wait, 25 * 60).await;
    make_in_setup(&pool, &stalled).await;
    for (query, id) in [
        (
            "UPDATE kawave_control.businesses
             SET created_at = clock_timestamp() - interval '40 days' WHERE business_id = $1",
            &stalled,
        ),
        (
            "UPDATE kawave_control.businesses SET status = 'failed' WHERE business_id = $1",
            &failed,
        ),
        (
            "UPDATE kawave_control.businesses SET internal = true WHERE business_id = $1",
            &internal,
        ),
    ] {
        sqlx::query(query).bind(id).execute(&pool).await.unwrap();
    }
    // One person blocked from password sign-in; a Console key is ignored.
    sqlx::query(
        "INSERT INTO kawave_control.login_throttle
             (throttle_key, failure_count, window_started_at, blocked_until)
         VALUES (E'203.0.113.9\\nst.admin@example.com', 10, now(), now() + interval '1 hour'),
                ('console:203.0.113.9', 10, now(), now() + interval '1 hour')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let check = state.clone();
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;

    // Every Overview number is a direct count.
    let reply = get(&router, "/api/console/overview?days=30", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let body = &reply.body;
    let direct_waiting = scalar(
        &pool,
        "SELECT count(*) FROM kawave_control.businesses
         WHERE access_status = 'pending' AND access_requested_at IS NOT NULL",
    )
    .await;
    assert_eq!(direct_waiting, 2);
    assert_eq!(body["attention"]["waiting"], direct_waiting);
    assert_eq!(body["attention"]["failed_creation"], 1);
    assert_eq!(body["attention"]["stalled"], 1);
    assert_eq!(body["attention"]["people_locked"], 1);
    assert_eq!(body["shops"]["waiting"], 2);
    assert_eq!(body["shops"]["setup"], 1);
    assert_eq!(body["shops"]["failed"], 1);
    let direct_approved = scalar(
        &pool,
        "SELECT count(*) FROM kawave_control.businesses
         WHERE NOT internal AND status = 'ready' AND access_status = 'approved'
           AND suspended_at IS NULL",
    )
    .await;
    assert_eq!(body["shops"]["approved"], direct_approved);
    let total: i64 = [
        "waiting",
        "setup",
        "approved",
        "declined",
        "suspended",
        "failed",
    ]
    .iter()
    .map(|key| body["shops"][key].as_i64().unwrap())
    .sum();
    assert_eq!(
        total,
        scalar(
            &pool,
            "SELECT count(*) FROM kawave_control.businesses WHERE NOT internal"
        )
        .await
    );
    let direct_now = scalar(
        &pool,
        "SELECT count(DISTINCT s.identity_id) FROM kawave_control.sessions s
         JOIN kawave_control.businesses b USING (business_id)
         WHERE NOT b.internal AND s.revoked_at IS NULL AND s.expires_at > now()
           AND s.last_seen_at > now() - interval '15 minutes'",
    )
    .await;
    assert!(direct_now >= 1);
    assert_eq!(body["people"]["signed_in_now"], direct_now);
    assert_eq!(body["signups"]["this_week"], 4, "{body}");
    assert_eq!(body["trend"].as_array().unwrap().len(), 30);
    assert_eq!(
        get(&router, "/api/console/overview?days=90", Some(&cookies))
            .await
            .body["trend"]
            .as_array()
            .unwrap()
            .len(),
        90
    );
    let reply = get(&router, "/api/console/overview?days=7", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);

    // The sign-in watch names the blocked person and the signed-in shops.
    let reply = get(&router, "/api/console/sign-ins", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let locked = reply.body["locked"].as_array().unwrap();
    assert_eq!(locked.len(), 1, "{}", reply.body);
    assert_eq!(locked[0]["email"], "st.admin@example.com");
    assert_eq!(locked[0]["shops"], serde_json::json!(["Stalled Shop"]));
    assert!(locked[0]["sign_in_blocked_until"].is_string());
    assert!(
        reply.body["signed_in"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["business_id"] == open.as_str() && row["people"] == 1)
    );

    // Signing a whole shop out needs a code, ends the sessions and tells
    // the owner. The sign-in code ages out first.
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '11 minutes'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let sign_out = format!("/api/console/shops/{open}/sign-out");
    let reply = post(
        &router,
        &sign_out,
        act("Lost tablet", "shop-out-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "step_up_required", "{}", reply.body);
    step_up(&router, &pool, &cookies, &secret).await;
    let reply = post(
        &router,
        &sign_out,
        act("Lost tablet", "shop-out-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["sessions_ended"], 1);
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner)).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(outbox_count(&pool, "shop_signed_out").await, 1);
    let again = post(
        &router,
        &sign_out,
        act("Lost tablet", "shop-out-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(again.body, reply.body, "replayed by its key");
    assert_eq!(audit_count(&pool, "shop.sign_out").await, 1);

    // The Activity log filters, pages and exports.
    let reply = get(&router, "/api/console/activity?kind=shops", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let entries = reply.body["entries"].as_array().unwrap();
    assert!(!entries.is_empty());
    assert!(
        entries
            .iter()
            .all(|row| row["action"].as_str().unwrap().starts_with("shop."))
    );
    let entry = &entries[0];
    assert_eq!(entry["action"], "shop.sign_out");
    assert_eq!(entry["shop_name"], "Open Shop");
    assert_eq!(entry["target_name"], "Open Shop");
    assert_eq!(entry["actor_name"], "Ops Person");
    assert_eq!(entry["reason"], "Lost tablet");
    let reply = get(
        &router,
        &format!("/api/console/activity?shop={open}"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body["entries"].as_array().unwrap().len(),
        1,
        "{}",
        reply.body
    );
    let first = get(&router, "/api/console/activity?limit=1", Some(&cookies)).await;
    let cursor = first.body["next_cursor"].as_str().expect("more pages");
    let second = get(
        &router,
        &format!(
            "/api/console/activity?limit=1&cursor={}",
            urlencoding_cursor(cursor)
        ),
        Some(&cookies),
    )
    .await;
    assert_eq!(second.status, StatusCode::OK, "{}", second.body);
    assert_ne!(
        first.body["entries"][0]["audit_id"],
        second.body["entries"][0]["audit_id"]
    );
    let all = get(&router, "/api/console/activity?limit=200", Some(&cookies)).await;
    assert_eq!(
        all.body["entries"].as_array().unwrap().len() as i64,
        scalar(&pool, "SELECT count(*) FROM kawave_control.console_audit").await
    );
    assert!(all.body["next_cursor"].is_null());
    for bad in [
        "/api/console/activity?kind=everything",
        "/api/console/activity?from=2026-10-24&to=2026-10-01",
        "/api/console/activity?cursor=junk",
        "/api/console/activity?surprise=1",
    ] {
        let reply = get(&router, bad, Some(&cookies)).await;
        assert_eq!(
            reply.status,
            StatusCode::BAD_REQUEST,
            "{bad}: {}",
            reply.body
        );
    }
    let response = send(
        router.clone(),
        json_request(
            Method::GET,
            "/api/console/activity/export?kind=shops",
            serde_json::Value::Null,
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(
        response.headers()[header::CONTENT_DISPOSITION]
            .to_str()
            .unwrap()
            .starts_with("attachment")
    );
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let csv = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(csv.starts_with("Time (UTC),Who,Action"), "{csv}");
    assert!(
        csv.contains("shop.sign_out") && csv.contains("Lost tablet"),
        "{csv}"
    );
    let reply = get(&router, "/api/console/operators", Some(&cookies)).await;
    assert_eq!(reply.body["operators"][0]["email"], OPERATOR_EMAIL);

    // Email choices: on by default but the summary; only known fields.
    let reply = get(&router, "/api/console/auth/me", Some(&cookies)).await;
    assert_eq!(
        reply.body["operator"]["notifications"],
        serde_json::json!({
            "new_shop": true, "long_wait": true, "failed_email": true, "daily_summary": false,
        })
    );
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/account/notifications",
        serde_json::json!({"new_shop": false}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["new_shop"], false);
    assert_eq!(audit_count(&pool, "profile.notifications").await, 1);
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/account/notifications",
        serde_json::json!({"everything": true}),
        Some(&cookies),
    )
    .await;
    assert!(reply.status.is_client_error(), "{}", reply.body);

    // Notices: each one once; the approver's own address is not sent the
    // new-shop email a second time.
    let mail = check.lifecycle.resolve_console_mail().expect("mail");
    mail::send_console_notices(&pool, &mail, None)
        .await
        .unwrap();
    assert_eq!(notice_count(&pool, "new_shop").await, 0, "turned off");
    assert_eq!(notice_count(&pool, "long_wait").await, 1);
    let reply = call(
        &router,
        Method::PATCH,
        "/api/console/account/notifications",
        serde_json::json!({"new_shop": true}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    mail::send_console_notices(&pool, &mail, Some("OPS@example.com"))
        .await
        .unwrap();
    assert_eq!(notice_count(&pool, "new_shop").await, 0, "approver skipped");
    mail::send_console_notices(&pool, &mail, None)
        .await
        .unwrap();
    mail::send_console_notices(&pool, &mail, None)
        .await
        .unwrap();
    assert_eq!(notice_count(&pool, "new_shop").await, 1);
    assert_eq!(notice_count(&pool, "long_wait").await, 1);
    assert_eq!(
        outbox_count(&pool, "console_notice").await,
        scalar(&pool, "SELECT count(*) FROM kawave_control.console_notices").await
    );

    // Daily totals: yesterday once, never rewritten.
    let first = crate::auth::console::overview::collect_daily_totals(&pool)
        .await
        .unwrap();
    assert_eq!(first, 3);
    assert_eq!(
        crate::auth::console::overview::collect_daily_totals(&pool)
            .await
            .unwrap(),
        0
    );
}

/// The cursor holds `+`, `:` and `|`; send it as a browser would.
fn urlencoding_cursor(cursor: &str) -> String {
    cursor
        .replace('%', "%25")
        .replace('+', "%2B")
        .replace(':', "%3A")
        .replace('|', "%7C")
}

async fn failed_email(pool: &sqlx::PgPool, id: &str, recipient: &str, business: Option<&str>) {
    sqlx::query(
        "INSERT INTO kawave_control.email_outbox
             (id, recipient, dedupe_key, purpose, expires_at, status, attempts, last_error,
              business_id)
         VALUES ($1, $2, $1, 'console_setup', now(), 'dead', 5, 'rejected', $3)",
    )
    .bind(id)
    .bind(recipient)
    .bind(business)
    .execute(pool)
    .await
    .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn email_and_system_pages_report_delivery_and_the_running_build() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let (shop, _) = shop_with_admin(&state, "Mail Shop", "m.admin@example.com").await;
    let quiet = app(state.clone());
    let _spool = with_mail(&mut state);
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;

    // Mail off: the page says so and a test email is refused.
    let reply = get(&quiet, "/api/console/email", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["mail"], "off");
    let reply = post(
        &quiet,
        "/api/console/email/test",
        serde_json::json!({ "idempotency_key": "mail-test-0001" }),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "mail_off", "{}", reply.body);

    // Failed emails name the shop they were about, or the person's shop.
    failed_email(&pool, "fail-shop", "x@example.com", Some(&shop)).await;
    failed_email(&pool, "fail-person", "m.admin@example.com", None).await;
    failed_email(&pool, "fail-nobody", "nobody@example.com", None).await;
    for n in 0..3 {
        sqlx::query(
            "INSERT INTO kawave_control.email_outbox
                 (id, recipient, dedupe_key, purpose, expires_at, status, business_id)
             VALUES ($1, 'm.admin@example.com', $1, 'staff_overdue', now() + interval '1 day',
                     'pending', $2)",
        )
        .bind(format!("staff-{n}"))
        .bind(&shop)
        .execute(&pool)
        .await
        .unwrap();
    }
    let reply = get(&router, "/api/console/email", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let body = &reply.body;
    assert_eq!(body["mail"], "local");
    assert_eq!(body["quota"]["limit"], 100);
    assert_eq!(body["staff"], serde_json::json!({ "used": 3, "limit": 40 }));
    assert_eq!(body["shop_share"], 10);
    assert_eq!(
        body["pending"],
        scalar(
            &pool,
            "SELECT count(*) FROM kawave_control.email_outbox
             WHERE status IN ('pending', 'leased')"
        )
        .await
    );
    assert_eq!(
        body["staff_shops"],
        serde_json::json!([{ "business_id": shop, "shop_name": "Mail Shop", "used": 3 }])
    );
    let failed = body["failed"].as_array().unwrap();
    assert_eq!(failed.len(), 3, "{body}");
    let shop_of = |id: &str| {
        failed
            .iter()
            .find(|row| row["id"] == id)
            .map(|row| row["business_id"].clone())
            .unwrap()
    };
    assert_eq!(shop_of("fail-shop"), shop.as_str());
    assert_eq!(shop_of("fail-person"), shop.as_str());
    assert!(shop_of("fail-nobody").is_null());
    let setup = body["by_purpose"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["purpose"] == "console_setup")
        .unwrap();
    assert_eq!(setup["failed"], 3);
    assert!(!body.to_string().contains("envelope"));

    // A test email goes to the operator, once per key, and is recorded.
    let test = serde_json::json!({ "idempotency_key": "mail-test-0002" });
    let reply = post(
        &router,
        "/api/console/email/test",
        test.clone(),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body["sent_to"], OPERATOR_EMAIL);
    let again = post(&router, "/api/console/email/test", test, Some(&cookies)).await;
    assert_eq!(again.body, reply.body, "replayed by its key");
    assert_eq!(outbox_count(&pool, "console_test").await, 1);
    assert_eq!(audit_count(&pool, "email.test").await, 1);
    let reply = get(
        &router,
        "/api/console/activity?kind=console",
        Some(&cookies),
    )
    .await;
    assert!(
        reply.body["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["action"] == "email.test")
    );

    // System: this build's data versions, services and credentials.
    let reply = get(&router, "/api/console/system", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let body = &reply.body;
    assert!(
        body["release"]["commit"].is_null(),
        "a test build has no release"
    );
    assert_eq!(
        body["data"]["control_applied"],
        body["data"]["control_latest"]
    );
    assert!(body["data"]["shop_latest"].as_i64().unwrap() > 0);
    assert!(body["database_bytes"].as_i64().unwrap() > 0);
    assert_eq!(
        body["jobs"]["email_pending"],
        scalar(
            &pool,
            "SELECT count(*) FROM kawave_control.email_outbox
             WHERE status IN ('pending', 'leased')"
        )
        .await
    );
    assert_eq!(body["services"]["mail"], "local");
    assert_eq!(body["services"]["registration_open"], false);
    assert!(body["backup"]["state"].is_string());
    assert_eq!(body["credentials"][0]["key"], "deploy_token");
    let reply = get(&router, "/api/console/overview?days=30", Some(&cookies)).await;
    assert_eq!(reply.body["system"]["backup"], body["backup"]["state"]);
    assert!(reply.body["system"]["credentials_due"].is_number());
}

async fn settings_version(router: &axum::Router, cookies: &SessionCookies) -> i64 {
    let reply = get(router, "/api/console/settings", Some(cookies)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.body["settings"]["version"].as_i64().unwrap()
}

fn settings_body(version: i64, key: &str, changes: serde_json::Value) -> serde_json::Value {
    let mut body = serde_json::json!({
        "signup_open": true,
        "google_signup_open": true,
        "approval_required": true,
        "allowed_countries": null,
        "blocked_email_domains": [],
        "maintenance_starts_at": null,
        "maintenance_ends_at": null,
        "expected_version": version,
        "reason": "Sign-up rules for the launch",
        "idempotency_key": key,
    });
    for (field, value) in changes.as_object().unwrap() {
        body[field] = value.clone();
    }
    body
}

fn setup_command(key: &str) -> crate::domain::business_setup::ConfigurationCommand {
    serde_json::from_value(serde_json::json!({
        "expected_version": 1,
        "idempotency_key": key,
        "settings": {"shop_name": "Setup Shop", "business_profile": "general_retail"},
    }))
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn signup_settings_announcements_roles_and_the_team_follow_the_contract() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let (shop, admin) = shop_with_admin(&state, "Notice Shop", "n.admin@example.com").await;
    let (other, other_admin) = shop_with_admin(&state, "Other Shop", "o.admin@example.com").await;
    let new_shop = business(&state, "Setup Shop").await;
    let new_owner = fixture(
        &state,
        &new_shop,
        "s.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let router = app(state.clone());
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;

    // The defaults change nothing; a change needs a recent code.
    let reply = get(&router, "/api/console/settings", Some(&cookies)).await;
    assert_eq!(reply.body["settings"]["approval_required"], true);
    assert!(reply.body["settings"]["allowed_countries"].is_null());
    assert_eq!(reply.body["server"]["registration_enabled"], false);
    assert_eq!(
        reply.body["signup_open"], false,
        "the server keeps it closed"
    );
    let version = settings_version(&router, &cookies).await;
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now() - interval '11 minutes'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let blocked = serde_json::json!({"blocked_email_domains": ["@Blocked.Test", "blocked.test"]});
    let reply = call(
        &router,
        Method::PUT,
        "/api/console/settings",
        settings_body(version, "settings-0001", blocked.clone()),
        Some(&cookies),
    )
    .await;
    assert_eq!(error_code(&reply), "step_up_required");
    step_up(&router, &pool, &cookies, &secret).await;

    // Unknown countries, a past window and an old version are refused.
    for changes in [
        serde_json::json!({"allowed_countries": ["ZZ"]}),
        serde_json::json!({"allowed_countries": []}),
        serde_json::json!({
            "maintenance_starts_at": "2020-01-01T00:00:00Z",
            "maintenance_ends_at": "2020-01-01T01:00:00Z",
        }),
    ] {
        let reply = call(
            &router,
            Method::PUT,
            "/api/console/settings",
            settings_body(version, "settings-bad", changes),
            Some(&cookies),
        )
        .await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    }
    let reply = call(
        &router,
        Method::PUT,
        "/api/console/settings",
        settings_body(version + 1, "settings-old", serde_json::json!({})),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);

    // Saved once, tidied, audited and replayed by its key.
    for _ in 0..2 {
        let reply = call(
            &router,
            Method::PUT,
            "/api/console/settings",
            settings_body(version, "settings-0001", blocked.clone()),
            Some(&cookies),
        )
        .await;
        assert_eq!(reply.body["version"], version + 1, "{}", reply.body);
    }
    assert_eq!(audit_count(&pool, "settings.update").await, 1);
    let reply = get(&router, "/api/console/settings", Some(&cookies)).await;
    assert_eq!(
        reply.body["settings"]["blocked_email_domains"],
        serde_json::json!(["blocked.test"])
    );

    // A blocked domain (or one under it) cannot sign up.
    for email in ["new@blocked.test", "new@shop.blocked.test"] {
        let reply = post(
            &router,
            "/api/auth/signup",
            serde_json::json!({"email": email, "password": OPERATOR_PASSWORD}),
            None,
        )
        .await;
        assert_eq!(error_code(&reply), "email_domain_blocked", "{}", reply.body);
    }

    // Setup in a country that is not open is refused; with approval off a
    // waiting shop is let in on finishing setup.
    sqlx::query(
        "UPDATE kawave_control.businesses SET access_status = 'pending' WHERE business_id = $1",
    )
    .bind(&new_shop)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE kawave_control.console_settings SET allowed_countries = '{AE}'")
        .execute(&pool)
        .await
        .unwrap();
    state.console_settings.clear();
    let refused =
        crate::domain::business_setup::save(&new_owner.actor, setup_command("setup-closed"), true)
            .await
            .unwrap_err();
    assert_eq!(refused.code, "country_not_open");
    sqlx::query(
        "UPDATE kawave_control.console_settings
         SET allowed_countries = NULL, approval_required = FALSE",
    )
    .execute(&pool)
    .await
    .unwrap();
    crate::domain::business_setup::save(&new_owner.actor, setup_command("setup-open"), true)
        .await
        .unwrap();
    let (status, via): (String, Option<String>) = sqlx::query_as(
        "SELECT access_status, access_approved_via FROM kawave_control.businesses
         WHERE business_id = $1",
    )
    .bind(&new_shop)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        (status.as_str(), via.as_deref()),
        ("approved", Some("automatic"))
    );
    sqlx::query("UPDATE kawave_control.console_settings SET approval_required = TRUE")
        .execute(&pool)
        .await
        .unwrap();

    // An announcement for one shop reaches only that shop; people hide it
    // for themselves, and ending it keeps the row.
    let notice = |audience: &str, key: &str, extra: serde_json::Value| {
        let mut body = serde_json::json!({
            "kind": "news",
            "audience": audience,
            "title_en": "New reports",
            "body_en": "Daily totals are on the Reports page.",
            "title_ar": "تقارير جديدة",
            "dismissible": true,
            "reason": "Tell shops about reports",
            "idempotency_key": key,
        });
        for (field, value) in extra.as_object().unwrap() {
            body[field] = value.clone();
        }
        body
    };
    let reply = post(
        &router,
        "/api/console/announcements",
        notice(
            "shops",
            "notice-0001",
            serde_json::json!({"business_ids": [shop]}),
        ),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let notice_id = reply.body["announcement_id"].as_str().unwrap().to_string();
    // A retry with the same key gets the same notice, not a second one.
    let again = post(
        &router,
        "/api/console/announcements",
        notice(
            "shops",
            "notice-0001",
            serde_json::json!({"business_ids": [shop]}),
        ),
        Some(&cookies),
    )
    .await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.body, reply.body, "replayed by its key");
    let reply = post(
        &router,
        "/api/console/announcements",
        notice(
            "shops",
            "notice-bad",
            serde_json::json!({"business_ids": ["no-such-shop"]}),
        ),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let reply = get(&router, "/api/announcements", Some(&admin)).await;
    assert_eq!(
        reply.body["notices"][0]["announcement_id"],
        notice_id.as_str()
    );
    assert_eq!(reply.body["notices"][0]["title_ar"], "تقارير جديدة");
    assert!(reply.body["maintenance"].is_null());
    let reply = get(&router, "/api/announcements", Some(&other_admin)).await;
    assert_eq!(reply.body["notices"], serde_json::json!([]));
    let reply = post(
        &router,
        &format!("/api/announcements/{notice_id}/dismiss"),
        serde_json::json!({}),
        Some(&admin),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NO_CONTENT, "{}", reply.body);
    let reply = get(&router, "/api/announcements", Some(&admin)).await;
    assert_eq!(reply.body["notices"], serde_json::json!([]));

    // A notice for the country that stays until it ends.
    let reply = post(
        &router,
        "/api/console/announcements",
        notice(
            "country",
            "notice-0002",
            serde_json::json!({"country_code": "qa", "dismissible": false}),
        ),
        Some(&cookies),
    )
    .await;
    let country_id = reply.body["announcement_id"].as_str().unwrap().to_string();
    let reply = get(&router, "/api/announcements", Some(&other_admin)).await;
    assert_eq!(
        reply.body["notices"][0]["announcement_id"],
        country_id.as_str()
    );
    let reply = post(
        &router,
        &format!("/api/announcements/{country_id}/dismiss"),
        serde_json::json!({}),
        Some(&other_admin),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let end = format!("/api/console/announcements/{country_id}/end");
    let reply = post(
        &router,
        &end,
        act("Reports are known now", "end-0001"),
        Some(&cookies),
    )
    .await;
    assert!(reply.body["ended_at"].is_string(), "{}", reply.body);
    let reply = post(
        &router,
        &end,
        act("Reports are known now", "end-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    let reply = get(&router, "/api/announcements", Some(&other_admin)).await;
    assert_eq!(reply.body["notices"], serde_json::json!([]));
    let reply = get(&router, "/api/console/announcements", Some(&cookies)).await;
    let listed = reply.body["announcements"].as_array().unwrap();
    assert_eq!(listed.len(), 2, "ended notices stay listed");
    assert_eq!(listed[1]["dismissed"], 1);

    // During maintenance staff can read but not change anything.
    let version = settings_version(&router, &cookies).await;
    let starts = chrono::Utc::now() - chrono::Duration::minutes(1);
    let ends = chrono::Utc::now() + chrono::Duration::hours(1);
    sqlx::query(
        "UPDATE kawave_control.console_settings
         SET maintenance_starts_at = $1, maintenance_ends_at = $2",
    )
    .bind(starts)
    .bind(ends)
    .execute(&pool)
    .await
    .unwrap();
    state.console_settings.clear();
    let reply = post(&router, "/api/parties", serde_json::json!({}), Some(&admin)).await;
    assert_eq!(error_code(&reply), "maintenance", "{}", reply.body);
    let reply = get(&router, "/api/parties", Some(&admin)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = get(&router, "/api/announcements", Some(&admin)).await;
    assert_eq!(reply.body["maintenance"]["active"], true);
    // A new shop waits too; writing to support does not.
    let reply = post(
        &router,
        "/api/auth/businesses",
        serde_json::json!({"shop_name": "Second shop"}),
        Some(&admin),
    )
    .await;
    assert_eq!(error_code(&reply), "maintenance", "{}", reply.body);
    let reply = post(
        &router,
        "/api/support/requests",
        serde_json::json!({"topic": "question", "message": "Is the update\tnearly done?"}),
        Some(&admin),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let reply = call(
        &router,
        Method::PUT,
        "/api/console/settings",
        settings_body(version, "settings-0002", serde_json::json!({})),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = post(&router, "/api/parties", serde_json::json!({}), Some(&admin)).await;
    assert_ne!(
        error_code(&reply),
        "maintenance",
        "the cache is cleared on save"
    );

    // The team: invite, roles and accounts off and on; never yourself.
    let me = operator_id(&pool, OPERATOR_EMAIL).await;
    let reply = post(
        &router,
        "/api/console/team",
        serde_json::json!({
            "email": "Helper@Example.com",
            "display_name": "Helper",
            "role": "support",
            "reason": "Help with shop questions",
            "idempotency_key": "team-0001",
        }),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let (role, status, due, created_by): (String, String, bool, String) = sqlx::query_as(
        "SELECT role, status, setup_mail_due_at IS NOT NULL, created_by
         FROM kawave_control.console_operators WHERE email_normalized = 'helper@example.com'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        (role.as_str(), status.as_str(), due, created_by.as_str()),
        ("support", "pending", true, me.as_str())
    );
    let again = post(
        &router,
        "/api/console/team",
        serde_json::json!({
            "email": "Helper@Example.com",
            "display_name": "Helper",
            "role": "support",
            "reason": "Help with shop questions",
            "idempotency_key": "team-0001",
        }),
        Some(&cookies),
    )
    .await;
    assert_eq!(again.status, StatusCode::OK, "{}", again.body);
    assert_eq!(again.body, reply.body, "replayed by its key");
    let log = get(&router, "/api/console/activity?limit=1", Some(&cookies)).await;
    assert_eq!(
        log.body["entries"][0]["action"], "team.invite",
        "{}",
        log.body
    );
    assert_eq!(
        log.body["entries"][0]["target_name"], "Helper",
        "{}",
        log.body
    );
    let reply = post(
        &router,
        &format!("/api/console/team/{me}/role"),
        serde_json::json!({"role": "viewer", "reason": "Step back", "idempotency_key": "team-0002"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let reply = post(
        &router,
        &format!("/api/console/team/{me}/disable"),
        act("Leaving", "team-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);

    // Support may write notes but not change settings or post notices; a
    // Viewer changes nothing. The live role counts, not the session's.
    let (helper_secret, _) = ready_operator(&router, &pool, "support@example.com").await;
    let helper = operator_id(&pool, "support@example.com").await;
    let reply = post(
        &router,
        &format!("/api/console/team/{helper}/role"),
        serde_json::json!({"role": "support", "reason": "Shop help", "idempotency_key": "team-0004"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["role"], "support", "{}", reply.body);
    let helper_cookies = sign_in(&router, &pool, "support@example.com", &helper_secret).await;
    let note = serde_json::json!({"body": "Called the owner", "idempotency_key": "note-0001"});
    let reply = post(
        &router,
        &format!("/api/console/shops/{other}/notes"),
        note.clone(),
        Some(&helper_cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let reply = post(
        &router,
        "/api/console/announcements",
        notice("all", "notice-0003", serde_json::json!({})),
        Some(&helper_cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);
    let reply = post(
        &router,
        &format!("/api/console/team/{helper}/role"),
        serde_json::json!({"role": "viewer", "reason": "Read only", "idempotency_key": "team-0005"}),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["role"], "viewer", "{}", reply.body);
    let reply = post(
        &router,
        &format!("/api/console/shops/{other}/notes"),
        serde_json::json!({"body": "Another note", "idempotency_key": "note-0002"}),
        Some(&helper_cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.body);

    // Turning an account off ends its sessions; on again it is active.
    let reply = post(
        &router,
        &format!("/api/console/team/{helper}/disable"),
        act("Left the company", "team-0006"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["status"], "disabled", "{}", reply.body);
    let reply = get(&router, "/api/console/summary", Some(&helper_cookies)).await;
    assert!(is_not_found(&reply));
    let reply = post(
        &router,
        &format!("/api/console/team/{helper}/enable"),
        act("Came back", "team-0007"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["status"], "active", "{}", reply.body);
    let reply = get(&router, "/api/console/team", Some(&cookies)).await;
    assert_eq!(reply.body["members"].as_array().unwrap().len(), 3);
    for action in ["team.invite", "team.role", "team.disable", "team.enable"] {
        assert!(audit_count(&pool, action).await >= 1, "{action}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn support_requests_shop_export_and_closing_a_shop_follow_the_contract() {
    use http_body_util::BodyExt;

    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, pool) = console_state(&db).await;
    let _spool = with_mail(&mut state);
    let (shop, owner) = shop_with_admin(&state, "Help Shop", "h.admin@example.com").await;
    let cashier = fixture(
        &state,
        &shop,
        "h.cashier@example.com",
        CanonicalRole::Cashier,
    )
    .await
    .cookies;
    let router = app(state);
    let (secret, _) = ready_operator(&router, &pool, OPERATOR_EMAIL).await;
    let cookies = sign_in(&router, &pool, OPERATOR_EMAIL, &secret).await;
    let base = format!("/api/console/shops/{shop}");

    // A person writes to support; a bad topic or an empty message is refused.
    let message = |topic: &str, text: &str| serde_json::json!({"topic": topic, "message": text, "page": "/settings/support"});
    let reply = post(
        &router,
        "/api/support/requests",
        message("problem", "The printer stopped."),
        Some(&owner),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    let first = reply.body["request_id"].as_str().unwrap().to_string();
    for bad in [message("billing", "Hi"), message("idea", "   ")] {
        let reply = post(&router, "/api/support/requests", bad, Some(&owner)).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    }
    for n in 2..=5 {
        let reply = post(
            &router,
            "/api/support/requests",
            message("question", &format!("Question {n}")),
            Some(&owner),
        )
        .await;
        assert_eq!(reply.status, StatusCode::CREATED, "{}", reply.body);
    }
    let reply = post(
        &router,
        "/api/support/requests",
        message("question", "One more"),
        Some(&owner),
    )
    .await;
    assert_eq!(
        reply.status,
        StatusCode::TOO_MANY_REQUESTS,
        "{}",
        reply.body
    );
    assert_eq!(error_code(&reply), "rate_limited");
    let reply = get(&router, "/api/support/requests", Some(&owner)).await;
    assert_eq!(reply.body.as_array().unwrap().len(), 5, "{}", reply.body);
    let reply = get(&router, "/api/support/requests", Some(&cashier)).await;
    assert_eq!(reply.body, serde_json::json!([]));

    // The inbox lists them with the shop and sender; marking done once.
    let reply = get(&router, "/api/console/support", Some(&cookies)).await;
    let requests = reply.body["requests"].as_array().unwrap();
    assert_eq!(requests.len(), 5, "{}", reply.body);
    assert_eq!(requests[0]["shop_name"], "Help Shop");
    assert_eq!(requests[0]["sender_email"], "h.admin@example.com");
    let reply = get(&router, "/api/console/overview", Some(&cookies)).await;
    assert_eq!(reply.body["attention"]["support_open"], 5, "{}", reply.body);
    let done = |key: &str| serde_json::json!({"idempotency_key": key});
    let reply = post(
        &router,
        &format!("/api/console/support/{first}/done"),
        done("support-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"done": true}),
        "{}",
        reply.body
    );
    let reply = post(
        &router,
        &format!("/api/console/support/{first}/done"),
        done("support-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body, serde_json::json!({"done": false}));
    assert_eq!(audit_count(&pool, "support.done").await, 2);
    let reply = post(
        &router,
        &format!("/api/console/support/{}/done", uuid::Uuid::new_v4()),
        done("support-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND, "{}", reply.body);
    for (show, count) in [("open", 4), ("done", 1), ("all", 5)] {
        let reply = get(
            &router,
            &format!("/api/console/support?show={show}"),
            Some(&cookies),
        )
        .await;
        assert_eq!(reply.body["requests"].as_array().unwrap().len(), count);
    }
    let reply = get(&router, "/api/console/support?show=x", Some(&cookies)).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    let reply = get(&router, "/api/support/requests", Some(&owner)).await;
    let mine = reply.body.as_array().unwrap();
    assert!(
        mine.iter()
            .any(|r| r["request_id"] == first && !r["done_at"].is_null())
    );

    // Support operators may mark requests done.
    sqlx::query("UPDATE kawave_control.console_operators SET role = 'support'")
        .execute(&pool)
        .await
        .unwrap();
    let open = get(&router, "/api/console/support", Some(&cookies))
        .await
        .body["requests"][0]["request_id"]
        .as_str()
        .unwrap()
        .to_string();
    let reply = post(
        &router,
        &format!("/api/console/support/{open}/done"),
        done("support-0004"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"done": true}),
        "{}",
        reply.body
    );
    sqlx::query("UPDATE kawave_control.console_operators SET role = 'super_admin'")
        .execute(&pool)
        .await
        .unwrap();

    // The owner downloads the records; a cashier cannot; one per 10 minutes.
    let export = |who: &SessionCookies| {
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/shop-data/export",
                serde_json::Value::Null,
                Some(who),
                true,
            ),
        )
    };
    let reply = export(&cashier).await;
    assert_eq!(reply.status(), StatusCode::FORBIDDEN);
    let reply = export(&owner).await;
    assert_eq!(reply.status(), StatusCode::OK);
    assert_eq!(reply.headers()[header::CONTENT_TYPE], "application/zip");
    assert!(
        reply.headers()[header::CONTENT_DISPOSITION]
            .to_str()
            .unwrap()
            .starts_with("attachment; filename=\"kawave-records-")
    );
    let bytes = reply.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&bytes[..2], b"PK");
    let entries = crate::domain::shop_export::unzip_for_tests(&bytes);
    let names: Vec<&str> = entries.iter().map(|(name, _)| name.as_str()).collect();
    assert!(names.contains(&"README.txt"), "{names:?}");
    assert!(names.contains(&"shop_settings.csv"), "{names:?}");
    assert!(!names.contains(&"sessions.csv"), "{names:?}");
    for (name, data) in &entries {
        let text = String::from_utf8_lossy(data);
        assert!(!text.contains("password_hash"), "{name}");
        assert!(!text.contains("$argon2"), "{name}");
    }
    let settings = entries
        .iter()
        .find(|(name, _)| name == "shop_settings.csv")
        .unwrap();
    assert!(String::from_utf8_lossy(&settings.1).contains("Help Shop"));
    let reply = export(&owner).await;
    assert_eq!(reply.status(), StatusCode::TOO_MANY_REQUESTS);
    let reply = get(&router, &base, Some(&cookies)).await;
    assert!(
        !reply.body["shop"]["last_export_at"].is_null(),
        "{}",
        reply.body
    );

    // Offering a download emails the owners.
    let reply = post(
        &router,
        &format!("{base}/offer-export"),
        act("Asked for their records", "offer-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"sent": true, "owners": 1}),
        "{}",
        reply.body
    );
    assert_eq!(outbox_count(&pool, "shop_export_offered").await, 1);

    // Only a suspended shop closes: an active shop is refused, even with
    // its exact name, and keeps its sessions.
    let close = |name: &str, key: &str| serde_json::json!({"confirm_name": name, "reason": "Owner asked", "idempotency_key": key});
    let reply = post(
        &router,
        &format!("{base}/close"),
        close("Help Shop", "close-active"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    assert_eq!(error_code(&reply), "shop_not_suspended", "{}", reply.body);
    assert!(!shop_state(&pool, &shop).await.3);
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner)).await.status,
        StatusCode::OK
    );
    let reply = post(
        &router,
        &format!("{base}/suspend"),
        act("Closing", "suspend-close"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.body["suspended"], true, "{}", reply.body);
    assert!(reply.body["sessions_ended"].as_u64().unwrap() >= 2);
    assert_eq!(
        get(&router, "/api/auth/me", Some(&owner)).await.status,
        StatusCode::UNAUTHORIZED
    );

    // Closing needs the shop's exact name and emails owners.
    let reply = post(
        &router,
        &format!("{base}/close"),
        close("Help", "close-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let reply = post(
        &router,
        &format!("{base}/close"),
        close(" Help Shop ", "close-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"closed": true, "sessions_ended": 0}),
        "{}",
        reply.body
    );
    assert!(shop_state(&pool, &shop).await.3);
    assert_eq!(outbox_count(&pool, "shop_closed").await, 1);
    let reply = post(
        &router,
        &format!("{base}/close"),
        close("Help Shop", "close-0003"),
        Some(&cookies),
    )
    .await;
    assert_eq!(
        reply.body,
        serde_json::json!({"closed": false, "sessions_ended": 0})
    );
    assert_eq!(outbox_count(&pool, "shop_closed").await, 1);
    let reply = post(
        &router,
        &format!("{base}/reactivate"),
        act("Open", "reactivate-0001"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    let reply = post(
        &router,
        &format!("{base}/offer-export"),
        act("Again", "offer-0002"),
        Some(&cookies),
    )
    .await;
    assert_eq!(reply.status, StatusCode::CONFLICT, "{}", reply.body);
    let login = serde_json::json!({
        "username": "h.admin@example.com",
        "password": crate::live_tests_business_access::PASSWORD,
    });
    let reply = post(&router, "/api/auth/login", login, None).await;
    assert_eq!(error_code(&reply), "shop_suspended", "{}", reply.body);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_console -- --ignored --test-threads=1"]
async fn ended_sign_ins_are_deleted_after_the_retention_but_the_newest_stays() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, pool) = console_state(&db).await;
    let (shop, _admin) = shop_with_admin(&state, "Retention Shop", "r.admin@example.com").await;
    let (identity, live_session): (String, String) = sqlx::query_as(
        "SELECT identity_id, session_id FROM kawave_control.sessions WHERE business_id = $1",
    )
    .bind(&shop)
    .fetch_one(&pool)
    .await
    .unwrap();
    // Shop sessions: two more that ended long ago.
    for (id, ended_days_ago) in [("old-a", 90), ("old-b", 40)] {
        sqlx::query(
            "INSERT INTO kawave_control.sessions
               (session_id, token_hash, csrf_token, identity_id, business_id, actor_user_id,
                credential_version, membership_version, created_at, expires_at, last_seen_at)
             SELECT $1, md5($1), 'csrf', s.identity_id, s.business_id, s.actor_user_id,
                    s.credential_version, s.membership_version,
                    now() - make_interval(days => $2 + 1), now() - make_interval(days => $2),
                    now() - make_interval(days => $2)
             FROM kawave_control.sessions s WHERE s.session_id = $3",
        )
        .bind(id)
        .bind(ended_days_ago)
        .bind(&live_session)
        .execute(&pool)
        .await
        .unwrap();
    }
    // The fixture's own sign-in ended 60 days ago too. Every row is past the
    // retention, yet the last-seen one (old-b) stays: it is the person's and
    // the shop's "last seen" on the Console.
    sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = now() - interval '60 days',
                last_seen_at = now() - interval '60 days'
         WHERE session_id = $1",
    )
    .bind(&live_session)
    .execute(&pool)
    .await
    .unwrap();

    // Console sessions: an old ended row per device, plus an older one on
    // the same device that has a newer sibling.
    operators::create(&pool, "r.ops@example.com", "Retention Ops")
        .await
        .expect("create");
    let operator = operator_id(&pool, "r.ops@example.com").await;
    for (id, device, ended_days_ago) in [
        ("c-old-phone", Some("Phone"), 80),
        ("c-newer-phone", Some("Phone"), 50),
        ("c-laptop", Some("Laptop"), 70),
        ("c-unnamed", None, 45),
    ] {
        sqlx::query(
            "INSERT INTO kawave_control.console_sessions
               (session_id, token_hash, csrf_token, operator_id, credential_version,
                created_at, expires_at, last_seen_at, device_name)
             VALUES ($1, encode(sha256($1::bytea), 'hex'), repeat('c', 32), $2, 1,
                     now() - make_interval(days => $3 + 1), now() - make_interval(days => $3),
                     now() - make_interval(days => $3), $4)",
        )
        .bind(id)
        .bind(&operator)
        .bind(ended_days_ago)
        .bind(device)
        .execute(&pool)
        .await
        .unwrap();
    }

    // Single-shop (legacy) sessions have no keeper.
    sqlx::query(
        "INSERT INTO users (id, username, password_hash, role)
         VALUES ('retention-owner', 'retention-owner', 'test', 'owner')",
    )
    .execute(&pool)
    .await
    .unwrap();
    for (id, ended_days_ago) in [("l-old", 31), ("l-recent", 29)] {
        sqlx::query(
            "INSERT INTO sessions (id, token_hash, csrf_token, user_id, created_at, expires_at)
             VALUES ($1, md5($1), 'csrf', 'retention-owner',
                     now() - make_interval(days => $2 + 1), now() - make_interval(days => $2))",
        )
        .bind(id)
        .bind(ended_days_ago)
        .execute(&pool)
        .await
        .unwrap();
    }

    let control_deleted = crate::auth::session::sweep_ended_control_sessions(&pool)
        .await
        .unwrap();
    let legacy_deleted = crate::auth::session::sweep_ended_legacy_sessions(&pool)
        .await
        .unwrap();
    assert_eq!(control_deleted, 3, "old-a, the fixture's and c-old-phone");
    assert_eq!(legacy_deleted, 1, "l-old");

    let shop_left: Vec<String> =
        sqlx::query_scalar("SELECT session_id FROM kawave_control.sessions WHERE identity_id = $1")
            .bind(&identity)
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(shop_left, ["old-b"]);
    let console_left: Vec<String> = sqlx::query_scalar(
        "SELECT session_id FROM kawave_control.console_sessions
         WHERE operator_id = $1 ORDER BY session_id",
    )
    .bind(&operator)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(console_left, ["c-laptop", "c-newer-phone", "c-unnamed"]);
    let legacy_left: Vec<String> =
        sqlx::query_scalar("SELECT id FROM sessions WHERE user_id = 'retention-owner'")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(legacy_left, ["l-recent"]);
}

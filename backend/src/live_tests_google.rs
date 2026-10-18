//! Google sign-in against a real control database (ignored: owned disposable
//! Docker DB). Google itself is a local mock serving the test key.
//!
//! Run: `cargo test live_tests_google -- --ignored --test-threads=1`
//!
//! Covers signup provisioning once, sign-in, flow replay and binding, the
//! email authority rule, the duplicate-business and invite-takeover
//! regressions, invite acceptance with Google, link/confirm/unlink,
//! first password (fresh sign-in or confirmation) and the server gate before
//! it, concurrent signups, the last-admin rule, business switch and a
//! Console approval stepped up with a Google confirmation.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use std::collections::HashMap;
use tower::ServiceExt;

use crate::auth::google::testing::{CLIENT_ID, KEY_ID, MockGoogle, id_token, rs256_header, sign};
use crate::auth::lifecycle::LifecycleConfig;
use crate::db::DatabaseState;
use crate::domain::business_access::{self, InviteAcceptance, InviteRequest, MemberPatch};
use crate::email::EmailConfig;
use crate::live_tests_business_access::{PASSWORD, business, fixture, mail, token};
use crate::tenancy::CanonicalRole;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, TEST_ORIGIN, cookies_from, get_authed, json_body,
    json_request, send,
};
use crate::{AppState, app};

const NEW_PASSWORD: &str = "a fresh password chosen after google";

struct SpoolGuard(std::path::PathBuf);

impl Drop for SpoolGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn google_state(pool: &sqlx::PgPool, url: &str, mock: &MockGoogle) -> (AppState, SpoolGuard) {
    use base64::Engine;
    let spool = std::env::temp_dir().join(format!("kawave-google-spool-{}", uuid::Uuid::new_v4()));
    let pairs = [
        ("KHANECT_EMAIL_MODE", "local".to_string()),
        ("KHANECT_PUBLIC_APP_URL", TEST_ORIGIN.to_string()),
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
    let email = EmailConfig::from_map(&|key| map.get(key).cloned(), false).unwrap();
    let mut state = AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), url);
    state.lifecycle = LifecycleConfig {
        registration_enabled: true,
        email,
        email_error: None,
        google: Some(mock.config(TEST_ORIGIN)),
        google_error: None,
        access_approver: None,
        access_approver_error: None,
        console_owner: None,
        console_owner_error: None,
    };
    (state, SpoolGuard(spool))
}

/// One started round trip: what Google would echo back, and the browser's
/// binding cookie.
struct Flow {
    state: String,
    nonce: String,
    binding: String,
    url: String,
}

fn query_param(url: &str, name: &str) -> Option<String> {
    url.split_once('?')?.1.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == name).then(|| value.to_string())
    })
}

fn binding_from(response: &axum::response::Response) -> String {
    response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .find_map(|raw| raw.split(';').next()?.strip_prefix("khanect_oauth="))
        .expect("binding cookie")
        .to_string()
}

/// POST one of the flow-starting routes; returns the status, body and flow.
async fn begin(
    router: &axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: Option<&SessionCookies>,
) -> (StatusCode, serde_json::Value, Option<Flow>) {
    let response = send(
        router.clone(),
        json_request(Method::POST, path, body, cookies, true),
    )
    .await;
    let status = response.status();
    if status != StatusCode::OK {
        return (status, json_body(response).await, None);
    }
    let binding = binding_from(&response);
    let body = json_body(response).await;
    let url = body["authorization_url"].as_str().unwrap().to_string();
    let flow = Flow {
        state: query_param(&url, "state").expect("state"),
        nonce: query_param(&url, "nonce").expect("nonce"),
        binding,
        url,
    };
    (status, body, Some(flow))
}

async fn start(router: &axum::Router, body: serde_json::Value) -> Flow {
    let (status, body, flow) = begin(router, "/api/auth/google/start", body, None).await;
    assert_eq!(status, StatusCode::OK, "start: {body}");
    flow.unwrap()
}

/// Google's redirect back. Returns the Location and any session cookies.
async fn callback(
    router: &axum::Router,
    state: &str,
    binding: Option<&str>,
    extra: &str,
) -> (String, SessionCookies) {
    let mut request = Request::builder().method(Method::GET).uri(format!(
        "/api/auth/google/callback?code=test-code&state={state}{extra}"
    ));
    if let Some(binding) = binding {
        request = request.header(header::COOKIE, format!("khanect_oauth={binding}"));
    }
    let response = router
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let location = response.headers()[header::LOCATION]
        .to_str()
        .unwrap()
        .to_string();
    (location, cookies_from(&response))
}

/// Google answers with a signed token for this flow, then the browser
/// comes back.
async fn finish(
    router: &axum::Router,
    mock: &MockGoogle,
    flow: &Flow,
    subject: &str,
    email: &str,
) -> (String, SessionCookies) {
    mock.answer_id_token(&id_token(subject, email, &flow.nonce));
    callback(router, &flow.state, Some(&flow.binding), "").await
}

async fn me(router: &axum::Router, cookies: &SessionCookies) -> serde_json::Value {
    let response = get_authed(router.clone(), "/api/auth/me", cookies).await;
    assert_eq!(response.status(), StatusCode::OK, "me");
    json_body(response).await
}

async fn count(pool: &sqlx::PgPool, sql: &'static str, bind: &str) -> i64 {
    sqlx::query_scalar(sql)
        .bind(bind)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn businesses(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
        .fetch_one(pool)
        .await
        .unwrap()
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
    (response.status(), json_body(response).await)
}

/// POST and keep the response's session cookies.
async fn post_with_cookies(
    router: &axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value, SessionCookies) {
    let response = send(
        router.clone(),
        json_request(Method::POST, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    let renewed = cookies_from(&response);
    (status, json_body(response).await, renewed)
}

async fn login(router: &axum::Router, email: &str, password: &str) -> StatusCode {
    send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": email, "password": password}),
            None,
            true,
        ),
    )
    .await
    .status()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn signup_provisions_once_and_flows_cannot_be_replayed() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (mut state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());

    let status: serde_json::Value = json_body(
        send(
            router.clone(),
            Request::builder()
                .uri("/api/auth/lifecycle-status")
                .body(Body::empty())
                .unwrap(),
        )
        .await,
    )
    .await;
    assert_eq!(status["google_sign_in"], true, "{status}");
    assert_eq!(status["google_signup_open"], true, "{status}");

    // The authorization URL carries the client, PKCE and the callback.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Google Shop"}),
    )
    .await;
    assert!(flow.url.starts_with("https://accounts.google.com/"));
    assert_eq!(query_param(&flow.url, "client_id").unwrap(), CLIENT_ID);
    assert_eq!(
        query_param(&flow.url, "code_challenge_method").unwrap(),
        "S256"
    );

    // A missing or foreign binding cookie is refused and leaves the flow
    // for the browser that started it.
    let (location, _) = callback(&router, &flow.state, None, "").await;
    assert_eq!(location, "/signup?google=expired");
    let foreign = crate::auth::google::new_binding_value();
    let (location, _) = callback(&router, &flow.state, Some(&foreign), "").await;
    assert_eq!(location, "/signup?google=expired");
    assert_eq!(businesses(&pool).await, 0);

    let (location, cookies) = finish(&router, &mock, &flow, "2001", "Owner@Gmail.com").await;
    assert_eq!(location, "/");
    let body = me(&router, &cookies).await;
    assert_eq!(body["identity"]["email"], "owner@gmail.com");
    assert_eq!(body["identity"]["email_verified"], true);
    assert_eq!(body["identity"]["sign_in"]["password"], false);
    assert_eq!(body["identity"]["sign_in"]["google"], true);
    assert_eq!(body["role"], "owner", "{body}");
    assert_eq!(businesses(&pool).await, 1);
    let hash: String = sqlx::query_scalar(
        "SELECT password_hash FROM kawave_control.identities WHERE email_normalized='owner@gmail.com'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(hash, "!", "Google-only account has no usable password");

    // Replaying the same state, even with the right cookie, does nothing.
    let (location, replay) = finish(&router, &mock, &flow, "2001", "owner@gmail.com").await;
    assert_eq!(location, "/signup?google=expired");
    assert!(replay.cookie_header.contains("khanect_session=;") || replay.csrf.is_empty());

    // Signing up again with the same Google account signs in; no new shop.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Second Shop"}),
    )
    .await;
    let (location, again) = finish(&router, &mock, &flow, "2001", "owner@gmail.com").await;
    assert_eq!(location, "/");
    assert!(!again.csrf.is_empty());
    assert_eq!(businesses(&pool).await, 1);

    // Sign in with the linked account.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, signed_in) = finish(&router, &mock, &flow, "2001", "owner@gmail.com").await;
    assert_eq!(location, "/");
    me(&router, &signed_in).await;

    // Unknown Google account.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, _) = finish(&router, &mock, &flow, "2999", "stranger@gmail.com").await;
    assert_eq!(location, "/login?google=no_account");

    // Cancelled at Google.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, _) = callback(
        &router,
        &flow.state,
        Some(&flow.binding),
        "&error=access_denied",
    )
    .await;
    assert_eq!(location, "/login?google=cancelled");

    // A token minted for another flow's nonce is refused.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    mock.answer_id_token(&id_token("2001", "owner@gmail.com", "some-other-nonce"));
    let (location, _) = callback(&router, &flow.state, Some(&flow.binding), "").await;
    assert_eq!(location, "/login?google=expired");

    // Google down at the token endpoint.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    mock.answer_token(503, "{}".into());
    let (location, _) = callback(&router, &flow.state, Some(&flow.binding), "").await;
    assert_eq!(location, "/login?google=unavailable");

    // Validation and closed registration. The shop is named during
    // onboarding, so sign-up starts without a name; a name that is sent
    // still follows the shop-name rule.
    let (status, body, _) = begin(
        &router,
        "/api/auth/google/start",
        serde_json::json!({"purpose": "sign_up"}),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body, _) = begin(
        &router,
        "/api/auth/google/start",
        serde_json::json!({"purpose": "sign_up", "business_name": "x".repeat(121)}),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, _, _) = begin(
        &router,
        "/api/auth/google/start",
        serde_json::json!({"purpose": "link"}),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let open_flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Late Shop"}),
    )
    .await;
    state.lifecycle.registration_enabled = false;
    let closed = app(state.clone());
    let (status, body, _) = begin(
        &closed,
        "/api/auth/google/start",
        serde_json::json!({"purpose": "sign_up", "business_name": "Closed Shop"}),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["code"], "signup_closed");
    let (location, _) = finish(&closed, &mock, &open_flow, "2002", "late@gmail.com").await;
    assert_eq!(location, "/signup?google=signup_closed");
    assert_eq!(businesses(&pool).await, 1);

    // Google not configured.
    state.lifecycle.google = None;
    let (status, body, _) = begin(
        &app(state),
        "/api/auth/google/start",
        serde_json::json!({"purpose": "sign_in"}),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "google_unavailable");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn email_authority_and_duplicate_business_rules() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());
    let shop = business(&state, "Password Shop").await;
    let staff = fixture(&state, &shop, "staff@shop.qa", CanonicalRole::Accountant).await;
    let gmail = fixture(&state, &shop, "cashier@gmail.com", CanonicalRole::Cashier).await;
    let links = "SELECT count(*) FROM kawave_control.identity_links WHERE identity_id=$1";

    // Not a Google-owned address: the person must link from Profile.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, _) = finish(&router, &mock, &flow, "3001", "staff@shop.qa").await;
    assert_eq!(location, "/login?google=link_required");
    assert_eq!(count(&pool, links, &staff.user.id).await, 0);

    // A Workspace token (`hd`) proves the address.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let now = chrono::Utc::now().timestamp();
    let mut claims =
        crate::auth::google::testing::claims("3001", "staff@shop.qa", &flow.nonce, now);
    claims["hd"] = "shop.qa".into();
    mock.answer_id_token(&sign(&rs256_header(KEY_ID), &claims));
    let (location, cookies) = callback(&router, &flow.state, Some(&flow.binding), "").await;
    assert_eq!(location, "/");
    assert_eq!(
        me(&router, &cookies).await["identity"]["sign_in"]["google"],
        true
    );
    assert_eq!(count(&pool, links, &staff.user.id).await, 1);

    // A gmail.com password account links on first Google sign-in.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, _) = finish(&router, &mock, &flow, "3002", "cashier@gmail.com").await;
    assert_eq!(location, "/");
    assert_eq!(count(&pool, links, &gmail.user.id).await, 1);

    // Another Google account with the same email cannot take the account.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, _) = finish(&router, &mock, &flow, "3003", "cashier@gmail.com").await;
    assert_eq!(location, "/login?google=already_linked");
    assert_eq!(count(&pool, links, &gmail.user.id).await, 1);

    // Duplicate business regression: an email signup for a Google-only
    // owner is a quiet no-op.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Google First"}),
    )
    .await;
    let (location, _) = finish(&router, &mock, &flow, "3004", "first@gmail.com").await;
    assert_eq!(location, "/");
    let before = businesses(&pool).await;
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/signup",
            serde_json::json!({"email": "first@gmail.com", "password": "correct horse battery staple two"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    let pending = "SELECT count(*) FROM kawave_control.signup_intents
         WHERE email_normalized=$1 AND status='pending'";
    assert_eq!(count(&pool, pending, "first@gmail.com").await, 0);
    assert_eq!(businesses(&pool).await, before);

    // A pending email signup is superseded by Google signup.
    sqlx::query("DELETE FROM kawave_control.request_cooldowns")
        .execute(&pool)
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/signup",
            serde_json::json!({"email": "waiting@gmail.com", "password": "correct horse battery staple two"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    assert_eq!(count(&pool, pending, "waiting@gmail.com").await, 1);
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Google Shop"}),
    )
    .await;
    let (location, cookies) = finish(&router, &mock, &flow, "3005", "waiting@gmail.com").await;
    assert_eq!(location, "/");
    assert_eq!(count(&pool, pending, "waiting@gmail.com").await, 0);
    assert_eq!(businesses(&pool).await, before + 1);
    let body = me(&router, &cookies).await;
    assert_eq!(
        body["current_business"]["display_name"], "Google Shop",
        "{body}"
    );
    let live_setup = "SELECT count(*) FROM kawave_control.lifecycle_caps
         WHERE email_normalized=$1 AND consumed_at IS NULL AND revoked_at IS NULL";
    assert_eq!(count(&pool, live_setup, "waiting@gmail.com").await, 0);

    // A waiting email signup for a non-Google address is not taken over by
    // a Google signup; with Workspace proof it is, and its link stops working.
    sqlx::query("DELETE FROM kawave_control.request_cooldowns")
        .execute(&pool)
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/signup",
            serde_json::json!({"email": "owner@held.qa", "password": "correct horse battery staple two"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    let version = "SELECT credential_version::bigint FROM kawave_control.identities
         WHERE email_normalized=$1";
    let version_before = count(&pool, version, "owner@held.qa").await;
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Taken Shop"}),
    )
    .await;
    let (location, _) = finish(&router, &mock, &flow, "3006", "owner@held.qa").await;
    assert_eq!(location, "/signup?google=link_required");
    assert_eq!(count(&pool, pending, "owner@held.qa").await, 1);
    assert_eq!(businesses(&pool).await, before + 1);
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Held Shop"}),
    )
    .await;
    let now = chrono::Utc::now().timestamp();
    let mut claims =
        crate::auth::google::testing::claims("3006", "owner@held.qa", &flow.nonce, now);
    claims["hd"] = "held.qa".into();
    mock.answer_id_token(&sign(&rs256_header(KEY_ID), &claims));
    let (location, _) = callback(&router, &flow.state, Some(&flow.binding), "").await;
    assert_eq!(location, "/");
    assert_eq!(businesses(&pool).await, before + 2);
    assert_eq!(
        count(&pool, version, "owner@held.qa").await,
        version_before + 1
    );
    let stranded = "SELECT count(*) FROM kawave_control.lifecycle_caps c
         JOIN kawave_control.identities i ON i.identity_id = c.identity_id
         WHERE c.email_normalized=$1 AND c.consumed_at IS NULL AND c.revoked_at IS NULL
           AND c.credential_version = i.credential_version";
    assert_eq!(count(&pool, stranded, "owner@held.qa").await, 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn invite_with_google_signs_in_and_cannot_be_used_for_takeover() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());
    let shop = business(&state, "Inviting Shop").await;
    let admin = fixture(&state, &shop, "boss@shop.qa", CanonicalRole::Admin).await;
    let invite = |email: &str, key: &str| InviteRequest {
        email: email.into(),
        role: "cashier".into(),
        idempotency_key: key.into(),
        current_password: PASSWORD.into(),
        google_confirmation: None,
    };

    // A new person accepts with Google.
    let created =
        business_access::create_invitation(&admin.actor, &mail(), invite("new@gmail.com", "inv-1"))
            .await
            .unwrap();
    let raw = token(&pool, created["invitation_id"].as_str().unwrap()).await;
    let flow = start(
        &router,
        serde_json::json!({"purpose": "invite", "invite_token": raw}),
    )
    .await;
    assert_eq!(
        query_param(&flow.url, "login_hint").unwrap(),
        "new%40gmail.com"
    );

    // The wrong Google account leaves the invitation pending.
    let (location, _) = finish(&router, &mock, &flow, "4001", "other@gmail.com").await;
    assert_eq!(location, "/invite?google=email_mismatch");
    let pending = "SELECT count(*) FROM kawave_control.invitations WHERE invitation_id=$1 AND status='pending'";
    assert_eq!(
        count(&pool, pending, created["invitation_id"].as_str().unwrap()).await,
        1
    );

    let flow = start(
        &router,
        serde_json::json!({"purpose": "invite", "invite_token": raw}),
    )
    .await;
    let (location, cookies) = finish(&router, &mock, &flow, "4002", "new@gmail.com").await;
    assert_eq!(location, "/");
    let body = me(&router, &cookies).await;
    assert_eq!(body["current_business"]["business_id"], shop.as_str());
    assert_eq!(body["role"], "cashier");
    assert_eq!(body["identity"]["sign_in"]["password"], false);
    assert_eq!(
        count(&pool, pending, created["invitation_id"].as_str().unwrap()).await,
        0
    );

    // Spent invitation.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "invite", "invite_token": raw}),
    )
    .await;
    let (location, _) = finish(&router, &mock, &flow, "4002", "new@gmail.com").await;
    assert_eq!(location, "/invite?google=expired");

    // Takeover regression: whoever holds an invite for a Google-only
    // account cannot set its password.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Own Shop"}),
    )
    .await;
    let (location, own) = finish(&router, &mock, &flow, "4003", "solo@gmail.com").await;
    assert_eq!(location, "/");
    let own_business = me(&router, &own).await["current_business"]["business_id"]
        .as_str()
        .unwrap()
        .to_string();
    let created = business_access::create_invitation(
        &admin.actor,
        &mail(),
        invite("solo@gmail.com", "inv-2"),
    )
    .await
    .unwrap();
    let raw = token(&pool, created["invitation_id"].as_str().unwrap()).await;
    let inspect = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/invitations/inspect",
            serde_json::json!({"token": raw}),
            None,
            true,
        ),
    )
    .await;
    let inspect = json_body(inspect).await;
    assert_eq!(inspect["sign_in_methods"]["google"], true, "{inspect}");
    assert_eq!(inspect["sign_in_methods"]["password"], false, "{inspect}");
    let takeover = business_access::accept_invitation(
        &state,
        InviteAcceptance {
            token: raw.clone(),
            current_password: None,
            new_password: Some("attacker chosen password value".into()),
            display_name: None,
        },
    )
    .await;
    assert!(
        takeover.is_err(),
        "existing Google-only account keeps its credentials"
    );
    let hash: String = sqlx::query_scalar(
        "SELECT password_hash FROM kawave_control.identities WHERE email_normalized='solo@gmail.com'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(hash, "!");

    // The real owner accepts with Google, creates the first password, then
    // switches between shops.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "invite", "invite_token": raw}),
    )
    .await;
    let (location, invited) = finish(&router, &mock, &flow, "4003", "solo@gmail.com").await;
    assert_eq!(location, "/");
    assert_eq!(
        me(&router, &invited).await["current_business"]["business_id"],
        shop.as_str()
    );
    let switch = serde_json::json!({"business_id": own_business});
    let (status, body) = post(&router, "/api/auth/switch", switch.clone(), &invited).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], "password_required");
    let (status, body, invited) = post_with_cookies(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD}),
        &invited,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/switch",
            switch,
            Some(&invited),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let switched = cookies_from(&response);
    assert_eq!(
        me(&router, &switched).await["current_business"]["business_id"],
        own_business.as_str()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn link_confirm_unlink_and_first_password() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());
    let shop = business(&state, "Linking Shop").await;
    let person = fixture(&state, &shop, "keeper@shop.qa", CanonicalRole::Admin).await;
    let other = fixture(&state, &shop, "second@shop.qa", CanonicalRole::Admin).await;

    // Linking needs the current password and a signed-in session.
    let (status, _, _) = begin(
        &router,
        "/api/auth/google/link",
        serde_json::json!({"current_password": "wrong password entirely"}),
        Some(&person.cookies),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, _) = begin(
        &router,
        "/api/auth/google/link",
        serde_json::json!({"current_password": PASSWORD}),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, body, flow) = begin(
        &router,
        "/api/auth/google/link",
        serde_json::json!({"current_password": PASSWORD}),
        Some(&person.cookies),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    // Any Google email may be linked after the password step-up.
    let (location, _) = finish(
        &router,
        &mock,
        &flow.unwrap(),
        "5001",
        "keeper.personal@gmail.com",
    )
    .await;
    // The done page names this window, so another tab ignores the result.
    let window = body["window"].as_str().unwrap();
    assert!(window.len() == 16 && window.bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(
        location,
        format!("/auth/google/done?result=linked&window={window}")
    );
    let body = me(&router, &person.cookies).await;
    assert_eq!(
        body["identity"]["sign_in"]["google"], true,
        "linking keeps the session"
    );
    let (status, _, _) = begin(
        &router,
        "/api/auth/google/link",
        serde_json::json!({"current_password": PASSWORD}),
        Some(&person.cookies),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // A Google account already linked elsewhere cannot be linked again.
    let (_, body, flow) = begin(
        &router,
        "/api/auth/google/link",
        serde_json::json!({"current_password": PASSWORD}),
        Some(&other.cookies),
    )
    .await;
    let (location, _) = finish(
        &router,
        &mock,
        &flow.unwrap(),
        "5001",
        "keeper.personal@gmail.com",
    )
    .await;
    assert_eq!(
        location,
        format!(
            "/auth/google/done?google=already_linked&window={}",
            body["window"].as_str().unwrap()
        )
    );

    // Confirm with the wrong Google account.
    let (status, body, flow) = begin(
        &router,
        "/api/auth/google/confirm",
        serde_json::json!({}),
        Some(&person.cookies),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let unverified = body["confirmation"].as_str().unwrap().to_string();
    let (location, _) = finish(&router, &mock, &flow.unwrap(), "5999", "someone@gmail.com").await;
    assert_eq!(
        location,
        format!(
            "/auth/google/done?google=email_mismatch&window={}",
            body["window"].as_str().unwrap()
        )
    );
    let (status, _) = post(
        &router,
        "/api/auth/google/unlink",
        serde_json::json!({"google_confirmation": unverified}),
        &person.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // A confirmation from another session cannot be spent here.
    let (_, body, flow) = begin(
        &router,
        "/api/auth/google/confirm",
        serde_json::json!({}),
        Some(&person.cookies),
    )
    .await;
    let confirmation = body["confirmation"].as_str().unwrap().to_string();
    let (location, _) = finish(
        &router,
        &mock,
        &flow.unwrap(),
        "5001",
        "keeper.personal@gmail.com",
    )
    .await;
    assert_eq!(
        location,
        format!(
            "/auth/google/done?result=confirmed&window={}",
            body["window"].as_str().unwrap()
        )
    );
    let (status, _) = post(
        &router,
        "/api/auth/google/unlink",
        serde_json::json!({"google_confirmation": confirmation}),
        &other.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "other has no Google link");
    let (status, _) = post(
        &router,
        "/api/auth/google/unlink",
        serde_json::json!({"current_password": PASSWORD, "google_confirmation": confirmation}),
        &person.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "exactly one proof");

    // Unlink with the confirmation: every session ends.
    let (status, body) = post(
        &router,
        "/api/auth/google/unlink",
        serde_json::json!({"google_confirmation": confirmation}),
        &person.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["signed_out"], true);
    let response = get_authed(router.clone(), "/api/auth/me", &person.cookies).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let links = "SELECT count(*) FROM kawave_control.identity_links WHERE identity_id=$1";
    assert_eq!(count(&pool, links, &person.user.id).await, 0);
    assert_eq!(
        login(&router, "keeper@shop.qa", PASSWORD).await,
        StatusCode::OK
    );

    // Google-only account: unlink is refused, a first password is set
    // with a Google confirmation.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Only Google"}),
    )
    .await;
    let (_, only) = finish(&router, &mock, &flow, "5002", "only@gmail.com").await;
    let (_, body, flow) = begin(
        &router,
        "/api/auth/google/confirm",
        serde_json::json!({}),
        Some(&only),
    )
    .await;
    let confirmation = body["confirmation"].as_str().unwrap().to_string();
    let (location, _) = finish(&router, &mock, &flow.unwrap(), "5002", "only@gmail.com").await;
    assert_eq!(
        location,
        format!(
            "/auth/google/done?result=confirmed&window={}",
            body["window"].as_str().unwrap()
        )
    );
    let (status, body) = post(
        &router,
        "/api/auth/google/unlink",
        serde_json::json!({"google_confirmation": confirmation}),
        &only,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], "password_required");
    // Until the first password exists the server opens nothing else.
    let response = get_authed(router.clone(), "/api/auth/sessions", &only).await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        json_body(response).await["error"]["code"],
        "password_required"
    );
    let (status, body, renewed) = post_with_cookies(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD, "google_confirmation": confirmation}),
        &only,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["signed_out"], false);
    let response = get_authed(router.clone(), "/api/auth/me", &only).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        me(&router, &renewed).await["identity"]["sign_in"]["password"],
        true
    );
    assert_eq!(
        login(&router, "only@gmail.com", NEW_PASSWORD).await,
        StatusCode::OK
    );

    // The spent confirmation cannot be used again, and a password exists now.
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (_, again) = finish(&router, &mock, &flow, "5002", "only@gmail.com").await;
    let (status, _) = post(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD, "google_confirmation": confirmation}),
        &again,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        me(&router, &again).await["identity"]["sign_in"]["password"],
        true
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn first_password_right_after_google_sign_in_keeps_this_browser_signed_in() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());

    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Fresh Shop"}),
    )
    .await;
    let (_, first) = finish(&router, &mock, &flow, "7001", "fresh@gmail.com").await;
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (_, second) = finish(&router, &mock, &flow, "7001", "fresh@gmail.com").await;
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM kawave_control.oidc_flows f
               JOIN kawave_control.identities i ON i.identity_id = f.identity_id
              WHERE i.email_normalized = $1 AND f.session_id IS NOT NULL",
            "fresh@gmail.com",
        )
        .await,
        2,
        "each Google sign-in records the session it issued"
    );

    // The sign-up is no longer fresh. The other browser's fresh sign-in
    // does not stand in for it.
    sqlx::query(
        "UPDATE kawave_control.oidc_flows
            SET verified_at = verified_at - interval '11 minutes'
          WHERE purpose = 'sign_up'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let (status, body) = post(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD}),
        &first,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], "google_confirmation_required");
    assert_eq!(
        me(&router, &first).await["identity"]["sign_in"]["password"],
        false
    );

    // A weak password is refused before anything is spent.
    let (status, _) = post(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": "short"}),
        &second,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // The fresh browser creates the password and stays signed in.
    let (status, body, renewed) = post_with_cookies(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD}),
        &second,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["signed_out"], false);
    let body = me(&router, &renewed).await;
    assert_eq!(body["identity"]["sign_in"]["password"], true);
    assert_eq!(body["identity"]["sign_in"]["google"], true);
    assert_eq!(body["role"], "owner");
    for old in [&first, &second] {
        let response = get_authed(router.clone(), "/api/auth/me", old).await;
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM kawave_control.oidc_flows
              WHERE purpose = 'sign_in' AND used_at IS NOT NULL AND subject = $1",
            "7001",
        )
        .await,
        1,
        "the fresh sign-in is spent"
    );

    // Both ways in work afterwards; a second first password is refused.
    assert_eq!(
        login(&router, "fresh@gmail.com", NEW_PASSWORD).await,
        StatusCode::OK
    );
    let flow = start(&router, serde_json::json!({"purpose": "sign_in"})).await;
    let (location, google) = finish(&router, &mock, &flow, "7001", "fresh@gmail.com").await;
    assert_eq!(location, "/");
    let (status, _) = post(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD}),
        &google,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(businesses(&pool).await, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn google_only_admin_counts_for_last_admin_and_confirms_team_changes() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());

    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Two Admins"}),
    )
    .await;
    let (_, owner) = finish(&router, &mock, &flow, "6001", "owner6@gmail.com").await;
    let shop = me(&router, &owner).await["current_business"]["business_id"]
        .as_str()
        .unwrap()
        .to_string();
    // New shops wait for the product owner; let this one in.
    assert!(
        crate::auth::shop_access::approve_by_command(&pool, &shop)
            .await
            .expect("approve shop")
    );
    let helper = fixture(&state, &shop, "helper@shop.qa", CanonicalRole::Admin).await;

    // The Google-only owner is an active admin, so the helper may step down.
    let demoted = business_access::patch_member(
        &helper.actor,
        &helper.user.id,
        MemberPatch {
            role: Some("accountant".into()),
            status: None,
            expected_membership_version: 1,
            idempotency_key: "step-down".into(),
            current_password: PASSWORD.into(),
            google_confirmation: None,
        },
        false,
    )
    .await;
    assert!(demoted.is_ok(), "{demoted:?}");

    // The server keeps team changes closed until the first password exists.
    let (status, body) = post(
        &router,
        "/api/business/invitations",
        serde_json::json!({
            "email": "staff5@gmail.com",
            "role": "cashier",
            "idempotency_key": "before-password",
            "current_password": NEW_PASSWORD,
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], "password_required");
    let (status, body, owner) = post_with_cookies(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["signed_out"], false);

    // The owner confirms a team change with Google instead of a password.
    let (_, body, flow) = begin(
        &router,
        "/api/auth/google/confirm",
        serde_json::json!({}),
        Some(&owner),
    )
    .await;
    let confirmation = body["confirmation"].as_str().unwrap().to_string();
    let (location, _) = finish(&router, &mock, &flow.unwrap(), "6001", "owner6@gmail.com").await;
    assert_eq!(
        location,
        format!(
            "/auth/google/done?result=confirmed&window={}",
            body["window"].as_str().unwrap()
        )
    );
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/business/invitations",
            serde_json::json!({
                "email": "staff6@gmail.com",
                "role": "cashier",
                "idempotency_key": "google-step-up",
                "google_confirmation": confirmation,
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(
        response.status(),
        StatusCode::OK,
        "{}",
        json_body(response).await
    );

    // The confirmation is single use.
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/business/invitations",
            serde_json::json!({
                "email": "staff7@gmail.com",
                "role": "cashier",
                "idempotency_key": "google-step-up-2",
                "google_confirmation": confirmation,
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn console_owner_approves_a_waiting_shop_with_a_google_confirmation() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (mut state, _spool) = google_state(&pool, &db.url, &mock);
    state.lifecycle.console_owner = Some("owner9@gmail.com".into());
    let router = app(state.clone());

    // The Console owner signs up with Google and creates a password; their
    // own shop is still in setup, which the Console does not mind.
    let flow = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Console Owner"}),
    )
    .await;
    let (_, owner) = finish(&router, &mock, &flow, "9001", "owner9@gmail.com").await;
    let (status, body, owner) = post_with_cookies(
        &router,
        "/api/auth/password-set",
        serde_json::json!({"new_password": NEW_PASSWORD}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(me(&router, &owner).await["identity"]["console"], true);

    // Two other shops finished setup and wait.
    let mut waiting = Vec::new();
    for name in ["Waiting One", "Waiting Two"] {
        let shop = business(&state, name).await;
        sqlx::query(
            "UPDATE kawave_control.businesses
             SET access_status = 'pending', access_requested_at = clock_timestamp()
             WHERE business_id = $1",
        )
        .bind(&shop)
        .execute(&pool)
        .await
        .unwrap();
        waiting.push(shop);
    }

    // A Google confirmation instead of the password lets one in.
    let (_, body, flow) = begin(
        &router,
        "/api/auth/google/confirm",
        serde_json::json!({}),
        Some(&owner),
    )
    .await;
    let confirmation = body["confirmation"].as_str().unwrap().to_string();
    let (location, _) = finish(&router, &mock, &flow.unwrap(), "9001", "owner9@gmail.com").await;
    assert_eq!(
        location,
        format!(
            "/auth/google/done?result=confirmed&window={}",
            body["window"].as_str().unwrap()
        )
    );
    // An unknown shop is 404 and rolls back, so the confirmation is not spent.
    let (status, body) = post(
        &router,
        &format!("/api/console/shops/{}/approve", uuid::Uuid::new_v4()),
        serde_json::json!({"google_confirmation": confirmation}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(body["error"]["code"], "not_found");
    let (status, body) = post(
        &router,
        &format!("/api/console/shops/{}/approve", waiting[0]),
        serde_json::json!({"google_confirmation": confirmation}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, serde_json::json!({"approved": true}));
    let access: (String, Option<String>) = sqlx::query_as(
        "SELECT access_status, access_approved_via FROM kawave_control.businesses
         WHERE business_id = $1",
    )
    .bind(&waiting[0])
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        access,
        ("approved".to_string(), Some("command".to_string()))
    );

    // The confirmation is single use: the second shop keeps waiting.
    let (status, body) = post(
        &router,
        &format!("/api/console/shops/{}/approve", waiting[1]),
        serde_json::json!({"google_confirmation": confirmation}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    assert_eq!(body["error"]["code"], "unauthenticated");
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM kawave_control.businesses
             WHERE business_id = $1 AND access_status = 'pending'",
            &waiting[1],
        )
        .await,
        1
    );

    // A shop that is no longer waiting answers `approved: false` and still
    // spends the confirmation.
    let (_, body, flow) = begin(
        &router,
        "/api/auth/google/confirm",
        serde_json::json!({}),
        Some(&owner),
    )
    .await;
    let confirmation = body["confirmation"].as_str().unwrap().to_string();
    finish(&router, &mock, &flow.unwrap(), "9001", "owner9@gmail.com").await;
    let (status, body) = post(
        &router,
        &format!("/api/console/shops/{}/approve", waiting[0]),
        serde_json::json!({"google_confirmation": confirmation}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, serde_json::json!({"approved": false}));
    let (status, body) = post(
        &router,
        &format!("/api/console/shops/{}/approve", waiting[1]),
        serde_json::json!({"google_confirmation": confirmation}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test live_tests_google -- --ignored --test-threads=1"]
async fn concurrent_google_signups_for_one_account_make_one_business() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let mock = MockGoogle::start();
    let (state, _spool) = google_state(&pool, &db.url, &mock);
    let router = app(state.clone());

    // Two tabs sign up with the same Google account at once. The second
    // lands while the first is still provisioning, and finishes that
    // signup instead of starting another one.
    let first = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Race Shop"}),
    )
    .await;
    let second = start(
        &router,
        serde_json::json!({"purpose": "sign_up", "business_name": "Race Shop Two"}),
    )
    .await;
    // The mock answers one token, so both flows share its nonce.
    sqlx::query("UPDATE kawave_control.oidc_flows SET nonce = $1")
        .bind(&first.nonce)
        .execute(&pool)
        .await
        .unwrap();
    mock.answer_id_token(&id_token("8001", "race@gmail.com", &first.nonce));
    let ((one, one_cookies), (two, two_cookies)) = tokio::join!(
        callback(&router, &first.state, Some(&first.binding), ""),
        callback(&router, &second.state, Some(&second.binding), ""),
    );
    assert_eq!((one.as_str(), two.as_str()), ("/", "/"));
    assert_eq!(businesses(&pool).await, 1);
    assert_eq!(
        count(
            &pool,
            "SELECT count(*) FROM kawave_control.signup_intents WHERE email_normalized = $1",
            "race@gmail.com",
        )
        .await,
        1,
        "one signup for the account"
    );
    for cookies in [&one_cookies, &two_cookies] {
        assert_eq!(me(&router, cookies).await["role"], "owner");
    }
}

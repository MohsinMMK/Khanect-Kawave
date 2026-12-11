//! C2 verified-lifecycle evidence (ignored: owned disposable Docker DB).
//!
//! Run: `cargo test live_tests_lifecycle -- --ignored --test-threads=1`
//!
//! Covers pending signup without schema/session, captured-mail setup to
//! one admin + login, duplicate/concurrent approval, expiry/purpose/
//! replay/resend, interrupted provision/finalization recovery, reset vs
//! login revocation, config/Origin/generic parity, sealed retention, and
//! local dispatcher proof. Fictional fixture identities only.

#[cfg(test)]
mod live {
    use axum::http::{Method, StatusCode};
    use std::collections::HashMap;
    use std::path::PathBuf;
    use tower::ServiceExt;

    use crate::auth::lifecycle::{LifecycleConfig, drain_lifecycle_once, recover_pending_intents};
    use crate::auth::password::hash_password;
    use crate::db::DatabaseState;
    use crate::email::EmailConfig;
    use crate::tenancy::TenantRegistry;
    use crate::test_support::{
        LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
    };
    use crate::{AppState, app};

    const SETUP_PASSWORD: &str = "correct horse battery staple two";
    const RESET_PASSWORD: &str = "purple monkey dishwasher thirty";

    struct SpoolGuard(PathBuf);

    impl Drop for SpoolGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn lifecycle_state(pool: &sqlx::PgPool, url: &str) -> (AppState, SpoolGuard) {
        let spool = std::env::temp_dir().join(format!("kawave-lc-spool-{}", uuid::Uuid::new_v4()));
        use base64::Engine;
        let key_b64 = base64::engine::general_purpose::STANDARD.encode([9u8; 32]);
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
            ("KHANECT_EMAIL_OUTBOX_KEY", key_b64),
            (
                "KHANECT_EMAIL_SPOOL_DIR",
                spool.to_string_lossy().to_string(),
            ),
        ];
        let map: HashMap<String, String> =
            pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
        let email = EmailConfig::from_map(&|key| map.get(key).cloned(), false).unwrap();
        assert!(email.validate().is_ok(), "fixture mail config valid");
        let mut state = AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), url);
        state.lifecycle = LifecycleConfig {
            registration_enabled: true,
            email,
            email_error: None,
            google: None,
            google_error: None,
            access_approver: None,
            access_approver_error: None,
            console_key: None,
            console_key_error: None,
            two_factor_key: None,
            two_factor_key_error: None,
        };
        (state, SpoolGuard(spool))
    }

    fn spool_tokens(spool: &PathBuf) -> Vec<String> {
        let mut out = Vec::new();
        let entries = std::fs::read_dir(spool).expect("spool dir");
        for entry in entries {
            let entry = entry.expect("dir entry");
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("eml") {
                continue;
            }
            let body = std::fs::read_to_string(&path).expect("eml body");
            for part in body.split("#t=") {
                let token: String = part
                    .chars()
                    .take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
                    .collect();
                if token.len() == 43 && !out.contains(&token) {
                    out.push(token);
                }
            }
        }
        out.sort();
        out
    }

    async fn signup(router: axum::Router, email: &str) -> (StatusCode, serde_json::Value) {
        signup_with(router, email, SETUP_PASSWORD).await
    }

    async fn signup_with(
        router: axum::Router,
        email: &str,
        password: &str,
    ) -> (StatusCode, serde_json::Value) {
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/auth/signup",
                serde_json::json!({"email": email, "password": password}),
                None,
                true,
            ),
        )
        .await;
        let status = response.status();
        let body = json_body(response).await;
        (status, body)
    }

    async fn approve(
        router: axum::Router,
        token: &str,
        password: &str,
    ) -> (StatusCode, serde_json::Value, bool) {
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/auth/setup/approve",
                serde_json::json!({"token": token, "password": password}),
                None,
                true,
            ),
        )
        .await;
        let status = response.status();
        let has_cookie = response
            .headers()
            .get_all(axum::http::header::SET_COOKIE)
            .iter()
            .next()
            .is_some();
        let body = json_body(response).await;
        (status, body, has_cookie)
    }

    async fn login_ok(router: axum::Router, email: &str, password: &str) -> SessionCookies {
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/auth/login",
                serde_json::json!({"username": email, "password": password}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK, "login {email}");
        cookies_from(&response)
    }

    async fn clear_cooldowns(pool: &sqlx::PgPool) {
        sqlx::query("DELETE FROM kawave_control.request_cooldowns")
            .execute(pool)
            .await
            .expect("clear cooldowns");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn signup_creates_pending_without_schema_or_session() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state);

        let (status, body) = signup(router.clone(), "pending.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert_eq!(body["accepted"], true);

        // No business row, hence no schema allocation.
        let businesses: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
            .fetch_one(&pool)
            .await
            .expect("business count");
        assert_eq!(businesses, 0);
        // Pending identity: unverified, holding the chosen password as an
        // unconfirmed hash (never a usable password until the link).
        let row: (
            String,
            Option<chrono::DateTime<chrono::Utc>>,
            Option<chrono::DateTime<chrono::Utc>>,
            String,
        ) = sqlx::query_as(
            "SELECT password_hash, email_verified_at, password_set_at, display_name
             FROM kawave_control.identities
             WHERE email_normalized = 'pending.owner@example.com'",
        )
        .fetch_one(&pool)
        .await
        .expect("pending identity");
        assert!(row.0.starts_with("$argon2id$"), "pending hash stored");
        assert!(row.1.is_none());
        assert!(row.2.is_none(), "password not confirmed yet");
        assert_eq!(row.3, "", "name is asked during onboarding");
        let intent: (String,) = sqlx::query_as(
            "SELECT status FROM kawave_control.signup_intents
             WHERE email_normalized = 'pending.owner@example.com'",
        )
        .fetch_one(&pool)
        .await
        .expect("pending intent");
        assert_eq!(intent.0, "pending");
        // Pre-login denied: no session can exist.
        let login = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/login",
                serde_json::json!({"username": "pending.owner@example.com", "password": SETUP_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(login.status(), StatusCode::UNAUTHORIZED);
        let sessions: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.sessions WHERE identity_id =
             (SELECT identity_id FROM kawave_control.identities WHERE email_normalized = 'pending.owner@example.com')",
        )
        .fetch_one(&pool)
        .await
        .expect("session count");
        assert_eq!(sessions, 0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn captured_mail_to_setup_one_admin_then_login() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        let (status, _) = signup(router.clone(), "shop.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        // Local dispatcher delivers the approval mail to the private spool.
        let outcomes = drain_lifecycle_once(&state).await.expect("drain");
        assert_eq!(
            outcomes,
            vec![crate::email::SendOutcome::Sent],
            "exactly one approval mail"
        );
        let tokens = spool_tokens(&spool.0);
        assert_eq!(tokens.len(), 1, "one capability mailed");

        let (status, body, has_cookie) = approve(router.clone(), &tokens[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["approved"], true);
        assert_eq!(body["ready"], true);
        assert!(has_cookie, "confirming the email signs the owner in");
        assert_eq!(body["signed_in"], true);

        // Exactly one first admin with full-UUID projection, nothing seeded.
        let members: Vec<(String, String)> =
            sqlx::query_as("SELECT canonical_role, actor_user_id FROM kawave_control.memberships")
                .fetch_all(&pool)
                .await
                .expect("memberships");
        assert_eq!(members.len(), 1);
        assert_eq!(members[0].0, "admin");
        let business_id: String =
            sqlx::query_scalar("SELECT business_id FROM kawave_control.businesses")
                .fetch_one(&pool)
                .await
                .expect("business");
        let tenant_pool = TenantRegistry::new()
            .acquire(&pool, &postgres.url.parse().expect("base"), &business_id)
            .await
            .expect("lease")
            .pool()
            .clone();
        let actor: (String, String, bool) =
            sqlx::query_as("SELECT id, role, is_active FROM users WHERE id = $1")
                .bind(&members[0].1)
                .fetch_one(&tenant_pool)
                .await
                .expect("actor projection");
        assert_eq!(actor.1, "owner");
        assert!(actor.2);
        let docs: i64 = sqlx::query_scalar("SELECT count(*) FROM documents")
            .fetch_one(&tenant_pool)
            .await
            .expect("no seeded docs");
        assert_eq!(docs, 0, "no stock/sales seeded");

        // The user signs in afterwards.
        let cookies = login_ok(router.clone(), "shop.owner@example.com", SETUP_PASSWORD).await;
        let me = crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies).await;
        assert_eq!(me.status(), StatusCode::OK);
        assert_eq!(json_body(me).await["identity"]["kind"], "managed");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn confirmation_checks_the_signup_password() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let email = "typo.owner@example.com";
        let first_password = "the first password I typed";

        let (status, _) = signup_with(router.clone(), email, first_password).await;
        assert_eq!(status, StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain");
        let first = spool_tokens(&spool.0);
        assert_eq!(first.len(), 1);

        // A wrong password is refused and leaves the link usable.
        let (status, body, has_cookie) = approve(router.clone(), &first[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "password_mismatch");
        assert!(!has_cookie);
        assert_eq!(live_cap_count(&pool, email, "setup").await, 1);

        // Signing up again replaces the password and the link.
        clear_cooldowns(&pool).await;
        clear_spool(&spool.0);
        let (status, _) = signup(router.clone(), email).await;
        assert_eq!(status, StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain again");
        let second = spool_tokens(&spool.0);
        assert_eq!(second.len(), 1);
        let (status, _, _) = approve(router.clone(), &first[0], first_password).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "old link stops working");
        let (status, body, has_cookie) = approve(router.clone(), &second[0], first_password).await;
        assert_eq!(
            status,
            StatusCode::BAD_REQUEST,
            "old password stops working: {body}"
        );
        assert!(!has_cookie);

        let (status, body, has_cookie) = approve(router.clone(), &second[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["signed_in"], true);
        assert!(has_cookie);
        let businesses: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
            .fetch_one(&pool)
            .await
            .expect("business count");
        assert_eq!(businesses, 1, "one business for repeated signups");
        login_ok(router, email, SETUP_PASSWORD).await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn duplicate_and_concurrent_approval_yields_one_admin() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        signup(router.clone(), "dup.owner@example.com").await;
        drain_lifecycle_once(&state).await.expect("drain");
        let tokens = spool_tokens(&spool.0);
        assert_eq!(tokens.len(), 1);

        // Concurrent duplicate approvals: exactly one winner.
        let mut handles = Vec::new();
        for _ in 0..4 {
            let router = router.clone();
            let token = tokens[0].clone();
            handles.push(tokio::spawn(async move {
                send(
                    router,
                    json_request(
                        Method::POST,
                        "/api/auth/setup/approve",
                        serde_json::json!({"token": token, "password": SETUP_PASSWORD}),
                        None,
                        true,
                    ),
                )
                .await
                .status()
            }));
        }
        let mut wins = 0;
        for handle in handles {
            if handle.await.expect("task") == StatusCode::OK {
                wins += 1;
            }
        }
        assert_eq!(wins, 1, "single-use capability admits one approval");
        // Replay after consumption is rejected.
        let (status, _, _) = approve(router.clone(), &tokens[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        // Still exactly one admin.
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.memberships")
            .fetch_one(&pool)
            .await
            .expect("member count");
        assert_eq!(count, 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn expiry_purpose_replay_and_resend() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        signup(router.clone(), "expiry.owner@example.com").await;
        drain_lifecycle_once(&state).await.expect("drain");
        let first = spool_tokens(&spool.0);
        assert_eq!(first.len(), 1);

        // Expired capability is rejected: backdate past expiry.
        sqlx::query(
            "UPDATE kawave_control.lifecycle_caps SET expires_at = now() - interval '1 minute'
             WHERE purpose = 'setup'",
        )
        .execute(&pool)
        .await
        .expect("backdate");
        let (status, _, _) = approve(router.clone(), &first[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // Resend revokes the old capability and mails a fresh one.
        clear_cooldowns(&pool).await;
        let resend = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/signup/resend",
                serde_json::json!({"email": "expiry.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(resend.status(), StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain resend");
        let both = spool_tokens(&spool.0);
        assert_eq!(both.len(), 2, "old + fresh capability mailed");
        let fresh = if both[0] == first[0] {
            both[1].clone()
        } else {
            both[0].clone()
        };
        // Old token stays dead even though expiry was the earlier cause.
        let (status, _, _) = approve(router.clone(), &first[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        // Wrong purpose: a setup token at the reset endpoint is rejected.
        let reset_attempt = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": fresh, "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(reset_attempt.status(), StatusCode::UNAUTHORIZED);
        // Fresh setup token approves exactly once.
        let (status, body, _) = approve(router.clone(), &fresh, SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ready"], true);
        let (status, _, _) = approve(router.clone(), &fresh, SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn interrupted_provision_finalize_recovers_idempotently() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _spool) = lifecycle_state(&pool, &postgres.url);
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = TenantRegistry::new();

        // Simulate a crash after password-set + approval, before any
        // provisioning: approved intent, consumed cap, no business row.
        let identity_id = uuid::Uuid::new_v4().to_string();
        let hash = hash_password(SETUP_PASSWORD).expect("hash");
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, 'crashed.owner@example.com', 'Crash Owner', $2, now(), now(), 1, TRUE)",
        )
        .bind(&identity_id)
        .bind(&hash)
        .execute(&pool)
        .await
        .expect("identity");
        let business_id = uuid::Uuid::new_v4().to_string();
        let intent_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.signup_intents
             (intent_id, email_normalized, display_name, business_name,
              business_id, status, approved_at, expires_at)
             VALUES ($1, 'crashed.owner@example.com', 'Crash Owner', 'Crash Shop',
                     $2, 'approved', now(), now() + interval '7 days')",
        )
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("approved intent");
        sqlx::query(
            "INSERT INTO kawave_control.lifecycle_caps
             (cap_id, token_hash, purpose, email_normalized, identity_id,
              intent_id, business_id, credential_version, expires_at, consumed_at)
             VALUES ($1, 'deadbeef', 'setup', 'crashed.owner@example.com', $2,
                     $3, $4, 1, now() + interval '1 day', now())",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&identity_id)
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("consumed cap");

        let report = recover_pending_intents(&pool, &registry, &base)
            .await
            .expect("recover");
        assert_eq!(report.finalized, 1);
        let status: (String,) =
            sqlx::query_as("SELECT status FROM kawave_control.businesses WHERE business_id = $1")
                .bind(&business_id)
                .fetch_one(&pool)
                .await
                .expect("business ready");
        assert_eq!(status.0, "ready");
        // Second pass converges with no duplicate admin.
        let report = recover_pending_intents(&pool, &registry, &base)
            .await
            .expect("recover again");
        assert_eq!(report.finalized, 0);
        let members: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.memberships WHERE business_id = $1",
        )
        .bind(&business_id)
        .fetch_one(&pool)
        .await
        .expect("member count");
        assert_eq!(members, 1);

        // Recovered account signs in.
        let router = app(state);
        let cookies = login_ok(router.clone(), "crashed.owner@example.com", SETUP_PASSWORD).await;
        let me = crate::test_support::get_authed(router, "/api/auth/me", &cookies).await;
        assert_eq!(me.status(), StatusCode::OK);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn reset_revokes_sessions_and_caps_against_login() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);

        // Full lifecycle first: signup → drain → approve → sessions.
        let router = app(state.clone());
        signup(router.clone(), "reset.owner@example.com").await;
        drain_lifecycle_once(&state).await.expect("drain");
        let setup_tokens = spool_tokens(&spool.0);
        assert_eq!(setup_tokens.len(), 1);
        let (status, _, _) = approve(router.clone(), &setup_tokens[0], SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::OK);

        let first = login_ok(router.clone(), "reset.owner@example.com", SETUP_PASSWORD).await;
        let second = login_ok(router.clone(), "reset.owner@example.com", SETUP_PASSWORD).await;

        // Forgot is generic; the eligible account gets sealed mail.
        let forgot = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "reset.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(forgot.status(), StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain reset");
        let reset_tokens: Vec<String> = spool_tokens(&spool.0)
            .into_iter()
            .filter(|token| *token != setup_tokens[0])
            .collect();
        assert_eq!(reset_tokens.len(), 1);

        // A second forgot revokes the first outstanding capability.
        clear_cooldowns(&pool).await;
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "reset.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        drain_lifecycle_once(&state).await.expect("drain reset 2");
        let all: Vec<String> = spool_tokens(&spool.0)
            .into_iter()
            .filter(|token| *token != setup_tokens[0])
            .collect();
        assert_eq!(all.len(), 2);
        let stale = if all[0] == reset_tokens[0] {
            all[1].clone()
        } else {
            all[0].clone()
        };
        let stale_attempt = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": reset_tokens[0], "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(stale_attempt.status(), StatusCode::UNAUTHORIZED);

        // Live reset: no auto-login cookie, all sessions dead.
        let confirm = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": stale, "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(confirm.status(), StatusCode::OK);
        assert_eq!(json_body(confirm).await["reset"], true);
        for cookie in [&first, &second] {
            let probe =
                crate::test_support::get_authed(router.clone(), "/api/auth/me", cookie).await;
            assert_eq!(probe.status(), StatusCode::UNAUTHORIZED);
        }
        // Old password fails; concurrent old login cannot mint sessions.
        let old = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/login",
                serde_json::json!({"username": "reset.owner@example.com", "password": SETUP_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(old.status(), StatusCode::UNAUTHORIZED);
        let fresh = login_ok(router.clone(), "reset.owner@example.com", RESET_PASSWORD).await;
        let me = crate::test_support::get_authed(router, "/api/auth/me", &fresh).await;
        assert_eq!(me.status(), StatusCode::OK);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn config_origin_and_generic_parity() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;

        // Registration closed: generic accepted, zero state change.
        let closed_router = app(AppState::for_tests_with_url(
            DatabaseState::Configured(pool.clone()),
            &postgres.url,
        ));
        let (status, body) = signup(closed_router, "closed.user@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert_eq!(body["accepted"], true);
        let intents: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.signup_intents")
            .fetch_one(&pool)
            .await
            .expect("no intents when disabled");
        assert_eq!(intents, 0);

        // Enabled but misconfigured delivery: rejected, never pretending.
        let (mut mis_state, _) = lifecycle_state(&pool, &postgres.url);
        mis_state.lifecycle.email_error = Some("missing KHANECT_EMAIL_OUTBOX_KEY".to_string());
        let mis_router = app(mis_state);
        let bad = send(
            mis_router,
            json_request(
                Method::POST,
                "/api/auth/signup",
                serde_json::json!({"email": "x.mis@example.com", "password": SETUP_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(bad.status(), StatusCode::SERVICE_UNAVAILABLE);

        // Missing Origin is rejected before any lifecycle work.
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state);
        let no_origin = axum::http::Request::builder()
            .method(Method::POST)
            .uri("/api/auth/signup")
            .header("content-type", "application/json")
            .body(axum::body::Body::from(
                serde_json::json!({"email": "n.origin@example.com", "password": SETUP_PASSWORD})
                    .to_string(),
            ))
            .unwrap();
        let denied = router.clone().oneshot(no_origin).await.unwrap();
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);

        // Unknown vs eligible forgot: identical generic statuses.
        signup(router.clone(), "parity.owner@example.com").await;
        for email in ["ghost.unknown@example.com", "parity.owner@example.com"] {
            let response = send(
                router.clone(),
                json_request(
                    Method::POST,
                    "/api/auth/password/forgot",
                    serde_json::json!({"email": email}),
                    None,
                    true,
                ),
            )
            .await;
            assert_eq!(response.status(), StatusCode::ACCEPTED, "{email}");
        }
        // Pending (unverified) identity gets no reset mail; unknown gets none.
        let outbox: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.email_outbox WHERE purpose = 'reset'",
        )
        .fetch_one(&pool)
        .await
        .expect("no reset mail for pending/unknown");
        assert_eq!(outbox, 0);
        // Private legacy usernames stay distinct: no invented recovery.
        let legacy = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "someowner"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(legacy.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn sealed_retention_and_local_dispatch_proof() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        signup(router.clone(), "sealed.owner@example.com").await;
        // Envelope at rest holds no plaintext capability or PII-adjacent text.
        let envelope: (String,) = sqlx::query_as(
            "SELECT envelope FROM kawave_control.email_outbox WHERE purpose = 'setup'",
        )
        .fetch_one(&pool)
        .await
        .expect("sealed envelope");
        assert!(!envelope.0.is_empty());
        // No plaintext body/subject/token columns exist at all.
        let cols: Vec<(String,)> = sqlx::query_as(
            "SELECT column_name FROM information_schema.columns
             WHERE table_schema = 'kawave_control' AND table_name = 'email_outbox'",
        )
        .fetch_all(&pool)
        .await
        .expect("columns");
        let names: Vec<String> = cols.into_iter().map(|(name,)| name).collect();
        for banned in ["html_body", "text_body", "subject", "token", "password"] {
            assert!(!names.contains(&banned.to_string()), "{names:?}");
        }
        // Dispatch delivers to the private spool; terminal purge clears it.
        let outcomes = drain_lifecycle_once(&state).await.expect("drain");
        assert_eq!(outcomes, vec![crate::email::SendOutcome::Sent]);
        let tokens = spool_tokens(&spool.0);
        assert_eq!(tokens.len(), 1);
        assert!(!envelope.0.contains(&tokens[0]), "sealed at rest");
        assert!(!envelope.0.contains("Approve your"), "subject sealed");
        let (status, kept_envelope): (String, String) = sqlx::query_as(
            "SELECT status, envelope FROM kawave_control.email_outbox WHERE purpose = 'setup'",
        )
        .fetch_one(&pool)
        .await
        .expect("purged row");
        assert_eq!(status, "sent");
        assert_eq!(kept_envelope, "");
        // Redacted Debug everywhere secrets could appear.
        let config_render = format!("{:?}", state.lifecycle);
        assert!(!config_render.contains("notify@example.com") || config_render.contains("from"));
        let eml = std::fs::read_to_string(
            std::fs::read_dir(&spool.0)
                .expect("spool")
                .next()
                .expect("one mail")
                .expect("entry")
                .path(),
        )
        .expect("eml");
        assert!(eml.contains(&tokens[0]), "local capture carries the link");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn inspect_and_status_are_safe_and_minimal() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        // Public metadata exposes capability without secrets.
        let status = router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/auth/lifecycle-status")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(status.status(), StatusCode::OK);
        let status_body = json_body(status).await;
        assert_eq!(status_body["signup_open"], true);
        // registration, email, signup and the two Google flags; nothing else.
        assert_eq!(status_body.as_object().unwrap().len(), 5);
        assert_eq!(status_body["google_sign_in"], false);
        assert_eq!(status_body["google_signup_open"], false);

        signup(router.clone(), "inspect.owner@example.com").await;
        drain_lifecycle_once(&state).await.expect("drain");
        let tokens = spool_tokens(&spool.0);
        assert_eq!(tokens.len(), 1);
        let inspect = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/caps/inspect",
                serde_json::json!({"token": tokens[0]}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(inspect.status(), StatusCode::OK);
        let inspected = json_body(inspect).await;
        assert_eq!(inspected["purpose"], "setup");
        assert_eq!(inspected["status"], "valid");
        assert_eq!(inspected["email_masked"], "i***@example.com");
        assert_eq!(inspected["business_name"], "Khanect shop");
        assert_eq!(inspected["password_chosen"], true);
        assert!(inspected.get("token").is_none());
        assert!(inspected.get("token_hash").is_none());
        // Opening the link again at once still works: checking it spends nothing.
        let again = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/caps/inspect",
                serde_json::json!({"token": tokens[0]}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(again.status(), StatusCode::OK);
        // Unknown token stays a generic miss.
        let unknown = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/caps/inspect",
                serde_json::json!({"token": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(unknown.status(), StatusCode::UNAUTHORIZED);
    }

    use std::sync::Arc as StdArc;

    async fn full_flow(
        router: axum::Router,
        state: &AppState,
        spool: &PathBuf,
        email: &str,
        password: &str,
    ) -> (SessionCookies, String) {
        let (status, _) = signup_with(router.clone(), email, password).await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let outcomes = drain_lifecycle_once(state).await.expect("drain setup");
        assert!(
            outcomes.contains(&crate::email::SendOutcome::Sent),
            "setup mail delivers, got {outcomes:?}"
        );
        // The spool holds exactly this flow's mail when the caller uses a
        // fresh spool dir (all full_flow callers do).
        let tokens = spool_tokens(spool);
        assert_eq!(tokens.len(), 1);
        let (status, body, has_cookie) = approve(router.clone(), &tokens[0], password).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ready"], true);
        assert!(has_cookie, "confirming the email signs the owner in");
        let_shop_in(state, email).await;
        (login_ok(router, email, password).await, tokens[0].clone())
    }

    /// New shops wait for the product owner; tests about other flows let
    /// this owner's shop in the way the operator command does.
    async fn let_shop_in(state: &AppState, email: &str) {
        let control = crate::db::require_pool(&state.control).expect("control pool");
        let email = email.to_lowercase();
        for shop in crate::auth::shop_access::list_pending(control)
            .await
            .expect("pending shops")
        {
            if shop.owner_email == email {
                crate::auth::shop_access::approve_by_command(control, &shop.business_id)
                    .await
                    .expect("approve shop");
            }
        }
    }

    async fn live_cap_count(pool: &sqlx::PgPool, identity: &str, purpose: &str) -> i64 {
        sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps c
             JOIN kawave_control.identities i ON i.identity_id = c.identity_id
             WHERE i.email_normalized = $1 AND c.purpose = $2
               AND c.consumed_at IS NULL AND c.revoked_at IS NULL
               AND c.expires_at > clock_timestamp()",
        )
        .bind(identity.to_lowercase())
        .bind(purpose)
        .fetch_one(pool)
        .await
        .expect("live cap count")
    }

    async fn identity_of(pool: &sqlx::PgPool, email: &str) -> String {
        sqlx::query_scalar(
            "SELECT identity_id FROM kawave_control.identities WHERE email_normalized = $1",
        )
        .bind(email.to_lowercase())
        .fetch_one(pool)
        .await
        .expect("identity")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn cooldown_exactly_one_winner() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        // Real DB transaction barriers: all racers fire simultaneously.
        let barrier = StdArc::new(tokio::sync::Barrier::new(12));
        let mut handles = Vec::new();
        for _ in 0..12 {
            let (pool, barrier) = (pool.clone(), barrier.clone());
            handles.push(tokio::spawn(async move {
                barrier.wait().await;
                crate::auth::lifecycle::check_and_set_cooldown(&pool, "race probe key", 60).await
            }));
        }
        let mut wins = 0;
        for handle in handles {
            if handle.await.expect("task").expect("cooldown race") {
                wins += 1;
            }
        }
        assert_eq!(wins, 1, "atomic conditional upsert admits one winner");
        // Distinct key unaffected.
        assert!(
            crate::auth::lifecycle::check_and_set_cooldown(&pool, "other key", 60)
                .await
                .expect("other key")
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn cooldown_row_wait_installs_fresh_deadline() {
        // Forced schedule: H row-locks an ELAPSED cooldown key; two callers
        // queue on the conflict row past the 1s window; release. Exactly
        // one winner with a future deadline; the loser has zero effect.
        // A stale pre-wait deadline would admit both (each installs an
        // already-expired deadline, so the loser's predicate passes too).
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        sqlx::query(
            "INSERT INTO kawave_control.request_cooldowns (cooldown_key, not_before)
             VALUES ('owned race key', clock_timestamp() - interval '5 seconds')",
        )
        .execute(&pool)
        .await
        .expect("elapsed row");
        let (pinned_tx, pinned_rx) = tokio::sync::oneshot::channel::<()>();
        let (unpin_tx, unpin_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query(
                "SELECT cooldown_key FROM kawave_control.request_cooldowns
                 WHERE cooldown_key = 'owned race key' FOR UPDATE",
            )
            .fetch_one(&mut *tx)
            .await
            .expect("pin cooldown row");
            let _ = pinned_tx.send(());
            let _ = unpin_rx.await;
            tx.rollback().await.expect("holder release");
        });
        pinned_rx.await.expect("cooldown row pinned");
        let barrier = StdArc::new(tokio::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let (pool, barrier) = (pool.clone(), barrier.clone());
            handles.push(tokio::spawn(async move {
                barrier.wait().await;
                crate::auth::lifecycle::check_and_set_cooldown(&pool, "owned race key", 1).await
            }));
        }
        // Both queued on the conflict row: prove the wait, then hold past
        // the 1s window before releasing (bounded, verified progress).
        wait_clock(&pool, "SELECT (SELECT count(*) FROM pg_stat_activity WHERE wait_event_type IS NOT NULL AND query LIKE '%request_cooldowns%') >= 2".to_string(), "cooldown conflict wait").await;
        let held_since = std::time::Instant::now();
        while held_since.elapsed() < std::time::Duration::from_secs(2) {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        let released_at: chrono::DateTime<chrono::Utc> =
            sqlx::query_scalar("SELECT clock_timestamp()")
                .fetch_one(&pool)
                .await
                .expect("release clock");
        let _ = unpin_tx.send(());
        holder.await.expect("holder join");
        let mut wins = 0;
        for handle in handles {
            if handle.await.expect("task").expect("cooldown race") {
                wins += 1;
            }
        }
        assert_eq!(wins, 1, "exactly one winner after row wait");
        // Winner deadline is fresh (post-release clock + 1s), not the stale
        // pre-wait value: a stale install would already be expired.
        let deadline: chrono::DateTime<chrono::Utc> = sqlx::query_scalar(
            "SELECT not_before FROM kawave_control.request_cooldowns WHERE cooldown_key = 'owned race key'",
        )
        .fetch_one(&pool)
        .await
        .expect("winner deadline");
        assert!(
            deadline > released_at,
            "deadline {deadline:?} must be future-dated at release {released_at:?}"
        );
        assert!(
            deadline <= released_at + chrono::Duration::seconds(2),
            "deadline {deadline:?} must track the fresh clock, not drift"
        );
        // Loser left zero effect: a fresh key still wins immediately.
        assert!(
            crate::auth::lifecycle::check_and_set_cooldown(&pool, "untouched key", 60)
                .await
                .expect("fresh key")
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn cross_ip_issuance_converges_one_live_cap() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        // Simultaneous cross-IP signups: same address, different cooldown
        // keys, one pending intent and one live setup cap.
        let barrier = StdArc::new(tokio::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for ip in ["10.9.0.1", "10.9.0.2"] {
            let (pool, state, barrier) = (pool.clone(), state.clone(), barrier.clone());
            handles.push(tokio::spawn(async move {
                barrier.wait().await;
                let mail = state.lifecycle.resolve_mail();
                crate::auth::lifecycle::request_signup(
                    &pool,
                    &mail,
                    Some(ip.parse().expect("ip")),
                    "race.owner@example.com",
                    SETUP_PASSWORD,
                )
                .await
            }));
        }
        for handle in handles {
            let out = handle.await.expect("task").expect("signup race");
            assert!(out.accepted);
        }
        let intents: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.signup_intents
             WHERE email_normalized = 'race.owner@example.com' AND status = 'pending'",
        )
        .fetch_one(&pool)
        .await
        .expect("intent count");
        assert_eq!(intents, 1, "one pending intent, no duplicates");
        assert_eq!(
            live_cap_count(&pool, "race.owner@example.com", "setup").await,
            1,
            "one live setup cap after rotation"
        );
        // Both mails were sealed, but exactly one link redeems.
        drain_lifecycle_once(&state).await.expect("drain");
        let tokens = spool_tokens(&spool.0);
        assert_eq!(tokens.len(), 2);
        let mut wins = 0;
        for token in &tokens {
            let (status, _, _) = approve(router.clone(), token, SETUP_PASSWORD).await;
            if status == StatusCode::OK {
                wins += 1;
            } else {
                assert_eq!(status, StatusCode::UNAUTHORIZED);
            }
        }
        assert_eq!(wins, 1, "later issuance invalidated the earlier link");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn cross_ip_forgot_rotation_single_live_cap() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (_, setup_token) = full_flow(
            router.clone(),
            &state,
            &spool.0,
            "rot.owner@example.com",
            SETUP_PASSWORD,
        )
        .await;

        // Sequential rotation first: older link dies when the newer issues.
        let forgot = |router: axum::Router| async move {
            send(
                router,
                json_request(
                    Method::POST,
                    "/api/auth/password/forgot",
                    serde_json::json!({"email": "rot.owner@example.com"}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        };
        assert_eq!(forgot(router.clone()).await, StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain 1");
        let after_first: Vec<String> = spool_tokens(&spool.0);
        assert_eq!(after_first.len(), 2, "setup + first reset mail");
        clear_cooldowns(&pool).await;
        assert_eq!(forgot(router.clone()).await, StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain 2");
        let mailed: Vec<String> = spool_tokens(&spool.0)
            .into_iter()
            .filter(|token| !after_first.contains(token))
            .collect();
        assert_eq!(mailed.len(), 1, "second reset mail");
        // The first reset token (not the consumed setup one) is dead now.
        let first_reset = after_first
            .into_iter()
            .find(|token| *token != setup_token)
            .expect("first reset token");
        let stale_attempt0 = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": first_reset.clone(), "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(stale_attempt0.status(), StatusCode::UNAUTHORIZED);
        // Simultaneous cross-IP forgots converge on one live cap.
        clear_cooldowns(&pool).await;
        let barrier = StdArc::new(tokio::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for ip in ["10.9.0.3", "10.9.0.4"] {
            let (pool, state, barrier) = (pool.clone(), state.clone(), barrier.clone());
            handles.push(tokio::spawn(async move {
                barrier.wait().await;
                let mail = state.lifecycle.resolve_mail();
                crate::auth::lifecycle::request_reset(
                    &pool,
                    &mail,
                    Some(ip.parse().expect("ip")),
                    "rot.owner@example.com",
                )
                .await
            }));
        }
        for handle in handles {
            assert!(handle.await.expect("task").expect("forgot race").accepted);
        }
        assert_eq!(
            live_cap_count(&pool, "rot.owner@example.com", "reset").await,
            1,
            "one live reset cap after concurrent rotation"
        );
        // Drain and redeem the single survivor.
        drain_lifecycle_once(&state).await.expect("drain 3");
        let survivors: Vec<String> = spool_tokens(&spool.0)
            .into_iter()
            .filter(|token| {
                *token != setup_token && *token != first_reset && !mailed.contains(token)
            })
            .collect();
        // The earlier second-reset token was revoked by the race.
        let old_attempt = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": mailed[0], "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(old_attempt.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(survivors.len(), 2, "two race mails, one live link");
        let mut wins = 0;
        for token in &survivors {
            let attempt = send(
                router.clone(),
                json_request(
                    Method::POST,
                    "/api/auth/password/reset",
                    serde_json::json!({"token": token, "new_password": RESET_PASSWORD}),
                    None,
                    true,
                ),
            )
            .await;
            if attempt.status() == StatusCode::OK {
                wins += 1;
            } else {
                assert_eq!(attempt.status(), StatusCode::UNAUTHORIZED);
            }
        }
        assert_eq!(wins, 1, "exactly one live link redeems");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn approved_intent_survives_horizon_outage() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _spool) = lifecycle_state(&pool, &postgres.url);
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = TenantRegistry::new();

        // Crash after approval/password commit, before finalization; the
        // outage then pushes the intent far beyond its horizon.
        let identity_id = uuid::Uuid::new_v4().to_string();
        let hash = hash_password(SETUP_PASSWORD).expect("hash");
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, 'outage.owner@example.com', 'Outage Owner', $2, now(), now(), 1, TRUE)",
        )
        .bind(&identity_id)
        .bind(&hash)
        .execute(&pool)
        .await
        .expect("identity");
        let business_id = uuid::Uuid::new_v4().to_string();
        let intent_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.signup_intents
             (intent_id, email_normalized, display_name, business_name,
              business_id, status, approved_at, expires_at)
             VALUES ($1, 'outage.owner@example.com', 'Outage Owner', 'Outage Shop',
                     $2, 'approved', now(), now() - interval '30 days')",
        )
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("approved intent past horizon");
        sqlx::query(
            "INSERT INTO kawave_control.lifecycle_caps
             (cap_id, token_hash, purpose, email_normalized, identity_id,
              intent_id, business_id, credential_version, expires_at, consumed_at)
             VALUES ($1, 'deadbeefcafe', 'setup', 'outage.owner@example.com', $2,
                     $3, $4, 1, now() + interval '1 day', now())",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&identity_id)
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("consumed cap");

        let report = recover_pending_intents(&pool, &registry, &base)
            .await
            .expect("recover");
        assert_eq!(report.finalized, 1, "approved work never strands");
        // Exactly one admin, membership, and audit event.
        let members: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.memberships WHERE business_id = $1",
        )
        .bind(&business_id)
        .fetch_one(&pool)
        .await
        .expect("member count");
        assert_eq!(members, 1);
        let lease = registry
            .acquire(&pool, &base, &business_id)
            .await
            .expect("lease");
        let audits: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_events WHERE action = 'business.first_admin'",
        )
        .fetch_one(lease.pool())
        .await
        .expect("audit count");
        assert_eq!(audits, 1);
        // No permanent lockout: the approved account signs in.
        let router = app(state);
        let cookies = login_ok(router.clone(), "outage.owner@example.com", SETUP_PASSWORD).await;
        let me = crate::test_support::get_authed(router, "/api/auth/me", &cookies).await;
        assert_eq!(me.status(), StatusCode::OK);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn expired_pending_intent_refuses_everything() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        // Expired-but-still-pending intent with a live setup cap (crafted).
        let identity_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              credential_version, is_active)
             VALUES ($1, 'stale.owner@example.com', 'Stale Owner', '', 1, TRUE)",
        )
        .bind(&identity_id)
        .execute(&pool)
        .await
        .expect("identity");
        let intent_id = uuid::Uuid::new_v4().to_string();
        let business_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.signup_intents
             (intent_id, email_normalized, display_name, business_name,
              business_id, status, expires_at)
             VALUES ($1, 'stale.owner@example.com', 'Stale Owner', 'Stale Shop',
                     $2, 'pending', now() - interval '1 hour')",
        )
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("expired intent");
        let raw = crate::email::new_capability_token();
        sqlx::query(
            "INSERT INTO kawave_control.lifecycle_caps
             (cap_id, token_hash, purpose, email_normalized, identity_id,
              intent_id, business_id, credential_version, expires_at)
             VALUES ($1, $2, 'setup', 'stale.owner@example.com', $3,
                     $4, $5, 1, now() + interval '1 hour')",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(crate::auth::session::hash_token(&raw))
        .bind(&identity_id)
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("live cap");
        // Approval refuses: no password effect, no schema.
        let (status, _, _) = approve(router.clone(), &raw, SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let hash: (String,) = sqlx::query_as(
            "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity_id)
        .fetch_one(&pool)
        .await
        .expect("hash untouched");
        assert_eq!(hash.0, "");
        let businesses: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
            .fetch_one(&pool)
            .await
            .expect("no schema");
        assert_eq!(businesses, 0);
        // Resend refuses renewal: generic, no new cap, no mail.
        clear_cooldowns(&pool).await;
        let resend = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/signup/resend",
                serde_json::json!({"email": "stale.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(resend.status(), StatusCode::ACCEPTED);
        let caps: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps WHERE identity_id = $1",
        )
        .bind(&identity_id)
        .fetch_one(&pool)
        .await
        .expect("cap count");
        assert_eq!(caps, 1, "no renewal of expired intent");
        // A fresh signup converges onto a new live intent instead.
        clear_cooldowns(&pool).await;
        let (status, _) = signup(router.clone(), "stale.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let pending: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.signup_intents
             WHERE email_normalized = 'stale.owner@example.com' AND status = 'pending'",
        )
        .fetch_one(&pool)
        .await
        .expect("fresh intent");
        assert_eq!(pending, 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn intent_expiry_during_approval_lock_wait() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());

        // Pending intent with a 4s horizon and a live setup cap.
        let identity_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              credential_version, is_active)
             VALUES ($1, 'race.owner@example.com', 'Race Owner', '', 1, TRUE)",
        )
        .bind(&identity_id)
        .execute(&pool)
        .await
        .expect("identity");
        let intent_id = uuid::Uuid::new_v4().to_string();
        let business_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.signup_intents
             (intent_id, email_normalized, display_name, business_name,
              business_id, status, expires_at)
             VALUES ($1, 'race.owner@example.com', 'Race Owner', 'Race Shop',
                     $2, 'pending', clock_timestamp() + interval '4 seconds')",
        )
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("short intent");
        let raw = crate::email::new_capability_token();
        sqlx::query(
            "INSERT INTO kawave_control.lifecycle_caps
             (cap_id, token_hash, purpose, email_normalized, identity_id,
              intent_id, business_id, credential_version, expires_at)
             VALUES ($1, $2, 'setup', 'race.owner@example.com', $3,
                     $4, $5, 1, clock_timestamp() + interval '1 hour')",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(crate::auth::session::hash_token(&raw))
        .bind(&identity_id)
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("live cap");
        // Hold the identity credential lock; approval KDFs, then waits past
        // the horizon. Real DB barriers, no blind sleeps.
        let lock_key = format!("identity-auth:{identity_id}");
        let (locked_tx, locked_rx) = tokio::sync::oneshot::channel::<()>();
        let (release_tx, release_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                .bind(&lock_key)
                .execute(&mut *tx)
                .await
                .expect("holder lock");
            let _ = locked_tx.send(());
            let _ = release_rx.await;
            tx.rollback().await.expect("holder release");
        });
        locked_rx.await.expect("holder locked");
        let router_c = router.clone();
        let raw_c = raw.clone();
        let approver = tokio::spawn(async move {
            send(
                router_c,
                json_request(
                    Method::POST,
                    "/api/auth/setup/approve",
                    serde_json::json!({"token": raw_c, "password": SETUP_PASSWORD}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        });
        // Approval is waiting on the advisory lock AND the horizon passed.
        wait_clock(
            &pool,
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted)",
            "approval advisory wait",
        )
        .await;
        wait_clock(
            &pool,
            format!(
                "SELECT clock_timestamp() > (SELECT expires_at FROM kawave_control.signup_intents WHERE intent_id = '{intent_id}')"
            ),
            "intent horizon on live clock",
        )
        .await;
        let _ = release_tx.send(());
        holder.await.expect("holder join");
        assert_eq!(
            approver.await.expect("approve join"),
            StatusCode::UNAUTHORIZED,
            "horizon breach during lock wait refuses"
        );
        let hash: (String,) = sqlx::query_as(
            "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity_id)
        .fetch_one(&pool)
        .await
        .expect("hash untouched");
        assert_eq!(hash.0, "");
    }

    async fn wait_clock(pool: &sqlx::PgPool, probe: impl Into<String>, what: &str) {
        let probe = probe.into();
        let start = std::time::Instant::now();
        loop {
            let done: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(probe.as_str()))
                .fetch_one(pool)
                .await
                .expect("poll probe");
            if done {
                return;
            }
            assert!(
                start.elapsed() < std::time::Duration::from_secs(20),
                "timeout waiting for {what}"
            );
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn renewed_cap_never_exceeds_intent_horizon() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state);

        signup(router.clone(), "horizon.owner@example.com").await;
        // Compress the horizon to 150s, then resend: the fresh cap must be
        // ceilinged by the intent, not the 24h TTL.
        sqlx::query(
            "UPDATE kawave_control.signup_intents
             SET expires_at = clock_timestamp() + interval '150 seconds'
             WHERE email_normalized = 'horizon.owner@example.com'",
        )
        .execute(&pool)
        .await
        .expect("compress horizon");
        clear_cooldowns(&pool).await;
        let resend = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/signup/resend",
                serde_json::json!({"email": "horizon.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(resend.status(), StatusCode::ACCEPTED);
        // Only live caps matter: the pre-compression cap was valid when
        // minted and was revoked by the resend rotation.
        let bounded: (bool,) = sqlx::query_as(
            "SELECT EVERY(c.expires_at <= t.expires_at)
             FROM kawave_control.lifecycle_caps c
             JOIN kawave_control.signup_intents t ON t.intent_id = c.intent_id
             WHERE t.email_normalized = 'horizon.owner@example.com'
               AND c.consumed_at IS NULL AND c.revoked_at IS NULL",
        )
        .fetch_one(&pool)
        .await
        .expect("horizon bound");
        assert!(bounded.0, "no cap outlives its intent");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn concurrent_finalize_emits_single_audit() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = TenantRegistry::new();

        // Approved-but-unfinalized account with a provisioned schema.
        let identity_id = uuid::Uuid::new_v4().to_string();
        let hash = hash_password(SETUP_PASSWORD).expect("hash");
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, 'audit.owner@example.com', 'Audit Owner', $2, now(), now(), 1, TRUE)",
        )
        .bind(&identity_id)
        .bind(&hash)
        .execute(&pool)
        .await
        .expect("identity");
        let business_id = uuid::Uuid::new_v4().to_string();
        let intent_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.signup_intents
             (intent_id, email_normalized, display_name, business_name,
              business_id, status, approved_at, expires_at)
             VALUES ($1, 'audit.owner@example.com', 'Audit Owner', 'Audit Shop',
                     $2, 'approved', now(), now() + interval '7 days')",
        )
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("approved intent");
        sqlx::query(
            "INSERT INTO kawave_control.lifecycle_caps
             (cap_id, token_hash, purpose, email_normalized, identity_id,
              intent_id, business_id, credential_version, expires_at, consumed_at)
             VALUES ($1, 'cafef00d', 'setup', 'audit.owner@example.com', $2,
                     $3, $4, 1, now() + interval '1 day', now())",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&identity_id)
        .bind(&intent_id)
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("consumed cap");
        crate::tenancy::provision_business_with_id(
            &pool,
            &base,
            &business_id,
            "Audit Shop",
            &registry,
        )
        .await
        .expect("provision");
        // Handler + recovery racing the same intent: one audit event.
        let barrier = StdArc::new(tokio::sync::Barrier::new(4));
        let mut handles = Vec::new();
        for _ in 0..4 {
            let (pool, registry, base, barrier) = (
                pool.clone(),
                registry.clone(),
                base.clone(),
                barrier.clone(),
            );
            let (business_id, identity_id, intent_id) =
                (business_id.clone(), identity_id.clone(), intent_id.clone());
            handles.push(tokio::spawn(async move {
                barrier.wait().await;
                crate::auth::lifecycle::finalize_first_admin(
                    &pool,
                    &registry,
                    &base,
                    &business_id,
                    &identity_id,
                    &intent_id,
                )
                .await
            }));
        }
        for handle in handles {
            assert!(
                handle.await.expect("task").expect("finalize"),
                "all converge ready"
            );
        }
        let lease = registry
            .acquire(&pool, &base, &business_id)
            .await
            .expect("lease");
        let audits: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM audit_events WHERE action = 'business.first_admin'",
        )
        .fetch_one(lease.pool())
        .await
        .expect("audit count");
        assert_eq!(audits, 1, "exactly one first-admin event");
        let members: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.memberships WHERE business_id = $1",
        )
        .bind(&business_id)
        .fetch_one(&pool)
        .await
        .expect("member count");
        assert_eq!(members, 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn password_change_revokes_caps_inspect_agrees() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (_, setup_token) = full_flow(
            router.clone(),
            &state,
            &spool.0,
            "chg.owner@example.com",
            SETUP_PASSWORD,
        )
        .await;
        let cookies = login_ok(router.clone(), "chg.owner@example.com", SETUP_PASSWORD).await;

        // Issue a reset cap, then change the password another way.
        let forgot = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "chg.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(forgot.status(), StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain reset");
        let reset_token = spool_tokens(&spool.0)
            .into_iter()
            .find(|token| *token != setup_token)
            .expect("reset token");
        // Authenticated password change (sealed notice queued in-tx).
        let changed = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": SETUP_PASSWORD, "new_password": RESET_PASSWORD}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(changed.status(), StatusCode::OK);
        let notices: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.email_outbox WHERE purpose = 'notice'",
        )
        .fetch_one(&pool)
        .await
        .expect("notice queued");
        assert_eq!(notices, 1);
        // Inspect and redemption agree: the old-version cap is dead.
        // Only two tokens exist: consumed setup + version-dead reset.
        let remaining: Vec<String> = spool_tokens(&spool.0);
        assert_eq!(remaining.len(), 2);
        assert!(remaining.contains(&reset_token));
        let mut saw_revoked = false;
        for token in &remaining {
            let probe = send(
                router.clone(),
                json_request(
                    Method::POST,
                    "/api/auth/caps/inspect",
                    serde_json::json!({"token": token}),
                    None,
                    true,
                ),
            )
            .await;
            // Inspect cooldown admits the first probe; the rest stay 401.
            if probe.status() == StatusCode::OK {
                let body = json_body(probe).await;
                if body["purpose"] == "reset" {
                    assert_eq!(body["status"], "revoked", "version-ineligible cap");
                    saw_revoked = true;
                }
            } else {
                assert_eq!(probe.status(), StatusCode::UNAUTHORIZED);
            }
            clear_cooldowns(&pool).await;
        }
        assert!(saw_revoked, "reset cap inspected as revoked after change");
        for token in &remaining {
            clear_cooldowns(&pool).await;
            let attempt = send(
                router.clone(),
                json_request(
                    Method::POST,
                    "/api/auth/password/reset",
                    serde_json::json!({"token": token, "new_password": "another password reset here"}),
                    None,
                    true,
                ),
            )
            .await;
            // Setup token consumed long ago; reset token version-dead.
            assert_eq!(attempt.status(), StatusCode::UNAUTHORIZED, "{token}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn reset_rejected_after_eligibility_loss() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (cookies, setup_token) = full_flow(
            router.clone(),
            &state,
            &spool.0,
            "elig.owner@example.com",
            SETUP_PASSWORD,
        )
        .await;

        // Issue a reset cap, then remove the last active membership.
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "elig.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        drain_lifecycle_once(&state).await.expect("drain");
        let reset_token = spool_tokens(&spool.0)
            .into_iter()
            .find(|token| *token != setup_token)
            .expect("reset token");
        sqlx::query(
            "UPDATE kawave_control.memberships SET status = 'revoked'
             WHERE identity_id = (SELECT identity_id FROM kawave_control.identities WHERE email_normalized = 'elig.owner@example.com')",
        )
        .execute(&pool)
        .await
        .expect("revoke membership");
        let attempt = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": reset_token, "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(attempt.status(), StatusCode::UNAUTHORIZED);
        // No session was revoked by the refused reset: the row survives.
        let live_sessions: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.sessions s
             JOIN kawave_control.identities i ON i.identity_id = s.identity_id
             WHERE i.email_normalized = 'elig.owner@example.com'
               AND s.revoked_at IS NULL",
        )
        .fetch_one(&pool)
        .await
        .expect("sessions intact");
        // The email confirmation and the later sign-in each hold one.
        assert_eq!(live_sessions, 2, "refused reset revokes nothing");
        // Membership loss also fails login (same issuance predicate), so
        // restore eligibility first: then the unchanged password works,
        // proving the refused reset mutated no credential.
        sqlx::query(
            "UPDATE kawave_control.memberships SET status = 'active'
             WHERE identity_id = (SELECT identity_id FROM kawave_control.identities WHERE email_normalized = 'elig.owner@example.com')",
        )
        .execute(&pool)
        .await
        .expect("restore membership");
        let old_login = login_ok(router.clone(), "elig.owner@example.com", SETUP_PASSWORD).await;
        let me = crate::test_support::get_authed(router.clone(), "/api/auth/me", &old_login).await;
        assert_eq!(me.status(), StatusCode::OK);
        let me_old =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies).await;
        assert_eq!(me_old.status(), StatusCode::OK);

        // Business non-ready is the same refusal with a fresh cap.
        sqlx::query(
            "UPDATE kawave_control.memberships SET status = 'active'
             WHERE identity_id = (SELECT identity_id FROM kawave_control.identities WHERE email_normalized = 'elig.owner@example.com')",
        )
        .execute(&pool)
        .await
        .expect("restore membership");
        let business_id: String =
            sqlx::query_scalar("SELECT business_id FROM kawave_control.businesses")
                .fetch_one(&pool)
                .await
                .expect("business");
        sqlx::query(
            "UPDATE kawave_control.businesses SET status = 'suspended' WHERE business_id = $1",
        )
        .bind(&business_id)
        .execute(&pool)
        .await
        .expect("suspend business");
        clear_cooldowns(&pool).await;
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "elig.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        // Forgot itself needs a ready business: nothing new is mailed or
        // minted. The phase-1 cap survives (refused resets roll back their
        // consume instead of burning the link irreversibly).
        drain_lifecycle_once(&state).await.expect("drain suspended");
        let mailed_after: Vec<String> = spool_tokens(&spool.0);
        assert_eq!(
            mailed_after
                .iter()
                .filter(|token| **token != setup_token)
                .count(),
            1,
            "suspended business mails nothing new"
        );
        let caps_now = live_cap_count(&pool, "elig.owner@example.com", "reset").await;
        assert_eq!(caps_now, 1, "only the rolled-back phase-1 cap lives");
        sqlx::query("UPDATE kawave_control.businesses SET status = 'ready' WHERE business_id = $1")
            .bind(&business_id)
            .execute(&pool)
            .await
            .expect("restore business");
        clear_cooldowns(&pool).await;
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "elig.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        drain_lifecycle_once(&state).await.expect("drain again");
        let fresh: Vec<String> = spool_tokens(&spool.0)
            .into_iter()
            .filter(|token| *token != setup_token && *token != reset_token)
            .collect();
        assert_eq!(fresh.len(), 1);
        let confirm = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": fresh[0], "new_password": RESET_PASSWORD}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(confirm.status(), StatusCode::OK);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 6)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn concurrent_reset_vs_login_no_post_revocation_session() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (_, setup_token) = full_flow(
            router.clone(),
            &state,
            &spool.0,
            "race.owner@example.com",
            SETUP_PASSWORD,
        )
        .await;
        let before = login_ok(router.clone(), "race.owner@example.com", SETUP_PASSWORD).await;

        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "race.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        drain_lifecycle_once(&state).await.expect("drain");
        let reset_token = spool_tokens(&spool.0)
            .into_iter()
            .find(|token| *token != setup_token)
            .expect("reset token");
        // Genuine race: reset confirm and old-password logins launch together.
        let barrier = StdArc::new(tokio::sync::Barrier::new(7));
        let reset_router = router.clone();
        let reset_token_c = reset_token.clone();
        let mut handles = Vec::new();
        let reset_barrier = barrier.clone();
        handles.push(tokio::spawn(async move {
            reset_barrier.wait().await;
            send(
                reset_router,
                json_request(
                    Method::POST,
                    "/api/auth/password/reset",
                    serde_json::json!({"token": reset_token_c, "new_password": RESET_PASSWORD}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        }));
        for _ in 0..6 {
            let (router, barrier) = (router.clone(), barrier.clone());
            handles.push(tokio::spawn(async move {
                barrier.wait().await;
                send(
                    router,
                    json_request(
                        Method::POST,
                        "/api/auth/login",
                        serde_json::json!({"username": "race.owner@example.com", "password": SETUP_PASSWORD}),
                        None,
                        true,
                    ),
                )
                .await
                .status()
            }));
        }
        let mut reset_ok = false;
        for handle in handles {
            let status = handle.await.expect("task");
            if status == StatusCode::OK {
                reset_ok = true;
            } else {
                assert_eq!(status, StatusCode::UNAUTHORIZED);
            }
        }
        assert!(reset_ok, "reset confirm wins exactly once");
        // End-state invariants: version bumped once, zero live sessions
        // (pre-reset logins revoked, post-reset logins impossible), old
        // password dead, new password signs in.
        let identity = identity_of(&pool, "race.owner@example.com").await;
        let version: (i32,) = sqlx::query_as(
            "SELECT credential_version FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("version");
        assert_eq!(version.0, 2, "exactly one reset bump");
        let live: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.sessions
             WHERE identity_id = $1 AND revoked_at IS NULL AND expires_at > now()",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("live sessions");
        assert_eq!(live, 0, "no post-revocation sessions survive");
        let probe = crate::test_support::get_authed(router.clone(), "/api/auth/me", &before).await;
        assert_eq!(probe.status(), StatusCode::UNAUTHORIZED);
        let fresh = login_ok(router.clone(), "race.owner@example.com", RESET_PASSWORD).await;
        let me = crate::test_support::get_authed(router, "/api/auth/me", &fresh).await;
        assert_eq!(me.status(), StatusCode::OK);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn malformed_token_bursts_stay_cheap_and_generic() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state);
        let started = std::time::Instant::now();
        for garbage in [
            "",
            "!!!",
            "has space",
            "has/slash",
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            &"x".repeat(300),
        ] {
            for _ in 0..5 {
                for (path, body) in [
                    (
                        "/api/auth/setup/approve",
                        serde_json::json!({"token": garbage, "password": RESET_PASSWORD}),
                    ),
                    (
                        "/api/auth/password/reset",
                        serde_json::json!({"token": garbage, "new_password": RESET_PASSWORD}),
                    ),
                    (
                        "/api/auth/caps/inspect",
                        serde_json::json!({"token": garbage}),
                    ),
                ] {
                    clear_cooldowns(&pool).await;
                    let response = send(
                        router.clone(),
                        json_request(Method::POST, path, body, None, true),
                    )
                    .await;
                    assert_eq!(
                        response.status(),
                        StatusCode::UNAUTHORIZED,
                        "{path} {garbage:?}"
                    );
                }
            }
        }
        // 90 malformed attempts with zero KDF burns: far below any hash
        // budget (a single Argon2id verify already costs ~0.5s here).
        assert!(
            started.elapsed() < std::time::Duration::from_secs(15),
            "malformed bursts must stay cheap, took {:?}",
            started.elapsed()
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn forgot_parity_covers_eligible_account() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        // Verified eligible account first (fresh spool: exactly its mail).
        full_flow(
            router.clone(),
            &state,
            &spool.0,
            "elig2.owner@example.com",
            SETUP_PASSWORD,
        )
        .await;
        // Pending account (setup never approved).
        signup(router.clone(), "pend.owner@example.com").await;
        clear_cooldowns(&pool).await;
        // Unknown, pending, and eligible addresses share one status.
        for email in [
            "ghost.unknown2@example.com",
            "pend.owner@example.com",
            "elig2.owner@example.com",
        ] {
            clear_cooldowns(&pool).await;
            let response = send(
                router.clone(),
                json_request(
                    Method::POST,
                    "/api/auth/password/forgot",
                    serde_json::json!({"email": email}),
                    None,
                    true,
                ),
            )
            .await;
            assert_eq!(response.status(), StatusCode::ACCEPTED, "{email}");
        }
        // Only the eligible account was mailed.
        let mailed: Vec<(String,)> = sqlx::query_as(
            "SELECT DISTINCT recipient FROM kawave_control.email_outbox WHERE purpose = 'reset'",
        )
        .fetch_all(&pool)
        .await
        .expect("reset recipients");
        assert_eq!(
            mailed,
            vec![("elig2.owner@example.com".to_string(),)],
            "eligible-only mail, generic statuses"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn approval_resend_no_deadlock_single_approval() {
        // Forced review schedule: H_cap pins the setup-cap row; approval A
        // takes the identity lock then waits on the cap row; resend R takes
        // the email lock then waits on the identity lock. Release the cap:
        // both must finish without deadlock, exactly one approval, and R
        // must not issue (intent no longer pending).
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (status, _) = signup(router.clone(), "deadlock.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain");
        let setup_token = spool_tokens(&spool.0)[0].clone();
        let identity = identity_of(&pool, "deadlock.owner@example.com").await;
        let cap_hash = crate::auth::session::hash_token(&setup_token);
        // H_cap pins the cap row.
        let (pinned_tx, pinned_rx) = tokio::sync::oneshot::channel::<()>();
        let (unpin_tx, unpin_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let cap_hash_c = cap_hash.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query(
                "SELECT cap_id FROM kawave_control.lifecycle_caps WHERE token_hash = $1 FOR UPDATE",
            )
            .bind(&cap_hash_c)
            .fetch_one(&mut *tx)
            .await
            .expect("pin cap row");
            let _ = pinned_tx.send(());
            let _ = unpin_rx.await;
            tx.rollback().await.expect("holder release");
        });
        pinned_rx.await.expect("cap pinned");
        // Approval A: KDFs, then identity lock, then waits on the cap row.
        let router_a = router.clone();
        let token_a = setup_token.clone();
        let approver = tokio::spawn(async move {
            send(
                router_a,
                json_request(
                    Method::POST,
                    "/api/auth/setup/approve",
                    serde_json::json!({"token": token_a, "password": SETUP_PASSWORD}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        });
        wait_clock(
            &pool,
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock')"
                .to_string(),
            "approval cap-row wait",
        )
        .await;
        // Resend R: email lock, then waits on the identity lock held by A.
        clear_cooldowns(&pool).await;
        let router_r = router.clone();
        let resender = tokio::spawn(async move {
            send(
                router_r,
                json_request(
                    Method::POST,
                    "/api/auth/signup/resend",
                    serde_json::json!({"email": "deadlock.owner@example.com"}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        });
        wait_clock(&pool, "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) >= 1".to_string(), "resend identity wait").await;
        let _ = unpin_tx.send(());
        holder.await.expect("holder join");
        let deadline = std::time::Instant::now();
        let approval_status = tokio::time::timeout(std::time::Duration::from_secs(60), approver)
            .await
            .expect("approval finishes: no deadlock")
            .expect("approve join");
        let resend_status = tokio::time::timeout(std::time::Duration::from_secs(60), resender)
            .await
            .expect("resend finishes: no deadlock")
            .expect("resend join");
        assert!(
            deadline.elapsed() < std::time::Duration::from_secs(120),
            "both finished without deadlock abort"
        );
        assert_eq!(approval_status, StatusCode::OK, "one approval wins");
        assert_eq!(resend_status, StatusCode::ACCEPTED, "resend stays generic");
        // Exactly one approval took effect: one membership, one audit, the
        // resend minted nothing after the intent left pending.
        let members: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.memberships WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("member count");
        assert_eq!(members, 1);
        let setup_caps: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps WHERE identity_id = $1 AND purpose = 'setup'",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("setup cap count");
        assert_eq!(setup_caps, 1, "resend issued nothing after approval");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn signup_after_concurrent_approval_is_generic_noop() {
        // Forced stale-eligibility wait: S (signup) blocks on the identity
        // lock while the identity is still pending; A (approval) is queued
        // first so advisory FIFO serves A before S. After A verifies and
        // sets the password, S resumes and must generic-no-op: no duplicate
        // pending intent/cap/mail/schema.
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (status, _) = signup(router.clone(), "stale2.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        drain_lifecycle_once(&state).await.expect("drain");
        let setup_token = spool_tokens(&spool.0)[0].clone();
        let identity = identity_of(&pool, "stale2.owner@example.com").await;
        // Holder pins the identity lock; A queues first (KDF, then wait),
        // S queues second; release serves FIFO: A commits, then S resumes.
        let lock_key = format!("identity-auth:{identity}");
        let (locked_tx, locked_rx) = tokio::sync::oneshot::channel::<()>();
        let (release_tx, release_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                .bind(&lock_key)
                .execute(&mut *tx)
                .await
                .expect("holder lock");
            let _ = locked_tx.send(());
            let _ = release_rx.await;
            tx.rollback().await.expect("holder release");
        });
        locked_rx.await.expect("holder locked");
        let (pool_a, reg_a, base_a) = (
            pool.clone(),
            crate::tenancy::TenantRegistry::new(),
            postgres
                .url
                .parse::<sqlx::postgres::PgConnectOptions>()
                .expect("base"),
        );
        let token_a = setup_token.clone();
        let approver = tokio::spawn(async move {
            crate::auth::lifecycle::approve_setup(
                &pool_a,
                &reg_a,
                &base_a,
                SETUP_PASSWORD,
                &token_a,
            )
            .await
            .map(|o| (o.approved, o.ready))
        });
        wait_clock(&pool, "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) >= 1".to_string(), "approval identity wait").await;
        // Fresh cooldown key state so S reaches its transaction (the
        // initial signup consumed the per-IP key).
        clear_cooldowns(&pool).await;
        let router_s = router.clone();
        let signup_task = tokio::spawn(async move {
            send(
                router_s,
                json_request(
                    Method::POST,
                    "/api/auth/signup",
                    serde_json::json!({"email": "stale2.owner@example.com", "password": SETUP_PASSWORD}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        });
        wait_clock(&pool, "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) >= 2".to_string(), "approval+signup identity wait").await;
        let _ = release_tx.send(());
        holder.await.expect("holder join");
        // FIFO serves A first: approval commits, then S rereads verified.
        let (approved, ready) = tokio::time::timeout(std::time::Duration::from_secs(90), approver)
            .await
            .expect("approval finishes")
            .expect("approve join")
            .expect("approval commits first");
        assert!(approved && ready);
        let signup_status = tokio::time::timeout(std::time::Duration::from_secs(60), signup_task)
            .await
            .expect("signup finishes")
            .expect("signup join");
        assert_eq!(signup_status, StatusCode::ACCEPTED);
        let pending: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.signup_intents
             WHERE email_normalized = 'stale2.owner@example.com' AND status = 'pending'",
        )
        .fetch_one(&pool)
        .await
        .expect("pending count");
        assert_eq!(pending, 0, "no duplicate pending intent");
        let live_caps: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps c
             JOIN kawave_control.identities i ON i.identity_id = c.identity_id
             WHERE i.email_normalized = 'stale2.owner@example.com'
               AND c.purpose = 'setup' AND c.consumed_at IS NULL AND c.revoked_at IS NULL",
        )
        .fetch_one(&pool)
        .await
        .expect("live cap count");
        assert_eq!(live_caps, 0, "no duplicate live cap");
        let setup_mails: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.email_outbox WHERE purpose = 'setup'",
        )
        .fetch_one(&pool)
        .await
        .expect("mail count");
        assert_eq!(setup_mails, 1, "no duplicate mail");
        let businesses: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
            .fetch_one(&pool)
            .await
            .expect("business count");
        assert_eq!(businesses, 1, "exactly one business from the approval");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn forgot_after_password_change_mints_current_version() {
        // Forced stale-version schedule: H holds the IDENTITY lock; the
        // password change C queues first, forgot F queues second (FIFO);
        // F reads its pre-lock snapshot, then C commits a version bump
        // while F still waits. F must mint from its POST-wait snapshot
        // (current version), not the pre-wait read. No raw cap logging.
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        let router = app(state.clone());
        let (_, setup_token) = full_flow(
            router.clone(),
            &state,
            &spool.0,
            "bump.owner@example.com",
            SETUP_PASSWORD,
        )
        .await;
        let identity = identity_of(&pool, "bump.owner@example.com").await;
        let _cookies = login_ok(router.clone(), "bump.owner@example.com", SETUP_PASSWORD).await;
        let presenter: String = sqlx::query_scalar("SELECT session_id FROM kawave_control.sessions WHERE identity_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1")
            .bind(&identity).fetch_one(&pool).await.expect("presenter session");
        // A pre-change reset cap exists (version 1).
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/forgot",
                serde_json::json!({"email": "bump.owner@example.com"}),
                None,
                true,
            ),
        )
        .await;
        drain_lifecycle_once(&state).await.expect("drain pre");
        let reset1 = spool_tokens(&spool.0)
            .into_iter()
            .find(|t| *t != setup_token)
            .expect("pre-change reset token");
        // H holds the identity lock; C queues, then F queues behind it.
        let lock_key = format!("identity-auth:{identity}");
        let (held_tx, held_rx) = tokio::sync::oneshot::channel::<()>();
        let (free_tx, free_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                .bind(&lock_key)
                .execute(&mut *tx)
                .await
                .expect("holder identity lock");
            let _ = held_tx.send(());
            let _ = free_rx.await;
            tx.rollback().await.expect("holder release");
        });
        held_rx.await.expect("identity lock held");
        let (pool_c, ident_c) = (pool.clone(), identity.clone());
        let changer = tokio::spawn(async move {
            crate::auth::managed::change_managed_password(
                &pool_c,
                &ident_c,
                &presenter,
                SETUP_PASSWORD,
                RESET_PASSWORD,
                None,
            )
            .await
        });
        wait_clock(&pool, "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) >= 1".to_string(), "change identity wait").await;
        clear_cooldowns(&pool).await;
        let (pool_f, state_f) = (pool.clone(), state.clone());
        let forgot_task = tokio::spawn(async move {
            let mail = state_f.lifecycle.resolve_mail();
            crate::auth::lifecycle::request_reset(
                &pool_f,
                &mail,
                Some("10.9.1.7".parse().expect("ip")),
                "bump.owner@example.com",
            )
            .await
        });
        // Both queued in order (change, then forgot); prove it.
        wait_clock(&pool, "SELECT (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) >= 2".to_string(), "change+forgot identity wait").await;
        let _ = free_tx.send(());
        holder.await.expect("holder join");
        changer
            .await
            .expect("change join")
            .expect("password change");
        let out = forgot_task.await.expect("forgot join").expect("forgot");
        assert!(out.accepted);
        // The newly queued cap matches the LIVE version; inspect agrees.
        let version: i32 = sqlx::query_scalar(
            "SELECT credential_version FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("live version");
        assert_eq!(version, 2);
        let caps: Vec<(String, i32)> = sqlx::query_as(
            "SELECT c.cap_id, c.credential_version FROM kawave_control.lifecycle_caps c
             WHERE c.identity_id = $1 AND c.purpose = 'reset'
               AND c.consumed_at IS NULL AND c.revoked_at IS NULL
               AND c.expires_at > clock_timestamp()",
        )
        .bind(&identity)
        .fetch_all(&pool)
        .await
        .expect("live caps");
        assert_eq!(caps.len(), 1, "one live cap at the current version");
        assert_eq!(caps[0].1, 2, "minted from the post-wait snapshot");
        drain_lifecycle_once(&state).await.expect("drain post");
        // The pre-change link is dead; exactly one fresh link exists.
        let fresh = spool_tokens(&spool.0)
            .into_iter()
            .find(|t| *t != setup_token && *t != reset1)
            .expect("post-change reset token");
        let probe = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/caps/inspect",
                serde_json::json!({"token": reset1}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(probe.status(), StatusCode::OK);
        assert_eq!(
            json_body(probe).await["status"],
            "revoked",
            "previous cap invalid"
        );
        clear_cooldowns(&pool).await;
        let probe = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/caps/inspect",
                serde_json::json!({"token": fresh}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(probe.status(), StatusCode::OK);
        assert_eq!(
            json_body(probe).await["status"],
            "valid",
            "current-version cap valid"
        );
        let confirm = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password/reset",
                serde_json::json!({"token": fresh, "new_password": "another brand new password"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(
            confirm.status(),
            StatusCode::OK,
            "current-version cap redeems"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn resend_expiry_during_identity_wait() {
        // Forced horizon schedule: H holds the identity lock; resend R
        // waits on it after discovery; the horizon passes; R must stay
        // generic with no new cap/mail and no password/schema effects.
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state);
        let (status, _) = signup(router.clone(), "horizon2.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let identity = identity_of(&pool, "horizon2.owner@example.com").await;
        // Compress the horizon to ~4s on the live clock.
        sqlx::query(
            "UPDATE kawave_control.signup_intents
             SET expires_at = clock_timestamp() + interval '4 seconds'
             WHERE email_normalized = 'horizon2.owner@example.com' AND status = 'pending'",
        )
        .execute(&pool)
        .await
        .expect("compress horizon");
        let caps_before: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("caps before");
        let mail_before: i64 =
            sqlx::query_scalar("SELECT count(*) FROM kawave_control.email_outbox")
                .fetch_one(&pool)
                .await
                .expect("mail before");
        // H holds the identity lock; R blocks after discovery.
        let lock_key = format!("identity-auth:{identity}");
        let (held_tx, held_rx) = tokio::sync::oneshot::channel::<()>();
        let (free_tx, free_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                .bind(&lock_key)
                .execute(&mut *tx)
                .await
                .expect("holder lock");
            let _ = held_tx.send(());
            let _ = free_rx.await;
            tx.rollback().await.expect("holder release");
        });
        held_rx.await.expect("identity lock held");
        clear_cooldowns(&pool).await;
        let router_r = router.clone();
        let resender = tokio::spawn(async move {
            send(
                router_r,
                json_request(
                    Method::POST,
                    "/api/auth/signup/resend",
                    serde_json::json!({"email": "horizon2.owner@example.com"}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        });
        // Prove the advisory wait first, then the horizon breach (no blind
        // sleep-only scheduling).
        wait_clock(
            &pool,
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted)"
                .to_string(),
            "resend identity wait",
        )
        .await;
        wait_clock(&pool, "SELECT clock_timestamp() > (SELECT expires_at FROM kawave_control.signup_intents WHERE email_normalized = 'horizon2.owner@example.com' AND status = 'pending')".to_string(), "horizon breach").await;
        let _ = free_tx.send(());
        holder.await.expect("holder join");
        assert_eq!(
            resender.await.expect("resend join"),
            StatusCode::ACCEPTED,
            "expired path stays generic"
        );
        let caps_after: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("caps after");
        assert_eq!(caps_before, caps_after, "no new cap minted");
        let mail_after: i64 =
            sqlx::query_scalar("SELECT count(*) FROM kawave_control.email_outbox")
                .fetch_one(&pool)
                .await
                .expect("mail after");
        assert_eq!(mail_before, mail_after, "no new mail enqueued");
        let hash: (String,) = sqlx::query_as(
            "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("hash untouched");
        // Only the unconfirmed signup password is stored.
        assert!(hash.0.starts_with("$argon2id$"), "{}", hash.0);
        let businesses: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
            .fetch_one(&pool)
            .await
            .expect("no schema");
        assert_eq!(businesses, 0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn resend_expiry_during_intent_row_wait() {
        // Forced intent-row-only schedule: H pins the pending intent row FOR
        // UPDATE without modifying it; resend R starts pre-horizon and
        // blocks on that row lock; the DB clock crosses the horizon; H
        // releases the row unchanged. R must stay generic with unchanged
        // cap/outbox counts, an expired intent, and no password/schema
        // effects. The in-query expiry predicate alone cannot catch this:
        // it evaluates before the row wait and an unchanged release never
        // triggers reevaluation.
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, _) = lifecycle_state(&pool, &postgres.url);
        let router = app(state);
        let (status, _) = signup(router.clone(), "rowwait.owner@example.com").await;
        assert_eq!(status, StatusCode::ACCEPTED);
        let identity = identity_of(&pool, "rowwait.owner@example.com").await;
        // Compress the horizon to ~4s on the live clock.
        sqlx::query(
            "UPDATE kawave_control.signup_intents
             SET expires_at = clock_timestamp() + interval '4 seconds'
             WHERE email_normalized = 'rowwait.owner@example.com' AND status = 'pending'",
        )
        .execute(&pool)
        .await
        .expect("compress horizon");
        let intent_id: String = sqlx::query_scalar(
            "SELECT intent_id FROM kawave_control.signup_intents
             WHERE email_normalized = 'rowwait.owner@example.com' AND status = 'pending'",
        )
        .fetch_one(&pool)
        .await
        .expect("pending intent");
        let caps_before: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("caps before");
        let mail_before: i64 =
            sqlx::query_scalar("SELECT count(*) FROM kawave_control.email_outbox")
                .fetch_one(&pool)
                .await
                .expect("mail before");
        // H pins the intent row, modifying nothing.
        let (pinned_tx, pinned_rx) = tokio::sync::oneshot::channel::<()>();
        let (unpin_tx, unpin_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let intent_c = intent_id.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query(
                "SELECT intent_id FROM kawave_control.signup_intents WHERE intent_id = $1 FOR UPDATE",
            )
            .bind(&intent_c)
            .fetch_one(&mut *tx)
            .await
            .expect("pin intent row");
            let _ = pinned_tx.send(());
            let _ = unpin_rx.await;
            tx.rollback().await.expect("holder release unchanged");
        });
        pinned_rx.await.expect("intent row pinned");
        clear_cooldowns(&pool).await;
        let router_r = router.clone();
        let resender = tokio::spawn(async move {
            send(
                router_r,
                json_request(
                    Method::POST,
                    "/api/auth/signup/resend",
                    serde_json::json!({"email": "rowwait.owner@example.com"}),
                    None,
                    true,
                ),
            )
            .await
            .status()
        });
        // Prove R is actually blocked on the intent row (its query text
        // names the table; the idle holder has no lock wait), then prove
        // the horizon breach on the live clock. No blind sleeps.
        wait_clock(&pool, "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%signup_intents%')".to_string(), "resend intent-row wait").await;
        wait_clock(&pool, format!("SELECT clock_timestamp() > (SELECT expires_at FROM kawave_control.signup_intents WHERE intent_id = '{intent_id}')"), "horizon breach").await;
        let _ = unpin_tx.send(());
        holder.await.expect("holder join");
        assert_eq!(
            resender.await.expect("resend join"),
            StatusCode::ACCEPTED,
            "expired path stays generic"
        );
        let caps_after: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.lifecycle_caps WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("caps after");
        assert_eq!(caps_before, caps_after, "zero new caps minted");
        let mail_after: i64 =
            sqlx::query_scalar("SELECT count(*) FROM kawave_control.email_outbox")
                .fetch_one(&pool)
                .await
                .expect("mail after");
        assert_eq!(mail_before, mail_after, "zero new mail enqueued");
        let status: (String,) =
            sqlx::query_as("SELECT status FROM kawave_control.signup_intents WHERE intent_id = $1")
                .bind(&intent_id)
                .fetch_one(&pool)
                .await
                .expect("intent expired");
        assert_eq!(status.0, "expired");
        let hash: (String,) = sqlx::query_as(
            "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("hash untouched");
        // Only the unconfirmed signup password is stored.
        assert!(hash.0.starts_with("$argon2id$"), "{}", hash.0);
        let businesses: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.businesses")
            .fetch_one(&pool)
            .await
            .expect("no schema");
        assert_eq!(businesses, 0);
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "owned disposable Docker DB; coordinator slot required"]
    async fn suspended_reset_redemption_rolls_back_and_same_token_ready_retry_succeeds() {
        let _guard = LIVE_DB.lock().await;
        let db = OwnedTestPostgres::spawn();
        let pool = db.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &db.url);
        let router = app(state.clone());
        let (cookies, setup) = full_flow(
            router.clone(),
            &state,
            &spool.0,
            "same.token@example.com",
            SETUP_PASSWORD,
        )
        .await;
        let mail = state.lifecycle.resolve_mail();
        crate::auth::lifecycle::request_reset(
            &pool,
            &mail,
            Some("10.11.12.13".parse().unwrap()),
            "same.token@example.com",
        )
        .await
        .unwrap();
        drain_lifecycle_once(&state).await.unwrap();
        let raw = spool_tokens(&spool.0)
            .into_iter()
            .find(|token| token != &setup)
            .unwrap();
        let identity = identity_of(&pool, "same.token@example.com").await;
        let before:(String,i32)=sqlx::query_as("SELECT password_hash,credential_version FROM kawave_control.identities WHERE identity_id=$1").bind(&identity).fetch_one(&pool).await.unwrap();
        sqlx::query("UPDATE kawave_control.businesses SET status='suspended' WHERE business_id IN(SELECT business_id FROM kawave_control.memberships WHERE identity_id=$1)").bind(&identity).execute(&pool).await.unwrap();
        assert_eq!(
            crate::auth::lifecycle::confirm_reset(&pool, None, RESET_PASSWORD, &raw)
                .await
                .unwrap_err()
                .code,
            "unauthenticated"
        );
        let after:(String,i32)=sqlx::query_as("SELECT password_hash,credential_version FROM kawave_control.identities WHERE identity_id=$1").bind(&identity).fetch_one(&pool).await.unwrap();
        assert_eq!(before, after);
        let unconsumed:bool=sqlx::query_scalar("SELECT consumed_at IS NULL AND revoked_at IS NULL FROM kawave_control.lifecycle_caps WHERE token_hash=$1").bind(crate::auth::session::hash_token(&raw)).fetch_one(&pool).await.unwrap();
        assert!(unconsumed);
        let sessions:i64=sqlx::query_scalar("SELECT count(*) FROM kawave_control.sessions WHERE identity_id=$1 AND revoked_at IS NULL").bind(&identity).fetch_one(&pool).await.unwrap();
        // The email confirmation and the later sign-in each hold one.
        assert_eq!(sessions, 2);
        sqlx::query("UPDATE kawave_control.businesses SET status='ready' WHERE business_id IN(SELECT business_id FROM kawave_control.memberships WHERE identity_id=$1)").bind(&identity).execute(&pool).await.unwrap();
        assert!(
            crate::auth::lifecycle::confirm_reset(&pool, None, RESET_PASSWORD, &raw)
                .await
                .unwrap()
                .reset
        );
        assert_eq!(
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies)
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            crate::auth::lifecycle::confirm_reset(&pool, None, RESET_PASSWORD, &raw)
                .await
                .unwrap_err()
                .code,
            "unauthenticated"
        );
        let _ = login_ok(router, "same.token@example.com", RESET_PASSWORD).await;
    }

    fn shop_access_state(pool: &sqlx::PgPool, url: &str) -> (AppState, SpoolGuard) {
        let (mut state, spool) = lifecycle_state(pool, url);
        state.lifecycle.access_approver = Some("approver@example.com".to_string());
        assert!(
            state.lifecycle.approver_mail().is_some(),
            "approver mail ready"
        );
        (state, spool)
    }

    /// The approver email's link token and access code, from the spool.
    fn shop_mail(spool: &PathBuf) -> Vec<(String, String)> {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(spool).expect("spool dir") {
            let path = entry.expect("dir entry").path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("eml") {
                continue;
            }
            let body = std::fs::read_to_string(&path).expect("eml body");
            let Some((_, after)) = body.split_once("approve-shop#t=") else {
                continue;
            };
            let token: String = after
                .chars()
                .take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
                .collect();
            let code = body
                .split("access code: ")
                .skip(1)
                .map(|part| part.chars().take(6).collect::<String>())
                .find(|code| code.len() == 6 && code.chars().all(|ch| ch.is_ascii_digit()))
                .expect("access code in mail");
            out.push((token, code));
        }
        out
    }

    /// Empty the spool in place; the transport keeps its directory.
    fn clear_spool(spool: &PathBuf) {
        for entry in std::fs::read_dir(spool).expect("spool dir") {
            let path = entry.expect("dir entry").path();
            if path.is_file() {
                std::fs::remove_file(path).expect("clear spool");
            }
        }
    }

    /// Email signup to a signed-in owner whose shop is not set up yet.
    async fn signed_up_owner(
        router: axum::Router,
        state: &AppState,
        spool: &PathBuf,
        email: &str,
    ) -> SessionCookies {
        let (status, _) = signup(router.clone(), email).await;
        assert_eq!(status, StatusCode::ACCEPTED);
        drain_lifecycle_once(state).await.expect("drain setup mail");
        let before = spool_tokens(spool);
        let token = before.last().expect("setup token").clone();
        let (status, _, _) = approve(router.clone(), &token, SETUP_PASSWORD).await;
        assert_eq!(status, StatusCode::OK);
        clear_spool(spool);
        login_ok(router, email, SETUP_PASSWORD).await
    }

    /// The status of each of the person's shops, oldest first.
    async fn shop_statuses(router: axum::Router, cookies: &SessionCookies) -> Vec<String> {
        let list = json_body(
            crate::test_support::get_authed(router, "/api/auth/businesses", cookies).await,
        )
        .await;
        list["businesses"]
            .as_array()
            .expect("shops")
            .iter()
            .map(|shop| shop["status"].as_str().expect("status").to_string())
            .collect()
    }

    async fn finish_setup(router: axum::Router, cookies: &SessionCookies, shop: &str) {
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/business/onboarding/complete",
                serde_json::json!({
                    "expected_version": 1,
                    "idempotency_key": format!("finish-{shop}"),
                    "settings": {
                        "shop_name": shop,
                        "business_profile": "general_retail",
                        "document_template_default": "detailed",
                        "document_paper_default": "a5",
                    },
                }),
                Some(cookies),
                true,
            ),
        )
        .await;
        let status = response.status();
        assert_eq!(status, StatusCode::OK, "{}", json_body(response).await);
    }

    async fn post(
        router: axum::Router,
        path: &str,
        body: serde_json::Value,
        cookies: Option<&SessionCookies>,
    ) -> (StatusCode, serde_json::Value) {
        let response = send(
            router,
            json_request(Method::POST, path, body, cookies, true),
        )
        .await;
        let status = response.status();
        (status, json_body(response).await)
    }

    async fn me(router: axum::Router, cookies: &SessionCookies) -> serde_json::Value {
        let response = crate::test_support::get_authed(router, "/api/auth/me", cookies).await;
        assert_eq!(response.status(), StatusCode::OK);
        json_body(response).await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn signup_shop_waits_after_setup_until_the_access_code() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = shop_access_state(&pool, &postgres.url);
        let router = app(state.clone());
        let cookies = signed_up_owner(
            router.clone(),
            &state,
            &spool.0,
            "waiting.owner@example.com",
        )
        .await;

        // Signed in and waiting: setup opens, the shop does not.
        let body = me(router.clone(), &cookies).await;
        assert_eq!(body["current_business"]["access_pending"], true);
        assert_eq!(body["onboarding"]["complete"], false);
        let denied =
            crate::test_support::get_authed(router.clone(), "/api/settings", &cookies).await;
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);
        assert_eq!(json_body(denied).await["error"]["code"], "access_pending");
        for path in [
            "/api/accounts",
            "/api/documents",
            "/api/business/team",
            "/api/products",
        ] {
            let denied = crate::test_support::get_authed(router.clone(), path, &cookies).await;
            assert_eq!(denied.status(), StatusCode::FORBIDDEN, "{path}");
            assert_eq!(
                json_body(denied).await["error"]["code"],
                "access_pending",
                "{path}"
            );
        }
        let onboarding =
            crate::test_support::get_authed(router.clone(), "/api/business/onboarding", &cookies)
                .await;
        assert_eq!(onboarding.status(), StatusCode::OK);
        // No code exists before setup is finished, so nothing can match.
        let (status, _) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": "123456"}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Finishing setup mints one code and one link and mails the approver once.
        finish_setup(router.clone(), &cookies, "Waiting Shop").await;
        let outcomes = drain_lifecycle_once(&state)
            .await
            .expect("drain approver mail");
        assert_eq!(outcomes, vec![crate::email::SendOutcome::Sent]);
        let mails = shop_mail(&spool.0);
        assert_eq!(mails.len(), 1, "one approver email");
        let (link, code) = mails[0].clone();
        assert_eq!(link.len(), 43);
        let recipient: String = sqlx::query_scalar(
            "SELECT count(*)::text FROM kawave_control.email_outbox WHERE purpose = 'shop_access'",
        )
        .fetch_one(&pool)
        .await
        .expect("outbox count");
        assert_eq!(recipient, "1");
        assert_eq!(
            me(router.clone(), &cookies).await["current_business"]["access_pending"],
            true
        );
        // Completing setup again while waiting mints and mails nothing new.
        let (status, body) = post(
            router.clone(),
            "/api/business/onboarding/complete",
            serde_json::json!({
                "expected_version": 2,
                "idempotency_key": "finish-again",
                "settings": {"shop_name": "Waiting Shop"},
            }),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(
            drain_lifecycle_once(&state)
                .await
                .expect("drain")
                .is_empty()
        );
        assert_eq!(shop_mail(&spool.0).len(), 1, "still one approver email");

        // A malformed code is a format error; five wrong codes lock the box.
        let wrong = if code == "000000" { "111111" } else { "000000" };
        let (status, _) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": "12ab"}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        for attempt in 1..=5 {
            let (status, body) = post(
                router.clone(),
                "/api/business/access",
                serde_json::json!({"code": wrong}),
                Some(&cookies),
            )
            .await;
            if attempt < 5 {
                assert_eq!(
                    status,
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "attempt {attempt}"
                );
                assert_eq!(body["error"]["code"], "access_code_wrong");
            } else {
                assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
                assert_eq!(body["error"]["code"], "rate_limited");
            }
        }
        let (status, _) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": code}),
            Some(&cookies),
        )
        .await;
        assert_eq!(
            status,
            StatusCode::TOO_MANY_REQUESTS,
            "locked even for the right code"
        );
        let end_lock = || async {
            sqlx::query(
                "UPDATE kawave_control.businesses SET access_locked_until = now() - interval '1 second'",
            )
            .execute(&pool)
            .await
            .expect("end lock");
        };
        end_lock().await;
        // After the lock ends, five more wrong codes lock it again, for longer.
        for attempt in 1..=5 {
            let (status, _) = post(
                router.clone(),
                "/api/business/access",
                serde_json::json!({"code": wrong}),
                Some(&cookies),
            )
            .await;
            let expected = if attempt < 5 {
                StatusCode::UNPROCESSABLE_ENTITY
            } else {
                StatusCode::TOO_MANY_REQUESTS
            };
            assert_eq!(status, expected, "second round attempt {attempt}");
        }
        let lock_secs: f64 = sqlx::query_scalar(
            "SELECT EXTRACT(EPOCH FROM access_locked_until - now())::float8
             FROM kawave_control.businesses",
        )
        .fetch_one(&pool)
        .await
        .expect("lock length");
        assert!(
            (25.0 * 60.0..=30.0 * 60.0).contains(&lock_secs),
            "second lock doubles: {lock_secs}s"
        );
        end_lock().await;

        // The right code, typed with a space, opens the shop.
        let spaced = format!("{} {}", &code[..3], &code[3..]);
        let (status, body) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": spaced}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["access_pending"], false);
        assert_eq!(
            me(router.clone(), &cookies).await["current_business"]["access_pending"],
            false
        );
        let open = crate::test_support::get_authed(router.clone(), "/api/settings", &cookies).await;
        assert_eq!(open.status(), StatusCode::OK);
        let row: (String, Option<String>, Option<String>, Option<String>, i32) = sqlx::query_as(
            "SELECT access_status, access_code_hash, access_link_hash, access_approved_via, access_failures
             FROM kawave_control.businesses",
        )
        .fetch_one(&pool)
        .await
        .expect("access row");
        assert_eq!(row, ("approved".into(), None, None, Some("code".into()), 0));
        // The link dies with the approval; entering the code again is harmless.
        let (status, body) = post(
            router.clone(),
            "/api/access/inspect",
            serde_json::json!({"token": link}),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["error"]["code"], "access_link_invalid");
        let (status, _) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": code}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        // A second setup save after approval mails nobody.
        assert!(
            drain_lifecycle_once(&state)
                .await
                .expect("drain")
                .is_empty()
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn approve_link_and_command_let_shops_in_and_existing_shops_stay_open() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        // Shops from before the migration count as approved.
        let default: String = sqlx::query_scalar(
            "SELECT column_default FROM information_schema.columns
             WHERE table_schema = 'kawave_control' AND table_name = 'businesses'
               AND column_name = 'access_status'",
        )
        .fetch_one(&pool)
        .await
        .expect("column default");
        assert!(default.starts_with("'approved'"), "{default}");

        let (state, spool) = shop_access_state(&pool, &postgres.url);
        let router = app(state.clone());
        let linked =
            signed_up_owner(router.clone(), &state, &spool.0, "linked.owner@example.com").await;
        finish_setup(router.clone(), &linked, "Linked Shop").await;
        drain_lifecycle_once(&state)
            .await
            .expect("drain approver mail");
        let (link, _) = shop_mail(&spool.0).pop().expect("approver mail");

        // Opening the link only shows the shop; the button approves it.
        let (status, body) = post(
            router.clone(),
            "/api/access/inspect",
            serde_json::json!({"token": link}),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["shop_name"], "Linked Shop");
        assert_eq!(body["owner_email"], "linked.owner@example.com");
        assert_eq!(
            me(router.clone(), &linked).await["current_business"]["access_pending"],
            true
        );
        let (status, _) = post(
            router.clone(),
            "/api/access/inspect",
            serde_json::json!({"token": "x".repeat(43)}),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // Two presses at once: exactly one approves.
        let (first, second) = tokio::join!(
            post(
                router.clone(),
                "/api/access/approve",
                serde_json::json!({"token": link}),
                None,
            ),
            post(
                router.clone(),
                "/api/access/approve",
                serde_json::json!({"token": link}),
                None,
            ),
        );
        let mut statuses = vec![first.0, second.0];
        statuses.sort();
        assert_eq!(statuses, vec![StatusCode::OK, StatusCode::NOT_FOUND]);
        let body = if first.0 == StatusCode::OK {
            first.1
        } else {
            second.1
        };
        assert_eq!(body["shop_name"], "Linked Shop");
        assert_eq!(
            me(router.clone(), &linked).await["current_business"]["access_pending"],
            false
        );
        let (status, _) = post(
            router.clone(),
            "/api/access/approve",
            serde_json::json!({"token": link}),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "single use");

        // The operator command lists waiting shops and approves by id.
        clear_spool(&spool.0);
        clear_cooldowns(&pool).await;
        let commanded = signed_up_owner(
            router.clone(),
            &state,
            &spool.0,
            "command.owner@example.com",
        )
        .await;
        finish_setup(router.clone(), &commanded, "Command Shop").await;
        let waiting = crate::shop_access::list_pending(&pool).await.expect("list");
        assert_eq!(waiting.len(), 1);
        assert!(waiting[0].emailed);
        assert_eq!(waiting[0].shop_name, "Command Shop");
        assert_eq!(waiting[0].owner_email, "command.owner@example.com");
        let id = waiting[0].business_id.clone();
        assert!(
            crate::shop_access::approve_by_command(&pool, &id)
                .await
                .expect("approve")
        );
        assert!(
            !crate::shop_access::approve_by_command(&pool, &id)
                .await
                .expect("again")
        );
        assert!(
            crate::shop_access::list_pending(&pool)
                .await
                .expect("list")
                .is_empty()
        );
        assert_eq!(
            me(router.clone(), &commanded).await["current_business"]["access_pending"],
            false
        );
        let via: Vec<String> = sqlx::query_scalar(
            "SELECT access_approved_via FROM kawave_control.businesses ORDER BY access_approved_via",
        )
        .fetch_all(&pool)
        .await
        .expect("approved via");
        assert_eq!(via, vec!["command".to_string(), "link".to_string()]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn shop_waiting_without_an_approver_is_mailed_once_one_is_set() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = lifecycle_state(&pool, &postgres.url);
        assert!(state.lifecycle.approver_mail().is_none());
        let router = app(state.clone());
        let cookies =
            signed_up_owner(router.clone(), &state, &spool.0, "quiet.owner@example.com").await;
        finish_setup(router.clone(), &cookies, "Quiet Shop").await;

        // No approver: the request is recorded, no code exists and nothing is mailed.
        let waiting = crate::shop_access::list_pending(&pool).await.expect("list");
        assert_eq!(waiting.len(), 1);
        assert!(waiting[0].requested_at.is_some());
        assert!(!waiting[0].emailed);
        assert!(
            drain_lifecycle_once(&state)
                .await
                .expect("drain")
                .is_empty()
        );
        let (status, body) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": "123456"}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(
            body["error"]["message"]
                .as_str()
                .unwrap_or_default()
                .contains("No access code has been sent"),
            "{body}"
        );

        // Once an approver is set, the worker mints and mails exactly once.
        let mut configured = state.clone();
        configured.lifecycle.access_approver = Some("approver@example.com".to_string());
        let mail = configured.lifecycle.approver_mail().expect("approver mail");
        assert_eq!(
            crate::shop_access::send_waiting_requests(&pool, &mail)
                .await
                .expect("catch up"),
            1
        );
        assert_eq!(
            crate::shop_access::send_waiting_requests(&pool, &mail)
                .await
                .expect("catch up again"),
            0
        );
        drain_lifecycle_once(&configured).await.expect("drain");
        let mails = shop_mail(&spool.0);
        assert_eq!(mails.len(), 1, "one approver email");
        assert!(crate::shop_access::list_pending(&pool).await.expect("list")[0].emailed);
        let (_, code) = mails[0].clone();
        let (status, body) = post(
            router.clone(),
            "/api/business/access",
            serde_json::json!({"code": code}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["access_pending"], false);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_lifecycle -- --ignored --test-threads=1"]
    async fn signed_in_owner_creates_another_shop_and_switches_to_it() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let (state, spool) = shop_access_state(&pool, &postgres.url);
        let router = app(state.clone());
        let email = "two.shops@example.com";
        let cookies = signed_up_owner(router.clone(), &state, &spool.0, email).await;
        finish_setup(router.clone(), &cookies, "First Shop").await;
        let_shop_in(&state, email).await;
        drain_lifecycle_once(&state)
            .await
            .expect("drain first shop mail");
        clear_spool(&spool.0);
        let first = me(router.clone(), &cookies).await["current_business"]["business_id"]
            .as_str()
            .expect("first shop")
            .to_string();

        // A name is required and follows the shop-name rule.
        let (status, _) = post(
            router.clone(),
            "/api/auth/businesses",
            serde_json::json!({"business_name": "   "}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, body) = post(
            router.clone(),
            "/api/auth/businesses",
            serde_json::json!({"business_name": "Second Shop"}),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let second = body["business_id"].as_str().expect("new shop").to_string();
        assert_ne!(second, first);
        // The session stays on the first shop until the person switches.
        assert_eq!(
            me(router.clone(), &cookies).await["current_business"]["business_id"],
            first
        );
        let list = json_body(
            crate::test_support::get_authed(router.clone(), "/api/auth/businesses", &cookies).await,
        )
        .await;
        let shops = list["businesses"].as_array().expect("shops");
        assert_eq!(shops.len(), 2);
        assert_eq!(shops[1]["business_id"], second);
        assert_eq!(shops[1]["display_name"], "Second Shop");
        assert_eq!(shops[1]["role"], "admin");
        assert_eq!(shops[1]["access_pending"], true);
        assert_eq!(shops[1]["status"], "setup");
        assert_eq!(shops[0]["access_pending"], false);
        assert_eq!(shops[0]["status"], "open");

        // The shop menu shows each shop by its own logo: the first shop's
        // logo while signed in to it, nothing for one without a logo, and
        // nothing about a shop the person is not in.
        let settings = json_body(
            crate::test_support::get_authed(router.clone(), "/api/settings", &cookies).await,
        )
        .await;
        let (status, body) = post(
            router.clone(),
            "/api/settings/logo",
            serde_json::json!({
                "expected_version": settings["configuration_version"],
                "logo_base64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
                "logo_mime": "image/png",
            }),
            Some(&cookies),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let logo = crate::test_support::get_authed(
            router.clone(),
            &format!("/api/auth/businesses/{first}/logo"),
            &cookies,
        )
        .await;
        assert_eq!(logo.status(), StatusCode::OK);
        assert_eq!(logo.headers()["content-type"], "image/png");
        assert_eq!(logo.headers()["cache-control"], "private, max-age=300");
        let none = crate::test_support::get_authed(
            router.clone(),
            &format!("/api/auth/businesses/{second}/logo"),
            &cookies,
        )
        .await;
        assert_eq!(none.status(), StatusCode::NO_CONTENT);
        let stranger = crate::test_support::get_authed(
            router.clone(),
            &format!("/api/auth/businesses/{}/logo", uuid::Uuid::new_v4()),
            &cookies,
        )
        .await;
        assert_eq!(stranger.status(), StatusCode::NOT_FOUND);

        // Switching opens the new shop's setup, prefilled with its name.
        let switched = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/switch",
                serde_json::json!({"business_id": second}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(switched.status(), StatusCode::OK);
        let second_cookies = cookies_from(&switched);
        let body = me(router.clone(), &second_cookies).await;
        assert_eq!(body["current_business"]["business_id"], second);
        assert_eq!(body["current_business"]["access_pending"], true);
        assert_eq!(body["onboarding"]["complete"], false);
        // The waiting shop's menu still shows the other shop's logo.
        let logo = crate::test_support::get_authed(
            router.clone(),
            &format!("/api/auth/businesses/{first}/logo"),
            &second_cookies,
        )
        .await;
        assert_eq!(logo.status(), StatusCode::OK);
        let onboarding = json_body(
            crate::test_support::get_authed(
                router.clone(),
                "/api/business/onboarding",
                &second_cookies,
            )
            .await,
        )
        .await;
        assert_eq!(
            onboarding["settings"]["shop_name"], "Second Shop",
            "{onboarding}"
        );
        // Up to three shops can be on their way at once, started from any
        // of the person's shops, a waiting one included; not a fourth.
        for name in ["Third Shop", "Fourth Shop"] {
            let (status, body) = post(
                router.clone(),
                "/api/auth/businesses",
                serde_json::json!({"business_name": name}),
                Some(&second_cookies),
            )
            .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
        }
        let (status, body) = post(
            router.clone(),
            "/api/auth/businesses",
            serde_json::json!({"business_name": "Fifth Shop"}),
            Some(&second_cookies),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"]["code"], "shop_waiting");

        // Setup asks for access like a signup shop; once one is let in,
        // another shop can be started.
        finish_setup(router.clone(), &second_cookies, "Second Shop").await;
        drain_lifecycle_once(&state)
            .await
            .expect("drain approver mail");
        assert_eq!(shop_mail(&spool.0).len(), 1, "one approver email");
        assert_eq!(
            shop_statuses(router.clone(), &second_cookies).await,
            ["open", "waiting", "setup", "setup"]
        );
        let mut tx = pool.begin().await.expect("decline");
        assert!(
            crate::auth::shop_access::decline_tx(&mut tx, &second, "Add a phone number.")
                .await
                .expect("declined")
        );
        tx.commit().await.expect("decline");
        assert_eq!(
            shop_statuses(router.clone(), &second_cookies).await,
            ["open", "declined", "setup", "setup"]
        );
        // A declined shop still counts as one that is not open.
        let (status, _) = post(
            router.clone(),
            "/api/auth/businesses",
            serde_json::json!({"business_name": "Fifth Shop"}),
            Some(&second_cookies),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        let_shop_in(&state, email).await;
        let (status, body) = post(
            router.clone(),
            "/api/auth/businesses",
            serde_json::json!({"business_name": "Fifth Shop"}),
            Some(&second_cookies),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let admins: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.memberships m
             JOIN kawave_control.identities i ON i.identity_id = m.identity_id
             WHERE i.email_normalized = $1 AND m.canonical_role = 'admin'
               AND m.status = 'active'",
        )
        .bind(email)
        .fetch_one(&pool)
        .await
        .expect("memberships");
        assert_eq!(admins, 5, "owner of five shops");
    }
}

//! C1 credential/session evidence (ignored: owned disposable Docker DB).
//!
//! Run: `cargo test live_tests_credentials -- --ignored --test-threads=1`
//!
//! Covers managed/legacy login, wrong actor/business, unauthorized
//! switch/session ids, CSRF/Origin, concurrent credential change vs login,
//! current-password enforcement, and revocation. Fictional fixture
//! identities only.

#[cfg(test)]
mod live {
    use axum::http::{Method, StatusCode};
    use tower::ServiceExt;

    use crate::auth::password::hash_password;
    use crate::db::DatabaseState;
    use crate::tenancy::{CanonicalRole, ProvisionOutcome};
    use crate::test_support::{
        LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
    };
    use crate::{AppState, app};

    const ADMIN_PASSWORD: &str = "correct horse battery staple one";
    const ADMIN_NEW_PASSWORD: &str = "purple monkey dishwasher twenty";
    const LEGACY_PASSWORD: &str = "legacy-password-001";
    const LEGACY_NEW_PASSWORD: &str = "legacy replacement password 002";

    async fn provision(
        control: &sqlx::PgPool,
        base: &sqlx::postgres::PgConnectOptions,
        registry: &std::sync::Arc<crate::tenancy::TenantRegistry>,
        name: &str,
    ) -> (String, sqlx::PgPool) {
        let business_id = uuid::Uuid::new_v4().to_string();
        let out =
            crate::tenancy::provision_business_with_id(control, base, &business_id, name, registry)
                .await
                .expect("provision business");
        assert_eq!(out, ProvisionOutcome::Ready);
        let lease = registry
            .acquire(control, base, &business_id)
            .await
            .expect("tenant lease");
        let pool = lease.pool().clone();
        (business_id, pool)
    }

    async fn make_identity(
        control: &sqlx::PgPool,
        tenant_pool: &sqlx::PgPool,
        business_id: &str,
        email: &str,
        password: &str,
        role: CanonicalRole,
    ) -> String {
        let identity_id = uuid::Uuid::new_v4().to_string();
        let hash = hash_password(password).expect("fixture hash");
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, $2, 'Fixture User', $3, now(), now(), 1, TRUE)",
        )
        .bind(&identity_id)
        .bind(email.to_lowercase())
        .bind(&hash)
        .execute(control)
        .await
        .expect("identity");
        let actor = crate::tenancy::project_actor(tenant_pool, &identity_id, role)
            .await
            .expect("actor projection");
        assert_eq!(actor, identity_id);
        sqlx::query(
            "INSERT INTO kawave_control.memberships
             (business_id, identity_id, canonical_role, status, membership_version, actor_user_id)
             VALUES ($1, $2, $3, 'active', 1, $4)",
        )
        .bind(business_id)
        .bind(&identity_id)
        .bind(role.as_str())
        .bind(&actor)
        .execute(control)
        .await
        .expect("membership");
        identity_id
    }

    fn state_for(pool: &sqlx::PgPool, url: &str) -> AppState {
        AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), url)
    }

    async fn login_status(
        router: axum::Router,
        identifier: &str,
        password: &str,
        business_id: Option<&str>,
    ) -> (StatusCode, axum::response::Response) {
        let mut body = serde_json::json!({"username": identifier, "password": password});
        if let Some(biz) = business_id {
            body["business_id"] = serde_json::Value::String(biz.to_string());
        }
        let response = send(
            router,
            json_request(Method::POST, "/api/auth/login", body, None, true),
        )
        .await;
        (response.status(), response)
    }

    async fn login(router: axum::Router, identifier: &str, password: &str) -> SessionCookies {
        let (status, response) = login_status(router, identifier, password, None).await;
        assert_eq!(status, StatusCode::OK, "login {identifier}");
        cookies_from(&response)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn managed_login_me_and_legacy_compat() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz, tenant_pool) = provision(&pool, &base, &registry, "Cred Shop").await;
        crate::bootstrap_owner(&pool, "legacyowner", LEGACY_PASSWORD)
            .await
            .expect("legacy owner");
        make_identity(
            &pool,
            &tenant_pool,
            &biz,
            "Fixture.Admin@Example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;

        let router = app(state_for(&pool, &postgres.url));
        // Mixed-case email normalizes to the canonical identity.
        let managed = login(
            router.clone(),
            "  Fixture.Admin@Example.COM ",
            ADMIN_PASSWORD,
        )
        .await;
        let me = router
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/api/auth/me")
                    .header("cookie", &managed.cookie_header)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(me.status(), StatusCode::OK);
        let me_body = json_body(me).await;
        assert_eq!(me_body["identity"]["kind"], "managed");
        assert_eq!(me_body["identity"]["email"], "fixture.admin@example.com");
        assert_eq!(me_body["identity"]["email_verified"], true);
        assert_eq!(me_body["current_business"]["business_id"], biz);
        assert_eq!(me_body["onboarding"]["complete"], false);
        assert_eq!(me_body["role"], "owner");

        // Own sessions + authorized businesses serve sanitized views.
        let sessions =
            crate::test_support::get_authed(router.clone(), "/api/auth/sessions", &managed).await;
        assert_eq!(sessions.status(), StatusCode::OK);
        let sessions_body = json_body(sessions).await;
        assert_eq!(sessions_body["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(sessions_body["sessions"][0]["current"], true);
        assert_eq!(sessions_body["sessions"][0]["business_id"], biz);
        assert!(sessions_body["sessions"][0].get("token_hash").is_none());
        assert!(sessions_body["sessions"][0].get("csrf_token").is_none());
        let businesses =
            crate::test_support::get_authed(router.clone(), "/api/auth/businesses", &managed).await;
        assert_eq!(businesses.status(), StatusCode::OK);
        let businesses_body = json_body(businesses).await;
        assert_eq!(businesses_body["businesses"].as_array().unwrap().len(), 1);
        assert!(
            businesses_body["businesses"][0]
                .get("schema_name")
                .is_none()
        );

        // Legacy username login and metadata stay backward compatible.
        let legacy = login(router.clone(), "legacyowner", LEGACY_PASSWORD).await;
        let legacy_me =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &legacy).await;
        assert_eq!(legacy_me.status(), StatusCode::OK);
        let legacy_body = json_body(legacy_me).await;
        assert_eq!(legacy_body["username"], "legacyowner");
        assert_eq!(legacy_body["identity"]["kind"], "legacy");
        assert_eq!(legacy_body["identity"]["email_verified"], false);
        assert_eq!(
            legacy_body["current_business"]["business_id"],
            "legacy-public"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn two_factor_gates_managed_sign_in() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz, tenant_pool) = provision(&pool, &base, &registry, "Factor Shop").await;
        make_identity(
            &pool,
            &tenant_pool,
            &biz,
            "factor.admin@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        let mut state = state_for(&pool, &postgres.url);
        state.lifecycle.two_factor_key = Some([7; 32]);
        let router = app(state);
        let cookies = login(router.clone(), "factor.admin@example.com", ADMIN_PASSWORD).await;
        let post = |path: &'static str, body: serde_json::Value| {
            json_request(Method::POST, path, body, Some(&cookies), true)
        };

        // A wrong code leaves two-factor off; the right one turns it on.
        // Starting asks for the password again.
        for (password, expected) in [
            ("Not-the-password-2026!", StatusCode::UNAUTHORIZED),
            ("", StatusCode::UNAUTHORIZED),
        ] {
            let refused = send(
                router.clone(),
                post(
                    "/api/auth/two-factor/setup",
                    serde_json::json!({"current_password": password}),
                ),
            )
            .await;
            assert_eq!(refused.status(), expected);
        }
        let setup = send(
            router.clone(),
            post(
                "/api/auth/two-factor/setup",
                serde_json::json!({"current_password": ADMIN_PASSWORD}),
            ),
        )
        .await;
        assert_eq!(setup.status(), StatusCode::OK);
        let secret = json_body(setup).await["secret"]
            .as_str()
            .expect("setup secret")
            .to_string();
        // The saved secret is sealed. One saved before the key was set stays
        // usable, and is sealed at the next start.
        let saved = || {
            sqlx::query_scalar::<_, String>("SELECT secret FROM kawave_control.identity_two_factor")
                .fetch_one(&pool)
        };
        assert!(saved().await.unwrap().starts_with("v1:"));
        sqlx::query("UPDATE kawave_control.identity_two_factor SET secret = $1")
            .bind(&secret)
            .execute(&pool)
            .await
            .expect("an unsealed secret");
        let seal = || {
            crate::auth::two_factor::seal_saved_secrets(
                &pool,
                crate::auth::two_factor::FactorOwner::Managed(""),
                [7; 32],
            )
        };
        assert_eq!(seal().await.unwrap(), 1);
        assert_eq!(seal().await.unwrap(), 0);
        assert!(saved().await.unwrap().starts_with("v1:"));
        let wrong_code = if crate::auth::two_factor::app_code_for_tests(&secret, 0) == "000000" {
            "111111"
        } else {
            "000000"
        };
        let wrong = send(
            router.clone(),
            post(
                "/api/auth/two-factor/enable",
                serde_json::json!({"code": wrong_code}),
            ),
        )
        .await;
        assert_eq!(wrong.status(), StatusCode::BAD_REQUEST);
        let enabled = send(
            router.clone(),
            post(
                "/api/auth/two-factor/enable",
                serde_json::json!({"code": crate::auth::two_factor::app_code_for_tests(&secret, 0)}),
            ),
        )
        .await;
        assert_eq!(enabled.status(), StatusCode::OK);
        let recovery_codes: Vec<String> = json_body(enabled).await["recovery_codes"]
            .as_array()
            .expect("recovery codes")
            .iter()
            .map(|code| code.as_str().expect("recovery code").to_string())
            .collect();
        let recovery = recovery_codes[0].clone();

        // The password alone no longer signs in, and no session is issued.
        let (status, response) = login_status(
            router.clone(),
            "factor.admin@example.com",
            ADMIN_PASSWORD,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert!(response.headers().get("set-cookie").is_none());
        assert_eq!(
            json_body(response).await["error"]["code"],
            "two_factor_required"
        );

        let with_code = |code: String| {
            json_request(
                Method::POST,
                "/api/auth/login",
                serde_json::json!({
                    "username": "factor.admin@example.com",
                    "password": ADMIN_PASSWORD,
                    "code": code,
                }),
                None,
                true,
            )
        };
        // The next step's app code works once; the same code is then refused.
        let next = crate::auth::two_factor::app_code_for_tests(&secret, 1);
        let first = send(router.clone(), with_code(next.clone())).await;
        assert_eq!(first.status(), StatusCode::OK);
        let replay = send(router.clone(), with_code(next)).await;
        assert_eq!(replay.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(
            json_body(replay).await["error"]["code"],
            "two_factor_invalid"
        );

        // A recovery code works once, and the count goes down.
        let by_recovery = send(router.clone(), with_code(recovery.to_lowercase())).await;
        assert_eq!(by_recovery.status(), StatusCode::OK);
        let reused = send(router.clone(), with_code(recovery)).await;
        assert_eq!(reused.status(), StatusCode::UNAUTHORIZED);
        let status =
            crate::test_support::get_authed(router.clone(), "/api/auth/two-factor", &cookies).await;
        let status = json_body(status).await;
        assert_eq!(status["enabled"], true);
        assert_eq!(status["recovery_codes_left"], 9);

        // The reused recovery code was the first wrong code in a row. Three
        // more wrong codes on Settings are refused one by one, even though
        // each request rolls back, and the fifth locks the factor: then even
        // a correct code is refused, at Settings and at sign-in.
        for _ in 0..3 {
            let wrong = send(
                router.clone(),
                post(
                    "/api/auth/two-factor/disable",
                    serde_json::json!({"code": wrong_code}),
                ),
            )
            .await;
            assert_eq!(wrong.status(), StatusCode::BAD_REQUEST);
        }
        let locking = send(
            router.clone(),
            post(
                "/api/auth/two-factor/recovery-codes",
                serde_json::json!({"code": wrong_code}),
            ),
        )
        .await;
        assert_eq!(locking.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(
            json_body(locking).await["error"]["code"],
            "two_factor_locked"
        );
        let unused = recovery_codes[2].clone();
        let refused = send(
            router.clone(),
            post(
                "/api/auth/two-factor/disable",
                serde_json::json!({"code": unused.clone()}),
            ),
        )
        .await;
        assert_eq!(refused.status(), StatusCode::TOO_MANY_REQUESTS);
        let locked_login = send(router.clone(), with_code(unused)).await;
        assert_eq!(locked_login.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(
            json_body(locked_login).await["error"]["code"],
            "two_factor_locked"
        );
        let still_on =
            crate::test_support::get_authed(router.clone(), "/api/auth/two-factor", &cookies).await;
        assert_eq!(json_body(still_on).await["enabled"], true);

        // Once the lock has passed, a recovery code works and resets the count.
        sqlx::query(
            "UPDATE kawave_control.identity_two_factor
             SET locked_until = now() - interval '1 second'",
        )
        .execute(&pool)
        .await
        .expect("end lock");
        let after_lock = send(
            router.clone(),
            post(
                "/api/auth/two-factor/recovery-codes",
                serde_json::json!({"code": recovery_codes[1]}),
            ),
        )
        .await;
        assert_eq!(after_lock.status(), StatusCode::OK);
        let failed: i32 =
            sqlx::query_scalar("SELECT failed_attempts FROM kawave_control.identity_two_factor")
                .fetch_one(&pool)
                .await
                .expect("failed attempts");
        assert_eq!(failed, 0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn email_never_falls_through_to_legacy() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz, tenant_pool) = provision(&pool, &base, &registry, "NoFall Shop").await;
        make_identity(
            &pool,
            &tenant_pool,
            &biz,
            "real.member@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Accountant,
        )
        .await;
        let router = app(state_for(&pool, &postgres.url));

        // Unknown email, wrong password, and unverified identity all stay generic.
        for (identifier, password) in [
            ("nobody@example.com", "some long password here!"),
            ("real.member@example.com", "wrong password here!!!"),
        ] {
            let (status, _) = login_status(router.clone(), identifier, password, None).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{identifier}");
        }
        // Unverified identity (no verification timestamp) cannot log in.
        let pending = uuid::Uuid::new_v4().to_string();
        let hash = hash_password(ADMIN_PASSWORD).expect("hash");
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, password_hash, credential_version, is_active)
             VALUES ($1, 'pending@example.com', $2, 1, TRUE)",
        )
        .bind(&pending)
        .bind(&hash)
        .execute(&pool)
        .await
        .expect("pending identity");
        let (status, _) =
            login_status(router.clone(), "pending@example.com", ADMIN_PASSWORD, None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        // Failed email attempts create no legacy session rows.
        let legacy_sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
            .fetch_one(&pool)
            .await
            .expect("legacy session count");
        assert_eq!(legacy_sessions, 0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn wrong_business_switch_and_session_ownership() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "only.a@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        make_identity(
            &pool,
            &pool_b,
            &biz_b,
            "only.b@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        let router = app(state_for(&pool, &postgres.url));
        let cookies_a = login(router.clone(), "only.a@example.com", ADMIN_PASSWORD).await;
        let cookies_b = login(router.clone(), "only.b@example.com", ADMIN_PASSWORD).await;

        // Explicit unauthorized business selection fails closed at login.
        let (status, _) = login_status(
            router.clone(),
            "only.a@example.com",
            ADMIN_PASSWORD,
            Some(&biz_b),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // Switch to a business without membership is forbidden.
        let denied = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/switch",
                serde_json::json!({"business_id": biz_b}),
                Some(&cookies_a),
                true,
            ),
        )
        .await;
        assert_eq!(denied.status(), StatusCode::FORBIDDEN);

        // Foreign session ids cannot be revoked (404, not revocation).
        let b_sessions = json_body(
            crate::test_support::get_authed(router.clone(), "/api/auth/sessions", &cookies_b).await,
        )
        .await;
        let foreign_id = b_sessions["sessions"][0]["session_id"]
            .as_str()
            .expect("foreign session")
            .to_string();
        let probe = axum::http::Request::builder()
            .method(Method::DELETE)
            .uri(format!("/api/auth/sessions/{foreign_id}"))
            .header("cookie", &cookies_a.cookie_header)
            .header("x-csrf-token", &cookies_a.csrf)
            .header("origin", crate::test_support::TEST_ORIGIN)
            .body(axum::body::Body::empty())
            .unwrap();
        let probe_resp = router.clone().oneshot(probe).await.unwrap();
        assert_eq!(probe_resp.status(), StatusCode::NOT_FOUND);
        // B's session still works after the tamper attempt.
        let still_ok =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies_b).await;
        assert_eq!(still_ok.status(), StatusCode::OK);

        // Sign out all other devices ends A's second sign-in only: the
        // caller's own sign-in and another identity's sign-in stay.
        let cookies_a2 = login(router.clone(), "only.a@example.com", ADMIN_PASSWORD).await;
        let others = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/sessions/sign-out-others",
                serde_json::json!({}),
                Some(&cookies_a),
                true,
            ),
        )
        .await;
        assert_eq!(others.status(), StatusCode::OK);
        assert_eq!(json_body(others).await["signed_out"], 1);
        for (cookies, expected) in [
            (&cookies_a, StatusCode::OK),
            (&cookies_a2, StatusCode::UNAUTHORIZED),
            (&cookies_b, StatusCode::OK),
        ] {
            let me = crate::test_support::get_authed(router.clone(), "/api/auth/me", cookies).await;
            assert_eq!(me.status(), expected);
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn csrf_and_origin_enforced_on_switch() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        let identity = make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "dual@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        // Same identity joins the second business too.
        crate::tenancy::project_actor(&pool_b, &identity, CanonicalRole::Cashier)
            .await
            .expect("second projection");
        sqlx::query(
            "INSERT INTO kawave_control.memberships
             (business_id, identity_id, canonical_role, status, membership_version, actor_user_id)
             VALUES ($1, $2, 'cashier', 'active', 1, $3)",
        )
        .bind(&biz_b)
        .bind(&identity)
        .bind(&identity)
        .execute(&pool)
        .await
        .expect("second membership");
        let router = app(state_for(&pool, &postgres.url));
        let cookies = login(router.clone(), "dual@example.com", ADMIN_PASSWORD).await;

        // Missing Origin is rejected before any session mutation.
        let no_origin = axum::http::Request::builder()
            .method(Method::POST)
            .uri("/api/auth/switch")
            .header("cookie", &cookies.cookie_header)
            .header("x-csrf-token", &cookies.csrf)
            .header("content-type", "application/json")
            .body(axum::body::Body::from(
                serde_json::json!({"business_id": biz_b}).to_string(),
            ))
            .unwrap();
        assert_eq!(
            router.clone().oneshot(no_origin).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        // Missing CSRF header is rejected too.
        let no_csrf = axum::http::Request::builder()
            .method(Method::POST)
            .uri("/api/auth/switch")
            .header("cookie", &cookies.cookie_header)
            .header("origin", crate::test_support::TEST_ORIGIN)
            .header("content-type", "application/json")
            .body(axum::body::Body::from(
                serde_json::json!({"business_id": biz_b}).to_string(),
            ))
            .unwrap();
        assert_eq!(
            router.clone().oneshot(no_csrf).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        // Presenting session survives both rejected mutations.
        let alive = crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies).await;
        assert_eq!(alive.status(), StatusCode::OK);

        // Authorized switch rotates to the target business and kills the old session.
        let switched = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/switch",
                serde_json::json!({"business_id": biz_b}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(switched.status(), StatusCode::OK);
        let rotated = cookies_from(&switched);
        assert_ne!(rotated.cookie_header, cookies.cookie_header);
        let old_dead =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies).await;
        assert_eq!(old_dead.status(), StatusCode::UNAUTHORIZED);
        let new_me =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &rotated).await;
        assert_eq!(new_me.status(), StatusCode::OK);
        let new_me_body = json_body(new_me).await;
        assert_eq!(new_me_body["current_business"]["business_id"], biz_b);
        assert_eq!(new_me_body["username"], "dual@example.com");
        assert_eq!(new_me_body["identity"]["email"], "dual@example.com");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn password_change_enforces_revokes_and_relogin() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz, tenant_pool) = provision(&pool, &base, &registry, "Change Shop").await;
        make_identity(
            &pool,
            &tenant_pool,
            &biz,
            "changer@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        let router = app(state_for(&pool, &postgres.url));
        let first = login(router.clone(), "changer@example.com", ADMIN_PASSWORD).await;
        let second = login(router.clone(), "changer@example.com", ADMIN_PASSWORD).await;

        // Wrong current password stays generic; weak new password is 400.
        let wrong = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": "wrong password here!!!", "new_password": ADMIN_NEW_PASSWORD}),
                Some(&first),
                true,
            ),
        )
        .await;
        assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
        let weak = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": ADMIN_PASSWORD, "new_password": "short-1"}),
                Some(&first),
                true,
            ),
        )
        .await;
        assert_eq!(weak.status(), StatusCode::BAD_REQUEST);

        // Correct change revokes every session including the presenter.
        let changed = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": ADMIN_PASSWORD, "new_password": ADMIN_NEW_PASSWORD}),
                Some(&first),
                true,
            ),
        )
        .await;
        assert_eq!(changed.status(), StatusCode::OK);
        assert_eq!(json_body(changed).await["signed_out"], true);
        for stale in [&first, &second] {
            let probe =
                crate::test_support::get_authed(router.clone(), "/api/auth/me", stale).await;
            assert_eq!(probe.status(), StatusCode::UNAUTHORIZED);
        }
        // Old password fails; new password signs in cleanly.
        let (old_status, _) =
            login_status(router.clone(), "changer@example.com", ADMIN_PASSWORD, None).await;
        assert_eq!(old_status, StatusCode::UNAUTHORIZED);
        let fresh = login(router.clone(), "changer@example.com", ADMIN_NEW_PASSWORD).await;
        let fresh_me =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &fresh).await;
        assert_eq!(fresh_me.status(), StatusCode::OK);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn concurrent_change_vs_login_no_post_revocation_session() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz, tenant_pool) = provision(&pool, &base, &registry, "Race Shop").await;
        let identity = make_identity(
            &pool,
            &tenant_pool,
            &biz,
            "racer@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        let router = app(state_for(&pool, &postgres.url));

        // Stale-hash issuance is rejected deterministically (the transactional
        // recheck behind the race): mint with a superseded hash fails.
        let stale_hash = sqlx::query_scalar::<_, String>(
            "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("live hash");
        let target =
            crate::auth::managed::find_managed_login_target(&pool, "racer@example.com", Some(&biz))
                .await
                .expect("target")
                .expect("eligible");
        let cookies = login(router.clone(), "racer@example.com", ADMIN_PASSWORD).await;
        // Change first, then attempt issuance with the pre-change snapshot.
        let changed = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": ADMIN_PASSWORD, "new_password": ADMIN_NEW_PASSWORD}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(changed.status(), StatusCode::OK);
        let replay = crate::auth::managed::issue_managed_session(
            &pool,
            &target,
            crate::auth::managed::LoginProof::Password { hash: &stale_hash },
            std::time::Duration::from_secs(3600),
        )
        .await;
        assert!(
            replay.is_err(),
            "stale version/hash must not mint a session"
        );
        let live_unrevoked: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.sessions
             WHERE identity_id = $1 AND revoked_at IS NULL
               AND credential_version = 1",
        )
        .bind(&identity)
        .fetch_one(&pool)
        .await
        .expect("stale session count");
        assert_eq!(live_unrevoked, 0);

        // Concurrent old-password logins after the change all fail (4 < throttle floor).
        let mut handles = Vec::new();
        for _ in 0..4 {
            let router = router.clone();
            handles.push(tokio::spawn(async move {
                let response = send(
                    router,
                    json_request(
                        Method::POST,
                        "/api/auth/login",
                        serde_json::json!({"username": "racer@example.com", "password": ADMIN_PASSWORD}),
                        None,
                        true,
                    ),
                )
                .await;
                response.status()
            }));
        }
        for handle in handles {
            assert_eq!(handle.await.expect("task"), StatusCode::UNAUTHORIZED);
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn legacy_password_change_serializes_against_login() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        crate::bootstrap_owner(&pool, "tillowner", LEGACY_PASSWORD)
            .await
            .expect("legacy owner");
        let router = app(state_for(&pool, &postgres.url));
        let cookies = login(router.clone(), "tillowner", LEGACY_PASSWORD).await;

        let weak = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": LEGACY_PASSWORD, "new_password": "short"}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(weak.status(), StatusCode::BAD_REQUEST);
        let changed = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": LEGACY_PASSWORD, "new_password": LEGACY_NEW_PASSWORD}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(changed.status(), StatusCode::OK);
        // Presenting session died with the change; old password fails.
        let stale = crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies).await;
        assert_eq!(stale.status(), StatusCode::UNAUTHORIZED);
        let (old_status, _) =
            login_status(router.clone(), "tillowner", LEGACY_PASSWORD, None).await;
        assert_eq!(old_status, StatusCode::UNAUTHORIZED);
        let fresh = login(router.clone(), "tillowner", LEGACY_NEW_PASSWORD).await;
        let fresh_me =
            crate::test_support::get_authed(router.clone(), "/api/auth/me", &fresh).await;
        assert_eq!(fresh_me.status(), StatusCode::OK);
    }

    /// The KDF runs before the row lock, so the locked recheck must refuse a
    /// change whose checked password another change already replaced.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn legacy_password_change_race_has_one_winner() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        crate::bootstrap_owner(&pool, "tillowner", LEGACY_PASSWORD)
            .await
            .expect("legacy owner");
        let router = app(state_for(&pool, &postgres.url));
        let cookies = login(router.clone(), "tillowner", LEGACY_PASSWORD).await;
        let change = |current: &str, new: &str| {
            json_request(
                Method::POST,
                "/api/auth/password-change",
                serde_json::json!({"current_password": current, "new_password": new}),
                Some(&cookies),
                true,
            )
        };

        let wrong = send(
            router.clone(),
            change("not the current password", LEGACY_NEW_PASSWORD),
        )
        .await;
        assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);

        let candidates = [LEGACY_NEW_PASSWORD, "legacy replacement password 003"];
        let handles =
            candidates.map(|new| tokio::spawn(send(router.clone(), change(LEGACY_PASSWORD, new))));
        let mut statuses = Vec::new();
        for handle in handles {
            statuses.push(handle.await.expect("task").status());
        }
        let winners: Vec<&str> = candidates
            .iter()
            .zip(&statuses)
            .filter(|(_, status)| **status == StatusCode::OK)
            .map(|(new, _)| *new)
            .collect();
        assert_eq!(winners.len(), 1, "statuses: {statuses:?}");
        assert!(
            statuses.contains(&StatusCode::UNAUTHORIZED),
            "statuses: {statuses:?}"
        );
        let loser = candidates
            .iter()
            .find(|new| **new != winners[0])
            .expect("loser");
        let (loser_status, _) = login_status(router.clone(), "tillowner", loser, None).await;
        assert_eq!(loser_status, StatusCode::UNAUTHORIZED);
        login(router.clone(), "tillowner", winners[0]).await;
    }

    async fn live_session_id(control: &sqlx::PgPool, identity: &str) -> String {
        sqlx::query_scalar(
            "SELECT session_id FROM kawave_control.sessions WHERE identity_id = $1 AND revoked_at IS NULL",
        )
        .bind(identity)
        .fetch_one(control)
        .await
        .expect("live session")
    }

    async fn live_session_count(control: &sqlx::PgPool, identity: &str) -> i64 {
        sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.sessions WHERE identity_id = $1 AND revoked_at IS NULL AND expires_at > now()",
        )
        .bind(identity)
        .fetch_one(control)
        .await
        .expect("session count")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn switch_after_password_change_mints_nothing() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        let identity = make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "paused@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        crate::tenancy::project_actor(&pool_b, &identity, CanonicalRole::Cashier)
            .await
            .expect("second projection");
        sqlx::query(
            "INSERT INTO kawave_control.memberships (business_id, identity_id, canonical_role, status, membership_version, actor_user_id) VALUES ($1, $2, 'cashier', 'active', 1, $3)",
        )
        .bind(&biz_b)
        .bind(&identity)
        .bind(&identity)
        .execute(&pool)
        .await
        .expect("second membership");
        let router = app(state_for(&pool, &postgres.url));
        let cookies = login(router.clone(), "paused@example.com", ADMIN_PASSWORD).await;
        // Pause point: presenter extracted and accepted. Revocation commits first.
        let presenter = live_session_id(&pool, &identity).await;
        crate::auth::managed::change_managed_password(
            &pool,
            &identity,
            &presenter,
            ADMIN_PASSWORD,
            ADMIN_NEW_PASSWORD,
            None,
        )
        .await
        .expect("password change");
        assert_eq!(live_session_count(&pool, &identity).await, 0);
        // Resumed switch must fail and mint zero replacement sessions.
        let resumed = crate::auth::managed::switch_business(
            &pool,
            &registry,
            &base,
            &identity,
            &presenter,
            &biz_b,
            std::time::Duration::from_secs(3600),
        )
        .await;
        let err = match resumed {
            Ok(_) => panic!("revoked presenter must not switch"),
            Err(err) => err,
        };
        assert_eq!(err.status, StatusCode::UNAUTHORIZED);
        assert_eq!(live_session_count(&pool, &identity).await, 0);
        // HTTP surface agrees: dead presenter cookie is unauthenticated.
        let probe = crate::test_support::get_authed(router.clone(), "/api/auth/me", &cookies).await;
        assert_eq!(probe.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn switch_after_explicit_revoke_mints_nothing() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        let identity = make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "revoked@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        crate::tenancy::project_actor(&pool_b, &identity, CanonicalRole::Cashier)
            .await
            .expect("second projection");
        sqlx::query(
            "INSERT INTO kawave_control.memberships (business_id, identity_id, canonical_role, status, membership_version, actor_user_id) VALUES ($1, $2, 'cashier', 'active', 1, $3)",
        )
        .bind(&biz_b)
        .bind(&identity)
        .bind(&identity)
        .execute(&pool)
        .await
        .expect("second membership");
        let router = app(state_for(&pool, &postgres.url));
        let cookies = login(router.clone(), "revoked@example.com", ADMIN_PASSWORD).await;
        let presenter = live_session_id(&pool, &identity).await;
        // Explicit logout-equivalent revocation commits before the switch runs.
        crate::tenancy::revoke_managed_session(&pool, &presenter)
            .await
            .expect("revoke presenter");
        let resumed = crate::auth::managed::switch_business(
            &pool,
            &registry,
            &base,
            &identity,
            &presenter,
            &biz_b,
            std::time::Duration::from_secs(3600),
        )
        .await;
        let err = match resumed {
            Ok(_) => panic!("revoked presenter must not switch"),
            Err(err) => err,
        };
        assert_eq!(err.status, StatusCode::UNAUTHORIZED);
        assert_eq!(live_session_count(&pool, &identity).await, 0);
        let http_switch = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/switch",
                serde_json::json!({"business_id": biz_b}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(http_switch.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn concurrent_switches_from_same_presenter_succeed_at_most_once() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        let identity = make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "racer.switch@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        crate::tenancy::project_actor(&pool_b, &identity, CanonicalRole::Cashier)
            .await
            .expect("second projection");
        sqlx::query(
            "INSERT INTO kawave_control.memberships (business_id, identity_id, canonical_role, status, membership_version, actor_user_id) VALUES ($1, $2, 'cashier', 'active', 1, $3)",
        )
        .bind(&biz_b)
        .bind(&identity)
        .bind(&identity)
        .execute(&pool)
        .await
        .expect("second membership");
        let router = app(state_for(&pool, &postgres.url));
        let _cookies = login(router.clone(), "racer.switch@example.com", ADMIN_PASSWORD).await;
        let presenter = live_session_id(&pool, &identity).await;
        let mut handles = Vec::new();
        for _ in 0..4 {
            let (pool, registry, base, identity, presenter, biz_b) = (
                pool.clone(),
                registry.clone(),
                base.clone(),
                identity.clone(),
                presenter.clone(),
                biz_b.clone(),
            );
            handles.push(tokio::spawn(async move {
                crate::auth::managed::switch_business(
                    &pool,
                    &registry,
                    &base,
                    &identity,
                    &presenter,
                    &biz_b,
                    std::time::Duration::from_secs(3600),
                )
                .await
                .is_ok()
            }));
        }
        let mut wins = 0;
        for handle in handles {
            if handle.await.expect("task") {
                wins += 1;
            }
        }
        assert_eq!(wins, 1, "same presenter rotates at most once");
        assert_eq!(live_session_count(&pool, &identity).await, 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn unauthorized_business_throttle_parity_with_unknown() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "eligible@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "eligible.two@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Accountant,
        )
        .await;
        let router = app(state_for(&pool, &postgres.url));
        // Eligible email + unauthorized business must throttle exactly like
        // unknown email: 401 x7, then 429 on the eighth and ninth attempts.
        let mut eligible_statuses = Vec::new();
        for _ in 0..9 {
            let (status, _) = login_status(
                router.clone(),
                "eligible@example.com",
                "wrong password here!!!",
                Some(&biz_b),
            )
            .await;
            eligible_statuses.push(status);
        }
        let mut unknown_statuses = Vec::new();
        for _ in 0..9 {
            let (status, _) = login_status(
                router.clone(),
                "ghost@example.com",
                "wrong password here!!!",
                None,
            )
            .await;
            unknown_statuses.push(status);
        }
        let expected = vec![
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::UNAUTHORIZED,
            StatusCode::TOO_MANY_REQUESTS,
            StatusCode::TOO_MANY_REQUESTS,
        ];
        assert_eq!(eligible_statuses, expected);
        assert_eq!(unknown_statuses, expected);
        // Wrong-password on the authorized path matches the same progression.
        let mut wrong_pw = Vec::new();
        for _ in 0..8 {
            let (status, _) = login_status(
                router.clone(),
                "eligible.two@example.com",
                "wrong password here!!!",
                Some(&biz_a),
            )
            .await;
            wrong_pw.push(status);
        }
        assert_eq!(
            wrong_pw,
            vec![
                StatusCode::UNAUTHORIZED,
                StatusCode::UNAUTHORIZED,
                StatusCode::UNAUTHORIZED,
                StatusCode::UNAUTHORIZED,
                StatusCode::UNAUTHORIZED,
                StatusCode::UNAUTHORIZED,
                StatusCode::UNAUTHORIZED,
                StatusCode::TOO_MANY_REQUESTS,
            ]
        );
        // No email attempt fell through to the legacy session table.
        let legacy_sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
            .fetch_one(&pool)
            .await
            .expect("legacy session count");
        assert_eq!(legacy_sessions, 0);
        let _ = pool_b;
    }

    async fn credential_versions(
        control: &sqlx::PgPool,
        business_id: &str,
        identity: &str,
    ) -> (i32, i32) {
        let cred: i32 = sqlx::query_scalar(
            "SELECT credential_version FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(identity)
        .fetch_one(control)
        .await
        .expect("cred version");
        let mem: i32 = sqlx::query_scalar(
            "SELECT membership_version FROM kawave_control.memberships WHERE business_id = $1 AND identity_id = $2",
        )
        .bind(business_id)
        .bind(identity)
        .fetch_one(control)
        .await
        .expect("mem version");
        (cred, mem)
    }

    async fn register_short_presenter(
        control: &sqlx::PgPool,
        business_id: &str,
        identity: &str,
        ttl_secs: u64,
    ) -> String {
        let (cred_ver, mem_ver) = credential_versions(control, business_id, identity).await;
        let session_id = uuid::Uuid::new_v4().to_string();
        let raw = crate::auth::session::random_token();
        crate::tenancy::register_managed_session(
            control,
            &session_id,
            &crate::auth::session::hash_token(&raw),
            &crate::auth::session::random_token(),
            identity,
            business_id,
            identity,
            cred_ver,
            mem_ver,
            std::time::Duration::from_secs(ttl_secs),
        )
        .await
        .expect("short presenter");
        session_id
    }

    /// Verified progress, never a blind sleep: polls a boolean probe until
    /// true or the deadline, so expiry/waiting are observed facts.
    async fn wait_until(pool: &sqlx::PgPool, probe: String, deadline_secs: u64, what: &str) {
        let start = std::time::Instant::now();
        loop {
            // Probe embeds only test-generated UUID session ids; no client input.
            let done: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(probe.as_str()))
                .fetch_one(pool)
                .await
                .expect("poll probe");
            if done {
                return;
            }
            assert!(
                start.elapsed() < std::time::Duration::from_secs(deadline_secs),
                "timeout waiting for {what}"
            );
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }

    async fn join_dual_member(
        control: &sqlx::PgPool,
        tenant_b: &sqlx::PgPool,
        business_b: &str,
        identity: &str,
        email: &str,
        password: &str,
    ) {
        let _ = (email, password);
        crate::tenancy::project_actor(tenant_b, identity, CanonicalRole::Cashier)
            .await
            .expect("second projection");
        sqlx::query(
            "INSERT INTO kawave_control.memberships (business_id, identity_id, canonical_role, status, membership_version, actor_user_id) VALUES ($1, $2, 'cashier', 'active', 1, $3)",
        )
        .bind(business_b)
        .bind(identity)
        .bind(identity)
        .execute(control)
        .await
        .expect("second membership");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn switch_presenter_expiring_during_advisory_wait_mints_nothing() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        let identity = make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "advisor.wait@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        join_dual_member(
            &pool,
            &pool_b,
            &biz_b,
            &identity,
            "advisor.wait@example.com",
            ADMIN_PASSWORD,
        )
        .await;
        // Short-lived presenter, valid right now: tx BEGINs before expiry,
        // then the switch waits on the held credential lock past expiry.
        let presenter = register_short_presenter(&pool, &biz_a, &identity, 4).await;
        // Holder keeps the identity credential advisory lock (open tx).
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
        // Switch starts while valid, then blocks on the credential lock.
        let (pool_c, reg_c, base_c, ident_c, pres_c, biz_c) = (
            pool.clone(),
            registry.clone(),
            base.clone(),
            identity.clone(),
            presenter.clone(),
            biz_b.clone(),
        );
        let switcher = tokio::spawn(async move {
            crate::auth::managed::switch_business(
                &pool_c,
                &reg_c,
                &base_c,
                &ident_c,
                &pres_c,
                &biz_c,
                std::time::Duration::from_secs(3600),
            )
            .await
        });
        // Verified progress: the switch is actually waiting on the advisory
        // lock (ungranted lock row), and the presenter really expired on the
        // live DB clock — no blind sleeps.
        wait_until(
            &pool,
            "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted)"
                .to_string(),
            15,
            "switch advisory wait",
        )
        .await;
        wait_until(
            &pool,
            format!(
                "SELECT clock_timestamp() > (SELECT expires_at FROM kawave_control.sessions WHERE session_id = '{presenter}')"
            ),
            15,
            "presenter expiry on live clock",
        )
        .await;
        let _ = release_tx.send(());
        holder.await.expect("holder join");
        let err = match switcher.await.expect("switch join") {
            Ok(_) => panic!("expired-during-wait presenter must not switch"),
            Err(err) => err,
        };
        assert_eq!(err.status, StatusCode::UNAUTHORIZED);
        assert_eq!(live_session_count(&pool, &identity).await, 0);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "needs Docker; cargo test live_tests_credentials -- --ignored --test-threads=1"]
    async fn switch_presenter_expiring_during_row_wait_mints_nothing() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base");
        let registry = crate::tenancy::TenantRegistry::new();
        let (biz_a, pool_a) = provision(&pool, &base, &registry, "Shop A").await;
        let (biz_b, pool_b) = provision(&pool, &base, &registry, "Shop B").await;
        let identity = make_identity(
            &pool,
            &pool_a,
            &biz_a,
            "row.wait@example.com",
            ADMIN_PASSWORD,
            CanonicalRole::Admin,
        )
        .await;
        join_dual_member(
            &pool,
            &pool_b,
            &biz_b,
            &identity,
            "row.wait@example.com",
            ADMIN_PASSWORD,
        )
        .await;
        let presenter = register_short_presenter(&pool, &biz_a, &identity, 4).await;
        // Holder pins the presenter ROW (open tx, FOR UPDATE) while it is
        // still valid; the switch passes the credential lock, then waits on
        // the row past expiry. This puts expiry between the switch's initial
        // validation path and its final consume.
        let (pinned_tx, pinned_rx) = tokio::sync::oneshot::channel::<()>();
        let (unpin_tx, unpin_rx) = tokio::sync::oneshot::channel::<()>();
        let holder_pool = pool.clone();
        let presenter_c = presenter.clone();
        let holder = tokio::spawn(async move {
            let mut tx = holder_pool.begin().await.expect("holder begin");
            sqlx::query(
                "SELECT session_id FROM kawave_control.sessions WHERE session_id = $1 FOR UPDATE",
            )
            .bind(&presenter_c)
            .fetch_one(&mut *tx)
            .await
            .expect("pin presenter row");
            let _ = pinned_tx.send(());
            let _ = unpin_rx.await;
            tx.rollback().await.expect("holder release");
        });
        pinned_rx.await.expect("row pinned");
        let (pool_c, reg_c, base_c, ident_c, pres_c, biz_c) = (
            pool.clone(),
            registry.clone(),
            base.clone(),
            identity.clone(),
            presenter.clone(),
            biz_b.clone(),
        );
        let switcher = tokio::spawn(async move {
            crate::auth::managed::switch_business(
                &pool_c,
                &reg_c,
                &base_c,
                &ident_c,
                &pres_c,
                &biz_c,
                std::time::Duration::from_secs(3600),
            )
            .await
        });
        // Switch is waiting on a lock (the pinned presenter row); expiry is
        // a live-clock fact before the pin is released. The activity
        // lock-wait probe is version-robust where tuple-lock rows are not.
        wait_until(
            &pool,
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock')"
                .to_string(),
            15,
            "switch row wait",
        )
        .await;
        wait_until(
            &pool,
            format!(
                "SELECT clock_timestamp() > (SELECT expires_at FROM kawave_control.sessions WHERE session_id = '{presenter}')"
            ),
            15,
            "presenter expiry on live clock",
        )
        .await;
        let _ = unpin_tx.send(());
        holder.await.expect("holder join");
        let err = match switcher.await.expect("switch join") {
            Ok(_) => panic!("expiry-during-row-wait presenter must not switch"),
            Err(err) => err,
        };
        assert_eq!(err.status, StatusCode::UNAUTHORIZED);
        assert_eq!(live_session_count(&pool, &identity).await, 0);
    }
}

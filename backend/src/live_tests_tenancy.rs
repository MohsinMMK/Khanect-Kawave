//! Lane A tenant-foundation evidence.
//!
//! Static (normal `cargo test`, no Docker):
//!
//! * `route_pool_inventory_every_business_handler_uses_tenant_context` —
//!   source inventory: every business HTTP module resolves its pool from the
//!   authenticated `AuthUser` tenant binding; only pre-auth/control paths
//!   may touch pools directly. Static analysis, not behavior proof.
//! * budget/validation/alias/classification unit tests.
//!
//! Disposable two-business isolation (ignored: needs owned Docker, run with
//! `cargo test live_tests_tenancy -- --ignored --test-threads=1`):
//!
//! * `two_business_isolation_guessed_ids_media_import_report_readiness_parallel`
//! * `provision_retry_migration_trigger_sweep_pool_budget`
//! * `leases_pin_pools_singleflight_and_quota`
//! * `member_contexts_isolated_and_tx_helpers_atomic`
//!
//! All four provision real businesses in owned containers and assert
//! behavior against the database and HTTP layer.

#[test]
fn route_pool_inventory_every_business_handler_uses_tenant_context() {
    let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/http");
    // Pre-auth / control-plane paths allowed to use pools directly.
    let allow_direct: std::collections::HashSet<&str> = [
        "auth.rs",
        "google_auth.rs",
        "health.rs",
        "business_access.rs",
        "shop_access.rs",
    ]
    .into_iter()
    .collect();
    // business_access is the reviewed mixed control/member endpoint module:
    // staff functions use tenant_pool; accept/inspect use qualified control
    // reads for public hashed capabilities. Behavioral tests enforce scope.
    // google_auth is pre-auth sign-in like auth.rs: control tables only.
    // shop_access is the per-shop access gate (code entry while access is
    // pending, the approver's link): control tables only.
    let mut checked = 0;
    for entry in std::fs::read_dir(&manifest).expect("http dir") {
        let entry = entry.expect("dir entry");
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".rs") || name == "mod.rs" {
            continue;
        }
        let text = std::fs::read_to_string(entry.path()).expect("read http module");
        if allow_direct.contains(name.as_str()) {
            continue;
        }
        checked += 1;
        assert!(
            business_handler_pool_violation(&text).is_none(),
            "{name}: {}",
            business_handler_pool_violation(&text).unwrap_or("unexpected inventory failure")
        );
    }
    assert!(checked >= 15, "inventory must cover all business modules");
}

// This is a spelling inventory, not an authorization proof. A helper taking
// state: &AppState already has a borrow, so user.tenant_pool(state) is the same
// trusted AuthUser resolution as a handler's user.tenant_pool(&state).
fn business_handler_pool_violation(text: &str) -> Option<&'static str> {
    if text.contains("require_pool(&state.database)") {
        return Some("business handler must resolve pool from AuthUser tenant context");
    }
    if text.contains("require_pool(&state.control)") {
        return Some("business handler must not touch the control pool");
    }
    if text.contains("SET search_path") || text.contains("set_search_path") {
        return Some("must never mutate search_path on a shared pool");
    }
    if text.contains("State(state)")
        && text.contains("AuthUser")
        && !text.contains(".tenant_pool(&state)")
        && !text.contains(".tenant_pool(state)")
    {
        return Some("authenticated business handler must use AuthUser tenant_pool with state");
    }
    None
}

#[test]
fn route_pool_inventory_accepts_borrowed_state_and_rejects_pool_bypasses() {
    for resolution in ["user.tenant_pool(&state)", "user.tenant_pool(state)"] {
        let source = format!("State(state) AuthUser {resolution}");
        assert_eq!(business_handler_pool_violation(&source), None);
        // A correct tenant lookup elsewhere must never excuse a raw/global
        // pool lookup or search_path mutation in the same business module.
        for bypass in [
            "require_pool(&state.database)",
            "require_pool(&state.control)",
            "SET search_path",
            "set_search_path",
        ] {
            assert!(business_handler_pool_violation(&format!("{source} {bypass}")).is_some());
        }
    }
    for source in [
        "State(state) AuthUser require_pool(&state.database)",
        "State(state) AuthUser require_pool(&state.control)",
        "State(state) AuthUser user.tenant_pool(other)",
        "State(state) AuthUser tenant_pool(state)",
    ] {
        assert!(business_handler_pool_violation(source).is_some());
    }
}

#[tokio::test]
async fn app_state_debug_redacts_url_and_pool_credentials() {
    let secret = "dummysecret-pw-9f2c1a";
    let url = format!("postgres://khanect:{secret}@127.0.0.1:55433/khanect");
    let state = crate::AppState::for_tests_with_url(crate::DatabaseState::Missing, &url);
    let rendered = format!("{state:?}");
    assert!(
        !rendered.contains(secret),
        "AppState Debug must never render credentials"
    );
    assert!(
        !rendered.contains("55433"),
        "AppState Debug must never render connection details"
    );
    assert!(rendered.contains("[redacted]"));
    assert!(rendered.contains("Missing"));
}

#[cfg(test)]
mod live {
    use axum::http::{Method, StatusCode};
    use sqlx::Connection as _;
    use tower::ServiceExt;

    use crate::db::DatabaseState;
    use crate::tenancy::{CanonicalRole, ProvisionOutcome, TENANT_CACHE_MAX, TenantContext};
    use crate::test_support::{LIVE_DB, OwnedTestPostgres, json_request, send};
    use crate::{AppState, app};

    async fn provision_two(
        pool: &sqlx::PgPool,
        base: &sqlx::postgres::PgConnectOptions,
    ) -> (
        String,
        String,
        std::sync::Arc<crate::tenancy::TenantRegistry>,
    ) {
        let registry = crate::tenancy::TenantRegistry::new();
        let a = uuid::Uuid::new_v4().to_string();
        let b = uuid::Uuid::new_v4().to_string();
        for (id, name) in [(&a, "Alpha Shop"), (&b, "Beta Shop")] {
            let out = crate::tenancy::provision_business_with_id(pool, base, id, name, &registry)
                .await
                .expect("provision business");
            assert_eq!(out, ProvisionOutcome::Ready);
        }
        (a, b, registry)
    }

    async fn lease_ctx(
        registry: &std::sync::Arc<crate::tenancy::TenantRegistry>,
        pool: &sqlx::PgPool,
        base: &sqlx::postgres::PgConnectOptions,
        business_id: &str,
    ) -> TenantContext {
        let lease = registry
            .acquire(pool, base, business_id)
            .await
            .expect("tenant lease");
        TenantContext::from_lease(lease)
    }

    struct Member {
        cookie: String,
        csrf: String,
        identity_id: String,
        actor_id: String,
        session_id: String,
    }

    async fn make_member(
        control: &sqlx::PgPool,
        tenant_pool: &sqlx::PgPool,
        business_id: &str,
        email: &str,
        role: CanonicalRole,
    ) -> Member {
        let identity_id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, $2, $3, 'argon2:fixture', now(), now(), 1, TRUE)",
        )
        .bind(&identity_id)
        .bind(email)
        .bind("Fixture User")
        .execute(control)
        .await
        .expect("identity");
        let actor_id = crate::tenancy::project_actor(tenant_pool, &identity_id, role)
            .await
            .expect("actor projection");
        assert_eq!(
            actor_id, identity_id,
            "actor projection preserves the full identity id"
        );
        sqlx::query(
            "INSERT INTO kawave_control.memberships
             (business_id, identity_id, canonical_role, status, membership_version, actor_user_id)
             VALUES ($1, $2, $3, 'active', 1, $4)",
        )
        .bind(business_id)
        .bind(&identity_id)
        .bind(role.as_str())
        .bind(&actor_id)
        .execute(control)
        .await
        .expect("membership");
        let session_id = uuid::Uuid::new_v4().to_string();
        let raw = crate::auth::session::random_token();
        let csrf = crate::auth::session::random_token();
        crate::tenancy::register_managed_session(
            control,
            &session_id,
            &crate::auth::session::hash_token(&raw),
            &csrf,
            &identity_id,
            business_id,
            &actor_id,
            1,
            1,
            std::time::Duration::from_secs(3600),
        )
        .await
        .expect("register session");
        Member {
            cookie: format!("khanect_session={raw}; khanect_csrf={csrf}"),
            csrf,
            identity_id,
            actor_id,
            session_id,
        }
    }

    fn authed_post(
        method: Method,
        path: &str,
        body: serde_json::Value,
        member: &Member,
    ) -> axum::http::Request<axum::body::Body> {
        crate::test_support::json_request(
            method,
            path,
            body,
            Some(&crate::test_support::SessionCookies {
                cookie_header: member.cookie.clone(),
                csrf: member.csrf.clone(),
            }),
            true,
        )
    }

    fn authed_get(path: &str, cookie_header: &str) -> axum::http::Request<axum::body::Body> {
        axum::http::Request::builder()
            .uri(path)
            .header("cookie", cookie_header)
            .body(axum::body::Body::empty())
            .unwrap()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn two_business_isolation_guessed_ids_media_import_report_readiness_parallel() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let (biz_a, biz_b, registry) = provision_two(&pool, &base).await;

        let ctx_a = lease_ctx(&registry, &pool, &base, &biz_a).await;
        let ctx_b = lease_ctx(&registry, &pool, &base, &biz_b).await;
        assert_ne!(ctx_a.schema, ctx_b.schema);

        // Identical structural seeds in both schemas (chart + settings + transit).
        for ctx in [&ctx_a, &ctx_b] {
            let settings: i64 =
                sqlx::query_scalar("SELECT count(*) FROM shop_settings WHERE id = 1")
                    .fetch_one(&ctx.pool)
                    .await
                    .expect("settings seed");
            assert_eq!(settings, 1);
            let chart: i64 = sqlx::query_scalar("SELECT count(*) FROM accounts")
                .fetch_one(&ctx.pool)
                .await
                .expect("chart seed");
            assert!(chart >= 20, "structural chart seed, no balances");
            let transit: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM inventory_locations WHERE id = 'loc_transit'",
            )
            .fetch_one(&ctx.pool)
            .await
            .expect("transit seed");
            assert_eq!(transit, 1);
            let docs: i64 = sqlx::query_scalar("SELECT count(*) FROM documents")
                .fetch_one(&ctx.pool)
                .await
                .expect("no fake docs");
            assert_eq!(docs, 0);
        }

        // Same SKU in both businesses.
        for (ctx, tag) in [(&ctx_a, "A"), (&ctx_b, "B")] {
            sqlx::query("INSERT INTO products (id, name) VALUES ($1, 'Shared Widget')")
                .bind(format!("shared-product-{tag}"))
                .execute(&ctx.pool)
                .await
                .expect("product");
            sqlx::query(
                "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
                 VALUES ($1, $2, 'SHARED-SKU', 'Std', 'quantity', 'new')",
            )
            .bind(format!("shared-variant-{tag}"))
            .bind(format!("shared-product-{tag}"))
            .execute(&ctx.pool)
            .await
            .expect("variant");
        }
        // Guessed foreign id: B's variant id is invisible from A's pool.
        let leak: Option<String> =
            sqlx::query_scalar("SELECT id FROM variants WHERE id = 'shared-variant-B'")
                .fetch_optional(&ctx_a.pool)
                .await
                .expect("isolation probe");
        assert!(leak.is_none(), "guessed cross-business id must not resolve");

        // Foreign-key namespaces are schema-local: B's product cannot back A's variant.
        sqlx::query("INSERT INTO products (id, name) VALUES ('fk-product-b', 'FK bait')")
            .execute(&ctx_b.pool)
            .await
            .expect("fk bait");
        let fk_err = sqlx::query(
            "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
             VALUES ('fk-variant-a', 'fk-product-b', 'FK-A', 'v', 'quantity', 'new')",
        )
        .execute(&ctx_a.pool)
        .await
        .expect_err("cross-schema FK must fail");
        assert_eq!(
            fk_err.as_database_error().and_then(|e| e.code()).as_deref(),
            Some("23503"),
            "cross-tenant reference must be a foreign-key violation"
        );

        // Trigger context matches across tenants and legacy (same set, local).
        let trigger_count = async |pool: &sqlx::PgPool| -> i64 {
            sqlx::query_scalar(
                "SELECT count(*) FROM information_schema.triggers
                 WHERE event_object_schema = current_schema()",
            )
            .fetch_one(pool)
            .await
            .expect("trigger count")
        };
        let (ta, tb, tlegacy) = (
            trigger_count(&ctx_a.pool).await,
            trigger_count(&ctx_b.pool).await,
            trigger_count(&pool).await,
        );
        assert!(ta > 0 && ta == tb && tb == tlegacy);

        // Per-member managed sessions; HTTP keeps businesses apart.
        let member_a = make_member(
            &pool,
            &ctx_a.pool,
            &biz_a,
            "alpha@example.com",
            CanonicalRole::Admin,
        )
        .await;
        let member_b = make_member(
            &pool,
            &ctx_b.pool,
            &biz_b,
            "beta@example.com",
            CanonicalRole::Admin,
        )
        .await;
        let state =
            AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), &postgres.url);
        let router = app(state);

        let me_a = router
            .clone()
            .oneshot(authed_get("/api/auth/me", &member_a.cookie))
            .await
            .unwrap();
        assert_eq!(me_a.status(), StatusCode::OK);

        // Party created in B is a 404 from A's session (foreign id fails closed).
        let party_id: String = sqlx::query_scalar(
            "INSERT INTO parties (id, display_name, is_customer) VALUES ($1, 'Beta only', TRUE) RETURNING id",
        )
        .bind(format!("party-b-{}", &member_b.identity_id[..8]))
        .fetch_one(&ctx_b.pool)
        .await
        .expect("beta party");
        let foreign = router
            .clone()
            .oneshot(authed_get(
                &format!("/api/parties/{party_id}"),
                &member_a.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(
            foreign.status(),
            StatusCode::NOT_FOUND,
            "cross-business party id must 404"
        );

        // Cross-cookie variant lookup fails closed too.
        let miss = router
            .clone()
            .oneshot(authed_get(
                "/api/variants/shared-variant-A",
                &member_b.cookie,
            ))
            .await
            .unwrap();
        assert!(
            miss.status() == StatusCode::NOT_FOUND || miss.status() == StatusCode::BAD_REQUEST,
            "cross-business guessed id over HTTP must fail closed, got {}",
            miss.status()
        );

        // Parallel access across businesses stays isolated.
        let (ra, rb) = tokio::join!(
            router
                .clone()
                .oneshot(authed_get("/api/products", &member_a.cookie)),
            router
                .clone()
                .oneshot(authed_get("/api/products", &member_b.cookie)),
        );
        assert_eq!(ra.unwrap().status(), StatusCode::OK);
        assert_eq!(rb.unwrap().status(), StatusCode::OK);

        // Media, import preview, reports, readiness resolve on tenant pools.
        for path in [
            "/api/brands",
            "/api/reports/trial-balance",
            "/api/catalog/base-units",
            "/api/readiness",
            "/api/settings",
        ] {
            let resp = router
                .clone()
                .oneshot(authed_get(path, &member_a.cookie))
                .await
                .unwrap();
            assert_eq!(
                resp.status(),
                StatusCode::OK,
                "{path} must serve from tenant pool"
            );
        }
        let preview = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/catalog/imports/preview",
                serde_json::json!({"rows": []}),
                None,
                false,
            ),
        )
        .await;
        assert!(
            preview.status() == StatusCode::UNAUTHORIZED
                || preview.status() == StatusCode::FORBIDDEN
        );

        // Real tenant import: preview → commit → replay, contents local.
        let import_rows = serde_json::json!([
            {
                "row_number": 2, "product_name": "Tenant lamp", "brand": "Acme",
                "category": "", "sku": "TENANT-LAMP-A", "barcode": "0000000000201",
                "variant_name": "Desk", "tracking_mode": "quantity",
                "condition_default": "new", "required_identifier_kind": "",
                "attributes": [{"name": "Material", "value": "Metal"}]
            },
            {
                "row_number": 3, "product_name": "Tenant lamp", "brand": "Acme",
                "category": "", "sku": "TENANT-LAMP-B", "barcode": "0000000000202",
                "variant_name": "Floor", "tracking_mode": "quantity",
                "condition_default": "new", "required_identifier_kind": "",
                "attributes": [{"name": "Material", "value": "Metal"}]
            }
        ]);
        let preview_ok = send(
            router.clone(),
            authed_post(
                Method::POST,
                "/api/catalog/imports/preview",
                serde_json::json!({"rows": import_rows}),
                &member_a,
            ),
        )
        .await;
        assert_eq!(preview_ok.status(), StatusCode::OK);
        let preview_body: serde_json::Value = crate::test_support::json_body(preview_ok).await;
        assert_eq!(preview_body["error_count"], 0);
        assert_eq!(preview_body["product_create_count"], 1);
        // Commit resends the exact previewed rows with the preview token.
        let import_rows_retry = serde_json::json!([
            {
                "row_number": 2, "product_name": "Tenant lamp", "brand": "Acme",
                "category": "", "sku": "TENANT-LAMP-A", "barcode": "0000000000201",
                "variant_name": "Desk", "tracking_mode": "quantity",
                "condition_default": "new", "required_identifier_kind": "",
                "attributes": [{"name": "Material", "value": "Metal"}]
            },
            {
                "row_number": 3, "product_name": "Tenant lamp", "brand": "Acme",
                "category": "", "sku": "TENANT-LAMP-B", "barcode": "0000000000202",
                "variant_name": "Floor", "tracking_mode": "quantity",
                "condition_default": "new", "required_identifier_kind": "",
                "attributes": [{"name": "Material", "value": "Metal"}]
            }
        ]);
        let commit = send(
            router.clone(),
            authed_post(
                Method::POST,
                "/api/catalog/imports/commit",
                serde_json::json!({
                    "idempotency_key": "tenant-import-1",
                    "preview_token": preview_body["preview_token"],
                    "rows": import_rows_retry,
                }),
                &member_a,
            ),
        )
        .await;
        assert_eq!(commit.status(), StatusCode::CREATED);
        let commit_body: serde_json::Value = crate::test_support::json_body(commit).await;
        assert_eq!(commit_body["products_created"], 1);
        assert_eq!(commit_body["variants_created"], 2);
        assert_eq!(commit_body["replayed"], false);
        // Committed contents are visible in A's schema with exact fields.
        let lamp: Option<(String, String)> =
            sqlx::query_as("SELECT sku, name FROM variants WHERE sku = 'TENANT-LAMP-A'")
                .fetch_optional(&ctx_a.pool)
                .await
                .expect("imported variant");
        assert_eq!(
            lamp,
            Some(("TENANT-LAMP-A".to_string(), "Desk".to_string()))
        );
        let lamp_b: i64 =
            sqlx::query_scalar("SELECT count(*) FROM variants WHERE sku = 'TENANT-LAMP-B'")
                .fetch_one(&ctx_b.pool)
                .await
                .expect("beta isolation");
        assert_eq!(lamp_b, 0, "import must not leak into B");
        // Replay with the same key returns the stored result, no duplicates.
        let replay = send(
            router.clone(),
            authed_post(
                Method::POST,
                "/api/catalog/imports/commit",
                serde_json::json!({
                    "idempotency_key": "tenant-import-1",
                    "preview_token": preview_body["preview_token"],
                    "rows": import_rows_retry,
                }),
                &member_a,
            ),
        )
        .await;
        assert_eq!(replay.status(), StatusCode::CREATED);
        assert_eq!(
            crate::test_support::json_body(replay).await["replayed"],
            true
        );
        let dupes: i64 =
            sqlx::query_scalar("SELECT count(*) FROM variants WHERE sku LIKE 'TENANT-LAMP-%'")
                .fetch_one(&ctx_a.pool)
                .await
                .expect("replay count");
        assert_eq!(dupes, 2, "replay must not duplicate");

        // Media bytes + ETags are tenant-local; foreign brand ids 404.
        let pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
        let brand = send(
            router.clone(),
            authed_post(
                Method::POST,
                "/api/brands",
                serde_json::json!({
                    "name": "Tenant Brand",
                    "logo_base64": pixel,
                    "logo_mime": "image/png"
                }),
                &member_a,
            ),
        )
        .await;
        assert_eq!(brand.status(), StatusCode::CREATED);
        let brand_id = crate::test_support::json_body(brand).await["id"]
            .as_str()
            .expect("brand id")
            .to_string();
        let logo = router
            .clone()
            .oneshot(authed_get(
                &format!("/api/brands/{brand_id}/logo"),
                &member_a.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(logo.status(), StatusCode::OK);
        let etag = logo
            .headers()
            .get(axum::http::header::ETAG)
            .expect("etag")
            .to_str()
            .expect("etag str")
            .to_string();
        let logo_bytes = axum::body::to_bytes(logo.into_body(), 1_000_000)
            .await
            .expect("logo bytes");
        use base64::Engine;
        assert_eq!(
            base64::engine::general_purpose::STANDARD.encode(&logo_bytes),
            pixel,
            "logo bytes round-trip exactly"
        );
        let conditional = axum::http::Request::builder()
            .uri(format!("/api/brands/{brand_id}/logo"))
            .header("cookie", &member_a.cookie)
            .header(axum::http::header::IF_NONE_MATCH, &etag)
            .body(axum::body::Body::empty())
            .unwrap();
        let not_modified = router.clone().oneshot(conditional).await.unwrap();
        assert_eq!(not_modified.status(), StatusCode::NOT_MODIFIED);
        let foreign_brand = router
            .clone()
            .oneshot(authed_get(
                &format!("/api/brands/{brand_id}"),
                &member_b.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(foreign_brand.status(), StatusCode::NOT_FOUND);
        let foreign_logo = router
            .clone()
            .oneshot(authed_get(
                &format!("/api/brands/{brand_id}/logo"),
                &member_b.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(foreign_logo.status(), StatusCode::NOT_FOUND);

        // Reports carry seeded chart content; CSV export matches.
        let trial = router
            .clone()
            .oneshot(authed_get("/api/reports/trial-balance", &member_a.cookie))
            .await
            .unwrap();
        assert_eq!(trial.status(), StatusCode::OK);
        let trial_body: serde_json::Value = crate::test_support::json_body(trial).await;
        let codes: Vec<&str> = trial_body
            .get("accounts")
            .and_then(|v| v.as_array())
            .expect("trial accounts")
            .iter()
            .filter_map(|row| row.get("code").and_then(|c| c.as_str()))
            .collect();
        assert!(
            codes.contains(&"1000"),
            "trial balance contains seeded cash account, got {codes:?}"
        );
        let trial_csv = router
            .clone()
            .oneshot(authed_get(
                "/api/reports/trial-balance?format=csv",
                &member_a.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(trial_csv.status(), StatusCode::OK);
        let csv_bytes = axum::body::to_bytes(trial_csv.into_body(), 1_000_000)
            .await
            .expect("csv bytes");
        let csv = String::from_utf8(csv_bytes.to_vec()).expect("csv utf8");
        assert!(
            csv.contains("1000"),
            "trial CSV export contains seeded account"
        );
        // Directory rows back both members with real session ids.
        for member in [&member_a, &member_b] {
            let sessions: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM kawave_control.sessions WHERE session_id = $1",
            )
            .bind(&member.session_id)
            .fetch_one(&pool)
            .await
            .expect("session row");
            assert_eq!(sessions, 1);
            assert_eq!(member.actor_id, member.identity_id);
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn provision_retry_migration_trigger_sweep_pool_budget() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        let biz = uuid::Uuid::new_v4().to_string();

        // First provision + idempotent retry converge to ready.
        for attempt in 1..=2 {
            let out = crate::tenancy::provision_business_with_id(
                &pool,
                &base,
                &biz,
                "Retry Shop",
                &registry,
            )
            .await
            .expect("provision");
            assert_eq!(out, ProvisionOutcome::Ready, "attempt {attempt}");
        }
        // Provisioning uses a temporary pool, never the app cache.
        assert!(registry.cached_businesses().await.is_empty());

        // Ready + ledger rows agree atomically (single-transaction write).
        let biz_row: (String, String) = sqlx::query_as(
            "SELECT status, schema_name FROM kawave_control.businesses WHERE business_id = $1",
        )
        .bind(&biz)
        .fetch_one(&pool)
        .await
        .expect("business row");
        let ledger: (String, i32) = sqlx::query_as(
            "SELECT state, attempts FROM kawave_control.provisions WHERE business_id = $1",
        )
        .bind(&biz)
        .fetch_one(&pool)
        .await
        .expect("ledger row");
        assert_eq!(biz_row.0, "ready");
        assert_eq!(ledger.0, "ready");
        assert!(ledger.1 >= 1);

        // The signup business name seeds the shop name; it is not a user edit.
        let (shop_name, updated_by): (String, Option<String>) =
            sqlx::query_as(sqlx::AssertSqlSafe(format!(
                // schema_name is the validated ^biz_[0-9a-f]{32}$ provisioning output.
                "SELECT shop_name, updated_by_user_id FROM \"{}\".shop_settings WHERE id = 1",
                biz_row.1
            )))
            .fetch_one(&pool)
            .await
            .expect("shop settings row");
        assert_eq!(shop_name, "Retry Shop");
        assert_eq!(updated_by, None);

        let ctx = lease_ctx(&registry, &pool, &base, &biz).await;
        // Control ledger lives in kawave_control; business ledger never
        // contains the control base migration.
        let control_ledger: i64 =
            sqlx::query_scalar("SELECT count(*) FROM kawave_control.control_schema_migrations")
                .fetch_one(&pool)
                .await
                .expect("control ledger");
        assert!(control_ledger >= 1);
        let control_in_tenant: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM _sqlx_migrations
             WHERE version = 1 AND description = 'control plane'",
        )
        .fetch_one(&ctx.pool)
        .await
        .unwrap_or(0);
        let control_ledger_in_tenant: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM information_schema.tables
             WHERE table_schema = current_schema()
               AND table_name = 'control_schema_migrations'",
        )
        .fetch_one(&ctx.pool)
        .await
        .unwrap_or(1);
        assert_eq!(
            (control_in_tenant, control_ledger_in_tenant),
            (0, 0),
            "control migrations must not replay as business migrations"
        );
        let biz_count: i64 = sqlx::query_scalar("SELECT count(*) FROM _sqlx_migrations")
            .fetch_one(&ctx.pool)
            .await
            .expect("business ledger");
        assert!(
            biz_count >= 48,
            "business schema carries full ledger incl. 0047/0048, got {biz_count}"
        );

        // 0039 repair is relation-scoped per schema (conrelid), present locally.
        let conrelid_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (
               SELECT 1 FROM pg_constraint
               WHERE conrelid = 'inventory_transfer_lines'::regclass
                 AND conname = 'inventory_transfer_lines_legacy_remaining_valid'
             )",
        )
        .fetch_one(&ctx.pool)
        .await
        .expect("constraint probe");
        assert!(conrelid_ok);
        // The repaired CHECK actually enforces locally: seed a product,
        // location, transfer and line (all asserts, no silent skips), then
        // violate the budget floor and require a CHECK violation.
        sqlx::query("INSERT INTO products (id, name) VALUES ('chk-product', 'Chk')")
            .execute(&ctx.pool)
            .await
            .expect("product seed");
        sqlx::query(
            "INSERT INTO inventory_locations (id, code, name)
             VALUES ('chk-loc', 'CHK', 'Check location')",
        )
        .execute(&ctx.pool)
        .await
        .expect("location seed");
        sqlx::query(
            "INSERT INTO inventory_transfers (id, source_location_id, dest_location_id)
             VALUES ('chk-transfer', 'loc_transit', 'chk-loc')",
        )
        .execute(&ctx.pool)
        .await
        .expect("transfer seed");
        sqlx::query(
            "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
             VALUES ('chk-variant', 'chk-product', 'CHK-1', 'v', 'quantity', 'new')",
        )
        .execute(&ctx.pool)
        .await
        .expect("variant seed");
        sqlx::query(
            "INSERT INTO inventory_transfer_lines
             (id, transfer_id, variant_id, requested_quantity)
             VALUES ('chk-line', 'chk-transfer', 'chk-variant', 1)",
        )
        .execute(&ctx.pool)
        .await
        .expect("valid line insert succeeds");
        let violated = sqlx::query(
            "UPDATE inventory_transfer_lines SET lot_legacy_remaining = -1 WHERE id = 'chk-line'",
        )
        .execute(&ctx.pool)
        .await
        .expect_err("negative legacy budget must violate CHECK");
        assert_eq!(
            violated
                .as_database_error()
                .and_then(|e| e.code())
                .as_deref(),
            Some("23514")
        );

        // Legacy keeps the singleton-owner index; managed schema drops it.
        let legacy_idx: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'users_one_owner')",
        )
        .fetch_one(&pool)
        .await
        .expect("legacy index probe");
        assert!(legacy_idx, "legacy public keeps users_one_owner");
        let managed_idx: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = 'users_one_owner')",
        )
        .bind(&ctx.schema)
        .fetch_one(&ctx.pool)
        .await
        .expect("managed index probe");
        assert!(!managed_idx, "managed schema drops users_one_owner");

        // Two admins coexist with full-UUID actor ids in the managed schema.
        let id1 = uuid::Uuid::new_v4().to_string();
        let id2 = uuid::Uuid::new_v4().to_string();
        let a1 = crate::tenancy::project_actor(&ctx.pool, &id1, CanonicalRole::Admin)
            .await
            .expect("actor1");
        let a2 = crate::tenancy::project_actor(&ctx.pool, &id2, CanonicalRole::Admin)
            .await
            .expect("actor2");
        assert_eq!(a1, id1);
        assert_eq!(a2, id2);
        let owners: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE role = 'owner'")
            .fetch_one(&ctx.pool)
            .await
            .expect("admin projection count");
        assert!(owners >= 2);

        // Sweep through the leased tenant pool (reservation expiry is per-business).
        let swept = crate::reservations::sweep_expired(&ctx.pool, &a1)
            .await
            .expect("sweep");
        let _ = swept;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn leases_pin_pools_singleflight_and_quota() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        let ids: Vec<String> = (0..TENANT_CACHE_MAX + 1)
            .map(|_| uuid::Uuid::new_v4().to_string())
            .collect();
        for (index, id) in ids.iter().enumerate() {
            crate::tenancy::provision_business_with_id(
                &pool,
                &base,
                id,
                &format!("Lease Shop {index}"),
                &registry,
            )
            .await
            .expect("provision");
        }

        // Every slot is leased: the cache is full of busy shops.
        let extra = &ids[TENANT_CACHE_MAX];
        let l0 = registry.acquire(&pool, &base, &ids[0]).await.expect("l0");
        let l1 = registry.acquire(&pool, &base, &ids[1]).await.expect("l1");
        let mut others = Vec::new();
        for id in &ids[2..TENANT_CACHE_MAX] {
            others.push(registry.acquire(&pool, &base, id).await.expect("lease"));
        }
        let l1_pool = l1.pool().clone();
        let l0_pool = l0.pool().clone();

        // One more business while all slots are leased: 503, never eviction.
        let saturated = registry
            .acquire(&pool, &base, extra)
            .await
            .expect_err("fully leased cache must saturate");
        assert_eq!(saturated.code, "pool_saturated");

        // Release one lease; the next acquire evicts exactly that idle slot.
        drop(l1);
        let admitted = registry
            .acquire(&pool, &base, extra)
            .await
            .expect("admitted");
        assert!(l1_pool.is_closed(), "evicted idle pool is closed");
        assert!(
            !l0_pool.is_closed(),
            "held lease pool is never closed by eviction"
        );
        let cached = registry.cached_businesses().await;
        assert!(!cached.contains(&ids[1]));
        assert!(cached.contains(extra));

        // Concurrent same-business acquires singleflight to one cached pool.
        let mut handles = Vec::new();
        for _ in 0..8 {
            let (reg, db, url, id) = (
                registry.clone(),
                pool.clone(),
                postgres.url.clone(),
                ids[0].clone(),
            );
            handles.push(tokio::spawn(async move {
                let base: sqlx::postgres::PgConnectOptions =
                    url.parse().expect("task base options");
                reg.acquire(&db, &base, &id).await.expect("task lease")
            }));
        }
        let mut leases = Vec::new();
        for handle in handles {
            leases.push(handle.await.expect("task join"));
        }
        assert_eq!(leases.len(), 8);
        drop(leases);
        drop(l0);
        drop(others);
        drop(admitted);
        assert_eq!(registry.cached_businesses().await.len(), TENANT_CACHE_MAX);

        // Unknown business never selects a pool (401, not a fallback).
        let unknown = uuid::Uuid::new_v4().to_string();
        let rejected = registry
            .acquire(&pool, &base, &unknown)
            .await
            .expect_err("unknown business must fail closed");
        assert_eq!(rejected.code, "unauthenticated");
    }

    /// BE-10: a busy password checker answers `503 pool_saturated` and gives
    /// the reserved try back on the real `login_throttle` table, so a busy
    /// server never locks a person out. A judged wrong try still counts, and
    /// a key already blocked stays blocked. (Holding every KDF permit end to
    /// end is covered by `credentials::tests`, which owns the semaphore.)
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn busy_password_checker_answers_503_and_gives_the_try_back() {
        use crate::auth::rate_limit::{give_back_if_busy, reentry_key, reserve_login_attempt};
        use crate::config::LOGIN_MAX_FAILURES;
        use crate::error::AppError;

        async fn throttle_row(pool: &sqlx::PgPool, key: &str) -> (i32, bool) {
            sqlx::query_as(
                "SELECT failure_count, blocked_until IS NOT NULL
                 FROM login_throttle WHERE throttle_key = $1",
            )
            .bind(key)
            .fetch_one(pool)
            .await
            .expect("throttle row")
        }

        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let key = reentry_key(&format!("user:{}", uuid::Uuid::new_v4()));

        // Wrong tries up to one short of the block.
        for _ in 0..LOGIN_MAX_FAILURES - 2 {
            reserve_login_attempt(&pool, &key)
                .await
                .expect("allowed try");
        }
        assert_eq!(
            throttle_row(&pool, &key).await,
            (LOGIN_MAX_FAILURES - 2, false)
        );

        // Busy checker, many times over: each answer is 503 and the
        // reserved try comes back, so the count never moves.
        for _ in 0..LOGIN_MAX_FAILURES * 2 {
            reserve_login_attempt(&pool, &key)
                .await
                .expect("busy retries never reach the block");
            let busy = give_back_if_busy(&pool, &[&key], AppError::saturated()).await;
            assert_eq!(busy.code, "pool_saturated");
            assert_eq!(busy.status, StatusCode::SERVICE_UNAVAILABLE);
            assert_eq!(
                throttle_row(&pool, &key).await,
                (LOGIN_MAX_FAILURES - 2, false)
            );
        }

        // A judged answer is not given back.
        reserve_login_attempt(&pool, &key)
            .await
            .expect("last allowed try");
        let judged = give_back_if_busy(&pool, &[&key], AppError::unauthenticated()).await;
        assert_eq!(judged.code, "unauthenticated");
        assert_eq!(
            throttle_row(&pool, &key).await,
            (LOGIN_MAX_FAILURES - 1, false)
        );

        // The next try reaches the limit and blocks the key; a busy answer
        // afterwards does not unblock it.
        let refused = reserve_login_attempt(&pool, &key)
            .await
            .expect_err("limit reached");
        assert_eq!(refused.code, "rate_limited");
        let (_, blocked) = throttle_row(&pool, &key).await;
        assert!(blocked);
        let busy = give_back_if_busy(&pool, &[&key], AppError::saturated()).await;
        assert_eq!(busy.code, "pool_saturated");
        let (_, still_blocked) = throttle_row(&pool, &key).await;
        assert!(still_blocked, "a busy answer never lifts a block");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn member_contexts_isolated_and_tx_helpers_atomic() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        let biz = uuid::Uuid::new_v4().to_string();
        crate::tenancy::provision_business_with_id(&pool, &base, &biz, "Member Shop", &registry)
            .await
            .expect("provision");
        let ctx = lease_ctx(&registry, &pool, &base, &biz).await;

        // All three sides in ONE Postgres transaction on a single
        // connection: the tenant-pool connection runs the projection
        // unqualified plus identity/membership/directory qualified (same
        // role, same database), so lanes C/D can commit or roll back the
        // whole composition atomically.
        let id_a = uuid::Uuid::new_v4().to_string();
        let session_a = uuid::Uuid::new_v4().to_string();
        let raw_a = crate::auth::session::random_token();
        let mut one = ctx.pool.begin().await.expect("one tx");
        let actor_a = crate::tenancy::project_actor_tx(&mut one, &id_a, CanonicalRole::Admin)
            .await
            .expect("project one tx");
        assert_eq!(actor_a, id_a);
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, 'atx@example.com', 'A Tx', 'argon2:fixture', now(), now(), 1, TRUE)",
        )
        .bind(&id_a)
        .execute(&mut *one)
        .await
        .expect("identity one tx");
        sqlx::query(
            "INSERT INTO kawave_control.memberships
             (business_id, identity_id, canonical_role, status, membership_version, actor_user_id)
             VALUES ($1, $2, 'admin', 'active', 1, $3)",
        )
        .bind(&biz)
        .bind(&id_a)
        .bind(&actor_a)
        .execute(&mut *one)
        .await
        .expect("membership one tx");
        crate::tenancy::register_managed_session_tx(
            &mut one,
            &session_a,
            &crate::auth::session::hash_token(&raw_a),
            "csrf-a",
            &id_a,
            &biz,
            &actor_a,
            1,
            1,
            std::time::Duration::from_secs(3600),
        )
        .await
        .expect("session one tx");
        one.commit().await.expect("commit one tx");

        // Rollback path: projection, identity, membership and directory rows
        // vanish together from the same single transaction.
        let id_r = uuid::Uuid::new_v4().to_string();
        let session_r = uuid::Uuid::new_v4().to_string();
        let raw_r = crate::auth::session::random_token();
        let mut rollback_tx = ctx.pool.begin().await.expect("rollback tx");
        crate::tenancy::project_actor_tx(&mut rollback_tx, &id_r, CanonicalRole::Admin)
            .await
            .expect("rollback projection");
        sqlx::query(
            "INSERT INTO kawave_control.identities
             (identity_id, email_normalized, display_name, password_hash,
              email_verified_at, password_set_at, credential_version, is_active)
             VALUES ($1, 'rollback@example.com', 'R', 'argon2:fixture', now(), now(), 1, TRUE)",
        )
        .bind(&id_r)
        .execute(&mut *rollback_tx)
        .await
        .expect("rollback identity");
        sqlx::query(
            "INSERT INTO kawave_control.memberships
             (business_id, identity_id, canonical_role, status, membership_version, actor_user_id)
             VALUES ($1, $2, 'admin', 'active', 1, $3)",
        )
        .bind(&biz)
        .bind(&id_r)
        .bind(&id_r)
        .execute(&mut *rollback_tx)
        .await
        .expect("rollback membership");
        crate::tenancy::register_managed_session_tx(
            &mut rollback_tx,
            &session_r,
            &crate::auth::session::hash_token(&raw_r),
            "csrf-r",
            &id_r,
            &biz,
            &id_r,
            1,
            1,
            std::time::Duration::from_secs(3600),
        )
        .await
        .expect("rollback session");
        rollback_tx.rollback().await.expect("rollback");
        let no_actor: Option<String> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1")
            .bind(&id_r)
            .fetch_optional(&ctx.pool)
            .await
            .expect("rollback projection probe");
        let no_identity: Option<String> = sqlx::query_scalar(
            "SELECT identity_id FROM kawave_control.identities WHERE identity_id = $1",
        )
        .bind(&id_r)
        .fetch_optional(&pool)
        .await
        .expect("rollback identity probe");
        let no_member: Option<String> = sqlx::query_scalar(
            "SELECT identity_id FROM kawave_control.memberships WHERE identity_id = $1",
        )
        .bind(&id_r)
        .fetch_optional(&pool)
        .await
        .expect("rollback membership probe");
        let no_session: Option<String> = sqlx::query_scalar(
            "SELECT session_id FROM kawave_control.sessions WHERE session_id = $1",
        )
        .bind(&session_r)
        .fetch_optional(&pool)
        .await
        .expect("rollback session probe");
        assert!(no_actor.is_none(), "rolled-back projection must vanish");
        assert!(no_identity.is_none(), "rolled-back identity must vanish");
        assert!(no_member.is_none(), "rolled-back membership must vanish");
        assert!(no_session.is_none(), "rolled-back session must vanish");

        // Second member via pool helpers; contexts stay per-member.
        let member_b = make_member(
            &pool,
            &ctx.pool,
            &biz,
            "memberb@example.com",
            CanonicalRole::Accountant,
        )
        .await;
        assert_ne!(id_a, member_b.identity_id);
        assert_ne!(actor_a, member_b.actor_id);

        let (meta_a, _) = crate::tenancy::load_managed_session(
            &pool,
            ctx.lease(),
            &crate::auth::session::hash_token(&raw_a),
            None,
        )
        .await
        .expect("load A");
        assert_eq!(meta_a.session_id, session_a, "real directory session id");
        assert_eq!(meta_a.identity_id, id_a);
        assert_eq!(meta_a.business_id, biz);

        // Revoking A leaves B usable.
        crate::tenancy::revoke_managed_sessions_for_member(&pool, &biz, &id_a)
            .await
            .expect("revoke A");
        let stale = crate::tenancy::load_managed_session(
            &pool,
            ctx.lease(),
            &crate::auth::session::hash_token(&raw_a),
            None,
        )
        .await
        .expect_err("revoked session must fail");
        assert_eq!(stale.code, "unauthenticated");
        let cookie_b = member_b.cookie.clone();
        let state =
            AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), &postgres.url);
        let router = app(state);
        let me_b = router
            .clone()
            .oneshot(authed_get("/api/auth/me", &cookie_b))
            .await
            .unwrap();
        assert_eq!(me_b.status(), StatusCode::OK);

        // A token minted with the managed prefix skips the legacy table and
        // resolves through the directory; an unknown prefixed token is 401
        // with no legacy fallback. The unprefixed cookie above still works.
        let prefixed = crate::auth::session::managed_session_token();
        let prefixed_csrf = crate::auth::session::random_token();
        crate::tenancy::register_managed_session(
            &pool,
            &uuid::Uuid::new_v4().to_string(),
            &crate::auth::session::hash_token(&prefixed),
            &prefixed_csrf,
            &member_b.identity_id,
            &biz,
            &member_b.actor_id,
            1,
            1,
            std::time::Duration::from_secs(3600),
        )
        .await
        .expect("register prefixed session");
        let me_prefixed = router
            .clone()
            .oneshot(authed_get(
                "/api/auth/me",
                &format!("khanect_session={prefixed}; khanect_csrf={prefixed_csrf}"),
            ))
            .await
            .unwrap();
        assert_eq!(me_prefixed.status(), StatusCode::OK);
        let unknown = crate::auth::session::managed_session_token();
        let me_unknown = router
            .clone()
            .oneshot(authed_get(
                "/api/auth/me",
                &format!("khanect_session={unknown}; khanect_csrf={prefixed_csrf}"),
            ))
            .await
            .unwrap();
        assert_eq!(me_unknown.status(), StatusCode::UNAUTHORIZED);

        // Non-UUID identities cannot become actors (collision avoidance).
        assert!(
            crate::tenancy::project_actor(&ctx.pool, "actor-0123456789ab", CanonicalRole::Admin)
                .await
                .is_err()
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn session_binding_rejects_substituted_actor_and_pool() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let (biz_a, biz_b, registry) = provision_two(&pool, &base).await;
        let ctx_a = lease_ctx(&registry, &pool, &base, &biz_a).await;
        let ctx_b = lease_ctx(&registry, &pool, &base, &biz_b).await;

        // Same identity is admin in BOTH businesses with identical roles.
        let identity = uuid::Uuid::new_v4().to_string();
        for (ctx, biz) in [(&ctx_a, &biz_a), (&ctx_b, &biz_b)] {
            sqlx::query(
                "INSERT INTO kawave_control.identities
                 (identity_id, email_normalized, display_name, password_hash,
                  email_verified_at, password_set_at, credential_version, is_active)
                 VALUES ($1, 'same@example.com', 'Same', 'argon2:fixture', now(), now(), 1, TRUE)
                 ON CONFLICT (identity_id) DO NOTHING",
            )
            .bind(&identity)
            .execute(&pool)
            .await
            .expect("identity");
            let actor = crate::tenancy::project_actor(&ctx.pool, &identity, CanonicalRole::Admin)
                .await
                .expect("projection");
            assert_eq!(actor, identity);
            sqlx::query(
                "INSERT INTO kawave_control.memberships
                 (business_id, identity_id, canonical_role, status, membership_version, actor_user_id)
                 VALUES ($1, $2, 'admin', 'active', 1, $3)",
            )
            .bind(biz)
            .bind(&identity)
            .bind(&actor)
            .execute(&pool)
            .await
            .expect("membership");
        }
        // Session bound to A only.
        let session_a = uuid::Uuid::new_v4().to_string();
        let raw_a = crate::auth::session::random_token();
        crate::tenancy::register_managed_session(
            &pool,
            &session_a,
            &crate::auth::session::hash_token(&raw_a),
            "csrf-x",
            &identity,
            &biz_a,
            &identity,
            1,
            1,
            std::time::Duration::from_secs(3600),
        )
        .await
        .expect("session A");
        let token_a = crate::auth::session::hash_token(&raw_a);

        // Control: A token with A's lease validates.
        let (meta, _) = crate::tenancy::load_managed_session(&pool, ctx_a.lease(), &token_a, None)
            .await
            .expect("control lookup");
        assert_eq!(meta.business_id, biz_a);

        // A token with B's lease fails despite same identity and same roles.
        let crossed = crate::tenancy::load_managed_session(&pool, ctx_b.lease(), &token_a, None)
            .await
            .expect_err("cross-business lease must fail");
        assert_eq!(crossed.code, "unauthenticated");

        // Substituted same-role actor on the session fails.
        let intruder = uuid::Uuid::new_v4().to_string();
        let _intruder_actor =
            crate::tenancy::project_actor(&ctx_a.pool, &intruder, CanonicalRole::Admin)
                .await
                .expect("intruder projection");
        sqlx::query("UPDATE kawave_control.sessions SET actor_user_id = $1 WHERE session_id = $2")
            .bind(&intruder)
            .bind(&session_a)
            .execute(&pool)
            .await
            .expect("tamper session actor");
        let swapped = crate::tenancy::load_managed_session(&pool, ctx_a.lease(), &token_a, None)
            .await
            .expect_err("substituted actor must fail");
        assert_eq!(swapped.code, "unauthenticated");

        // Tampered membership actor fails too (directory vs membership).
        sqlx::query("UPDATE kawave_control.sessions SET actor_user_id = $1 WHERE session_id = $2")
            .bind(&identity)
            .bind(&session_a)
            .execute(&pool)
            .await
            .expect("restore session actor");
        sqlx::query(
            "UPDATE kawave_control.memberships SET actor_user_id = $1
             WHERE business_id = $2 AND identity_id = $3",
        )
        .bind(&intruder)
        .bind(&biz_a)
        .bind(&identity)
        .execute(&pool)
        .await
        .expect("tamper membership actor");
        let tampered = crate::tenancy::load_managed_session(&pool, ctx_a.lease(), &token_a, None)
            .await
            .expect_err("tampered membership actor must fail");
        assert_eq!(tampered.code, "unauthenticated");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn provision_lease_two_registries_serialize_takeover_and_fence() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");

        // Two independent registries (process-like isolation) race one UUID.
        let reg_a = crate::tenancy::TenantRegistry::new();
        let reg_b = crate::tenancy::TenantRegistry::new();
        let biz = uuid::Uuid::new_v4().to_string();
        let (pool_c, base_c, biz_c) = (pool.clone(), postgres.url.clone(), biz.clone());
        let ra = tokio::spawn(async move {
            let base: sqlx::postgres::PgConnectOptions = base_c.parse().expect("task base");
            crate::tenancy::provision_business_with_id(&pool_c, &base, &biz_c, "Race Shop", &reg_a)
                .await
        });
        let out_b =
            crate::tenancy::provision_business_with_id(&pool, &base, &biz, "Race Shop", &reg_b)
                .await
                .expect("concurrent provision");
        let out_a = ra.await.expect("task join").expect("concurrent provision");
        assert_eq!(out_a, ProvisionOutcome::Ready);
        assert_eq!(out_b, ProvisionOutcome::Ready);
        let state: String = sqlx::query_scalar(
            "SELECT state FROM kawave_control.provisions WHERE business_id = $1",
        )
        .bind(&biz)
        .fetch_one(&pool)
        .await
        .expect("ledger state");
        assert_eq!(state, "ready");
        let attempts: i32 = sqlx::query_scalar(
            "SELECT attempts FROM kawave_control.provisions WHERE business_id = $1",
        )
        .bind(&biz)
        .fetch_one(&pool)
        .await
        .expect("ledger attempts");
        assert!(attempts >= 1, "durable attempts recorded");

        // Crash recovery: a stale foreign lease is claimable (takeover).
        let biz_crash = uuid::Uuid::new_v4().to_string();
        let schema_crash = crate::tenancy::schema_for_business_id(&biz_crash).expect("schema");
        sqlx::query(
            "INSERT INTO kawave_control.businesses (business_id, schema_name, display_name, status)
             VALUES ($1, $2, 'Crash Shop', 'provisioning')",
        )
        .bind(&biz_crash)
        .bind(&schema_crash)
        .execute(&pool)
        .await
        .expect("crash business row");
        sqlx::query(
            "INSERT INTO kawave_control.provisions
             (business_id, state, attempts, lease_owner, lease_until)
             VALUES ($1, 'provisioning', 3, 'crashed-owner', now() - interval '10 seconds')",
        )
        .bind(&biz_crash)
        .execute(&pool)
        .await
        .expect("stale lease row");
        let taken = crate::tenancy::claim_provision_lease(&pool, &biz_crash, "takeover")
            .await
            .expect("takeover claim");
        assert_eq!(taken.owner, "takeover");
        crate::tenancy::complete_provision(&pool, &taken, false, "takeover-probe")
            .await
            .expect("takeover complete");
        let recovered: (String, String) = sqlx::query_as(
            "SELECT b.status, p.state FROM kawave_control.businesses b
             JOIN kawave_control.provisions p ON p.business_id = b.business_id
             WHERE b.business_id = $1",
        )
        .bind(&biz_crash)
        .fetch_one(&pool)
        .await
        .expect("recovered rows");
        assert_eq!(recovered, ("failed".to_string(), "failed".to_string()));

        // Stale completion fenced: wrong owner cannot overwrite live state.
        let biz_fence = uuid::Uuid::new_v4().to_string();
        let schema_fence = crate::tenancy::schema_for_business_id(&biz_fence).expect("schema");
        sqlx::query(
            "INSERT INTO kawave_control.businesses (business_id, schema_name, display_name, status)
             VALUES ($1, $2, 'Fence Shop', 'provisioning')",
        )
        .bind(&biz_fence)
        .bind(&schema_fence)
        .execute(&pool)
        .await
        .expect("fence business row");
        sqlx::query(
            "INSERT INTO kawave_control.provisions (business_id, state, attempts)
             VALUES ($1, 'provisioning', 0)",
        )
        .bind(&biz_fence)
        .execute(&pool)
        .await
        .expect("fence ledger row");
        let live = crate::tenancy::claim_provision_lease(&pool, &biz_fence, "live-owner")
            .await
            .expect("live claim");
        let stale = crate::tenancy::ProvisionLease {
            business_id: biz_fence.clone(),
            owner: "intruder".to_string(),
            attempts: live.attempts,
        };
        let rejected = crate::tenancy::complete_provision(&pool, &stale, true, "")
            .await
            .expect_err("stale completion must be rejected");
        assert_eq!(rejected.code, "conflict");
        let kept: String = sqlx::query_scalar(
            "SELECT state FROM kawave_control.provisions WHERE business_id = $1",
        )
        .bind(&biz_fence)
        .fetch_one(&pool)
        .await
        .expect("kept state");
        assert_eq!(kept, "provisioning", "intruder wrote nothing");
        crate::tenancy::complete_provision(&pool, &live, false, "fence-probe")
            .await
            .expect("live complete");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn legacy_pool_pinned_to_public_despite_conflicting_url_options() {
        use crate::db::{LEGACY_PUBLIC_SCHEMA, connect_database};
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        assert_eq!(LEGACY_PUBLIC_SCHEMA, "public");

        // Hostile URL startup option points at the control schema. The
        // legacy constructor appends its own pin last, which wins.
        let hostile = format!("{}&options=-c%20search_path%3Dkawave_control", postgres.url);
        let crate::db::DatabaseState::Configured(legacy) = connect_database(Some(&hostile)) else {
            panic!("hostile URL must still parse to a configured pool");
        };
        let schema: String = sqlx::query_scalar("SELECT current_schema()")
            .fetch_one(&legacy)
            .await
            .expect("current schema");
        assert_eq!(schema, "public");
        // Legacy realm tables resolve; unqualified control tables do not
        // (no public/control fallback in either direction).
        let users: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
            .fetch_one(&legacy)
            .await
            .expect("legacy users resolve");
        assert!(users >= 0);
        let control_leak = sqlx::query("SELECT count(*) FROM businesses")
            .fetch_one(&legacy)
            .await;
        assert!(
            control_leak.is_err(),
            "unqualified control tables must not resolve on the legacy pool"
        );
        legacy.close().await;

        // Hostile role-level default search_path is overridden the same way.
        sqlx::query("ALTER ROLE khanect SET search_path = kawave_control")
            .execute(&pool)
            .await
            .expect("role default attack");
        let crate::db::DatabaseState::Configured(legacy2) = connect_database(Some(&postgres.url))
        else {
            panic!("clean URL must configure");
        };
        let schema2: String = sqlx::query_scalar("SELECT current_schema()")
            .fetch_one(&legacy2)
            .await
            .expect("current schema under hostile role default");
        assert_eq!(schema2, "public");
        legacy2.close().await;
        sqlx::query("ALTER ROLE khanect RESET search_path")
            .execute(&pool)
            .await
            .expect("role default reset");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn provision_ttl_expiry_never_overlaps_and_recovery_idempotent() {
        use std::time::Duration;
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        let biz = uuid::Uuid::new_v4().to_string();
        let schema = crate::tenancy::schema_for_business_id(&biz).expect("schema");

        // Worker A takes the physical lock and a durable lease, then stalls
        // holding the lock (simulated long schema work).
        sqlx::query(
            "INSERT INTO kawave_control.businesses (business_id, schema_name, display_name, status)
             VALUES ($1, $2, 'TTL Shop', 'provisioning')",
        )
        .bind(&biz)
        .bind(&schema)
        .execute(&pool)
        .await
        .expect("setup business");
        sqlx::query(
            "INSERT INTO kawave_control.provisions (business_id, state, attempts)
             VALUES ($1, 'provisioning', 0)",
        )
        .bind(&biz)
        .execute(&pool)
        .await
        .expect("setup ledger");
        let mut conn_a = crate::tenancy::provision_connect(&base, &schema)
            .await
            .expect("worker conn");
        crate::tenancy::acquire_provision_lock(&mut conn_a, &biz, Duration::from_secs(30))
            .await
            .expect("worker A lock");
        let lease_a = crate::tenancy::claim_provision_lease(&pool, &biz, "worker-a")
            .await
            .expect("worker A claim");
        // The metadata TTL lapses while A still owns the physical work.
        sqlx::query(
            "UPDATE kawave_control.provisions SET lease_until = now() - interval '1 second'
             WHERE business_id = $1",
        )
        .bind(&biz)
        .execute(&pool)
        .await
        .expect("expire lease");

        // Worker B (independent registry) must saturate on the physical
        // lock — never entering overlapping work despite the expired lease.
        let reg_b = crate::tenancy::TenantRegistry::new();
        let blocked = crate::tenancy::provision_business_with_options(
            &pool,
            &base,
            &biz,
            "TTL Shop",
            &reg_b,
            crate::tenancy::ProvisionOptions {
                lock_timeout: Duration::from_secs(3),
            },
        )
        .await
        .expect_err("live physical work must block takeover");
        assert_eq!(blocked.code, "pool_saturated");
        let schema_exists: bool = sqlx::query_scalar("SELECT to_regclass($1) IS NOT NULL")
            .bind(format!("\"{schema}\""))
            .fetch_one(&pool)
            .await
            .expect("schema probe");
        assert!(!schema_exists, "blocked worker created no schema");
        let status: String = sqlx::query_scalar(
            "SELECT status FROM kawave_control.businesses WHERE business_id = $1",
        )
        .bind(&biz)
        .fetch_one(&pool)
        .await
        .expect("status probe");
        assert_eq!(status, "provisioning");

        // A's expired completion is rejected even though nothing took over.
        let stale_done = crate::tenancy::complete_provision(&pool, &lease_a, true, "")
            .await
            .expect_err("expired owner cannot mark ready");
        assert_eq!(stale_done.code, "conflict");
        drop(conn_a);

        // Recovery: a fresh provision takes over and converges idempotently.
        let recovered =
            crate::tenancy::provision_business_with_id(&pool, &base, &biz, "TTL Shop", &registry)
                .await
                .expect("recovery provision");
        assert_eq!(recovered, ProvisionOutcome::Ready);
        let again =
            crate::tenancy::provision_business_with_id(&pool, &base, &biz, "TTL Shop", &registry)
                .await
                .expect("idempotent retry");
        assert_eq!(again, ProvisionOutcome::Ready);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn provision_lock_releases_on_cancellation() {
        use std::time::Duration;
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let biz = uuid::Uuid::new_v4().to_string();
        let schema = crate::tenancy::schema_for_business_id(&biz).expect("schema");
        // Holder task takes the physical lock on its own dedicated
        // connection, then sleeps holding it.
        let (base_h, biz_h, schema_h) = (base.clone(), biz.clone(), schema.clone());
        let holder = tokio::spawn(async move {
            let mut conn = crate::tenancy::provision_connect(&base_h, &schema_h)
                .await
                .expect("holder conn");
            crate::tenancy::acquire_provision_lock(&mut conn, &biz_h, Duration::from_secs(60))
                .await
                .expect("holder lock");
            tokio::time::sleep(Duration::from_secs(60)).await;
        });
        // Wait until the lock is actually held (bounded poll).
        let mut held = false;
        for _ in 0..100 {
            let mut probe = crate::tenancy::provision_connect(&base, &schema)
                .await
                .expect("probe conn");
            let free: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(hashtext($1))")
                .bind(format!("provision:{biz}"))
                .fetch_one(&mut probe)
                .await
                .expect("probe");
            probe.close().await.ok();
            if !free {
                held = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(held, "holder must own the physical lock");
        // Cancelling the holder drops its dedicated connection; the server
        // releases the session lock with the TCP close, so no pooled state
        // is poisoned and the next acquirer proceeds.
        holder.abort();
        let _ = holder.await;
        let mut conn = crate::tenancy::provision_connect(&base, &schema)
            .await
            .expect("takeover conn");
        crate::tenancy::acquire_provision_lock(&mut conn, &biz, Duration::from_secs(10))
            .await
            .expect("lock must be free after cancelled holder");
        crate::tenancy::release_provision_lock(&mut conn, &biz)
            .await
            .expect("unlock");
        conn.close().await.ok();
        let _ = pool;
    }

    /// Names the connections the footprint test measures with, so it never
    /// counts its own.
    const METER: &str = "kawave-meter";

    // Client connections only: autovacuum and parallel workers also carry
    // this datname and would otherwise be counted against the budget.
    async fn backend_count(pool: &sqlx::PgPool) -> i64 {
        sqlx::query_scalar(
            "SELECT count(*) FROM pg_stat_activity
             WHERE datname = current_database() AND application_name <> $1
               AND backend_type = 'client backend'",
        )
        .bind(METER)
        .fetch_one(pool)
        .await
        .expect("backend count")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn measured_connection_footprint_within_budget() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let migrated = postgres.migrated_pool().await;
        // SQLx hands a finished query's connection back in a spawned task, so
        // even one query at a time can make this pool open another connection.
        // Its name keeps that out of the count.
        let pool = sqlx::postgres::PgPoolOptions::new().connect_lazy_with(
            (*migrated.connect_options())
                .clone()
                .application_name(METER),
        );
        migrated.close().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        // Enough businesses to fill the tenant cache completely.
        let ids: Vec<String> = (0..TENANT_CACHE_MAX)
            .map(|_| uuid::Uuid::new_v4().to_string())
            .collect();
        for (index, id) in ids.iter().enumerate() {
            crate::tenancy::provision_business_with_id(
                &pool,
                &base,
                id,
                &format!("Meter Shop {index}"),
                &registry,
            )
            .await
            .expect("provision");
        }
        // Provisioning leaves no app-cache residue (dedicated conn closed).
        assert!(registry.cached_businesses().await.is_empty());

        // PostgreSQL drops a closed connection's backend a moment later.
        for _ in 0..50 {
            if backend_count(&pool).await == 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        let before = backend_count(&pool).await;
        assert_eq!(
            before, 0,
            "only the meter may be connected before the count"
        );
        let control = crate::tenancy::connect_control_pool(&postgres.url).expect("control");
        let legacy =
            crate::db::connect_pool_with_max(&postgres.url, crate::tenancy::LEGACY_POOL_MAX)
                .expect("legacy");
        // Hold every lease and every connection: all the cached shops busy at once.
        let mut leases = Vec::new();
        for id in &ids {
            leases.push(registry.acquire(&pool, &base, id).await.expect("lease"));
        }
        // One dedicated provision connection (budgeted, never detached).
        let meter_schema = crate::tenancy::schema_for_business_id(&ids[0]).expect("schema");
        let mut provision_conn = crate::tenancy::provision_connect(&base, &meter_schema)
            .await
            .expect("provision conn");
        let provision_ping: i64 = sqlx::query_scalar("SELECT 1::bigint")
            .fetch_one(&mut provision_conn)
            .await
            .expect("provision conn live");
        assert_eq!(provision_ping, 1);
        // Hold the worst case; only the sweep's one-off connection is missing.
        let mut held = Vec::new();
        for _ in 0..crate::tenancy::CONTROL_POOL_MAX {
            held.push(control.acquire().await.expect("control conn"));
        }
        for _ in 0..crate::tenancy::LEGACY_POOL_MAX {
            held.push(legacy.acquire().await.expect("legacy conn"));
        }
        for lease in &leases {
            for _ in 0..crate::tenancy::TENANT_POOL_MAX {
                held.push(lease.pool().acquire().await.expect("tenant conn"));
            }
        }
        let during = backend_count(&pool).await;
        let opened = during - before;
        assert_eq!(
            opened,
            i64::from(crate::tenancy::WORST_CASE_CONNECTIONS - crate::tenancy::SWEEP_CONNECTIONS),
            "measured live backends must equal held checkouts"
        );
        assert!(opened <= crate::tenancy::TOTAL_CONNECTION_BUDGET as i64);
        // Closing allocation is counted too: release one lease but keep its
        // checkouts (the first after control and legacy belong to ids[0], the
        // oldest entry and therefore the eviction victim), then admit one more.
        // Eviction removes the entry while its close blocks on our held
        // checkouts.
        let first = (crate::tenancy::CONTROL_POOL_MAX + crate::tenancy::LEGACY_POOL_MAX) as usize;
        let held_victim: Vec<_> = held
            .drain(first..first + crate::tenancy::TENANT_POOL_MAX as usize)
            .collect();
        drop(leases.remove(0));
        let extra = uuid::Uuid::new_v4().to_string();
        crate::tenancy::provision_business_with_id(&pool, &base, &extra, "Meter Extra", &registry)
            .await
            .expect("provision extra");
        let blocked = registry
            .acquire(&pool, &base, &extra)
            .await
            .expect_err("close-blocked admission must saturate");
        assert_eq!(blocked.code, "pool_saturated");
        assert_eq!(registry.closing_slots(), 1, "blocked close stays counted");
        // Live + closing never exceeds cache capacity even mid-eviction.
        assert!(
            registry.cached_businesses().await.len() + registry.closing_slots() <= TENANT_CACHE_MAX
        );
        drop(held_victim);
        for _ in 0..100 {
            if registry.closing_slots() == 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        assert_eq!(registry.closing_slots(), 0);
        let admitted = registry
            .acquire(&pool, &base, &extra)
            .await
            .expect("admitted");
        assert_eq!(admitted.business_id(), extra);
        drop(admitted);
        drop(held);
        drop(leases);
        control.close().await;
        legacy.close().await;
        provision_conn.close().await.ok();
        // Closed pools release backends; only cached tenant idle
        // connections (bounded by cache capacity x pool max) may remain.
        for _ in 0..50 {
            if backend_count(&pool).await - before
                <= (TENANT_CACHE_MAX as i64 * crate::tenancy::TENANT_POOL_MAX as i64)
            {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        assert!(
            backend_count(&pool).await - before
                <= (TENANT_CACHE_MAX as i64 * crate::tenancy::TENANT_POOL_MAX as i64)
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn cancelled_acquire_leaves_no_phantom_and_close_settles() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        let ids: Vec<String> = (0..TENANT_CACHE_MAX + 1)
            .map(|_| uuid::Uuid::new_v4().to_string())
            .collect();
        for (index, id) in ids.iter().enumerate() {
            crate::tenancy::provision_business_with_id(
                &pool,
                &base,
                id,
                &format!("Cancel Shop {index}"),
                &registry,
            )
            .await
            .expect("provision");
        }
        // Occupy the victim entry, hold a live checkout, then release the
        // lease: entry unleased but its connection still checked out, so the
        // next eviction close must wait for it.
        let victim_lease = registry
            .acquire(&pool, &base, &ids[0])
            .await
            .expect("victim");
        let live_conn = victim_lease.pool().acquire().await.expect("checkout");
        drop(victim_lease);
        // Fill the rest of the cache, all unleased.
        for id in &ids[1..TENANT_CACHE_MAX] {
            drop(registry.acquire(&pool, &base, id).await.expect("filler"));
        }
        // The cache is full; one more admission must evict the oldest
        // unleased entry (ids[0]) and pause inside its close.
        let (reg, db, url, target) = (
            registry.clone(),
            pool.clone(),
            postgres.url.clone(),
            ids[TENANT_CACHE_MAX].clone(),
        );
        let handle = tokio::spawn(async move {
            let base: sqlx::postgres::PgConnectOptions = url.parse().expect("task base");
            reg.acquire(&db, &base, &target).await
        });
        // Bounded wait until the victim left the map with its close pending.
        let mut removed = false;
        for _ in 0..100 {
            let cached = registry.cached_businesses().await;
            if !cached.contains(&ids[0]) && registry.closing_slots() == 1 {
                removed = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert!(removed, "victim must leave map with close pending");
        handle.abort();
        let _ = handle.await;
        // No phantom lease: every counter is back to zero. The new
        // entry was published before the close (counts as live, ownerless);
        // ids[0] is gone with its close still counted.
        for (business, count) in registry.leased_slots() {
            assert_eq!(count, 0, "phantom lease for {business} after cancellation");
        }
        assert!(!registry.cached_businesses().await.contains(&ids[0]));
        // The close is still counted until it really finishes...
        assert_eq!(registry.closing_slots(), 1);
        drop(live_conn);
        // ...then it settles and the slot is reusable.
        for _ in 0..100 {
            if registry.closing_slots() == 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert_eq!(registry.closing_slots(), 0);
        let recovered = registry
            .acquire(&pool, &base, &ids[TENANT_CACHE_MAX])
            .await
            .expect("retry");
        assert_eq!(recovered.business_id(), ids[TENANT_CACHE_MAX]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn posted_amounts_stay_tenant_local_in_reports() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let (biz_a, biz_b, registry) = provision_two(&pool, &base).await;
        let ctx_a = lease_ctx(&registry, &pool, &base, &biz_a).await;
        let ctx_b = lease_ctx(&registry, &pool, &base, &biz_b).await;
        let member_a = make_member(
            &pool,
            &ctx_a.pool,
            &biz_a,
            "post-a@example.com",
            CanonicalRole::Admin,
        )
        .await;
        let member_b = make_member(
            &pool,
            &ctx_b.pool,
            &biz_b,
            "post-b@example.com",
            CanonicalRole::Admin,
        )
        .await;
        let state =
            AppState::for_tests_with_url(DatabaseState::Configured(pool.clone()), &postgres.url);
        let router = app(state);

        // Resolve seeded cash/opex accounts inside business A.
        let accounts = router
            .clone()
            .oneshot(authed_get("/api/accounts", &member_a.cookie))
            .await
            .unwrap();
        assert_eq!(accounts.status(), StatusCode::OK);
        let accounts_body: serde_json::Value = crate::test_support::json_body(accounts).await;
        let account_id = |purpose: &str| {
            accounts_body
                .as_array()
                .unwrap()
                .iter()
                .find(|row| row["account_purpose"] == purpose)
                .unwrap()["id"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let cash_id = account_id("cash");
        let opex_id = account_id("opex");

        let period = send(
            router.clone(),
            authed_post(
                Method::POST,
                "/api/periods",
                serde_json::json!({
                    "name": "2026-02",
                    "starts_on": "1900-01-01",
                    "ends_on": "2200-12-31"
                }),
                &member_a,
            ),
        )
        .await;
        assert_eq!(period.status(), StatusCode::CREATED);
        let period_id = crate::test_support::json_body(period).await["id"]
            .as_str()
            .unwrap()
            .to_string();

        // Post a distinctive balanced journal ONLY in business A.
        let journal = send(
            router.clone(),
            authed_post(
                Method::POST,
                "/api/journals",
                serde_json::json!({
                    "idempotency_key": "tenant-distinct-1",
                    "period_id": period_id,
                    "memo": "tenant distinct",
                    "lines": [
                        {"account_id": opex_id, "debit": "777.77", "credit": "0.00"},
                        {"account_id": cash_id, "debit": "0.00", "credit": "777.77"}
                    ]
                }),
                &member_a,
            ),
        )
        .await;
        assert_eq!(journal.status(), StatusCode::CREATED);

        // A's trial balance (JSON + CSV) carries the posted amount.
        let trial_a = router
            .clone()
            .oneshot(authed_get("/api/reports/trial-balance", &member_a.cookie))
            .await
            .unwrap();
        assert_eq!(trial_a.status(), StatusCode::OK);
        let trial_a_text = {
            let bytes = axum::body::to_bytes(trial_a.into_body(), 1_000_000)
                .await
                .expect("trial bytes");
            String::from_utf8(bytes.to_vec()).expect("trial utf8")
        };
        assert!(
            trial_a_text.contains("777.77"),
            "A trial JSON must carry posted amount"
        );
        let csv_a = router
            .clone()
            .oneshot(authed_get(
                "/api/reports/trial-balance?format=csv",
                &member_a.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(csv_a.status(), StatusCode::OK);
        let csv_a_text = {
            let bytes = axum::body::to_bytes(csv_a.into_body(), 1_000_000)
                .await
                .expect("csv bytes");
            String::from_utf8(bytes.to_vec()).expect("csv utf8")
        };
        assert!(
            csv_a_text.contains("777.77"),
            "A trial CSV must carry posted amount"
        );

        // B's trial balance (JSON + CSV) must NOT contain A's posted values.
        let trial_b = router
            .clone()
            .oneshot(authed_get("/api/reports/trial-balance", &member_b.cookie))
            .await
            .unwrap();
        assert_eq!(trial_b.status(), StatusCode::OK);
        let trial_b_text = {
            let bytes = axum::body::to_bytes(trial_b.into_body(), 1_000_000)
                .await
                .expect("trial bytes");
            String::from_utf8(bytes.to_vec()).expect("trial utf8")
        };
        assert!(
            !trial_b_text.contains("777.77"),
            "B trial JSON must not carry A's posted amount"
        );
        let csv_b = router
            .clone()
            .oneshot(authed_get(
                "/api/reports/trial-balance?format=csv",
                &member_b.cookie,
            ))
            .await
            .unwrap();
        assert_eq!(csv_b.status(), StatusCode::OK);
        let csv_b_text = {
            let bytes = axum::body::to_bytes(csv_b.into_body(), 1_000_000)
                .await
                .expect("csv bytes");
            String::from_utf8(bytes.to_vec()).expect("csv utf8")
        };
        assert!(
            !csv_b_text.contains("777.77"),
            "B trial CSV must not carry A's posted amount"
        );
    }

    async fn provision_tagged_count(pool: &sqlx::PgPool) -> i64 {
        sqlx::query_scalar(
            "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'kawave-provision' AND datname = current_database()",
        )
        .fetch_one(pool)
        .await
        .expect("tagged count")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    #[ignore = "needs Docker; cargo test live_tests_tenancy -- --ignored --test-threads=1"]
    async fn provision_admission_opens_no_connections_while_queued() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().expect("base options");
        let registry = crate::tenancy::TenantRegistry::new();
        // Hold the single admission permit for the whole queue phase.
        let _held = registry.provision_permit().await.expect("hold permit");

        // Six distinct businesses plus two same-business physical-lock
        // contenders on one shared UUID.
        let shared = uuid::Uuid::new_v4().to_string();
        let mut ids: Vec<String> = (0..6).map(|_| uuid::Uuid::new_v4().to_string()).collect();
        ids.push(shared.clone());
        ids.push(shared.clone());
        let distinct: Vec<String> = {
            let mut seen = std::collections::HashSet::new();
            ids.iter()
                .filter(|id| seen.insert((*id).clone()))
                .cloned()
                .collect()
        };
        assert_eq!(distinct.len(), 7);

        let mut handles = Vec::new();
        for (index, id) in ids.iter().enumerate() {
            let (db, options, reg, biz) =
                (pool.clone(), base.clone(), registry.clone(), id.clone());
            handles.push(tokio::spawn(async move {
                crate::tenancy::provision_business_with_options(
                    &db,
                    &options,
                    &biz,
                    &format!("Queue Shop {index}"),
                    &reg,
                    crate::tenancy::ProvisionOptions::default(),
                )
                .await
            }));
        }
        // Progress condition: every task finished control setup, so with
        // the permit held all eight must now wait at the admission gate.
        for _ in 0..100 {
            let rows: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM kawave_control.businesses WHERE business_id = ANY($1)",
            )
            .bind(&distinct)
            .fetch_one(&pool)
            .await
            .expect("setup rows");
            if rows == distinct.len() as i64 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        let rows: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.businesses WHERE business_id = ANY($1)",
        )
        .bind(&distinct)
        .fetch_one(&pool)
        .await
        .expect("setup rows final");
        assert_eq!(rows, distinct.len() as i64, "all tasks reached the gate");

        // DURING the queue: zero tagged provision connections, zero claims.
        for _ in 0..10 {
            assert_eq!(
                provision_tagged_count(&pool).await,
                0,
                "queued admission must open no provision connections"
            );
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        let claimed: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(attempts), 0) FROM kawave_control.provisions WHERE business_id = ANY($1)",
        )
        .bind(&distinct)
        .fetch_one(&pool)
        .await
        .expect("claim rows");
        // SUM over INTEGER returns NUMERIC/INT8; decode via i64.
        assert_eq!(claimed, 0, "queued admission must claim zero leases");
        let owners: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT lease_owner FROM kawave_control.provisions WHERE business_id = ANY($1)",
        )
        .bind(&distinct)
        .fetch_all(&pool)
        .await
        .expect("lease owners");
        assert!(
            owners.iter().all(|o| o.is_empty()),
            "no lease owner while queued, got {owners:?}"
        );

        // Cancellation while queued: aborted tasks leave nothing behind.
        for handle in handles.drain(..4) {
            handle.abort();
            let _ = handle.await;
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        assert_eq!(provision_tagged_count(&pool).await, 0);

        // Gate timeout for the rest: saturation without ever connecting.
        for handle in handles {
            match tokio::time::timeout(std::time::Duration::from_secs(45), handle).await {
                Ok(Ok(Err(error))) => assert_eq!(error.code, "pool_saturated", "{error:?}"),
                other => panic!("queued task must time out saturated, got {other:?}"),
            }
        }
        assert_eq!(provision_tagged_count(&pool).await, 0);

        // Release the permit: one fresh provision now succeeds end to end
        // with no leaked connection left behind.
        drop(_held);
        let recovered = uuid::Uuid::new_v4().to_string();
        let outcome = crate::tenancy::provision_business_with_id(
            &pool,
            &base,
            &recovered,
            "Recovered Shop",
            &registry,
        )
        .await
        .expect("recovery provision");
        assert_eq!(outcome, ProvisionOutcome::Ready);
        assert_eq!(provision_tagged_count(&pool).await, 0);
    }
}

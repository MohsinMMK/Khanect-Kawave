//! Server-side UI context comparison, never request-selected business pools.
use super::*;
use crate::auth::business_context::{BusinessContext, CONTEXT_HEADER};
use crate::test_support::{cookies_from, get_authed, json_body};

fn assert_context(
    mut request: axum::http::Request<axum::body::Body>,
    key: &str,
) -> axum::http::Request<axum::body::Body> {
    request
        .headers_mut()
        .insert(CONTEXT_HEADER, key.parse().unwrap());
    request
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn switch_rotates_server_context_and_old_ui_key_cannot_write_new_business() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let a = business(&state, "Context A").await;
    let b = business(&state, "Context B").await;
    let owner = fixture(
        &state,
        &a,
        "context.owner@example.test",
        CanonicalRole::Admin,
    )
    .await;
    let b_lease = crate::tenancy::resolve_registered_business(&state, &b)
        .await
        .unwrap();
    crate::tenancy::project_actor(b_lease.pool(), &owner.user.id, CanonicalRole::Admin)
        .await
        .unwrap();
    sqlx::query("INSERT INTO kawave_control.memberships(business_id,identity_id,canonical_role,actor_user_id) VALUES($1,$2,'admin',$2)")
        .bind(&b).bind(&owner.user.id).execute(&pool).await.unwrap();
    let router = app(state.clone());
    let before = get_authed(router.clone(), "/api/auth/me", &owner.cookies).await;
    assert_eq!(before.status(), StatusCode::OK);
    let before = json_body(before).await;
    let key_a = before["business_context"]["context_key"].as_str().unwrap();
    assert_eq!(
        key_a,
        BusinessContext::from_user(&owner.user).unwrap().context_key
    );
    assert_eq!(before["business_context"]["business_id"], a);
    assert_eq!(before["business_context"]["membership_version"], 1);
    let switch = send(
        router.clone(),
        assert_context(
            json_request(
                Method::POST,
                "/api/auth/switch",
                serde_json::json!({"business_id":b}),
                Some(&owner.cookies),
                true,
            ),
            key_a,
        ),
    )
    .await;
    assert_eq!(switch.status(), StatusCode::OK);
    let cookies_b = cookies_from(&switch);
    let switched = json_body(switch).await;
    let key_b = switched["business_context"]["context_key"]
        .as_str()
        .unwrap();
    assert_ne!(key_a, key_b);
    assert_eq!(switched["business_context"]["business_id"], b);
    let after = get_authed(router.clone(), "/api/auth/me", &cookies_b).await;
    assert_eq!(after.status(), StatusCode::OK);
    assert_eq!(
        json_body(after).await["business_context"],
        switched["business_context"]
    );
    for method in [Method::GET, Method::PATCH] {
        let rejected = send(
            router.clone(),
            assert_context(
                json_request(
                    method,
                    "/api/settings",
                    serde_json::json!({"shop_name":"wrong cached shop"}),
                    Some(&cookies_b),
                    true,
                ),
                key_a,
            ),
        )
        .await;
        assert_eq!(rejected.status(), StatusCode::CONFLICT);
        let body = json_body(rejected).await;
        assert_eq!(body["error"]["code"], "business_context_changed");
        assert!(body["error"].get("details").is_none());
    }
    let a_settings = crate::domain::settings::get_settings(&owner.actor.pool)
        .await
        .unwrap();
    let b_settings = crate::domain::settings::get_settings(b_lease.pool())
        .await
        .unwrap();
    assert_eq!(a_settings.configuration_version, 1);
    assert_eq!(b_settings.configuration_version, 1);
    let accepted = send(
        router.clone(),
        assert_context(
            json_request(
                Method::PATCH,
                "/api/settings",
                serde_json::json!({"shop_name":"Business B saved"}),
                Some(&cookies_b),
                true,
            ),
            key_b,
        ),
    )
    .await;
    assert_eq!(accepted.status(), StatusCode::OK);
    assert_eq!(
        crate::domain::settings::get_settings(b_lease.pool())
            .await
            .unwrap()
            .shop_name,
        "Business B saved"
    );
    assert_eq!(
        get_authed(router, "/api/auth/me", &owner.cookies)
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn legacy_login_context_matches_me_and_omitted_assertion_remains_compatible() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    crate::bootstrap_owner(&pool, "owner", PASSWORD)
        .await
        .unwrap();
    let router = app(AppState::for_tests_with_url(
        crate::DatabaseState::Configured(pool.clone()),
        &db.url,
    ));
    let login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"owner","password":PASSWORD}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK);
    let cookies = cookies_from(&login);
    let login = json_body(login).await;
    let me = get_authed(router.clone(), "/api/auth/me", &cookies).await;
    assert_eq!(me.status(), StatusCode::OK);
    let me = json_body(me).await;
    assert_eq!(login["business_context"], me["business_context"]);
    assert_eq!(me["business_context"]["business_id"], "legacy-public");
    assert!(me["business_context"]["identity_id"].is_null());
    assert!(me["business_context"]["credential_version"].is_null());
    assert!(me["business_context"]["membership_version"].is_null());
    let key = me["business_context"]["context_key"].as_str().unwrap();
    let response = send(
        router.clone(),
        assert_context(
            json_request(
                Method::GET,
                "/api/settings",
                serde_json::json!({}),
                Some(&cookies),
                false,
            ),
            key,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = get_authed(router.clone(), "/api/settings", &cookies).await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = send(
        router,
        assert_context(
            json_request(
                Method::PATCH,
                "/api/settings",
                serde_json::json!({"shop_name":"wrong stale form"}),
                Some(&cookies),
                true,
            ),
            "arbitrary-schema-selector",
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        crate::domain::settings::get_settings(&pool)
            .await
            .unwrap()
            .configuration_version,
        1
    );
}

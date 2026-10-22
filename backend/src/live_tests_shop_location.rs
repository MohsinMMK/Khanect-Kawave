//! Shop location (O17): country, time zone and book currency are chosen at
//! setup, validated against the shared country list and fixed after the first
//! posting. Money follows the currency's minor units; the business date
//! follows the shop's zone.
use super::*;
use crate::domain::business_setup;
use http_body_util::BodyExt;

fn command(
    version: i32,
    key: &str,
    settings: serde_json::Value,
) -> business_setup::ConfigurationCommand {
    serde_json::from_value(
        serde_json::json!({"expected_version":version,"idempotency_key":key,"settings":settings}),
    )
    .unwrap()
}
async fn response_json(response: axum::response::Response) -> serde_json::Value {
    serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
}
fn setup(country: &str, zone: Option<&str>) -> serde_json::Value {
    let mut settings = serde_json::json!({
        "shop_name": format!("{country} shop"),
        "business_profile": "general_retail",
        "country_code": country,
    });
    if let Some(zone) = zone {
        settings["time_zone"] = zone.into();
    }
    settings
}
async fn account(pool: &sqlx::PgPool, purpose: &str) -> String {
    sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose=$1")
        .bind(purpose)
        .fetch_one(pool)
        .await
        .unwrap()
}
async fn journal(
    router: &axum::Router,
    actor: &Fixture,
    key: &str,
    amount: &str,
) -> axum::response::Response {
    let period: String = sqlx::query_scalar("SELECT id FROM accounting_periods LIMIT 1")
        .fetch_one(&actor.actor.pool)
        .await
        .unwrap();
    let cash = account(&actor.actor.pool, "cash").await;
    let opex = account(&actor.actor.pool, "opex").await;
    send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/journals",
            serde_json::json!({
                "idempotency_key": key,
                "period_id": period,
                "memo": "location test",
                "lines": [
                    {"account_id": opex, "debit": amount, "credit": "0"},
                    {"account_id": cash, "debit": "0", "credit": amount}
                ]
            }),
            Some(&actor.cookies),
            true,
        ),
    )
    .await
}
async fn patch_settings(
    router: &axum::Router,
    actor: &Fixture,
    body: serde_json::Value,
) -> axum::response::Response {
    send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/settings",
            body,
            Some(&actor.cookies),
            true,
        ),
    )
    .await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn location_is_validated_follows_minor_units_and_locks_after_first_posting() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Kuwait shop").await;
    let owner = fixture(
        &state,
        &biz,
        "kuwait.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let router = app(state.clone());

    // Every existing and new shop starts in Qatar.
    let first = business_setup::get(&owner.actor).await.unwrap();
    assert_eq!(first["settings"]["country_code"], "QA");
    assert_eq!(first["settings"]["time_zone"], "Asia/Qatar");
    assert_eq!(first["settings"]["base_currency"], "QAR");
    assert_eq!(first["settings"]["money_scale"], 2);

    let refused = |settings: serde_json::Value, key: &'static str| {
        let actor = &owner.actor;
        async move {
            business_setup::save(actor, command(1, key, settings), false)
                .await
                .unwrap_err()
        }
    };
    let unknown = refused(setup("XX", None), "unknown").await;
    assert_eq!(
        (unknown.status, unknown.code),
        (StatusCode::BAD_REQUEST, "country_unknown")
    );
    let required = refused(setup("US", None), "required").await;
    assert_eq!(required.code, "time_zone_required");
    let invalid = refused(setup("KW", Some("Asia/Qatar")), "invalid").await;
    assert_eq!(invalid.code, "time_zone_invalid");
    let mut mismatch = setup("KW", None);
    mismatch["base_currency"] = "QAR".into();
    assert_eq!(
        refused(mismatch, "mismatch").await.code,
        "currency_mismatch"
    );

    let saved = business_setup::save(&owner.actor, command(1, "kuwait", setup("KW", None)), true)
        .await
        .unwrap();
    assert_eq!(saved["settings"]["country_code"], "KW");
    assert_eq!(saved["settings"]["time_zone"], "Asia/Kuwait");
    assert_eq!(saved["settings"]["base_currency"], "KWD");
    assert_eq!(saved["settings"]["money_scale"], 3);
    let me = response_json(
        crate::test_support::get_authed(router.clone(), "/api/auth/me", &owner.cookies).await,
    )
    .await;
    assert_eq!(
        me["current_business"]["location"],
        serde_json::json!({"country_code":"KW","time_zone":"Asia/Kuwait","base_currency":"KWD","money_scale":3})
    );

    // Before any posting the owner may still move the shop.
    let moved = patch_settings(&router, &owner, serde_json::json!({"country_code":"SA"})).await;
    assert_eq!(moved.status(), StatusCode::OK);
    assert_eq!(response_json(moved).await["base_currency"], "SAR");
    let back = patch_settings(&router, &owner, serde_json::json!({"country_code":"KW"})).await;
    assert_eq!(response_json(back).await["money_scale"], 3);

    // KWD keeps three decimals: a fils posts exactly and a fourth place is refused.
    let fourth = journal(&router, &owner, "kwd-fourth", "1.2505").await;
    assert_eq!(fourth.status(), StatusCode::BAD_REQUEST);
    let posted = journal(&router, &owner, "kwd-posted", "1.250").await;
    assert!(
        posted.status().is_success(),
        "{}",
        response_json(posted).await
    );
    let body = response_json(posted).await;
    let lines = body["lines"].as_array().unwrap();
    assert!(lines.iter().any(|line| line["debit"] == "1.250"));

    // After the first posting the location is fixed; the same values still save.
    let locked = patch_settings(&router, &owner, serde_json::json!({"country_code":"SA"})).await;
    assert_eq!(locked.status(), StatusCode::CONFLICT);
    assert_eq!(
        response_json(locked).await["error"]["code"],
        "currency_locked"
    );
    let version: i32 =
        business_setup::get(&owner.actor).await.unwrap()["settings"]["configuration_version"]
            .as_i64()
            .unwrap() as i32;
    let blocked = business_setup::save(
        &owner.actor,
        command(version, "locked-setup", setup("JP", Some("Asia/Tokyo"))),
        false,
    )
    .await
    .unwrap_err();
    assert_eq!(
        (blocked.status, blocked.code),
        (StatusCode::CONFLICT, "currency_locked")
    );
    let same = patch_settings(
        &router,
        &owner,
        serde_json::json!({"country_code":"KW","time_zone":"Asia/Kuwait","base_currency":"KWD"}),
    )
    .await;
    assert_eq!(same.status(), StatusCode::OK);
    let direct = sqlx::query("UPDATE shop_settings SET base_currency='USD', money_scale=2")
        .execute(&owner.actor.pool)
        .await
        .unwrap_err();
    assert!(direct.to_string().contains("fixed after the first posting"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn whole_unit_currency_and_business_date_follow_the_shop_zone() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let router = app(state.clone());

    // Japan: yen has no minor units.
    let japan = business(&state, "Japan shop").await;
    let owner = fixture(
        &state,
        &japan,
        "japan.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let saved = business_setup::save(&owner.actor, command(1, "japan", setup("JP", None)), true)
        .await
        .unwrap();
    assert_eq!(saved["settings"]["time_zone"], "Asia/Tokyo");
    assert_eq!(saved["settings"]["money_scale"], 0);
    let fraction = journal(&router, &owner, "jpy-fraction", "12.5").await;
    assert_eq!(fraction.status(), StatusCode::BAD_REQUEST);
    let posted = journal(&router, &owner, "jpy-posted", "1250").await;
    assert!(
        posted.status().is_success(),
        "{}",
        response_json(posted).await
    );
    let body = response_json(posted).await;
    let lines = body["lines"].as_array().unwrap();
    assert!(lines.iter().any(|line| line["debit"] == "1250"));

    // Kiribati (Line Islands) is UTC+14 all year, so its date differs from Qatar's
    // for ten hours a day. Computed here, not with the SQL under test.
    let line_islands = business(&state, "Line Islands shop").await;
    let island = fixture(
        &state,
        &line_islands,
        "island.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let missing = business_setup::save(
        &island.actor,
        command(1, "ki-zone", setup("KI", None)),
        true,
    )
    .await
    .unwrap_err();
    assert_eq!(missing.code, "time_zone_required");
    business_setup::save(
        &island.actor,
        command(1, "ki", setup("KI", Some("Pacific/Kiritimati"))),
        true,
    )
    .await
    .unwrap();
    let before = (chrono::Utc::now() + chrono::Duration::hours(14)).date_naive();
    let readiness = response_json(
        crate::test_support::get_authed(router.clone(), "/api/transaction-date", &island.cookies)
            .await,
    )
    .await;
    let after = (chrono::Utc::now() + chrono::Duration::hours(14)).date_naive();
    assert_eq!(readiness["timezone"], "Pacific/Kiritimati");
    let today: chrono::NaiveDate = readiness["today"].as_str().unwrap().parse().unwrap();
    assert!(today == before || today == after, "{today} vs {before}");
    // Finishing setup opened the shop's own year, not Qatar's.
    let period: String = sqlx::query_scalar("SELECT name FROM accounting_periods")
        .fetch_one(&island.actor.pool)
        .await
        .unwrap();
    assert_eq!(period, chrono::Datelike::year(&today).to_string());
}

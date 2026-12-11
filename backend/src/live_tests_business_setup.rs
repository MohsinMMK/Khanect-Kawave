//! Essential configuration transaction and authority regressions.
use super::*;
use crate::domain::{business_setup, settings};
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
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn configuration_persists_profile_completion_replay_and_me_without_postings() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Config original").await;
    let foreign = business(&state, "Untouched foreign").await;
    let owner = fixture(
        &state,
        &biz,
        "config.owner@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let other = fixture(
        &state,
        &foreign,
        "config.foreign@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let router = app(state.clone());
    let first = business_setup::get(&owner.actor).await.unwrap();
    assert_eq!(first["settings"]["configuration_version"], 1);
    let payload = serde_json::json!({"shop_name":"Saved Qatar Shop","business_profile":"general_retail","warranty_terms_text":"Saved terms","business_address":"Doha\nFictional shop address","business_phone":"+974 0000 0000","business_email":"issuer@example.test","document_template_default":"detailed","document_paper_default":"a5"});
    let saved = business_setup::save(
        &owner.actor,
        command(1, "saved-complete", payload.clone()),
        true,
    )
    .await
    .unwrap();
    assert_eq!(saved["settings"]["shop_name"], "Saved Qatar Shop");
    assert_eq!(saved["settings"]["configuration_version"], 2);
    assert!(!saved["settings"]["onboarding_completed_at"].is_null());
    // A shop set up from 0107 on opens its record tables empty.
    assert_eq!(saved["settings"]["starts_empty"], true);
    assert_eq!(saved["settings"]["base_currency"], "QAR");
    assert_eq!(saved["settings"]["tax_applied"], false);
    assert_eq!(saved["settings"]["capabilities"]["device_identity"], false);
    let again = business_setup::save(&owner.actor, command(1, "saved-complete", payload), true)
        .await
        .unwrap();
    assert_eq!(saved, again);
    // Finishing setup opens the current Qatar year once, and only when no period exists.
    let periods: Vec<(String, chrono::NaiveDate, chrono::NaiveDate, String)> = sqlx::query_as(
        "SELECT name, starts_on, ends_on, status FROM accounting_periods ORDER BY starts_on",
    )
    .fetch_all(&owner.actor.pool)
    .await
    .unwrap();
    // Qatar is UTC+3 all year; computed here, not with the SQL under test.
    let year = chrono::Datelike::year(&(chrono::Utc::now() + chrono::Duration::hours(3)));
    assert_eq!(periods.len(), 1);
    assert_eq!(periods[0].0, year.to_string());
    assert_eq!(
        periods[0].1,
        chrono::NaiveDate::from_ymd_opt(year, 1, 1).unwrap()
    );
    assert_eq!(
        periods[0].2,
        chrono::NaiveDate::from_ymd_opt(year, 12, 31).unwrap()
    );
    assert_eq!(periods[0].3, "open");
    let opened: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action='period.open_first_year'",
    )
    .fetch_one(&owner.actor.pool)
    .await
    .unwrap();
    assert_eq!(opened, 1);
    let foreign_periods: i64 = sqlx::query_scalar("SELECT count(*) FROM accounting_periods")
        .fetch_one(&other.actor.pool)
        .await
        .unwrap();
    assert_eq!(foreign_periods, 0);
    let changed = business_setup::save(
        &owner.actor,
        command(
            1,
            "saved-complete",
            serde_json::json!({"shop_name":"Changed"}),
        ),
        true,
    )
    .await
    .unwrap_err();
    assert_eq!(changed.code, "idempotency_mismatch");
    let stale = business_setup::save(
        &owner.actor,
        command(1, "new-stale", serde_json::json!({})),
        false,
    )
    .await
    .unwrap_err();
    assert_eq!(stale.code, "version_conflict");
    let me = crate::test_support::get_authed(router.clone(), "/api/auth/me", &owner.cookies).await;
    assert_eq!(me.status(), StatusCode::OK);
    let me = response_json(me).await;
    assert_eq!(me["onboarding"]["complete"], true);
    assert_eq!(me["onboarding"]["managed"], true);
    assert_eq!(me["current_business"]["display_name"], "Saved Qatar Shop");
    assert_eq!(me["current_business"]["starts_empty"], true);
    let foreign = business_setup::get(&other.actor).await.unwrap();
    assert_eq!(foreign["settings"]["configuration_version"], 1);
    assert!(foreign["settings"]["onboarding_completed_at"].is_null());
    assert_eq!(foreign["settings"]["starts_empty"], false);
    let postings:i64=sqlx::query_scalar("SELECT (SELECT count(*) FROM documents)+(SELECT count(*) FROM journals)+(SELECT count(*) FROM stock_cost_events)").fetch_one(&owner.actor.pool).await.unwrap();
    assert_eq!(postings, 0);
    let count:i64=sqlx::query_scalar("SELECT count(*) FROM kawave_control.membership_commands WHERE business_id=$1 AND operation='configuration.complete'").bind(&biz).fetch_one(&pool).await.unwrap();
    assert_eq!(count, 1);
    assert_eq!(saved["settings"]["business_email"], "issuer@example.test");
    assert_eq!(saved["settings"]["document_template_default"], "detailed");
    assert_eq!(saved["settings"]["document_paper_default"], "a5");
    let saved_time = saved["settings"]["onboarding_completed_at"].clone();
    let next = business_setup::save(
        &owner.actor,
        command(
            2,
            "save-later",
            serde_json::json!({"warranty_terms_text":"Later terms"}),
        ),
        false,
    )
    .await
    .unwrap();
    assert_eq!(next["settings"]["onboarding_completed_at"], saved_time);
    let denied = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/business/onboarding",
            serde_json::json!({"expected_version":3,"idempotency_key":"csrf","settings":{}}),
            Some(&owner.cookies),
            false,
        ),
    )
    .await;
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    // A save and its retry both list the shop types, so setup keeps its choices.
    let types = serde_json::json!(crate::domain::business_type::options());
    for _ in 0..2 {
        let answer = send(
            router.clone(),
            json_request(
                Method::PUT,
                "/api/business/onboarding",
                serde_json::json!({"expected_version":3,"idempotency_key":"types","settings":{}}),
                Some(&owner.cookies),
                true,
            ),
        )
        .await;
        assert_eq!(answer.status(), StatusCode::OK);
        let answer = response_json(answer).await;
        assert_eq!(answer["settings"]["configuration_version"], 4);
        assert_eq!(answer["business_types"], types);
    }
    // A later completion never opens a second year.
    business_setup::save(
        &owner.actor,
        command(4, "complete-again", serde_json::json!({})),
        true,
    )
    .await
    .unwrap();
    let period_count: i64 = sqlx::query_scalar("SELECT count(*) FROM accounting_periods")
        .fetch_one(&owner.actor.pool)
        .await
        .unwrap();
    assert_eq!(period_count, 1);
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn configuration_concurrent_admin_compare_and_set_has_one_winner() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Concurrent configuration").await;
    let a = fixture(&state, &biz, "config.a@example.com", CanonicalRole::Admin).await;
    let b = fixture(&state, &biz, "config.b@example.com", CanonicalRole::Admin).await;
    let (ra, rb) = tokio::join!(
        business_setup::save(
            &a.actor,
            command(1, "config-a", serde_json::json!({"shop_name":"Config A"})),
            false
        ),
        business_setup::save(
            &b.actor,
            command(1, "config-b", serde_json::json!({"shop_name":"Config B"})),
            false
        )
    );
    assert_eq!(usize::from(ra.is_ok()) + usize::from(rb.is_ok()), 1);
    assert_eq!(
        ra.as_ref().err().or(rb.as_ref().err()).unwrap().code,
        "version_conflict"
    );
    let settings = settings::get_settings(&a.actor.pool).await.unwrap();
    assert_eq!(settings.configuration_version, 2);
    let directory: String = sqlx::query_scalar(
        "SELECT display_name FROM kawave_control.businesses WHERE business_id=$1",
    )
    .bind(&biz)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(directory, settings.shop_name);
    let receipts: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.membership_commands WHERE business_id=$1",
    )
    .bind(&biz)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(receipts, 1);
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn configuration_audit_failure_rolls_back_completion_name_version_and_receipt() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Atomic configuration").await;
    let owner = fixture(
        &state,
        &biz,
        "config.rollback@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let before = settings::get_settings(&owner.actor.pool).await.unwrap();
    sqlx::query("CREATE FUNCTION reject_configuration_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='configuration.complete' THEN RAISE EXCEPTION 'fixture configuration audit rejection'; END IF; RETURN NEW; END $$").execute(&owner.actor.pool).await.unwrap();
    sqlx::query("CREATE TRIGGER reject_configuration_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_configuration_audit()").execute(&owner.actor.pool).await.unwrap();
    assert!(
        business_setup::save(
            &owner.actor,
            with_starter(command(
                1,
                "must-rollback",
                serde_json::json!({"shop_name":"Must Roll Back","business_profile":"restaurant"})
            )),
            true
        )
        .await
        .is_err()
    );
    let after = settings::get_settings(&owner.actor.pool).await.unwrap();
    assert_eq!(before.shop_name, after.shop_name);
    assert_eq!(after.configuration_version, 1);
    assert!(after.onboarding_completed_at.is_none());
    assert!(!after.starts_empty);
    let directory: String = sqlx::query_scalar(
        "SELECT display_name FROM kawave_control.businesses WHERE business_id=$1",
    )
    .bind(&biz)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(directory, "Atomic configuration");
    let effects:i64=sqlx::query_scalar("SELECT (SELECT count(*) FROM audit_events)+(SELECT count(*) FROM kawave_control.membership_commands WHERE business_id=$1)").bind(&biz).fetch_one(&owner.actor.pool).await.unwrap();
    assert_eq!(effects, 0);
    let periods: i64 = sqlx::query_scalar("SELECT count(*) FROM accounting_periods")
        .fetch_one(&owner.actor.pool)
        .await
        .unwrap();
    assert_eq!(periods, 0);
    assert_eq!(starter_rows(&owner.actor.pool).await, (0, 0, 0, 0));
}
/// Every starter part, as a wizard that skips nothing sends them.
fn with_starter(
    mut command: business_setup::ConfigurationCommand,
) -> business_setup::ConfigurationCommand {
    command.starter =
        serde_json::from_value(serde_json::json!(["sections", "tables", "options"])).unwrap();
    command
}
/// Catalog sections, tables, option groups and option choices.
async fn starter_rows(pool: &sqlx::PgPool) -> (i64, i64, i64, i64) {
    sqlx::query_as(
        "SELECT (SELECT count(*) FROM catalog_categories), (SELECT count(*) FROM dining_tables),
                (SELECT count(*) FROM option_groups), (SELECT count(*) FROM option_choices)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn configuration_adds_the_kept_starter_parts_once() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Starter restaurant").await;
    let owner = fixture(
        &state,
        &biz,
        "starter.restaurant@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let shop = &owner.actor.pool;
    // A name the shop already uses is kept, and does not stop the rest.
    sqlx::query("INSERT INTO catalog_categories (id,name) VALUES ('own-mains','MAINS')")
        .execute(shop)
        .await
        .unwrap();
    // Saving without finishing adds nothing.
    let restaurant = serde_json::json!({"business_profile":"restaurant"});
    business_setup::save(
        &owner.actor,
        with_starter(command(1, "starter-save", restaurant.clone())),
        false,
    )
    .await
    .unwrap();
    assert_eq!(starter_rows(shop).await, (1, 0, 0, 0));

    let first = || with_starter(command(2, "starter-complete", restaurant.clone()));
    let saved = business_setup::save(&owner.actor, first(), true)
        .await
        .unwrap();
    // A restaurant has sections and tables; it has no starter option groups.
    assert_eq!(starter_rows(shop).await, (5, 8, 0, 0));
    let menu: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM catalog_categories WHERE id <> 'own-mains' ORDER BY sort_order",
    )
    .fetch_all(shop)
    .await
    .unwrap();
    assert_eq!(menu, ["Starters", "Sides", "Desserts", "Drinks"]);
    let tables: Vec<String> =
        sqlx::query_scalar("SELECT label FROM dining_tables ORDER BY sort_order")
            .fetch_all(shop)
            .await
            .unwrap();
    assert_eq!(tables, ["1", "2", "3", "4", "5", "6", "7", "8"]);

    // The same request again, finishing again, and a new type: nothing more.
    let again = business_setup::save(&owner.actor, first(), true)
        .await
        .unwrap();
    assert_eq!(saved, again);
    let refused = business_setup::save(
        &owner.actor,
        command(2, "starter-complete", restaurant.clone()),
        true,
    )
    .await
    .unwrap_err();
    assert_eq!(refused.code, "idempotency_mismatch");
    business_setup::save(
        &owner.actor,
        with_starter(command(
            3,
            "starter-again",
            serde_json::json!({"business_profile":"cafe"}),
        )),
        true,
    )
    .await
    .unwrap();
    assert_eq!(starter_rows(shop).await, (5, 8, 0, 0));

    // Only the kept parts are added, and nothing when none are sent.
    for (name, kind, parts, rows) in [
        ("cafe", "cafe", Some(vec!["options"]), (0, 0, 2, 7)),
        (
            "cafe-sections",
            "cafe",
            Some(vec!["sections"]),
            (5, 0, 0, 0),
        ),
        (
            "electronics",
            "electronics",
            Some(vec!["sections", "tables", "options"]),
            (2, 0, 0, 0),
        ),
        (
            "general",
            "general_retail",
            Some(vec!["sections", "tables", "options"]),
            (0, 0, 0, 0),
        ),
        (
            "clothing",
            "clothing",
            Some(vec!["sections", "tables", "options"]),
            (3, 0, 0, 0),
        ),
        (
            "hotel",
            "hotel",
            Some(vec!["sections", "rooms"]),
            (3, 0, 0, 0),
        ),
        ("skipped", "restaurant", None, (0, 0, 0, 0)),
    ] {
        let biz = business(&state, &format!("Starter {name}")).await;
        let owner = fixture(
            &state,
            &biz,
            &format!("starter.{name}@example.com"),
            CanonicalRole::Admin,
        )
        .await;
        let request = || {
            let mut request = command(
                1,
                "starter-part",
                serde_json::json!({"business_profile":kind}),
            );
            if let Some(parts) = &parts {
                request.starter = serde_json::from_value(serde_json::json!(parts)).unwrap();
            }
            request
        };
        let mut accepted = request();
        // A price that is not one adds nothing at all; a good one is the rooms'.
        if kind == "hotel" {
            let mut free = request();
            free.starter_room_price = Some("0".to_owned());
            let refused = business_setup::save(&owner.actor, free, true)
                .await
                .unwrap_err();
            assert_eq!(refused.code, "validation_failed");
            assert_eq!(starter_rows(&owner.actor.pool).await, (0, 0, 0, 0));
            accepted.starter_room_price = Some("350.5".to_owned());
        }
        business_setup::save(&owner.actor, accepted, true)
            .await
            .unwrap();
        assert_eq!(starter_rows(&owner.actor.pool).await, rows, "{name}");
        let rooms: i64 = sqlx::query_scalar("SELECT count(*) FROM rooms")
            .fetch_one(&owner.actor.pool)
            .await
            .unwrap();
        assert_eq!(rooms, if kind == "hotel" { 6 } else { 0 }, "{name}");
        if kind == "hotel" {
            let price: String = sqlx::query_scalar(
                "SELECT DISTINCT v.base_selling_price::text
                 FROM rooms r JOIN variants v ON v.id = r.variant_id",
            )
            .fetch_one(&owner.actor.pool)
            .await
            .unwrap();
            assert!(price.starts_with("350.5"), "{price}");
        }
    }
    assert!(
        serde_json::from_value::<business_setup::ConfigurationCommand>(serde_json::json!({
            "expected_version":1,"idempotency_key":"starter-unknown","settings":{},
            "starter":["beds"],
        }))
        .is_err()
    );
}
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "owned disposable DB; coordinator slot required"]
async fn configuration_denies_staff_and_revoked_admin_compatible_patch_stays_atomic() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let pool = db.migrated_pool().await;
    let state =
        AppState::for_tests_with_url(crate::DatabaseState::Configured(pool.clone()), &db.url);
    let biz = business(&state, "Configuration access").await;
    let owner = fixture(
        &state,
        &biz,
        "config.admin@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let other = fixture(
        &state,
        &biz,
        "config.other@example.com",
        CanonicalRole::Admin,
    )
    .await;
    let staff = fixture(
        &state,
        &biz,
        "config.staff@example.com",
        CanonicalRole::Cashier,
    )
    .await;
    let router = app(state.clone());
    for path in [
        "/api/business/onboarding",
        "/api/business/onboarding/complete",
        "/api/settings",
    ] {
        let method = if path == "/api/settings" {
            Method::PATCH
        } else if path.ends_with("complete") {
            Method::POST
        } else {
            Method::PUT
        };
        let response=send(router.clone(),json_request(method,path,serde_json::json!({"shop_name":"Denied","expected_version":1,"idempotency_key":"denied","settings":{}}),Some(&staff.cookies),true)).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
    let response = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/settings",
            serde_json::json!({"shop_name":"Compatible Saved"}),
            Some(&owner.cookies),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let saved = response_json(response).await;
    assert_eq!(saved["configuration_version"], 2);
    assert_eq!(
        saved["business_types"],
        serde_json::json!(crate::domain::business_type::options())
    );
    business_access::patch_member(
        &other.actor,
        &owner.user.id,
        patch(Some("cashier"), None, "demote-config"),
        false,
    )
    .await
    .unwrap();
    let denied = business_setup::save(
        &owner.actor,
        command(
            2,
            "old-authority",
            serde_json::json!({"shop_name":"No stale write"}),
        ),
        false,
    )
    .await
    .unwrap_err();
    assert_eq!(denied.code, "unauthenticated");
    assert_eq!(
        settings::get_settings(&owner.actor.pool)
            .await
            .unwrap()
            .shop_name,
        "Compatible Saved"
    );
    crate::bootstrap_owner(&pool, "legacyconfig", PASSWORD)
        .await
        .unwrap();
    let legacy: String = sqlx::query_scalar("SELECT id FROM users WHERE username='legacyconfig'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let p1 = settings::patch_settings(
        &pool,
        &legacy,
        serde_json::from_value(serde_json::json!({"shop_name":"Legacy Saved"})).unwrap(),
    );
    let p2 = settings::patch_settings(
        &pool,
        &legacy,
        serde_json::from_value(serde_json::json!({"warranty_terms_text":"Parallel legacy terms"}))
            .unwrap(),
    );
    let (r1, r2) = tokio::join!(p1, p2);
    r1.unwrap();
    r2.unwrap();
    let result = settings::get_settings(&pool).await.unwrap();
    assert_eq!(result.shop_name, "Legacy Saved");
    assert_eq!(result.warranty_terms_text, "Parallel legacy terms");
    assert_eq!(result.configuration_version, 3);
    sqlx::query("CREATE FUNCTION reject_legacy_settings_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='settings.patch' THEN RAISE EXCEPTION 'fixture settings audit rejection'; END IF; RETURN NEW; END $$").execute(&pool).await.unwrap();
    sqlx::query("CREATE TRIGGER reject_legacy_settings_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_legacy_settings_audit()").execute(&pool).await.unwrap();
    assert!(
        settings::patch_settings(
            &pool,
            &legacy,
            serde_json::from_value(serde_json::json!({"shop_name":"Legacy rollback"})).unwrap()
        )
        .await
        .is_err()
    );
    assert_eq!(
        settings::get_settings(&pool).await.unwrap().shop_name,
        "Legacy Saved"
    );
}

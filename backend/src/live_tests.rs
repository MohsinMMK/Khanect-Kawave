use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use tower::ServiceExt;

use crate::bootstrap_owner;
use crate::db::DatabaseState;
use crate::domain::posting::{JournalLineInput, PostJournalRequest, post_accountant_journal};
use crate::test_support::{
    DEVELOPER_POSTGRES_CONTAINER, LIVE_DB, OwnedTestPostgres, call, cookies_from, get_authed,
    is_owned_container_name, json_body, json_request, send, wait_until_ready,
};
use crate::{AppState, app};

/// Probe the journal immutability trigger: a no-op UPDATE on a posted journal
/// must be refused with the trigger's "immutable" error. Test-only, so production
/// code never carries a write that exists only to be refused.
async fn journal_is_immutable(pool: &sqlx::PgPool, journal_id: &str) -> bool {
    match sqlx::query("UPDATE journals SET memo = memo WHERE id = $1")
        .bind(journal_id)
        .execute(pool)
        .await
    {
        Ok(_) => false,
        Err(error) => {
            let message = error.to_string();
            assert!(
                message.contains("immutable"),
                "journal update failed for another reason: {message}"
            );
            true
        }
    }
}

#[test]
fn owned_container_names_never_include_developer_postgres() {
    assert!(is_owned_container_name("khanect-live-test-pg-1-2"));
    assert!(!is_owned_container_name(DEVELOPER_POSTGRES_CONTAINER));
    assert!(!is_owned_container_name("postgres"));
    assert!(!is_owned_container_name("khanect-pos-foundation"));
    assert!(!is_owned_container_name(""));
}

/// CAT-2: a new item cannot be added to an archived product; restoring the
/// product lets it in again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn archived_product_refuses_new_items() {
    use crate::domain::catalog::{create_product, create_variant};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query(
        "INSERT INTO users (id, username, password_hash, role)
         VALUES ('archive-owner', 'archive-owner', 'test', 'owner')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let product = create_product(
        &pool,
        "archive-owner",
        serde_json::from_value(serde_json::json!({
            "name": "Old case", "brand": "Generic", "is_active": false
        }))
        .unwrap(),
    )
    .await
    .unwrap();
    assert!(!product.is_active);
    let item = || {
        serde_json::from_value(serde_json::json!({
            "sku": "OLD-CASE-1", "name": "Old case black",
            "tracking_mode": "quantity", "condition_default": "new"
        }))
        .unwrap()
    };
    let refused = create_variant(&pool, "archive-owner", &product.id, item())
        .await
        .unwrap_err();
    assert_eq!(refused.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        refused.message,
        "This product is archived. Restore it first."
    );
    let items: i64 = sqlx::query_scalar("SELECT count(*) FROM variants WHERE product_id = $1")
        .bind(&product.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(items, 0);

    sqlx::query("UPDATE products SET is_active = TRUE WHERE id = $1")
        .bind(&product.id)
        .execute(&pool)
        .await
        .unwrap();
    create_variant(&pool, "archive-owner", &product.id, item())
        .await
        .expect("an active product takes new items");
}

/// REV-7: the cooldown sweep removes only elapsed rows; a live cooldown stays.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn cooldown_sweep_removes_only_elapsed_rows() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query(
        "INSERT INTO kawave_control.request_cooldowns (cooldown_key, not_before)
         SELECT 'elapsed ' || n, clock_timestamp() - interval '1 minute'
         FROM generate_series(1, 501) AS n
         UNION ALL
         SELECT 'live', clock_timestamp() + interval '1 hour'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let deleted = crate::auth::rate_limit::sweep_expired_cooldowns(&pool)
        .await
        .unwrap();
    assert_eq!(deleted, 501, "two batches clear every elapsed row");
    let left: Vec<String> =
        sqlx::query_scalar("SELECT cooldown_key FROM kawave_control.request_cooldowns")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(left, vec!["live".to_string()]);
}

/// BE-20: the image ETag is computed in SQL and must stay byte-identical to the
/// `"<hex sha256>"` the server computed in Rust before, so browser caches stay
/// valid; a matching `If-None-Match` returns no bytes.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn image_etag_from_sql_matches_the_rust_sha256_format() {
    use crate::domain::catalog_media::brand_logo_if_changed;
    use sha2::{Digest, Sha256};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let logo: Vec<u8> = b"\x89PNG\r\n\x1a\netag-probe".to_vec();
    sqlx::query(
        "INSERT INTO brands (id, name, logo, logo_mime) VALUES ('etag-brand', 'Etag', $1, 'image/png')",
    )
    .bind(&logo)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO brands (id, name) VALUES ('bare-brand', 'Bare')")
        .execute(&pool)
        .await
        .unwrap();
    let expected = format!("\"{}\"", hex::encode(Sha256::digest(&logo)));

    let full = brand_logo_if_changed(&pool, "etag-brand", None)
        .await
        .unwrap();
    assert_eq!(full.etag, expected);
    assert_eq!(full.mime, "image/png");
    assert_eq!(full.bytes.as_deref(), Some(logo.as_slice()));

    let stale = brand_logo_if_changed(&pool, "etag-brand", Some("\"other\""))
        .await
        .unwrap();
    assert_eq!(stale.bytes.as_deref(), Some(logo.as_slice()));

    let current = brand_logo_if_changed(&pool, "etag-brand", Some(&expected))
        .await
        .unwrap();
    assert_eq!(current.etag, expected);
    assert!(current.bytes.is_none());

    assert!(
        brand_logo_if_changed(&pool, "bare-brand", None)
            .await
            .is_err()
    );
    assert!(
        brand_logo_if_changed(&pool, "missing-brand", None)
            .await
            .is_err()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn numeric_sql_roundtrip_through_postgres() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    let original = crate::parse_numeric("12.50").unwrap();
    let roundtrip: Decimal = sqlx::query_scalar("SELECT $1::numeric")
        .bind(original)
        .fetch_one(&pool)
        .await
        .expect("NUMERIC roundtrip query");
    assert_eq!(roundtrip, original);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn base_unit_snapshot_serializes_with_first_history_assignment() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;

    sqlx::query("INSERT INTO products (id, name) VALUES ('race-product', 'Race product')")
        .execute(&pool)
        .await
        .expect("race product");
    sqlx::query(
        "INSERT INTO catalog_base_units (id, name, symbol)
         VALUES ('race-each', 'Race each', 'rea'), ('race-gram', 'Race gram', 'rg')",
    )
    .execute(&pool)
    .await
    .expect("race units");
    sqlx::query(
        "INSERT INTO variants (
            id, product_id, sku, name, tracking_mode, condition_default, base_unit_id
         ) VALUES (
            'race-variant', 'race-product', 'RACE-UNIT-1', 'Race variant',
            'quantity', 'new', 'race-each'
         )",
    )
    .execute(&pool)
    .await
    .expect("race variant");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number)
         VALUES ('race-document', 'inventory_adjustment', 'draft', 'RACE-UNIT-1')",
    )
    .execute(&pool)
    .await
    .expect("race document");

    let mut posting_tx = pool.begin().await.expect("posting transaction");
    let identity = crate::domain::ledger::capture_line_identity(
        &mut posting_tx,
        Some("race-variant"),
        None,
        None,
    )
    .await
    .expect("capture identity while locking variant");
    assert_eq!(identity["base_unit_symbol"], "rea");

    let assignment_pool = pool.clone();
    let (assignment_started_tx, assignment_started_rx) = tokio::sync::oneshot::channel();
    let assignment = tokio::spawn(async move {
        let mut connection = assignment_pool
            .acquire()
            .await
            .expect("assignment connection");
        let backend_pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(&mut *connection)
            .await
            .expect("assignment backend pid");
        assignment_started_tx
            .send(backend_pid)
            .expect("report assignment backend pid");
        sqlx::query(
            "UPDATE variants SET base_unit_id = 'race-gram', updated_at = now()
             WHERE id = 'race-variant'",
        )
        .execute(&mut *connection)
        .await
    });
    let assignment_pid = assignment_started_rx.await.expect("assignment started");

    let wait_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let waiting: bool = sqlx::query_scalar(
            "SELECT wait_event_type = 'Lock'
             FROM pg_stat_activity
             WHERE pid = $1",
        )
        .bind(assignment_pid)
        .fetch_optional(&pool)
        .await
        .expect("assignment wait state")
        .unwrap_or(false);
        if waiting {
            break;
        }
        assert!(
            tokio::time::Instant::now() < wait_deadline,
            "unit assignment did not block behind the captured variant identity"
        );
        tokio::task::yield_now().await;
    }

    crate::domain::ledger::insert_document_line_snapshot(
        &mut posting_tx,
        "race-document",
        1,
        "accessory",
        Some("race-variant"),
        None,
        None,
        Decimal::ONE,
        Decimal::ONE,
        Some(Decimal::ONE),
        Decimal::ONE,
        "",
        Some(identity),
    )
    .await
    .expect("insert first document history");
    posting_tx.commit().await.expect("commit first history");

    let assignment_error = assignment
        .await
        .expect("assignment task")
        .expect_err("assignment must fail after first history commits");
    let constraint = assignment_error
        .as_database_error()
        .and_then(|error| error.constraint());
    assert_eq!(constraint, Some("variants_base_unit_history_lock"));

    let saved_symbol: String = sqlx::query_scalar(
        "SELECT identity_snapshot->>'base_unit_symbol'
         FROM document_lines
         WHERE document_id = 'race-document'",
    )
    .fetch_one(&pool)
    .await
    .expect("saved unit snapshot");
    assert_eq!(saved_symbol, "rea");
    let current_unit: String =
        sqlx::query_scalar("SELECT base_unit_id FROM variants WHERE id = 'race-variant'")
            .fetch_one(&pool)
            .await
            .expect("current unit");
    assert_eq!(current_unit, "race-each");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn readiness_recovers_after_database_starts_without_api_restart() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn_dedicated();
    assert!(
        is_owned_container_name(&postgres.name),
        "recovery lifecycle must target only the owned ephemeral container"
    );
    assert_ne!(postgres.name, DEVELOPER_POSTGRES_CONTAINER);

    let pool = postgres.migrated_pool().await;
    let database = DatabaseState::Configured(pool);
    assert!(
        matches!(database, DatabaseState::Configured(_)),
        "lazy pool must exist while database is down"
    );
    let router = app(AppState::for_tests(database));
    wait_until_ready(&router).await;

    postgres.stop();

    let down = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        call(router.clone(), "/api/ready"),
    )
    .await
    .expect("down probe timed out");
    assert_eq!(down.status(), StatusCode::SERVICE_UNAVAILABLE);
    let down_body = json_body(down).await;
    assert_eq!(down_body["ready"], false);
    assert_eq!(down_body["database"], "unreachable");

    postgres.start();
    wait_until_ready(&router).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn migrate_auth_settings_catalog_and_posting_core() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;

    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let again = bootstrap_owner(&pool, "owner", "correct-horse-battery").await;
    assert!(again.is_err(), "bootstrap is one-time");

    let denied = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"owner","password":"correct-horse-battery"}),
            None,
            false,
        ),
    )
    .await;
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);

    let login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"owner","password":"correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK);
    let cookies = cookies_from(&login);
    assert!(!cookies.csrf.is_empty());
    assert!(cookies.cookie_header.contains("khanect_session="));

    let me = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/auth/me")
                .header("cookie", &cookies.cookie_header)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(me.status(), StatusCode::OK);
    let me_body = json_body(me).await;
    assert_eq!(me_body["username"], "owner");
    assert_eq!(me_body["role"], "owner");

    let settings = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/settings")
                .header("cookie", &cookies.cookie_header)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let settings_body = json_body(settings).await;
    assert_eq!(settings_body["base_currency"], "QAR");
    assert_eq!(settings_body["tax_status"], "not_configured");
    assert_eq!(settings_body["tax_applied"], false);
    assert_eq!(settings_body["compliance_certified"], false);
    assert_eq!(settings_body["not_legal_guidance"], true);
    assert_eq!(
        settings_body["accessory_cost_policy_status"],
        "provisional_review_before_business_use"
    );
    assert_eq!(settings_body["business_profile"], "electronics");
    assert_eq!(settings_body["capabilities"]["device_identity"], true);

    let create_user = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "till",
                "password": "cashier-pass-1",
                "role": "cashier"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(create_user.status(), StatusCode::CREATED);

    let cashier_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"till","password":"cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    let cashier = cookies_from(&cashier_login);
    let forbidden = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/settings",
            serde_json::json!({"shop_name":"Nope"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

    let incompatible_capabilities = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/settings",
            serde_json::json!({
                "business_profile": "general_retail",
                "capabilities": {
                    "device_identity": false,
                    "trade_ins": true,
                    "warranties": false,
                    "immediate_services": true
                }
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(incompatible_capabilities.status(), StatusCode::BAD_REQUEST);

    let retail_profile = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/settings",
            serde_json::json!({"business_profile": "general_retail"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(retail_profile.status(), StatusCode::OK);
    let retail_profile_body = json_body(retail_profile).await;
    assert_eq!(retail_profile_body["business_profile"], "general_retail");
    assert_eq!(
        retail_profile_body["capabilities"]["device_identity"],
        false
    );
    assert_eq!(
        retail_profile_body["capabilities"]["immediate_services"],
        true
    );

    let party = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/parties",
            serde_json::json!({
                "display_name": "Trade-in customer",
                "is_customer": true,
                "is_supplier": true
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(party.status(), StatusCode::CREATED);

    let category = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/categories",
            serde_json::json!({"name":"Phones"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(category.status(), StatusCode::CREATED);
    let category_id = json_body(category).await["id"].as_str().unwrap().to_owned();

    let product = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/products",
            serde_json::json!({
                "name":"Phone X",
                "brand":"Acme",
                "category_id":category_id,
                "attributes":[
                    {"name":" Color ","value":" Black "},
                    {"name":"Storage","value":"128 GB"}
                ]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(product.status(), StatusCode::CREATED);
    let product_body = json_body(product).await;
    assert_eq!(product_body["category_name"], "Phones");
    assert_eq!(product_body["attributes"][0]["name"], "Color");
    assert_eq!(product_body["attributes"][0]["value"], "Black");
    let product_id = product_body["id"].as_str().unwrap();

    let partial_product_update = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/products/{product_id}"),
            serde_json::json!({"name":"Phone X Updated"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(partial_product_update.status(), StatusCode::OK);
    let partial_product_body = json_body(partial_product_update).await;
    assert_eq!(partial_product_body["category_name"], "Phones");
    assert_eq!(partial_product_body["attributes"][1]["value"], "128 GB");

    // With IMEI tracking off, a new device item is refused; switching back
    // to electronics turns tracking on again.
    let phone_while_off = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "PHONE-X-128",
                "name": "128GB",
                "tracking_mode": "serialized",
                "condition_default": "new",
                "required_identifier_kind": "imei"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(phone_while_off.status(), StatusCode::CONFLICT);
    assert!(
        json_body(phone_while_off).await["error"]["message"]
            .as_str()
            .unwrap()
            .contains("IMEI and serial number tracking is turned off")
    );
    let electronics_again = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/settings",
            serde_json::json!({"business_profile": "electronics"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(electronics_again.status(), StatusCode::OK);

    let phone = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "PHONE-X-128",
                "barcode": "0012345678905",
                "name": "128GB",
                "tracking_mode": "serialized",
                "condition_default": "new",
                "required_identifier_kind": "imei"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(phone.status(), StatusCode::CREATED);
    let phone_body = json_body(phone).await;
    assert_eq!(phone_body["barcode"], "0012345678905");

    let barcode_lookup = send(
        router.clone(),
        json_request(
            Method::GET,
            "/api/catalog/barcodes/0012345678905",
            serde_json::json!({}),
            Some(&cashier),
            false,
        ),
    )
    .await;
    assert_eq!(barcode_lookup.status(), StatusCode::OK);
    assert_eq!(json_body(barcode_lookup).await["sku"], "PHONE-X-128");

    let accessory = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "CASE-01",
                "barcode": "0012345678905",
                "name": "Case",
                "tracking_mode": "quantity",
                "condition_default": "new"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(accessory.status(), StatusCode::CONFLICT);

    let accessory = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "CASE-01",
                "barcode": "0098765432105",
                "name": "Case",
                "tracking_mode": "quantity",
                "condition_default": "new"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(accessory.status(), StatusCode::CREATED);
    let accessory_body = json_body(accessory).await;
    let accessory_id = accessory_body["id"].as_str().unwrap().to_owned();
    assert!(accessory_body["base_unit_id"].is_null());
    assert!(accessory_body["base_unit_symbol"].is_null());

    let denied_unit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/base-units",
            serde_json::json!({"name":"Each","symbol":"ea"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(denied_unit.status(), StatusCode::FORBIDDEN);

    let each_unit = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/catalog/base-units",
                serde_json::json!({"name":"Each","symbol":"ea"}),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let each_unit_id = each_unit["id"].as_str().unwrap().to_owned();
    let gram_unit = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/catalog/base-units",
                serde_json::json!({"name":"Gram","symbol":"g"}),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    let gram_unit_id = gram_unit["id"].as_str().unwrap().to_owned();

    let serialized_unit = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!(
                "/api/variants/{}/base-unit",
                phone_body["id"].as_str().unwrap()
            ),
            serde_json::json!({"base_unit_id":each_unit_id}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(serialized_unit.status(), StatusCode::BAD_REQUEST);

    let assigned_each = json_body(
        send(
            router.clone(),
            json_request(
                Method::PATCH,
                &format!("/api/variants/{accessory_id}/base-unit"),
                serde_json::json!({"base_unit_id":each_unit_id}),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    assert_eq!(assigned_each["base_unit_symbol"], "ea");

    let deactivate_referenced = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/catalog/base-units/{each_unit_id}"),
            serde_json::json!({"is_active":false}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(deactivate_referenced.status(), StatusCode::CONFLICT);

    let assigned_gram = json_body(
        send(
            router.clone(),
            json_request(
                Method::PATCH,
                &format!("/api/variants/{accessory_id}/base-unit"),
                serde_json::json!({"base_unit_id":gram_unit_id}),
                Some(&cookies),
                true,
            ),
        )
        .await,
    )
    .await;
    assert_eq!(assigned_gram["base_unit_symbol"], "g");

    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    sqlx::query(
        "INSERT INTO stock_cost_events
         (id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
          location_id, location_provenance)
         SELECT 'unit-lock-event', now(), $1, 1, 1, 1, 'opening', current_location_id,
                'captured_current_shop'
         FROM shop_settings WHERE id = 1",
    )
    .bind(&accessory_id)
    .execute(&mut *fixture)
    .await
    .expect("unit assignment history event");
    fixture
        .commit()
        .await
        .expect("commit unit assignment history event");

    let change_after_history = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/variants/{accessory_id}/base-unit"),
            serde_json::json!({"base_unit_id":each_unit_id}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(change_after_history.status(), StatusCode::CONFLICT);

    let cashier_units =
        json_body(get_authed(router.clone(), "/api/catalog/base-units", &cashier).await).await;
    assert_eq!(cashier_units.as_array().unwrap().len(), 2);

    let denied_import = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/preview",
            serde_json::json!({"rows":[]}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(denied_import.status(), StatusCode::FORBIDDEN);

    let invalid_import_rows = serde_json::json!([
        {
            "row_number":2,"product_name":"Import chair","brand":"Acme","category":"",
            "sku":"IMPORT-ATOMIC-1","barcode":"0000000000101","variant_name":"Black",
            "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
            "attributes":[{"name":"Color","value":"Black"}]
        },
        {
            "row_number":3,"product_name":"Import chair","brand":"Acme","category":"",
            "sku":"CASE-01","barcode":"0098765432105","variant_name":"Blue",
            "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
            "attributes":[{"name":"Color","value":"Black"}]
        },
        {
            "row_number":4,"product_name":"Import chair","brand":"Acme","category":"",
            "sku":"IMPORT-ATOMIC-1","barcode":"0000000000101","variant_name":"White",
            "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
            "attributes":[{"name":"Color","value":"Black"}]
        }
    ]);
    let invalid_preview = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/preview",
            serde_json::json!({"rows":invalid_import_rows.clone()}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(invalid_preview.status(), StatusCode::OK);
    let invalid_preview_body = json_body(invalid_preview).await;
    assert_eq!(invalid_preview_body["error_count"], 4);
    let invalid_commit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/commit",
            serde_json::json!({
                "idempotency_key":"invalid-atomic-import",
                "preview_token":invalid_preview_body["preview_token"],
                "rows":invalid_import_rows
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(invalid_commit.status(), StatusCode::CONFLICT);
    let atomic_variant_count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM variants WHERE sku = 'IMPORT-ATOMIC-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(atomic_variant_count, 0);

    // Sizes and colors: saved with their names, never the same mix twice.
    let shirt = |number: usize, size: &str, color: &str| {
        serde_json::json!({
            "row_number":number,"product_name":"Linen shirt","brand":"Acme",
            "sku":format!("SHIRT-{number}"),"variant_name":format!("{size} · {color}"),
            "tracking_mode":"quantity","condition_default":"new",
            "variations":[{"name":"Size","value":size},{"name":"Color","value":color}]
        })
    };
    for (key, rows, saves) in [
        (
            "shirt-first",
            vec![shirt(1, "S", "White"), shirt(2, "M", "White")],
            true,
        ),
        ("shirt-again", vec![shirt(3, "m", "white")], false),
        ("shirt-more", vec![shirt(4, "S", "Blue")], true),
    ] {
        let preview = json_body(
            send(
                router.clone(),
                json_request(
                    Method::POST,
                    "/api/catalog/imports/preview",
                    serde_json::json!({"rows": rows.clone()}),
                    Some(&cookies),
                    true,
                ),
            )
            .await,
        )
        .await;
        assert_eq!(
            preview["error_count"],
            if saves { 0 } else { 1 },
            "{key}: {preview}"
        );
        let commit = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/catalog/imports/commit",
                serde_json::json!({
                    "idempotency_key":key,"preview_token":preview["preview_token"],"rows":rows
                }),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(commit.status().is_success(), saves, "{key}");
    }
    let shirts: (Vec<String>, i64) = sqlx::query_as(
        "SELECT p.variation_names, count(v.id) FROM products p
         JOIN variants v ON v.product_id = p.id AND v.variation_2 IS NOT NULL
         WHERE p.name = 'Linen shirt' GROUP BY p.id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(shirts, (vec!["Size".to_owned(), "Color".to_owned()], 3));
    // Correcting one value renames the item, and cannot copy another.
    let blue: String = sqlx::query_scalar("SELECT id FROM variants WHERE sku = 'SHIRT-4'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for (values, status) in [
        (serde_json::json!(["s", "WHITE"]), StatusCode::CONFLICT),
        (serde_json::json!(["S"]), StatusCode::BAD_REQUEST),
        (serde_json::json!(["S", "Navy"]), StatusCode::OK),
    ] {
        let patched = send(
            router.clone(),
            json_request(
                Method::PATCH,
                &format!("/api/variants/{blue}"),
                serde_json::json!({"variation_values": values}),
                Some(&cookies),
                true,
            ),
        )
        .await;
        assert_eq!(patched.status(), status);
    }
    let name: String = sqlx::query_scalar("SELECT name FROM variants WHERE id = $1")
        .bind(&blue)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(name, "S · Navy");

    let import_rows = serde_json::json!([
        {
            "row_number":2,"product_name":"Imported chair","brand":"Acme","category":"",
            "sku":"IMPORT-CHAIR-BLK","barcode":"0000000000201","variant_name":"Black",
            "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
            "base_unit_symbol":"g",
            "attributes":[{"name":"Material","value":"Mesh"}]
        },
        {
            "row_number":3,"product_name":"Imported chair","brand":"Acme","category":"",
            "sku":"IMPORT-CHAIR-BLU","barcode":"0000000000202","variant_name":"Blue",
            "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
            "attributes":[{"name":"Material","value":"Mesh"}]
        }
    ]);
    let import_preview = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/preview",
            serde_json::json!({"rows":import_rows.clone()}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(import_preview.status(), StatusCode::OK);
    let import_preview_body = json_body(import_preview).await;
    assert_eq!(import_preview_body["error_count"], 0);
    assert_eq!(import_preview_body["product_create_count"], 1);
    let import_commit_body = serde_json::json!({
        "idempotency_key":"catalog-import-1",
        "preview_token":import_preview_body["preview_token"],
        "rows":import_rows
    });
    let denied_commit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/commit",
            import_commit_body.clone(),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(denied_commit.status(), StatusCode::FORBIDDEN);
    let import_commit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/commit",
            import_commit_body.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(import_commit.status(), StatusCode::CREATED);
    let import_result = json_body(import_commit).await;
    assert_eq!(import_result["products_created"], 1);
    assert_eq!(import_result["variants_created"], 2);
    assert_eq!(import_result["replayed"], false);
    let imported_barcode = send(
        router.clone(),
        json_request(
            Method::GET,
            "/api/catalog/barcodes/0000000000201",
            serde_json::json!({}),
            Some(&cashier),
            false,
        ),
    )
    .await;
    assert_eq!(imported_barcode.status(), StatusCode::OK);
    let imported_barcode_body = json_body(imported_barcode).await;
    assert_eq!(imported_barcode_body["sku"], "IMPORT-CHAIR-BLK");
    assert_eq!(imported_barcode_body["base_unit_symbol"], "g");

    let imported_without_unit = json_body(
        get_authed(
            router.clone(),
            "/api/catalog/barcodes/0000000000202",
            &cashier,
        )
        .await,
    )
    .await;
    assert!(imported_without_unit["base_unit_id"].is_null());
    let import_replay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/commit",
            import_commit_body,
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(import_replay.status(), StatusCode::CREATED);
    assert_eq!(json_body(import_replay).await["replayed"], true);

    let changed_rows = serde_json::json!([{
        "row_number":2,"product_name":"Other item","brand":"Acme","category":"",
        "sku":"IMPORT-OTHER","barcode":"0000000000301","variant_name":"Default",
        "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
        "attributes":[]
    }]);
    let changed_preview = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/preview",
            serde_json::json!({"rows":changed_rows.clone()}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    let changed_preview_body = json_body(changed_preview).await;
    let mismatch = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/commit",
            serde_json::json!({
                "idempotency_key":"catalog-import-1",
                "preview_token":changed_preview_body["preview_token"],
                "rows":changed_rows
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);
    assert_eq!(
        json_body(mismatch).await["error"]["code"],
        "idempotency_mismatch"
    );

    let stale_rows = serde_json::json!([{
        "row_number":2,"product_name":"Stale import product","brand":"Acme","category":"",
        "sku":"STALE-SKU","barcode":"0000000000401","variant_name":"Default",
        "tracking_mode":"quantity","condition_default":"new","required_identifier_kind":"",
        "attributes":[]
    }]);
    let stale_preview = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/preview",
            serde_json::json!({"rows":stale_rows.clone()}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    let stale_preview_body = json_body(stale_preview).await;
    assert_eq!(stale_preview_body["error_count"], 0);
    let conflicting_variant = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku":"STALE-SKU","barcode":"0000000000499","name":"Conflict",
                "tracking_mode":"quantity","condition_default":"new"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(conflicting_variant.status(), StatusCode::CREATED);
    let stale_commit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/imports/commit",
            serde_json::json!({
                "idempotency_key":"catalog-import-stale",
                "preview_token":stale_preview_body["preview_token"],
                "rows":stale_rows
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(stale_commit.status(), StatusCode::CONFLICT);
    let stale_product_count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM products WHERE name = 'Stale import product'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(stale_product_count, 0);

    let accounts = router
        .clone()
        .oneshot(
            axum::http::Request::builder()
                .uri("/api/accounts")
                .header("cookie", &cookies.cookie_header)
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let accounts_body = json_body(accounts).await;
    assert!(accounts_body.as_array().unwrap().len() >= 20);
    let cash_id = accounts_body
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "cash")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let opex_id = accounts_body
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "opex")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let ar_id = accounts_body
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "ar")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    let period = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/periods",
            serde_json::json!({
                "name": "2026-01",
                "starts_on": "1900-01-01",
                "ends_on": "2200-12-31"
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(period.status(), StatusCode::CREATED);
    let period_id = json_body(period).await["id"].as_str().unwrap().to_string();

    let unbalanced = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/journals",
            serde_json::json!({
                "idempotency_key": "j1",
                "period_id": period_id,
                "memo": "unbalanced",
                "lines": [
                    {"account_id": cash_id, "debit": "10.00", "credit": "0.00"},
                    {"account_id": opex_id, "debit": "0.00", "credit": "9.00"}
                ]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(unbalanced.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        json_body(unbalanced).await["error"]["code"],
        "unbalanced_journal"
    );

    let control = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/journals",
            serde_json::json!({
                "idempotency_key": "j-control",
                "period_id": period_id,
                "lines": [
                    {"account_id": ar_id, "debit": "10.00", "credit": "0.00"},
                    {"account_id": opex_id, "debit": "0.00", "credit": "10.00"}
                ]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(control.status(), StatusCode::FORBIDDEN);

    let journal_body = serde_json::json!({
        "idempotency_key": "expense-1",
        "period_id": period_id,
        "memo": "cables",
        "lines": [
            {"account_id": opex_id, "debit": "25.00", "credit": "0.00"},
            {"account_id": cash_id, "debit": "0.00", "credit": "25.00"}
        ]
    });
    let posted = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/journals",
            journal_body.clone(),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(posted.status(), StatusCode::CREATED);
    let posted_body = json_body(posted).await;
    let journal_id = posted_body["id"].as_str().unwrap().to_string();
    assert_eq!(posted_body["lines"][0]["debit"], "25.00");

    let replay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/journals",
            journal_body,
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::CREATED);
    assert_eq!(json_body(replay).await["id"], journal_id);

    let mismatch = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/journals",
            serde_json::json!({
                "idempotency_key": "expense-1",
                "period_id": period_id,
                "memo": "changed",
                "lines": [
                    {"account_id": opex_id, "debit": "30.00", "credit": "0.00"},
                    {"account_id": cash_id, "debit": "0.00", "credit": "30.00"}
                ]
            }),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);
    assert_eq!(
        json_body(mismatch).await["error"]["code"],
        "idempotency_mismatch"
    );

    assert!(journal_is_immutable(&pool, &journal_id).await);

    let closed = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/periods/{period_id}/close"),
            serde_json::json!({}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(closed.status(), StatusCode::OK);

    let after_close = post_accountant_journal(
        &pool,
        me_body["id"].as_str().unwrap(),
        PostJournalRequest {
            idempotency_key: "after-close".into(),
            period_id: period_id.clone(),
            memo: None,
            lines: vec![
                JournalLineInput {
                    account_id: opex_id.clone(),
                    debit: "1.00".into(),
                    credit: "0.00".into(),
                    party_id: None,
                    memo: None,
                },
                JournalLineInput {
                    account_id: cash_id,
                    debit: "0.00".into(),
                    credit: "1.00".into(),
                    party_id: None,
                    memo: None,
                },
            ],
        },
    )
    .await
    .unwrap_err();
    assert_eq!(after_close.code, "period_closed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn open_period_list_is_cashier_safe_and_full_list_stays_books_only() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "period_owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"period_owner","password":"correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(owner_login.status(), StatusCode::OK);
    let owner = cookies_from(&owner_login);
    let create_cashier = send(router.clone(), json_request(Method::POST, "/api/users", serde_json::json!({"username":"period_cashier","password":"cashier-pass-1","role":"cashier"}), Some(&owner), true)).await;
    assert_eq!(create_cashier.status(), StatusCode::CREATED);
    let cashier_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"period_cashier","password":"cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(cashier_login.status(), StatusCode::OK);
    let cashier = cookies_from(&cashier_login);
    let created = send(router.clone(), json_request(Method::POST, "/api/periods", serde_json::json!({"name":"Open period","starts_on":"2026-01-01","ends_on":"2026-01-31"}), Some(&owner), true)).await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let open_id = json_body(created).await["id"].as_str().unwrap().to_string();
    sqlx::query("INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id, closed_at, closed_by_user_id) VALUES ('closed-period', 'Closed period', '2025-01-01', '2025-01-31', 'closed', (SELECT id FROM users WHERE username = 'period_owner'), now(), (SELECT id FROM users WHERE username = 'period_owner'))").execute(&pool).await.expect("closed fixture");
    let unauth = call(router.clone(), "/api/periods/open").await;
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);
    let open = get_authed(router.clone(), "/api/periods/open", &cashier).await;
    assert_eq!(open.status(), StatusCode::OK);
    let rows = json_body(open).await;
    let rows = rows.as_array().expect("array");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], open_id);
    let keys: std::collections::BTreeSet<_> = rows[0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        ["ends_on", "id", "name", "starts_on"].into_iter().collect()
    );
    let cashier_full = get_authed(router.clone(), "/api/periods", &cashier).await;
    assert_eq!(cashier_full.status(), StatusCode::FORBIDDEN);
    let owner_full = get_authed(router, "/api/periods", &owner).await;
    assert_eq!(owner_full.status(), StatusCode::OK);
}

use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use sqlx::postgres::PgPoolOptions;

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

type PurchaseOrderUpgradeState = (
    String,
    String,
    i32,
    String,
    String,
    String,
    Decimal,
    Decimal,
);

async fn login(router: axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router,
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK, "login {username}");
    cookies_from(&response)
}

async fn post(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router,
        json_request(Method::POST, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn put(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router,
        json_request(Method::PUT, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

fn account_id(accounts: &serde_json::Value, purpose: &str) -> String {
    accounts
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == purpose)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

fn tb_purpose(tb: &serde_json::Value, purpose: &str) -> (String, String) {
    let row = tb["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == purpose)
        .unwrap();
    (
        row["debit"].as_str().unwrap().to_string(),
        row["credit"].as_str().unwrap().to_string(),
    )
}

async fn wait_for_backend_lock(pool: &sqlx::PgPool, backend_pid: i32) {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let waiting: bool = sqlx::query_scalar(
            "SELECT COALESCE(wait_event_type = 'Lock', FALSE)
             FROM pg_stat_activity WHERE pid = $1",
        )
        .bind(backend_pid)
        .fetch_optional(pool)
        .await
        .expect("backend wait state")
        .unwrap_or(false);
        if waiting {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "backend {backend_pid} did not wait on the expected lock"
        );
        tokio::task::yield_now().await;
    }
}

async fn single_backend_pool(database_url: &str) -> (sqlx::PgPool, i32) {
    let pool = PgPoolOptions::new()
        .min_connections(1)
        .max_connections(1)
        .connect(database_url)
        .await
        .expect("single-backend pool");
    let backend_pid = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&pool)
        .await
        .expect("single-backend pid");
    (pool, backend_pid)
}

async fn confirm_single_line_order(
    pool: &sqlx::PgPool,
    actor_id: &str,
    key: &str,
    supplier_id: &str,
    variant_id: &str,
) -> crate::domain::purchase_orders::PurchaseOrderView {
    use crate::domain::purchase_orders::{
        PurchaseOrderCreate, PurchaseOrderLineWrite, PurchaseOrderTransition,
        confirm_purchase_order, create_purchase_order,
    };

    let draft = create_purchase_order(
        pool,
        actor_id,
        PurchaseOrderCreate {
            idempotency_key: key.into(),
            supplier_id: supplier_id.into(),
            supplier_reference: None,
            memo: Some("receiving semantics regression".into()),
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: variant_id.into(),
                quantity: "1".into(),
                unit_cost: "7.25".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("semantic order draft");
    confirm_purchase_order(
        pool,
        actor_id,
        &draft.id,
        PurchaseOrderTransition {
            expected_version: draft.version,
        },
    )
    .await
    .expect("semantic order confirmation")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn inventory_location_concurrency_preserves_single_shop_truth() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "location_race_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'location_race_owner'")
            .fetch_one(&pool)
            .await
            .expect("race owner id");

    let alternate = crate::domain::locations::create_location(
        &pool,
        &actor_id,
        crate::domain::locations::CreateLocation {
            code: "RACE-1".into(),
            name: "Race location one".into(),
            is_current: None,
        },
    )
    .await
    .expect("alternate location");
    sqlx::query("INSERT INTO products (id, name) VALUES ('location-race-product', 'Race stock')")
        .execute(&pool)
        .await
        .expect("race product");
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
         VALUES ('location-race-variant', 'location-race-product', 'LOC-RACE-1',
                 'Race stock', 'quantity', 'new')",
    )
    .execute(&pool)
    .await
    .expect("race variant");

    // Switch-first ordering: the trigger's SHARE table lock makes the first
    // stock insertion wait until the selected current location commits.
    let mut switch_tx = pool.begin().await.expect("switch-first transaction");
    sqlx::query("UPDATE shop_settings SET current_location_id = $1 WHERE id = 1")
        .bind(&alternate.id)
        .execute(&mut *switch_tx)
        .await
        .expect("switch current before stock");
    let insert_pool = pool.clone();
    let (insert_pid_tx, insert_pid_rx) = tokio::sync::oneshot::channel();
    let insert = tokio::spawn(async move {
        let mut tx = crate::test_support::fixture_transaction(&insert_pool).await;
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(&mut *tx)
            .await
            .expect("insert pid");
        insert_pid_tx.send(pid).expect("send insert pid");
        sqlx::query(
            "INSERT INTO stock_cost_events (
                id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
                location_id, location_provenance
             ) SELECT 'location-race-stock-1', now(), 'location-race-variant', 1, 5, 5,
                      'opening', current_location_id, 'captured_current_shop'
               FROM shop_settings WHERE id = 1",
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    });
    let insert_pid = insert_pid_rx.await.expect("receive insert pid");
    wait_for_backend_lock(&pool, insert_pid).await;
    switch_tx.commit().await.expect("commit switch first");
    insert
        .await
        .expect("insert task")
        .expect("insert after switch");
    let current_after_switch: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
            .fetch_one(&pool)
            .await
            .expect("current after switch-first");
    assert_eq!(current_after_switch, alternate.id);

    // Reset this disposable fixture so the opposite ordering starts without
    // prior history. Stock-first must then make the switch fail after waiting.
    sqlx::query("DELETE FROM stock_cost_events")
        .execute(&pool)
        .await
        .expect("clear switch-first fixture");
    sqlx::query("UPDATE shop_settings SET current_location_id = 'loc_current_shop' WHERE id = 1")
        .execute(&pool)
        .await
        .expect("restore current fixture");
    let mut stock_tx = crate::test_support::fixture_transaction(&pool).await;
    sqlx::query(
        "INSERT INTO stock_cost_events (
            id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
            location_id, location_provenance
         ) SELECT 'location-race-stock-2', now(), 'location-race-variant', 1, 5, 5,
                  'opening', current_location_id, 'captured_current_shop'
           FROM shop_settings WHERE id = 1",
    )
    .execute(&mut *stock_tx)
    .await
    .expect("hold first stock insertion");
    let update_pool = pool.clone();
    let alternate_id = alternate.id.clone();
    let (update_pid_tx, update_pid_rx) = tokio::sync::oneshot::channel();
    let update = tokio::spawn(async move {
        let mut connection = update_pool.acquire().await.expect("update connection");
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(&mut *connection)
            .await
            .expect("update pid");
        update_pid_tx.send(pid).expect("send update pid");
        sqlx::query("UPDATE shop_settings SET current_location_id = $1 WHERE id = 1")
            .bind(alternate_id)
            .execute(&mut *connection)
            .await
    });
    let update_pid = update_pid_rx.await.expect("receive update pid");
    wait_for_backend_lock(&pool, update_pid).await;
    stock_tx.commit().await.expect("commit stock first");
    let update_error = update
        .await
        .expect("update task")
        .expect_err("switch must fail after first stock commits");
    assert_eq!(
        update_error
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("shop_settings_location_change_after_stock_history")
    );
    let current_after_stock: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
            .fetch_one(&pool)
            .await
            .expect("current after stock-first");
    assert_eq!(current_after_stock, "loc_current_shop");

    sqlx::query("DELETE FROM stock_cost_events")
        .execute(&pool)
        .await
        .expect("clear stock-first fixture");
    let selection_first = crate::domain::locations::create_location(
        &pool,
        &actor_id,
        crate::domain::locations::CreateLocation {
            code: "SELECT-1".into(),
            name: "Selection first".into(),
            is_current: None,
        },
    )
    .await
    .expect("selection-first location");
    let mut blocker = pool.begin().await.expect("selection blocker");
    crate::domain::locations::lock_location_state(&mut blocker)
        .await
        .expect("block location-state changes");
    let (select_pool, select_pid) = single_backend_pool(&postgres.url).await;
    let select_actor = actor_id.clone();
    let select_id = selection_first.id.clone();
    let select_task = tokio::spawn(async move {
        crate::domain::locations::update_location(
            &select_pool,
            &select_actor,
            &select_id,
            crate::domain::locations::UpdateLocation {
                code: None,
                name: None,
                is_active: None,
                is_current: Some(true),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, select_pid).await;
    let (deactivate_pool, deactivate_pid) = single_backend_pool(&postgres.url).await;
    let deactivate_actor = actor_id.clone();
    let deactivate_id = selection_first.id.clone();
    let deactivate_task = tokio::spawn(async move {
        crate::domain::locations::update_location(
            &deactivate_pool,
            &deactivate_actor,
            &deactivate_id,
            crate::domain::locations::UpdateLocation {
                code: None,
                name: None,
                is_active: Some(false),
                is_current: None,
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, deactivate_pid).await;
    blocker
        .commit()
        .await
        .expect("release selection-first blocker");
    assert!(select_task.await.expect("selection task").is_ok());
    assert_eq!(
        deactivate_task
            .await
            .expect("deactivation task")
            .expect_err("selected location cannot deactivate")
            .status,
        StatusCode::CONFLICT
    );

    let deactivation_first = crate::domain::locations::create_location(
        &pool,
        &actor_id,
        crate::domain::locations::CreateLocation {
            code: "DEACT-1".into(),
            name: "Deactivation first".into(),
            is_current: None,
        },
    )
    .await
    .expect("deactivation-first location");
    let mut blocker = pool.begin().await.expect("deactivation blocker");
    crate::domain::locations::lock_location_state(&mut blocker)
        .await
        .expect("block location-state changes");
    let (deactivate_pool, deactivate_pid) = single_backend_pool(&postgres.url).await;
    let deactivate_actor = actor_id.clone();
    let deactivate_id = deactivation_first.id.clone();
    let deactivate_task = tokio::spawn(async move {
        crate::domain::locations::update_location(
            &deactivate_pool,
            &deactivate_actor,
            &deactivate_id,
            crate::domain::locations::UpdateLocation {
                code: None,
                name: None,
                is_active: Some(false),
                is_current: None,
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, deactivate_pid).await;
    let (select_pool, select_pid) = single_backend_pool(&postgres.url).await;
    let select_actor = actor_id.clone();
    let select_id = deactivation_first.id.clone();
    let select_task = tokio::spawn(async move {
        crate::domain::locations::update_location(
            &select_pool,
            &select_actor,
            &select_id,
            crate::domain::locations::UpdateLocation {
                code: None,
                name: None,
                is_active: None,
                is_current: Some(true),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, select_pid).await;
    blocker
        .commit()
        .await
        .expect("release deactivation-first blocker");
    assert!(deactivate_task.await.expect("deactivation task").is_ok());
    assert_eq!(
        select_task
            .await
            .expect("selection task")
            .expect_err("inactive location cannot become current")
            .status,
        StatusCode::BAD_REQUEST
    );

    let direct_selection_first = crate::domain::locations::create_location(
        &pool,
        &actor_id,
        crate::domain::locations::CreateLocation {
            code: "DIRECT-1".into(),
            name: "Direct selection first".into(),
            is_current: None,
        },
    )
    .await
    .expect("direct selection-first location");
    let mut blocker = pool.begin().await.expect("direct selection blocker");
    crate::domain::locations::lock_location_state(&mut blocker)
        .await
        .expect("block direct location-state changes");
    let (direct_select_pool, direct_select_pid) = single_backend_pool(&postgres.url).await;
    let direct_select_id = direct_selection_first.id.clone();
    let direct_select = tokio::spawn(async move {
        sqlx::query("UPDATE shop_settings SET current_location_id = $1 WHERE id = 1")
            .bind(direct_select_id)
            .execute(&direct_select_pool)
            .await
    });
    wait_for_backend_lock(&pool, direct_select_pid).await;
    let (direct_deactivate_pool, direct_deactivate_pid) = single_backend_pool(&postgres.url).await;
    let direct_deactivate_id = direct_selection_first.id.clone();
    let direct_deactivate = tokio::spawn(async move {
        sqlx::query("UPDATE inventory_locations SET is_active = FALSE WHERE id = $1")
            .bind(direct_deactivate_id)
            .execute(&direct_deactivate_pool)
            .await
    });
    wait_for_backend_lock(&pool, direct_deactivate_pid).await;
    blocker
        .commit()
        .await
        .expect("release direct selection-first blocker");
    direct_select
        .await
        .expect("direct selection task")
        .expect("direct selection wins");
    let direct_deactivate_error = direct_deactivate
        .await
        .expect("direct deactivation task")
        .expect_err("directly selected location cannot deactivate");
    assert_eq!(
        direct_deactivate_error
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("inventory_locations_current_active")
    );

    sqlx::query("UPDATE shop_settings SET current_location_id = 'loc_current_shop' WHERE id = 1")
        .execute(&pool)
        .await
        .expect("restore current after direct selection-first");
    let direct_deactivation_first = crate::domain::locations::create_location(
        &pool,
        &actor_id,
        crate::domain::locations::CreateLocation {
            code: "DIRECT-2".into(),
            name: "Direct deactivation first".into(),
            is_current: None,
        },
    )
    .await
    .expect("direct deactivation-first location");
    let mut blocker = pool.begin().await.expect("direct deactivation blocker");
    crate::domain::locations::lock_location_state(&mut blocker)
        .await
        .expect("block direct location-state changes");
    let (direct_deactivate_pool, direct_deactivate_pid) = single_backend_pool(&postgres.url).await;
    let direct_deactivate_id = direct_deactivation_first.id.clone();
    let direct_deactivate = tokio::spawn(async move {
        sqlx::query("UPDATE inventory_locations SET is_active = FALSE WHERE id = $1")
            .bind(direct_deactivate_id)
            .execute(&direct_deactivate_pool)
            .await
    });
    wait_for_backend_lock(&pool, direct_deactivate_pid).await;
    let (direct_select_pool, direct_select_pid) = single_backend_pool(&postgres.url).await;
    let direct_select_id = direct_deactivation_first.id.clone();
    let direct_select = tokio::spawn(async move {
        sqlx::query("UPDATE shop_settings SET current_location_id = $1 WHERE id = 1")
            .bind(direct_select_id)
            .execute(&direct_select_pool)
            .await
    });
    wait_for_backend_lock(&pool, direct_select_pid).await;
    blocker
        .commit()
        .await
        .expect("release direct deactivation-first blocker");
    direct_deactivate
        .await
        .expect("direct deactivation task")
        .expect("direct deactivation wins");
    let direct_select_error = direct_select
        .await
        .expect("direct selection task")
        .expect_err("inactive location cannot be directly selected");
    assert_eq!(
        direct_select_error
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("shop_settings_current_location_active")
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stock_location_upgrade_preserves_legacy_quantity_and_device_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (_router, pool) = postgres.router().await;

    bootstrap_owner(
        &pool,
        "location_upgrade_owner",
        "owned-location-fixture-password",
    )
    .await
    .expect("legacy location fixture owner");

    sqlx::raw_sql(
        "DROP TRIGGER stock_cost_events_location_active ON stock_cost_events;
         DROP TRIGGER devices_location_active ON devices;
         DROP FUNCTION require_active_stock_location();
         DROP INDEX devices_location_status_idx;
         ALTER TABLE devices
             DROP CONSTRAINT devices_stock_location_state_valid,
             DROP CONSTRAINT devices_location_provenance_valid,
             DROP COLUMN location_id,
             DROP COLUMN location_provenance;
         DROP INDEX stock_cost_events_location_variant_idx;
         ALTER TABLE stock_cost_events
             DROP CONSTRAINT stock_cost_events_location_provenance_valid,
             DROP COLUMN location_id,
             DROP COLUMN location_provenance;",
    )
    .execute(&pool)
    .await
    .expect("restore pre-location stock schema");

    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    sqlx::raw_sql(
        "INSERT INTO products (id, name) VALUES ('upgrade-product', 'Upgrade stock');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind
         )
         VALUES
             ('upgrade-device-variant', 'upgrade-product', 'UP-D', 'Upgrade device', 'serialized', 'new', 'imei'),
             ('upgrade-quantity-variant', 'upgrade-product', 'UP-Q', 'Upgrade quantity', 'quantity', 'new', NULL);
         INSERT INTO devices (
             id, variant_id, condition_at_acquisition, status, acquisition_cost, current_cost
         ) VALUES ('upgrade-device', 'upgrade-device-variant', 'new', 'available', 20, 20);
         INSERT INTO stock_cost_events (
             id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount, event_kind
         ) VALUES
             ('upgrade-device-event', now(), 'upgrade-device-variant', 'upgrade-device', 1, 20, 20, 'opening'),
             ('upgrade-quantity-event', now(), 'upgrade-quantity-variant', NULL, 3, 5, 15, 'opening');",
    )
    .execute(&mut *fixture)
    .await
    .expect("legacy stock fixture");
    fixture.commit().await.expect("commit legacy stock fixture");

    let before: (rust_decimal::Decimal, rust_decimal::Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(value_amount), 0)
         FROM stock_cost_events",
    )
    .fetch_one(&pool)
    .await
    .expect("legacy totals");

    sqlx::raw_sql(include_str!(
        "../migrations/0019_stock_location_identity.sql"
    ))
    .execute(&pool)
    .await
    .expect("stock location migration");

    let after: (rust_decimal::Decimal, rust_decimal::Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(value_amount), 0)
         FROM stock_cost_events",
    )
    .fetch_one(&pool)
    .await
    .expect("routed totals");
    assert_eq!(after, before);
    let routed_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM stock_cost_events
         WHERE location_id = (SELECT current_location_id FROM shop_settings WHERE id = 1)
           AND location_provenance = 'legacy_current_shop_backfill'",
    )
    .fetch_one(&pool)
    .await
    .expect("routed events");
    assert_eq!(routed_events, 2);
    let device_routed: bool = sqlx::query_scalar(
        "SELECT location_id = (SELECT current_location_id FROM shop_settings WHERE id = 1)
                AND location_provenance = 'legacy_current_shop_backfill'
         FROM devices WHERE id = 'upgrade-device'",
    )
    .fetch_one(&pool)
    .await
    .expect("routed device");
    assert!(device_routed);

    sqlx::query(
        "INSERT INTO inventory_locations (id, code, name, is_active)
         VALUES ('upgrade-inactive-location', 'INACTIVE-1', 'Inactive location', FALSE)",
    )
    .execute(&pool)
    .await
    .expect("inactive location fixture");
    let inactive_event = sqlx::query(
        "INSERT INTO stock_cost_events (
             id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
             location_id, location_provenance
         ) VALUES (
             'upgrade-inactive-event', now(), 'upgrade-quantity-variant', 1, 5, 5,
             'opening', 'upgrade-inactive-location', 'captured_current_shop'
         )",
    )
    .execute(&pool)
    .await;
    assert!(inactive_event.is_err());
    let unknown_device = sqlx::query(
        "INSERT INTO devices (
             id, variant_id, condition_at_acquisition, status, acquisition_cost, current_cost,
             location_id, location_provenance
         ) VALUES (
             'upgrade-unknown-device', 'upgrade-device-variant', 'new', 'available', 1, 1,
             'missing-location', 'captured_current_shop'
         )",
    )
    .execute(&pool)
    .await;
    assert!(unknown_device.is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_order_receiving_semantics_upgrade_preserves_immutable_lines() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&postgres.url)
        .await
        .expect("upgrade pool");
    for migration in [
        include_str!("../migrations/0001_identity.sql"),
        include_str!("../migrations/0002_settings_chart.sql"),
        include_str!("../migrations/0003_parties_catalog.sql"),
        include_str!("../migrations/0004_documents_ledger.sql"),
        include_str!("../migrations/0005_stock_subledger_cash_warranty.sql"),
        include_str!("../migrations/0006_business_ops.sql"),
        include_str!("../migrations/0007_review_fixes.sql"),
        include_str!("../migrations/0008_line_identity_snapshot.sql"),
        include_str!("../migrations/0009_perf_indexes.sql"),
        include_str!("../migrations/0010_retail_profile_capabilities.sql"),
        include_str!("../migrations/0011_variant_barcodes.sql"),
        include_str!("../migrations/0012_catalog_categories.sql"),
        include_str!("../migrations/0013_product_attributes.sql"),
        include_str!("../migrations/0014_catalog_import_commits.sql"),
        include_str!("../migrations/0015_pricing_and_party_terms.sql"),
        include_str!("../migrations/0016_catalog_base_units.sql"),
        include_str!("../migrations/0017_inventory_locations.sql"),
        include_str!("../migrations/0018_inventory_location_serialization.sql"),
        include_str!("../migrations/0019_stock_location_identity.sql"),
        include_str!("../migrations/0020_purchase_order_lifecycle.sql"),
        include_str!("../migrations/0021_purchase_order_receipts.sql"),
    ] {
        let mut tx = pool.begin().await.expect("migration transaction");
        sqlx::raw_sql(migration)
            .execute(&mut *tx)
            .await
            .expect("pre-0022 migration");
        tx.commit().await.expect("commit pre-0022 migration");
    }

    sqlx::raw_sql(
        "INSERT INTO users (id, username, password_hash, role)
         VALUES ('upgrade-order-user', 'upgrade_order_user', 'not-used', 'owner');
         INSERT INTO parties (id, display_name, is_supplier)
         VALUES ('upgrade-order-supplier', 'Upgrade supplier', TRUE);
         INSERT INTO products (id, name)
         VALUES ('upgrade-order-product', 'Upgrade product');
         INSERT INTO catalog_base_units (id, name, symbol)
         VALUES ('upgrade-order-unit', 'Kilogram', 'kg');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default,
             required_identifier_kind, base_unit_id
         ) VALUES (
             'upgrade-order-variant', 'upgrade-order-product', 'UPGRADE-ORDER',
             'Upgrade variant', 'quantity', 'new', NULL, 'upgrade-order-unit'
         );
         INSERT INTO purchase_orders (
             id, order_number, supplier_id, status, version, memo,
             created_by_user_id, confirmed_by_user_id, cancelled_by_user_id,
             idempotency_key, payload_hash, confirmed_at, cancelled_at
         ) VALUES
            ('upgrade-order-draft', 'UP-DRAFT', 'upgrade-order-supplier', 'draft', 3,
             'draft memo', 'upgrade-order-user', NULL, NULL, 'up-draft', 'hash-draft', NULL, NULL),
            ('upgrade-order-confirmed', 'UP-CONFIRMED', 'upgrade-order-supplier', 'draft', 4,
             'confirmed memo', 'upgrade-order-user', NULL, NULL,
             'up-confirmed', 'hash-confirmed', NULL, NULL),
            ('upgrade-order-cancelled', 'UP-CANCELLED', 'upgrade-order-supplier', 'draft', 5,
             'cancelled memo', 'upgrade-order-user', NULL, NULL,
             'up-cancelled', 'hash-cancelled', NULL, NULL),
            ('upgrade-order-unmatched', 'UP-UNMATCHED', 'upgrade-order-supplier', 'draft', 6,
             'unmatched memo', 'upgrade-order-user', NULL, NULL,
             'up-unmatched', 'hash-unmatched', NULL, NULL);
         INSERT INTO purchase_order_lines (
             id, purchase_order_id, line_no, variant_id, product_name_snapshot,
             variant_name_snapshot, sku_snapshot, tracking_mode_snapshot,
             required_identifier_kind_snapshot, base_unit_symbol_snapshot,
             quantity, unit_cost, line_amount
         ) VALUES
            ('upgrade-line-draft', 'upgrade-order-draft', 1, 'upgrade-order-variant',
             'Upgrade product', 'Upgrade variant', 'UPGRADE-ORDER', 'quantity', NULL, 'kg', 2, 7, 14),
            ('upgrade-line-confirmed', 'upgrade-order-confirmed', 1, 'upgrade-order-variant',
             'Upgrade product', 'Upgrade variant', 'UPGRADE-ORDER', 'quantity', NULL, 'kg', 2, 7, 14),
            ('upgrade-line-cancelled', 'upgrade-order-cancelled', 1, 'upgrade-order-variant',
             'Upgrade product', 'Upgrade variant', 'UPGRADE-ORDER', 'quantity', NULL, 'kg', 2, 7, 14),
            ('upgrade-line-unmatched', 'upgrade-order-unmatched', 1, 'upgrade-order-variant',
             'Upgrade product', 'Upgrade variant', 'UPGRADE-ORDER', 'quantity', NULL,
             'retired-unit', 2, 7, 14);
         UPDATE purchase_orders
         SET status = 'confirmed', confirmed_by_user_id = 'upgrade-order-user', confirmed_at = now()
         WHERE id IN ('upgrade-order-confirmed', 'upgrade-order-unmatched');
         UPDATE purchase_orders
         SET status = 'cancelled', confirmed_by_user_id = 'upgrade-order-user',
             cancelled_by_user_id = 'upgrade-order-user', confirmed_at = now(), cancelled_at = now()
         WHERE id = 'upgrade-order-cancelled';",
    )
    .execute(&pool)
    .await
    .expect("populated 0021 fixture");

    let commercial_before: Vec<PurchaseOrderUpgradeState> = sqlx::query_as(
        "SELECT po.id, po.status, po.version, po.memo,
                    pol.product_name_snapshot, pol.base_unit_symbol_snapshot,
                    pol.quantity, pol.unit_cost
             FROM purchase_orders po
             JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
             ORDER BY po.id",
    )
    .fetch_all(&pool)
    .await
    .expect("commercial state before upgrade");

    sqlx::query(
        "ALTER TRIGGER variants_base_unit_assignment_guard ON variants
         RENAME TO variants_base_unit_assignment_guard_forced_failure",
    )
    .execute(&pool)
    .await
    .expect("arm forced migration failure");
    let mut failed_tx = pool.begin().await.expect("failed upgrade transaction");
    let failed_upgrade = sqlx::raw_sql(include_str!(
        "../migrations/0022_purchase_order_receiving_semantics.sql"
    ))
    .execute(&mut *failed_tx)
    .await;
    assert!(failed_upgrade.is_err());
    failed_tx.rollback().await.expect("rollback failed upgrade");
    let metadata_column_after_failure: bool = sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_name = 'purchase_order_lines'
               AND column_name = 'base_unit_id_snapshot'
         )",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(!metadata_column_after_failure);
    let immutable_trigger_after_failure: bool = sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT 1 FROM pg_trigger
             WHERE tgrelid = 'purchase_order_lines'::regclass
               AND tgname = 'purchase_order_lines_confirmed_immutable'
               AND NOT tgisinternal
         )",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(immutable_trigger_after_failure);
    let immutable_after_failure = sqlx::query(
        "UPDATE purchase_order_lines SET quantity = 3
         WHERE id = 'upgrade-line-confirmed'",
    )
    .execute(&pool)
    .await
    .expect_err("confirmed line trigger must roll back with failed migration");
    assert_eq!(
        immutable_after_failure
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("purchase_order_lines_confirmed_immutable")
    );
    sqlx::query(
        "ALTER TRIGGER variants_base_unit_assignment_guard_forced_failure ON variants
         RENAME TO variants_base_unit_assignment_guard",
    )
    .execute(&pool)
    .await
    .expect("disarm forced migration failure");

    let mut upgrade_tx = pool.begin().await.expect("upgrade transaction");
    sqlx::raw_sql(include_str!(
        "../migrations/0022_purchase_order_receiving_semantics.sql"
    ))
    .execute(&mut *upgrade_tx)
    .await
    .expect("0021 to 0022 populated upgrade");
    upgrade_tx.commit().await.expect("commit 0022 upgrade");

    let commercial_after: Vec<PurchaseOrderUpgradeState> = sqlx::query_as(
        "SELECT po.id, po.status, po.version, po.memo,
                    pol.product_name_snapshot, pol.base_unit_symbol_snapshot,
                    pol.quantity, pol.unit_cost
             FROM purchase_orders po
             JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
             ORDER BY po.id",
    )
    .fetch_all(&pool)
    .await
    .expect("commercial state after upgrade");
    assert_eq!(commercial_after, commercial_before);
    let backfilled: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT id, base_unit_id_snapshot FROM purchase_order_lines ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("unit identity backfill");
    assert_eq!(
        backfilled,
        vec![
            (
                "upgrade-line-cancelled".into(),
                Some("upgrade-order-unit".into())
            ),
            (
                "upgrade-line-confirmed".into(),
                Some("upgrade-order-unit".into())
            ),
            (
                "upgrade-line-draft".into(),
                Some("upgrade-order-unit".into())
            ),
            ("upgrade-line-unmatched".into(), None),
        ]
    );
    let immutable_after_success = sqlx::query(
        "UPDATE purchase_order_lines SET quantity = 3
         WHERE id = 'upgrade-line-confirmed'",
    )
    .execute(&pool)
    .await
    .expect_err("confirmed line must remain immutable after upgrade");
    assert_eq!(
        immutable_after_success
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("purchase_order_lines_confirmed_immutable")
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stock_movement_history_is_permissioned_filtered_and_stably_paginated() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "movement_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let owner = login(router.clone(), "movement_owner", "correct-horse-battery").await;
    let (cashier_status, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "movement_cashier",
            "password": "cashier-password-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(cashier_status, StatusCode::CREATED);
    let cashier = login(router.clone(), "movement_cashier", "cashier-password-1").await;
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'movement_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");

    sqlx::raw_sql(
        "INSERT INTO products (id, name) VALUES ('movement-product', 'Movement product');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind
         ) VALUES
             ('movement-quantity', 'movement-product', 'MOVE-Q', 'Quantity stock', 'quantity', 'new', NULL),
             ('movement-device-variant', 'movement-product', 'MOVE-D', 'Device stock', 'serialized', 'new', 'imei');
         INSERT INTO devices (
             id, variant_id, condition_at_acquisition, status, acquisition_cost, current_cost,
             location_id, location_provenance
         ) SELECT 'movement-device', 'movement-device-variant', 'new', 'available', 12, 12,
                  current_location_id, 'captured_current_shop'
           FROM shop_settings WHERE id = 1;
         INSERT INTO device_identifiers (id, device_id, identifier_type, value)
         VALUES ('movement-device-imei', 'movement-device', 'imei', '490154203237518');
         INSERT INTO documents (id, doc_type, status, doc_number)
         VALUES ('movement-source', 'inventory_adjustment', 'draft', 'SRCH-0042');",
    )
    .execute(&pool)
    .await
    .expect("movement catalog fixture");
    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    sqlx::query(
        "INSERT INTO stock_cost_events (
             id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount,
             event_kind, created_by_user_id, location_id, location_provenance
         )
         SELECT event_id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount,
                event_kind, $1, current_location_id, provenance
         FROM shop_settings
         CROSS JOIN (VALUES
             ('movement-c', '2026-02-02T10:00:00Z'::timestamptz, 'movement-quantity', NULL::text, -1::numeric, 5::numeric, -5::numeric, 'sale', 'captured_current_shop'),
             ('movement-b', '2026-02-02T10:00:00Z'::timestamptz, 'movement-quantity', NULL::text, 2::numeric, 5::numeric, 10::numeric, 'receipt', 'captured_current_shop'),
             ('movement-a', '2026-02-01T09:00:00Z'::timestamptz, 'movement-quantity', NULL::text, 1::numeric, 4::numeric, 4::numeric, 'opening', 'legacy_current_shop_backfill'),
             ('movement-device-event', '2026-02-01T08:00:00Z'::timestamptz, 'movement-device-variant', 'movement-device', 1::numeric, 12::numeric, 12::numeric, 'receipt', 'captured_current_shop')
         ) AS fixture(event_id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount, event_kind, provenance)
         WHERE shop_settings.id = 1",
    )
    .bind(&actor_id)
    .execute(&mut *fixture)
    .await
    .expect("movement events");
    sqlx::query(
        "UPDATE stock_cost_events SET document_id = 'movement-source' WHERE id = 'movement-c'",
    )
    .execute(&mut *fixture)
    .await
    .expect("movement source document");
    fixture.commit().await.expect("commit movement events");

    let forbidden = get_authed(router.clone(), "/api/inventory/stock-movements", &cashier).await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

    let first = json_body(
        get_authed(
            router.clone(),
            "/api/inventory/stock-movements?limit=1",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(first["rows"][0]["id"], "movement-c");
    assert_eq!(first["rows"][0]["actor_username"], "movement_owner");
    let cursor = first["next_cursor"].as_str().expect("next cursor");
    let encoded_cursor = cursor.replace('+', "%2B");
    let second = json_body(
        get_authed(
            router.clone(),
            &format!(
                "/api/inventory/stock-movements?limit=1&cursor={}",
                encoded_cursor
            ),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(second["rows"][0]["id"], "movement-b");

    let filtered = json_body(
        get_authed(
            router.clone(),
            "/api/inventory/stock-movements?from_date=2026-02-02&to_date=2026-02-02&event_kind=sale&variant_id=movement-quantity",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(filtered["rows"].as_array().unwrap().len(), 1);
    assert_eq!(filtered["rows"][0]["id"], "movement-c");

    let device = json_body(
        get_authed(
            router.clone(),
            "/api/inventory/stock-movements?device_id=movement-device",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(device["rows"].as_array().unwrap().len(), 1);
    assert_eq!(device["rows"][0]["device_id"], "movement-device");

    // STK-2: search covers the whole history, not one page, and combines
    // with the view, filters and paging.
    async fn ids_and_cursor(
        router: &axum::Router,
        path: String,
        owner: &SessionCookies,
    ) -> (Vec<String>, Option<String>) {
        let body = json_body(get_authed(router.clone(), &path, owner).await).await;
        let ids = body["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["id"].as_str().unwrap().to_string())
            .collect();
        (ids, body["next_cursor"].as_str().map(str::to_string))
    }
    let searched_ids = |path: String| ids_and_cursor(&router, path, &owner);
    let base = "/api/inventory/stock-movements";
    assert_eq!(
        searched_ids(format!("{base}?search=srch-0042")).await.0,
        vec!["movement-c"],
        "source document number, any case"
    );
    assert_eq!(
        searched_ids(format!("{base}?search=7518")).await.0,
        vec!["movement-device-event"],
        "part of the device IMEI"
    );
    assert_eq!(
        searched_ids(format!("{base}?search=DEVICE%20move-d"))
            .await
            .0,
        vec!["movement-device-event"],
        "every word matches the item name or code"
    );
    assert!(
        searched_ids(format!("{base}?search=move-q%20nothing"))
            .await
            .0
            .is_empty()
    );
    assert_eq!(
        searched_ids(format!("{base}?search=Move-Q&event_kind=receipt"))
            .await
            .0,
        vec!["movement-b"],
        "search combines with the view"
    );
    assert_eq!(
        searched_ids(format!("{base}?search=%20%20&limit=10"))
            .await
            .0
            .len(),
        4,
        "blank search matches everything"
    );
    let (first_search_page, search_cursor) =
        searched_ids(format!("{base}?search=quantity%20stock&limit=2")).await;
    assert_eq!(first_search_page, vec!["movement-c", "movement-b"]);
    let search_cursor = search_cursor.expect("searched next cursor");
    let (second_search_page, last_cursor) = searched_ids(format!(
        "{base}?search=quantity%20stock&limit=2&cursor={}",
        search_cursor.replace('+', "%2B")
    ))
    .await;
    assert_eq!(second_search_page, vec!["movement-a"]);
    assert_eq!(last_cursor, None);
    let too_long = get_authed(
        router.clone(),
        &format!("{base}?search={}", "x".repeat(121)),
        &owner,
    )
    .await;
    assert_eq!(too_long.status(), StatusCode::BAD_REQUEST);

    let invalid_range = get_authed(
        router.clone(),
        "/api/inventory/stock-movements?from_date=2026-02-03&to_date=2026-02-01",
        &owner,
    )
    .await;
    assert_eq!(invalid_range.status(), StatusCode::BAD_REQUEST);
    let csv = get_authed(
        router.clone(),
        "/api/inventory/stock-movements?format=csv&limit=2",
        &owner,
    )
    .await;
    assert_eq!(csv.status(), StatusCode::OK);
    let (json_page, json_cursor) = ids_and_cursor(
        &router,
        "/api/inventory/stock-movements?limit=2".to_string(),
        &owner,
    )
    .await;
    assert_eq!(json_page.len(), 2);
    let csv_cursor = csv
        .headers()
        .get("x-next-cursor")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    assert_eq!(csv_cursor, json_cursor, "CSV page carries the next cursor");
    let csv_body = String::from_utf8(
        axum::body::to_bytes(csv.into_body(), usize::MAX)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    assert_eq!(csv_body.lines().count(), 3, "CSV stays page bounded");
    let last_csv = get_authed(
        router,
        "/api/inventory/stock-movements?format=csv&limit=100",
        &owner,
    )
    .await;
    assert_eq!(last_csv.status(), StatusCode::OK);
    assert!(
        last_csv.headers().get("x-next-cursor").is_none(),
        "the last CSV page has no next cursor"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_order_lifecycle_is_nonposting_versioned_and_audited() {
    use crate::domain::purchase_orders::{
        PurchaseOrderCreate, PurchaseOrderLineWrite, PurchaseOrderTransition, PurchaseOrderUpdate,
        cancel_purchase_order, confirm_purchase_order, create_purchase_order,
        update_purchase_order,
    };

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "order_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let owner = login(router.clone(), "order_owner", "correct-horse-battery").await;
    let (cashier_status, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "order_cashier",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(cashier_status, StatusCode::CREATED);
    let cashier = login(router.clone(), "order_cashier", "cashier-pass-1").await;
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'order_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");

    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('order-supplier', 'Order Supplier', FALSE, TRUE, TRUE),
                ('order-inactive', 'Inactive Supplier', FALSE, TRUE, FALSE);
         INSERT INTO products (id, name, is_active)
         VALUES ('order-product', 'Order Product', TRUE);
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default,
             required_identifier_kind, is_active
         ) VALUES
             ('order-quantity', 'order-product', 'ORDER-Q', 'Quantity item', 'quantity', 'new', NULL, TRUE),
             ('order-serialized', 'order-product', 'ORDER-S', 'Serialized item', 'serialized', 'new', 'imei', TRUE);",
    )
    .execute(&pool)
    .await
    .expect("order fixtures");

    let body = serde_json::json!({
        "idempotency_key": "order-create-1",
        "supplier_id": "order-supplier",
        "supplier_reference": " SUP-EXT-42 ",
        "memo": "Initial order",
        "lines": [
            {"variant_id": "order-quantity", "quantity": "2.5000", "unit_cost": "4.00"},
            {"variant_id": "order-serialized", "quantity": "2", "unit_cost": "10.00"}
        ]
    });
    let (forbidden, _) = post(
        router.clone(),
        "/api/purchase-orders",
        body.clone(),
        &cashier,
    )
    .await;
    assert_eq!(forbidden, StatusCode::FORBIDDEN);

    let (created_status, created) =
        post(router.clone(), "/api/purchase-orders", body.clone(), &owner).await;
    assert_eq!(created_status, StatusCode::CREATED, "{created}");
    let order_id = created["id"].as_str().unwrap().to_string();
    assert_eq!(created["status"], "draft");
    assert_eq!(created["supplier_reference"], "SUP-EXT-42");
    assert_eq!(created["total"], "30.00");
    assert_eq!(created["lines"][1]["quantity"], "2.0000");

    let (replay_status, replay) =
        post(router.clone(), "/api/purchase-orders", body.clone(), &owner).await;
    assert_eq!(replay_status, StatusCode::CREATED);
    assert_eq!(replay["id"], order_id);
    let mut mismatch = body.clone();
    mismatch["memo"] = serde_json::json!("Changed replay");
    let (mismatch_status, _) = post(router.clone(), "/api/purchase-orders", mismatch, &owner).await;
    assert_eq!(mismatch_status, StatusCode::CONFLICT);

    let listed = json_body(get_authed(router.clone(), "/api/purchase-orders", &owner).await).await;
    assert_eq!(listed.as_array().unwrap().len(), 1);
    let detail = json_body(
        get_authed(
            router.clone(),
            &format!("/api/purchase-orders/{order_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(detail["order_number"], created["order_number"]);

    let line_id = created["lines"][0]["id"].as_str().unwrap();
    let update_body = serde_json::json!({
        "expected_version": 1,
        "supplier_id": "order-supplier",
        "supplier_reference": "SUP-EXT-42-EDITED",
        "memo": "Edited order",
        "lines": [{
            "id": line_id,
            "variant_id": "order-quantity",
            "quantity": "3.0000",
            "unit_cost": "4.00"
        }]
    });
    let (updated_status, updated) = put(
        router.clone(),
        &format!("/api/purchase-orders/{order_id}"),
        update_body,
        &owner,
    )
    .await;
    assert_eq!(updated_status, StatusCode::OK, "{updated}");
    assert_eq!(updated["version"], 2);
    assert_eq!(updated["supplier_reference"], "SUP-EXT-42-EDITED");
    assert_eq!(updated["total"], "12.00");

    let line = PurchaseOrderLineWrite {
        id: Some(updated["lines"][0]["id"].as_str().unwrap().to_string()),
        variant_id: "order-quantity".into(),
        quantity: "4.0000".into(),
        unit_cost: "4.00".into(),
        pack_version_id: None,
    };
    let first_update = update_purchase_order(
        &pool,
        &actor_id,
        &order_id,
        PurchaseOrderUpdate {
            expected_version: 2,
            supplier_id: "order-supplier".into(),
            supplier_reference: Some("SUP-EXT-42".into()),
            memo: Some("Concurrent A".into()),
            lines: vec![line.clone()],
        },
    );
    let second_update = update_purchase_order(
        &pool,
        &actor_id,
        &order_id,
        PurchaseOrderUpdate {
            expected_version: 2,
            supplier_id: "order-supplier".into(),
            supplier_reference: Some("SUP-EXT-42".into()),
            memo: Some("Concurrent B".into()),
            lines: vec![line],
        },
    );
    let (first_result, second_result) = tokio::join!(first_update, second_update);
    assert_ne!(first_result.is_ok(), second_result.is_ok());
    let winner = first_result
        .or(second_result)
        .expect("one versioned update wins");
    assert_eq!(winner.version, 3);

    sqlx::query("UPDATE variants SET name = 'Confirmed snapshot name' WHERE id = 'order-quantity'")
        .execute(&pool)
        .await
        .unwrap();
    let first_confirm = confirm_purchase_order(
        &pool,
        &actor_id,
        &order_id,
        PurchaseOrderTransition {
            expected_version: 3,
        },
    );
    let second_confirm = confirm_purchase_order(
        &pool,
        &actor_id,
        &order_id,
        PurchaseOrderTransition {
            expected_version: 3,
        },
    );
    let (first_confirm_result, second_confirm_result) = tokio::join!(first_confirm, second_confirm);
    assert_ne!(first_confirm_result.is_ok(), second_confirm_result.is_ok());
    let confirmed = first_confirm_result
        .or(second_confirm_result)
        .expect("one versioned transition wins");
    assert_eq!(confirmed.status, "confirmed");
    assert_eq!(confirmed.lines[0].variant_name, "Confirmed snapshot name");
    let direct_line_mutation = sqlx::query(
        "UPDATE purchase_order_lines SET sku_snapshot = 'BYPASS' WHERE purchase_order_id = $1",
    )
    .bind(&order_id)
    .execute(&pool)
    .await;
    assert_eq!(
        direct_line_mutation
            .expect_err("database rejects confirmed line mutation")
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("purchase_order_lines_confirmed_immutable")
    );
    let immutable = update_purchase_order(
        &pool,
        &actor_id,
        &order_id,
        PurchaseOrderUpdate {
            expected_version: 4,
            supplier_id: "order-supplier".into(),
            supplier_reference: None,
            memo: None,
            lines: vec![],
        },
    )
    .await;
    assert!(immutable.is_err());
    let cancelled = cancel_purchase_order(
        &pool,
        &actor_id,
        &order_id,
        PurchaseOrderTransition {
            expected_version: 4,
        },
    )
    .await
    .expect("cancel confirmed order");
    assert_eq!(cancelled.status, "cancelled");

    let side_effect_count: i64 = sqlx::query_scalar(
        "SELECT
            (SELECT COUNT(*) FROM documents)
          + (SELECT COUNT(*) FROM journals)
          + (SELECT COUNT(*) FROM stock_cost_events)
          + (SELECT COUNT(*) FROM subledger_entries)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(side_effect_count, 0, "purchase orders stay non-posting");
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE entity_type = 'purchase_order'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit_count, 5);

    let invalid = create_purchase_order(
        &pool,
        &actor_id,
        PurchaseOrderCreate {
            idempotency_key: "invalid-order".into(),
            supplier_id: "order-inactive".into(),
            supplier_reference: None,
            memo: None,
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "order-serialized".into(),
                quantity: "1.5000".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await;
    assert!(invalid.is_err());

    let fractional_serialized = create_purchase_order(
        &pool,
        &actor_id,
        PurchaseOrderCreate {
            idempotency_key: "fractional-serialized-order".into(),
            supplier_id: "order-supplier".into(),
            supplier_reference: None,
            memo: None,
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "order-serialized".into(),
                quantity: "1.5000".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await;
    assert!(fractional_serialized.is_err());

    sqlx::query("UPDATE variants SET is_active = FALSE WHERE id = 'order-serialized'")
        .execute(&pool)
        .await
        .unwrap();
    let inactive_item = create_purchase_order(
        &pool,
        &actor_id,
        PurchaseOrderCreate {
            idempotency_key: "inactive-item-order".into(),
            supplier_id: "order-supplier".into(),
            supplier_reference: None,
            memo: None,
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "order-serialized".into(),
                quantity: "1.0000".into(),
                unit_cost: "10.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await;
    assert!(inactive_item.is_err());

    let rollback_base = create_purchase_order(
        &pool,
        &actor_id,
        PurchaseOrderCreate {
            idempotency_key: "audit-transition-base".into(),
            supplier_id: "order-supplier".into(),
            supplier_reference: Some("SUP-EXT-42".into()),
            memo: None,
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "order-quantity".into(),
                quantity: "1.0000".into(),
                unit_cost: "4.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("rollback transition fixture");

    sqlx::raw_sql(
        "CREATE FUNCTION reject_purchase_order_audit() RETURNS TRIGGER AS $$
         BEGIN
           IF NEW.entity_type = 'purchase_order' THEN
             RAISE EXCEPTION 'forced purchase order audit failure';
           END IF;
           RETURN NEW;
         END; $$ LANGUAGE plpgsql;
         CREATE TRIGGER reject_purchase_order_audit
         BEFORE INSERT ON audit_events FOR EACH ROW
         EXECUTE FUNCTION reject_purchase_order_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();
    let rollback = create_purchase_order(
        &pool,
        &actor_id,
        PurchaseOrderCreate {
            idempotency_key: "audit-rollback-order".into(),
            supplier_id: "order-supplier".into(),
            supplier_reference: None,
            memo: None,
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "order-quantity".into(),
                quantity: "1.0000".into(),
                unit_cost: "4.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await;
    assert!(rollback.is_err());
    let rolled_back: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM purchase_orders WHERE idempotency_key = 'audit-rollback-order'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(rolled_back, 0);

    let transition_rollback = cancel_purchase_order(
        &pool,
        &actor_id,
        &rollback_base.id,
        PurchaseOrderTransition {
            expected_version: rollback_base.version,
        },
    )
    .await;
    assert!(transition_rollback.is_err());
    let persisted_after_failed_audit: (String, i32) =
        sqlx::query_as("SELECT status, version FROM purchase_orders WHERE id = $1")
            .bind(&rollback_base.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(persisted_after_failed_audit, ("draft".into(), 1));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn purchase_order_confirmation_serializes_supplier_and_catalog_truth() {
    use crate::domain::catalog::{
        VariantBaseUnitWrite, VariantPatch, assign_variant_base_unit, update_variant,
    };
    use crate::domain::purchase_orders::{
        PurchaseOrderCreate, PurchaseOrderLineWrite, PurchaseOrderTransition,
        confirm_purchase_order, create_purchase_order,
    };

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "order_lock_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'order_lock_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('order-lock-supplier', 'Lock Supplier', TRUE, TRUE, TRUE);
         INSERT INTO catalog_base_units (id, name, symbol)
         VALUES
            ('order-lock-unit', 'Lock unit', 'lu'),
            ('order-lock-other-unit', 'Other lock unit', 'olu');
         INSERT INTO products (id, name, is_active)
         VALUES ('order-lock-product', 'Locked product', TRUE);
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default,
             required_identifier_kind, base_unit_id, is_active
         ) VALUES
            (
                'order-lock-variant', 'order-lock-product', 'LOCK-1', 'Locked variant',
                'quantity', 'new', NULL, 'order-lock-unit', TRUE
            ),
            (
                'order-lock-null-unit', 'order-lock-product', 'LOCK-NULL', 'Null-unit variant',
                'quantity', 'new', NULL, NULL, TRUE
            ),
            (
                'order-lock-serialized', 'order-lock-product', 'LOCK-SERIAL', 'Serialized variant',
                'serialized', 'new', 'imei', NULL, TRUE
            );",
    )
    .execute(&pool)
    .await
    .expect("locking fixtures");

    let create_draft = |key: &str| PurchaseOrderCreate {
        idempotency_key: key.into(),
        supplier_id: "order-lock-supplier".into(),
        supplier_reference: None,
        memo: Some("Lock regression".into()),
        lines: vec![PurchaseOrderLineWrite {
            id: None,
            variant_id: "order-lock-variant".into(),
            quantity: "2.5000".into(),
            unit_cost: "7.25".into(),
            pack_version_id: None,
        }],
    };

    let inactive_draft = create_purchase_order(
        &pool,
        &actor_id,
        create_draft("supplier-inactive-before-confirm"),
    )
    .await
    .expect("inactive supplier draft");
    let inactive_snapshot_before: (String, String, String, Option<String>) = sqlx::query_as(
        "SELECT product_name_snapshot, variant_name_snapshot, tracking_mode_snapshot,
                base_unit_symbol_snapshot
         FROM purchase_order_lines WHERE purchase_order_id = $1",
    )
    .bind(&inactive_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE parties SET is_active = FALSE WHERE id = 'order-lock-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let inactive_confirm = confirm_purchase_order(
        &pool,
        &actor_id,
        &inactive_draft.id,
        PurchaseOrderTransition {
            expected_version: 1,
        },
    )
    .await;
    assert!(inactive_confirm.is_err());
    let inactive_state: (String, i32, Option<chrono::DateTime<chrono::Utc>>, i64) = sqlx::query_as(
        "SELECT status, version, confirmed_at,
                    (SELECT COUNT(*) FROM audit_events
                     WHERE entity_type = 'purchase_order' AND entity_id = po.id)
             FROM purchase_orders po WHERE id = $1",
    )
    .bind(&inactive_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(inactive_state, ("draft".into(), 1, None, 1));
    let inactive_snapshot_after: (String, String, String, Option<String>) = sqlx::query_as(
        "SELECT product_name_snapshot, variant_name_snapshot, tracking_mode_snapshot,
                base_unit_symbol_snapshot
         FROM purchase_order_lines WHERE purchase_order_id = $1",
    )
    .bind(&inactive_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(inactive_snapshot_after, inactive_snapshot_before);

    sqlx::query("UPDATE parties SET is_active = TRUE WHERE id = 'order-lock-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let role_draft = create_purchase_order(
        &pool,
        &actor_id,
        create_draft("supplier-role-before-confirm"),
    )
    .await
    .expect("supplier role draft");
    let role_snapshot_before: (String, String, String, Option<String>) = sqlx::query_as(
        "SELECT product_name_snapshot, variant_name_snapshot, tracking_mode_snapshot,
                base_unit_symbol_snapshot
         FROM purchase_order_lines WHERE purchase_order_id = $1",
    )
    .bind(&role_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE parties SET is_supplier = FALSE WHERE id = 'order-lock-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let role_confirm = confirm_purchase_order(
        &pool,
        &actor_id,
        &role_draft.id,
        PurchaseOrderTransition {
            expected_version: 1,
        },
    )
    .await;
    assert!(role_confirm.is_err());
    let role_state: (String, i32, Option<chrono::DateTime<chrono::Utc>>, i64) = sqlx::query_as(
        "SELECT status, version, confirmed_at,
                    (SELECT COUNT(*) FROM audit_events
                     WHERE entity_type = 'purchase_order' AND entity_id = po.id)
             FROM purchase_orders po WHERE id = $1",
    )
    .bind(&role_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(role_state, ("draft".into(), 1, None, 1));
    let role_snapshot_after: (String, String, String, Option<String>) = sqlx::query_as(
        "SELECT product_name_snapshot, variant_name_snapshot, tracking_mode_snapshot,
                base_unit_symbol_snapshot
         FROM purchase_order_lines WHERE purchase_order_id = $1",
    )
    .bind(&role_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(role_snapshot_after, role_snapshot_before);

    sqlx::query("UPDATE parties SET is_supplier = TRUE WHERE id = 'order-lock-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let writer_first_draft =
        create_purchase_order(&pool, &actor_id, create_draft("supplier-writer-first"))
            .await
            .expect("writer-first draft");
    let mut supplier_writer = pool.begin().await.expect("supplier writer transaction");
    sqlx::query("UPDATE parties SET is_active = FALSE WHERE id = 'order-lock-supplier'")
        .execute(&mut *supplier_writer)
        .await
        .expect("hold supplier update");
    let (confirm_pool, confirm_pid) = single_backend_pool(&postgres.url).await;
    let confirm_actor = actor_id.clone();
    let writer_first_id = writer_first_draft.id.clone();
    let blocked_confirm = tokio::spawn(async move {
        confirm_purchase_order(
            &confirm_pool,
            &confirm_actor,
            &writer_first_id,
            PurchaseOrderTransition {
                expected_version: 1,
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, confirm_pid).await;
    supplier_writer
        .commit()
        .await
        .expect("commit supplier update");
    assert!(
        blocked_confirm.await.expect("confirm task").is_err(),
        "writer-first inactive supplier must reject confirmation"
    );
    let writer_first_state: (String, i32, i64) = sqlx::query_as(
        "SELECT status, version,
                (SELECT COUNT(*) FROM audit_events
                 WHERE entity_type = 'purchase_order' AND entity_id = po.id)
         FROM purchase_orders po WHERE id = $1",
    )
    .bind(&writer_first_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(writer_first_state, ("draft".into(), 1, 1));

    sqlx::query("UPDATE parties SET is_active = TRUE WHERE id = 'order-lock-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let confirm_first_draft =
        create_purchase_order(&pool, &actor_id, create_draft("catalog-confirm-first"))
            .await
            .expect("confirm-first draft");
    sqlx::raw_sql(
        "CREATE FUNCTION block_purchase_order_confirm_audit() RETURNS TRIGGER AS $$
         BEGIN
           IF NEW.action = 'purchase_order.confirm' THEN
             PERFORM pg_advisory_xact_lock(902005);
           END IF;
           RETURN NEW;
         END; $$ LANGUAGE plpgsql;
         CREATE TRIGGER block_purchase_order_confirm_audit
         BEFORE INSERT ON audit_events FOR EACH ROW
         EXECUTE FUNCTION block_purchase_order_confirm_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();
    let mut audit_blocker = pool.begin().await.expect("audit blocker transaction");
    sqlx::query("SELECT pg_advisory_xact_lock(902005)")
        .execute(&mut *audit_blocker)
        .await
        .expect("hold confirm audit");
    let (confirm_pool, confirm_pid) = single_backend_pool(&postgres.url).await;
    let confirm_actor = actor_id.clone();
    let confirm_first_id = confirm_first_draft.id.clone();
    let confirm_task = tokio::spawn(async move {
        confirm_purchase_order(
            &confirm_pool,
            &confirm_actor,
            &confirm_first_id,
            PurchaseOrderTransition {
                expected_version: 1,
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, confirm_pid).await;

    let (variant_pool, variant_pid) = single_backend_pool(&postgres.url).await;
    let semantic_update = tokio::spawn(async move {
        assign_variant_base_unit(
            &variant_pool,
            "catalog-test-actor",
            "order-lock-variant",
            VariantBaseUnitWrite {
                base_unit_id: Some("order-lock-other-unit".into()),
            },
        )
        .await
    });
    wait_for_backend_lock(&pool, variant_pid).await;
    audit_blocker.commit().await.expect("release confirm audit");
    let confirmed = confirm_task
        .await
        .expect("confirm-first task")
        .expect("confirm-first confirmation");
    let semantic_error = semantic_update
        .await
        .expect("semantic update task")
        .expect_err("confirmed order must reject a waiting unit change");
    assert_eq!(semantic_error.code, "conflict");
    assert!(semantic_error.message.contains("confirmed purchase order"));
    assert_eq!(confirmed.status, "confirmed");
    assert_eq!(confirmed.lines[0].product_name, "Locked product");
    assert_eq!(confirmed.lines[0].variant_name, "Locked variant");
    assert_eq!(confirmed.lines[0].tracking_mode, "quantity");
    assert_eq!(confirmed.lines[0].base_unit_symbol.as_deref(), Some("lu"));
    let current_unit: Option<String> =
        sqlx::query_scalar("SELECT base_unit_id FROM variants WHERE id = 'order-lock-variant'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(current_unit.as_deref(), Some("order-lock-unit"));

    update_variant(
        &pool,
        "catalog-test-actor",
        "order-lock-variant",
        VariantPatch {
            name: Some("Writer renamed variant".into()),
            ..VariantPatch::default()
        },
    )
    .await
    .expect("harmless identity rename remains allowed");
    let persisted_snapshot: (String, String, String, Option<String>) = sqlx::query_as(
        "SELECT product_name_snapshot, variant_name_snapshot, tracking_mode_snapshot,
                base_unit_symbol_snapshot
         FROM purchase_order_lines WHERE purchase_order_id = $1",
    )
    .bind(&confirm_first_draft.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        persisted_snapshot,
        (
            "Locked product".into(),
            "Locked variant".into(),
            "quantity".into(),
            Some("lu".into()),
        )
    );

    let effects_before: (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT
            (SELECT COUNT(*) FROM purchase_order_receipts),
            (SELECT COUNT(*) FROM documents),
            (SELECT COUNT(*) FROM journals),
            (SELECT COUNT(*) FROM stock_cost_events)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();

    let _null_unit_order = confirm_single_line_order(
        &pool,
        &actor_id,
        "catalog-null-unit-lock",
        "order-lock-supplier",
        "order-lock-null-unit",
    )
    .await;
    let null_to_unit = assign_variant_base_unit(
        &pool,
        "catalog-test-actor",
        "order-lock-null-unit",
        VariantBaseUnitWrite {
            base_unit_id: Some("order-lock-unit".into()),
        },
    )
    .await
    .expect_err("null-to-unit drift must be rejected");
    assert_eq!(null_to_unit.code, "conflict");

    let tracking_drift = update_variant(
        &pool,
        "catalog-test-actor",
        "order-lock-null-unit",
        VariantPatch {
            tracking_mode: Some("serialized".into()),
            required_identifier_kind: Some(Some("imei".into())),
            ..VariantPatch::default()
        },
    )
    .await
    .expect_err("tracking drift must be rejected");
    assert_eq!(tracking_drift.code, "conflict");

    let _serialized_order = confirm_single_line_order(
        &pool,
        &actor_id,
        "catalog-identifier-lock",
        "order-lock-supplier",
        "order-lock-serialized",
    )
    .await;
    let identifier_drift = update_variant(
        &pool,
        "catalog-test-actor",
        "order-lock-serialized",
        VariantPatch {
            required_identifier_kind: Some(Some("serial".into())),
            ..VariantPatch::default()
        },
    )
    .await
    .expect_err("identifier-kind drift must be rejected");
    assert_eq!(identifier_drift.code, "conflict");

    let direct_error = sqlx::query(
        "UPDATE variants SET required_identifier_kind = 'serial'
         WHERE id = 'order-lock-serialized'",
    )
    .execute(&pool)
    .await
    .expect_err("direct semantic drift must be rejected by the database");
    assert_eq!(
        direct_error
            .as_database_error()
            .and_then(|error| error.constraint()),
        Some("variants_purchase_order_receiving_semantics_lock")
    );

    let effects_after: (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT
            (SELECT COUNT(*) FROM purchase_order_receipts),
            (SELECT COUNT(*) FROM documents),
            (SELECT COUNT(*) FROM journals),
            (SELECT COUNT(*) FROM stock_cost_events)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(effects_after, effects_before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn fresh_locations_exclude_reserved_transit_from_current_capability() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let stock_events: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM stock_cost_events")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stock_events, 0);
    let locations =
        json_body(get_authed(router.clone(), "/api/inventory/locations", &owner).await).await;
    let transit = locations
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == "loc_transit")
        .unwrap();
    assert_eq!(transit["can_be_current"], false);
    let renamed = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/inventory/locations/loc_transit",
            serde_json::json!({"code": "TRANSIT-RESERVED"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(renamed.status(), StatusCode::OK);
    assert_eq!(json_body(renamed).await["can_be_current"], false);
    let before: (String, i64) = sqlx::query_as(
        "SELECT current_location_id, (SELECT COUNT(*) FROM audit_events) FROM shop_settings WHERE id = 1"
    ).fetch_one(&pool).await.unwrap();
    let denied = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/inventory/locations/loc_transit",
            serde_json::json!({"is_current": true}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(denied.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        json_body(denied).await["error"]["message"],
        "The in-transit location cannot be the main location."
    );
    let after: (String, i64) = sqlx::query_as(
        "SELECT current_location_id, (SELECT COUNT(*) FROM audit_events) FROM shop_settings WHERE id = 1"
    ).fetch_one(&pool).await.unwrap();
    assert_eq!(after, before);
    let (status, ordinary) = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "TRANSIT", "name": "User transit"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(ordinary["can_be_current"], true);
    let current = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!(
                "/api/inventory/locations/{}",
                ordinary["id"].as_str().unwrap()
            ),
            serde_json::json!({"is_current": true}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(current.status(), StatusCode::OK);
    let current = json_body(current).await;
    assert_eq!(current["is_current"], true);
    assert_eq!(current["can_be_current"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn inventory_locations_are_permissioned_audited_and_stock_safe() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "location_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let owner = login(router.clone(), "location_owner", "correct-horse-battery").await;

    let (accountant_status, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "location_books",
            "password": "accountant-pass-1",
            "role": "accountant"
        }),
        &owner,
    )
    .await;
    assert_eq!(accountant_status, StatusCode::CREATED);
    let (cashier_status, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "location_till",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(cashier_status, StatusCode::CREATED);
    let accountant = login(router.clone(), "location_books", "accountant-pass-1").await;
    let cashier = login(router.clone(), "location_till", "cashier-pass-1").await;

    let cashier_list = get_authed(router.clone(), "/api/inventory/locations", &cashier).await;
    assert_eq!(cashier_list.status(), StatusCode::OK);
    let cashier_create = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/inventory/locations",
            serde_json::json!({"code": "NOPE", "name": "Denied"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_create.status(), StatusCode::FORBIDDEN);

    let (created_status, created) = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "doha-2", "name": "Doha counter"}),
        &accountant,
    )
    .await;
    assert_eq!(created_status, StatusCode::CREATED);
    assert_eq!(created["code"], "DOHA-2");
    assert_eq!(created["is_current"], false);
    assert_eq!(created["can_be_current"], true);
    let location_id = created["id"].as_str().unwrap();

    let make_current = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/inventory/locations/{location_id}"),
            serde_json::json!({"is_current": true}),
            Some(&accountant),
            true,
        ),
    )
    .await;
    assert_eq!(make_current.status(), StatusCode::OK);
    let current = json_body(make_current).await;
    assert_eq!(current["is_current"], true);

    let deactivate_current = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/inventory/locations/{location_id}"),
            serde_json::json!({"is_active": false}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(deactivate_current.status(), StatusCode::CONFLICT);

    let duplicate = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "DOHA-2", "name": "Duplicate code"}),
        &owner,
    )
    .await;
    assert_eq!(duplicate.0, StatusCode::CONFLICT);

    sqlx::query("INSERT INTO products (id, name) VALUES ('location-product', 'Location product')")
        .execute(&pool)
        .await
        .expect("location product");
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
         VALUES ('location-variant', 'location-product', 'LOC-1', 'Location variant',
                 'quantity', 'new')",
    )
    .execute(&pool)
    .await
    .expect("location variant");
    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    sqlx::query(
        "INSERT INTO stock_cost_events (
            id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
            location_id, location_provenance
         ) SELECT 'location-stock', now(), 'location-variant', 2, 4, 8,
                  'opening', current_location_id, 'captured_current_shop'
           FROM shop_settings WHERE id = 1",
    )
    .execute(&mut *fixture)
    .await
    .expect("location stock");
    fixture.commit().await.expect("commit location stock");

    let (third_status, third) = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "WARE-2", "name": "Future warehouse"}),
        &owner,
    )
    .await;
    assert_eq!(third_status, StatusCode::CREATED);
    assert_eq!(third["can_be_current"], false);
    let third_id = third["id"].as_str().unwrap();
    let reroute = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/inventory/locations/{third_id}"),
            serde_json::json!({"is_current": true}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(reroute.status(), StatusCode::CONFLICT);

    let stock = get_authed(router.clone(), "/api/reports/stock-valuation", &owner).await;
    assert_eq!(stock.status(), StatusCode::OK);
    let stock = json_body(stock).await;
    assert_eq!(stock["location_context"]["id"], location_id);
    assert_eq!(
        stock["location_context"]["allocation_status"],
        "persisted_location_routing"
    );
    assert_eq!(stock["accessories"][0]["quantity"], "2.0000");
    assert_eq!(stock["accessories"][0]["location_id"], location_id);
    assert_eq!(stock["locations"][0]["id"], location_id);
    assert_eq!(stock["locations"][0]["accessory_count"], 1);
    assert_eq!(stock["locations"][0]["total"], stock["total"]);
    assert_eq!(stock["total"], "8.00");

    let audit_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE entity_type = 'inventory_location'",
    )
    .fetch_one(&pool)
    .await
    .expect("location audits");
    assert_eq!(audit_count, 3);

    sqlx::query(
        "CREATE FUNCTION reject_location_audit() RETURNS TRIGGER AS $$
         BEGIN RAISE EXCEPTION 'reject location audit'; END;
         $$ LANGUAGE plpgsql",
    )
    .execute(&pool)
    .await
    .expect("audit rejection function");
    sqlx::query(
        "CREATE TRIGGER reject_location_audit
         BEFORE INSERT ON audit_events FOR EACH ROW
         WHEN (NEW.entity_type = 'inventory_location')
         EXECUTE FUNCTION reject_location_audit()",
    )
    .execute(&pool)
    .await
    .expect("audit rejection trigger");
    let rollback = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "ROLL-1", "name": "Must roll back"}),
        &owner,
    )
    .await;
    assert_eq!(rollback.0, StatusCode::INTERNAL_SERVER_ERROR);
    let rolled_back: bool = sqlx::query_scalar(
        "SELECT NOT EXISTS (SELECT 1 FROM inventory_locations WHERE code = 'ROLL-1')",
    )
    .fetch_one(&pool)
    .await
    .expect("rolled back location");
    assert!(rolled_back);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn validation_end_to_end_guards_and_statements() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");

    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let (created_cashier, till) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "till",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(created_cashier, StatusCode::CREATED);
    let till_id = till["id"].as_str().unwrap().to_string();
    let cashier = login(router.clone(), "till", "cashier-pass-1").await;

    let (created_books, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "books",
            "password": "accountant-p1",
            "role": "accountant"
        }),
        &owner,
    )
    .await;
    assert_eq!(created_books, StatusCode::CREATED);
    let accountant = login(router.clone(), "books", "accountant-p1").await;

    let (created_temp, temp) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "temphelp",
            "password": "temp-user-pass1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(created_temp, StatusCode::CREATED);
    let temp_id = temp["id"].as_str().unwrap().to_string();
    let temp_session = login(router.clone(), "temphelp", "temp-user-pass1").await;

    let cashier_users = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "nope",
                "password": "cashier-pass-2",
                "role": "cashier"
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_users.status(), StatusCode::FORBIDDEN);

    let owner_disable = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/users/{}", till["id"].as_str().unwrap()),
            serde_json::json!({"is_active": false}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(owner_disable.status(), StatusCode::FORBIDDEN);

    let me_ok = get_authed(router.clone(), "/api/auth/me", &temp_session).await;
    assert_eq!(me_ok.status(), StatusCode::OK);

    let (disabled, disabled_body) = {
        let response = send(
            router.clone(),
            json_request(
                Method::PATCH,
                &format!("/api/users/{temp_id}"),
                serde_json::json!({"is_active": false}),
                Some(&owner),
                true,
            ),
        )
        .await;
        (response.status(), json_body(response).await)
    };
    assert_eq!(disabled, StatusCode::OK);
    assert_eq!(disabled_body["is_active"], false);

    let me_revoked = get_authed(router.clone(), "/api/auth/me", &temp_session).await;
    assert_eq!(me_revoked.status(), StatusCode::UNAUTHORIZED);

    let disabled_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"temphelp","password":"temp-user-pass1"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(disabled_login.status(), StatusCode::UNAUTHORIZED);

    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE role = 'owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let disable_owner = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/users/{owner_id}"),
            serde_json::json!({"is_active": false}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(disable_owner.status(), StatusCode::BAD_REQUEST);

    let reset = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/users/{till_id}"),
            serde_json::json!({"password": "cashier-pass-9"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(reset.status(), StatusCode::OK);
    let old_cashier = send(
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
    assert_eq!(old_cashier.status(), StatusCode::UNAUTHORIZED);
    let cashier = login(router.clone(), "till", "cashier-pass-9").await;

    let supplier = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Wholesale Co",
                    "is_supplier": true,
                    "is_customer": false
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let supplier_id = supplier["id"].as_str().unwrap().to_string();
    let customer = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Buyer",
                    "is_supplier": false,
                    "is_customer": true
                }),
                Some(&accountant),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_id = customer["id"].as_str().unwrap().to_string();
    let person = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Walk-in seller",
                    "is_supplier": true,
                    "is_customer": true
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let person_id = person["id"].as_str().unwrap().to_string();

    let product = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/products",
                serde_json::json!({"name": "Phone Z", "brand": "Acme"}),
                Some(&accountant),
                true,
            ),
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap();
    let phone = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "PHONE-Z",
                    "name": "128GB",
                    "tracking_mode": "serialized",
                    "condition_default": "new",
                    "required_identifier_kind": "imei"
                }),
                Some(&accountant),
                true,
            ),
        )
        .await,
    )
    .await;
    let phone_id = phone["id"].as_str().unwrap().to_string();
    let used = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "PHONE-Z-USED",
                    "name": "Used",
                    "tracking_mode": "serialized",
                    "condition_default": "used",
                    "required_identifier_kind": "imei"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let used_id = used["id"].as_str().unwrap().to_string();
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CASE-Z",
                    "name": "Case",
                    "tracking_mode": "quantity",
                    "condition_default": "new"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let case_id = case["id"].as_str().unwrap().to_string();
    let service = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/services",
                serde_json::json!({"name": "Setup"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let service_id = service["id"].as_str().unwrap().to_string();

    let period = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/periods",
                serde_json::json!({
                    "name": "2026-03",
                    "starts_on": "1900-01-01",
                    "ends_on": "2200-12-31"
                }),
                Some(&accountant),
                true,
            ),
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().unwrap().to_string();

    let accounts = json_body(get_authed(router.clone(), "/api/accounts", &owner).await).await;
    let capital_id = account_id(&accounts, "capital");
    let cash_id = account_id(&accounts, "cash");
    let inv_device = account_id(&accounts, "inventory_device");
    let inv_acc = account_id(&accounts, "inventory_accessory");
    let ar_id = account_id(&accounts, "ar");
    let ap_id = account_id(&accounts, "ap");

    let (opening_status, opening) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-1",
            "period_id": period_id,
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "100.00",
                "identifiers": [{"identifier_type": "imei", "value": "111111111111111"}]
            }],
            "accessories": [{
                "variant_id": case_id,
                "quantity": "5",
                "unit_cost": "10.00"
            }],
            "lines": [{
                "account_id": capital_id,
                "debit": "0.00",
                "credit": "150.00"
            }]
        }),
        &accountant,
    )
    .await;
    assert_eq!(opening_status, StatusCode::CREATED, "{opening}");

    let policy = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/warranty-policies",
                serde_json::json!({
                    "name": "Shop 90",
                    "duration_days": 90,
                    "coverage_text": "Shop terms only. Not legal guidance."
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let policy_id = policy["id"].as_str().unwrap().to_string();

    let cashier_purchase = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            serde_json::json!({
                "idempotency_key": "nope",
                "period_id": period_id,
                "party_id": supplier_id,
                "source": "supplier",
                "devices": [],
                "accessories": [],
                "settlements": [{"method": "cash", "amount": "1.00"}]
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_purchase.status(), StatusCode::FORBIDDEN);

    let purchase_body = serde_json::json!({
        "idempotency_key": "po-val-1",
        "period_id": period_id,
        "party_id": supplier_id,
        "source": "supplier",
        "devices": [
            {
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "2000.00",
                "identifiers": [{"identifier_type": "imei", "value": "222222222222222"}]
            },
            {
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "2000.00",
                "identifiers": [{"identifier_type": "imei", "value": "333333333333333"}]
            },
            {
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "2000.00",
                "identifiers": [{"identifier_type": "imei", "value": "444444444444444"}]
            }
        ],
        "accessories": [{
            "variant_id": case_id,
            "quantity": "2",
            "unit_cost": "60.00"
        }],
        "settlements": [{"method": "on_account", "amount": "6120.00"}]
    });
    let (purchase_status, purchase) = post(
        router.clone(),
        "/api/purchases",
        purchase_body.clone(),
        &accountant,
    )
    .await;
    assert_eq!(purchase_status, StatusCode::CREATED, "{purchase}");
    let purchase_id = purchase["id"].as_str().unwrap().to_string();

    let mismatch = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            serde_json::json!({
                "idempotency_key": "po-val-1",
                "period_id": period_id,
                "party_id": supplier_id,
                "source": "supplier",
                "devices": [{
                    "variant_id": phone_id,
                    "condition": "new",
                    "unit_cost": "1.00",
                    "identifiers": [{"identifier_type": "imei", "value": "999999999999999"}]
                }],
                "settlements": [{"method": "cash", "amount": "1.00"}]
            }),
            Some(&accountant),
            true,
        ),
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);
    assert_eq!(
        json_body(mismatch).await["error"]["code"],
        "idempotency_mismatch"
    );

    let (buyback_status, buyback) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "bb-1",
            "period_id": period_id,
            "party_id": person_id,
            "source": "individual",
            "devices": [{
                "variant_id": used_id,
                "condition": "used",
                "unit_cost": "400.00",
                "identifiers": [{"identifier_type": "imei", "value": "555555555555555"}]
            }],
            "settlements": [{"method": "cash", "amount": "400.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(buyback_status, StatusCode::CREATED, "{buyback}");
    let buyback_id = buyback["id"].as_str().unwrap().to_string();

    let d2 =
        json_body(get_authed(router.clone(), "/api/devices?imei=222222222222222", &owner).await)
            .await;
    let d3 =
        json_body(get_authed(router.clone(), "/api/devices?imei=333333333333333", &owner).await)
            .await;
    let d4 =
        json_body(get_authed(router.clone(), "/api/devices?imei=444444444444444", &owner).await)
            .await;
    let used_dev =
        json_body(get_authed(router.clone(), "/api/devices?imei=555555555555555", &owner).await)
            .await;
    let device_concurrent = d2[0]["id"].as_str().unwrap().to_string();
    let device_sale = d3[0]["id"].as_str().unwrap().to_string();
    let device_return = d4[0]["id"].as_str().unwrap().to_string();
    let device_used = used_dev[0]["id"].as_str().unwrap().to_string();

    let sale_a = serde_json::json!({
        "idempotency_key": "si-conc-a",
        "period_id": period_id,
        "party_id": customer_id,
        "lines": [{"kind": "device", "device_id": device_concurrent, "unit_price": "2500.00"}],
        "settlements": [{"method": "cash", "amount": "2500.00"}]
    });
    let sale_b = serde_json::json!({
        "idempotency_key": "si-conc-b",
        "period_id": period_id,
        "party_id": customer_id,
        "lines": [{"kind": "device", "device_id": device_concurrent, "unit_price": "2500.00"}],
        "settlements": [{"method": "cash", "amount": "2500.00"}]
    });
    let (left, right) = tokio::join!(
        send(
            router.clone(),
            json_request(Method::POST, "/api/sales", sale_a, Some(&owner), true),
        ),
        send(
            router.clone(),
            json_request(Method::POST, "/api/sales", sale_b, Some(&cashier), true),
        )
    );
    let statuses = [left.status(), right.status()];
    assert!(
        statuses.contains(&StatusCode::CREATED) && statuses.contains(&StatusCode::CONFLICT),
        "concurrent sale statuses {statuses:?}"
    );

    let mixed = serde_json::json!({
        "idempotency_key": "si-mixed",
        "period_id": period_id,
        "party_id": customer_id,
        "discount_amount": "0.00",
        "warranty_policy_id": policy_id,
        "lines": [
            {"kind": "device", "device_id": device_sale, "unit_price": "3000.00"},
            {"kind": "accessory", "variant_id": case_id, "quantity": "1", "unit_price": "200.00"},
            {"kind": "service", "service_id": service_id, "unit_price": "100.00"}
        ],
        "settlements": [
            {"method": "cash", "amount": "1000.00"},
            {"method": "card_terminal", "amount": "500.00", "terminal_reference": "TERM-V"},
            {"method": "on_account", "amount": "1800.00"}
        ]
    });
    let (sold_status, sold) = post(router.clone(), "/api/sales", mixed, &cashier).await;
    assert_eq!(sold_status, StatusCode::CREATED, "{sold}");
    let sale_id = sold["id"].as_str().unwrap().to_string();
    assert_eq!(sold["tax_status"], "not_configured");
    assert_eq!(sold["tax_applied"], false);

    let sold_again = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": "si-again",
                "period_id": period_id,
                "party_id": customer_id,
                "lines": [{"kind": "device", "device_id": device_sale, "unit_price": "1.00"}],
                "settlements": [{"method": "cash", "amount": "1.00"}]
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(sold_again.status(), StatusCode::CONFLICT);

    let device_after = json_body(
        get_authed(
            router.clone(),
            &format!("/api/devices/{device_sale}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(device_after["status"], "sold");
    let warranty_id = device_after["warranties"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(device_after["warranties"][0]["status"], "active");
    assert_eq!(device_after["warranties"][0]["not_legal_guidance"], true);

    let (claim_status, claim) = post(
        router.clone(),
        "/api/warranty-claims",
        serde_json::json!({"warranty_id": warranty_id, "notes": "Screen note only"}),
        &cashier,
    )
    .await;
    assert_eq!(claim_status, StatusCode::CREATED, "{claim}");
    let claim_id = claim["id"].as_str().unwrap().to_string();
    let patched = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/warranty-claims/{claim_id}"),
            serde_json::json!({"status": "noted"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(patched.status(), StatusCode::OK);

    let open_recv = get_authed(
        router.clone(),
        &format!("/api/parties/{customer_id}/open-documents?entry_kind=receivable"),
        &cashier,
    )
    .await;
    assert_eq!(open_recv.status(), StatusCode::OK);
    let open_recv_body = json_body(open_recv).await;
    let open_sale = open_recv_body
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["document_id"] == sale_id)
        .expect("sale outstanding for cashier");
    assert_eq!(open_sale["open_amount"], "1800.00");
    assert_eq!(open_sale["doc_number"], sold["doc_number"]);
    assert!(open_sale.get("amount").is_none());
    let cashier_pay = get_authed(
        router.clone(),
        &format!("/api/parties/{customer_id}/open-documents?entry_kind=payable"),
        &cashier,
    )
    .await;
    assert_eq!(cashier_pay.status(), StatusCode::FORBIDDEN);
    let books_pay = get_authed(
        router.clone(),
        &format!("/api/parties/{customer_id}/open-documents?entry_kind=payable"),
        &owner,
    )
    .await;
    assert_eq!(books_pay.status(), StatusCode::OK);

    let (receipt_status, _) = post(
        router.clone(),
        "/api/receipts",
        serde_json::json!({
            "idempotency_key": "cr-val",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "800.00"}],
            "allocations": [{"document_id": sale_id, "amount": "800.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(receipt_status, StatusCode::CREATED);

    let over_receipt = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/receipts",
            serde_json::json!({
                "idempotency_key": "cr-over",
                "period_id": period_id,
                "party_id": customer_id,
                "settlements": [{"method": "cash", "amount": "5000.00"}],
                "allocations": [{"document_id": sale_id, "amount": "5000.00"}]
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(over_receipt.status(), StatusCode::CONFLICT);

    let (deposit_status, _) = post(
        router.clone(),
        "/api/deposits",
        serde_json::json!({
            "idempotency_key": "cd-val",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "100.00"}],
            "allocations": [{"document_id": sale_id, "amount": "80.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(deposit_status, StatusCode::CREATED);

    let over_deposit = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/deposits",
            serde_json::json!({
                "idempotency_key": "cd-over",
                "period_id": period_id,
                "party_id": customer_id,
                "settlements": [{"method": "cash", "amount": "10.00"}],
                "allocations": [{"document_id": sale_id, "amount": "20.00"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(over_deposit.status(), StatusCode::CONFLICT);

    let (refund_dep, _) = post(
        router.clone(),
        "/api/deposits/refunds",
        serde_json::json!({
            "idempotency_key": "cdr-1",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "20.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(refund_dep, StatusCode::CREATED);

    let (advance_status, _) = post(
        router.clone(),
        "/api/advances",
        serde_json::json!({
            "idempotency_key": "sa-val",
            "period_id": period_id,
            "party_id": supplier_id,
            "settlements": [{"method": "bank_transfer", "amount": "100.00"}],
            "allocations": [{"document_id": purchase_id, "amount": "60.00"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(advance_status, StatusCode::CREATED);

    let (pay_status, _) = post(
        router.clone(),
        "/api/payments",
        serde_json::json!({
            "idempotency_key": "sp-val",
            "period_id": period_id,
            "party_id": supplier_id,
            "settlements": [{"method": "bank_transfer", "amount": "200.00"}],
            "allocations": [{"document_id": purchase_id, "amount": "200.00"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(pay_status, StatusCode::CREATED);

    let (adv_refund, _) = post(
        router.clone(),
        "/api/advances/refunds",
        serde_json::json!({
            "idempotency_key": "sar-1",
            "period_id": period_id,
            "party_id": supplier_id,
            "settlements": [{"method": "bank_transfer", "amount": "40.00"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(adv_refund, StatusCode::CREATED);

    let (sale_ret, returned) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-val",
            "period_id": period_id,
            "original_sale_id": sale_id,
            "devices": [{"device_id": device_sale}],
            "settlements": [{"method": "cash", "amount": "3000.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sale_ret, StatusCode::CREATED, "{returned}");
    let held = json_body(
        get_authed(
            router.clone(),
            &format!("/api/devices/{device_sale}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(held["status"], "return_hold");

    let (pur_ret, _) = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "pr-val",
            "period_id": period_id,
            "original_purchase_id": purchase_id,
            "devices": [{"device_id": device_return}],
            "settlements": [{"method": "on_account", "amount": "2000.00"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(pur_ret, StatusCode::CREATED);

    let cashier_pur_ret = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases/returns",
            serde_json::json!({
                "idempotency_key": "pr-no",
                "period_id": period_id,
                "original_purchase_id": buyback_id,
                "devices": [{"device_id": device_used}],
                "settlements": [{"method": "cash", "amount": "400.00"}]
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_pur_ret.status(), StatusCode::FORBIDDEN);

    let (expense_status, _) = post(
        router.clone(),
        "/api/expenses",
        serde_json::json!({
            "idempotency_key": "ex-val",
            "period_id": period_id,
            "amount": "25.00",
            "settlements": [{"method": "cash", "amount": "25.00"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(expense_status, StatusCode::CREATED);

    let (card_status, _) = post(
        router.clone(),
        "/api/card-settlements",
        serde_json::json!({
            "idempotency_key": "cs-val",
            "period_id": period_id,
            "clearing_amount": "500.00",
            "fee_amount": "10.00",
            "bank_amount": "490.00",
            "terminal_reference": "TERM-V"
        }),
        &owner,
    )
    .await;
    assert_eq!(card_status, StatusCode::CREATED);

    let (session_status, session) = post(
        router.clone(),
        "/api/cash-sessions",
        serde_json::json!({"opening_cash": "50.00"}),
        &cashier,
    )
    .await;
    assert_eq!(session_status, StatusCode::CREATED);
    let session_id = session["id"].as_str().unwrap().to_string();
    let (move_status, _) = post(
        router.clone(),
        &format!("/api/cash-sessions/{session_id}/movements"),
        serde_json::json!({
            "idempotency_key": "cm-val",
            "period_id": period_id,
            "kind": "in",
            "amount": "10.00"
        }),
        &cashier,
    )
    .await;
    assert_eq!(move_status, StatusCode::CREATED);
    let closed = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/close"),
            serde_json::json!({
                "idempotency_key": "cc-val",
                "period_id": period_id,
                "counted_cash": "60.00"
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(closed.status(), StatusCode::OK);
    let closed_body = json_body(closed).await;
    assert_eq!(closed_body["expected_cash"], "60.00");
    assert_eq!(closed_body["variance_amount"], "0.00");

    let tb =
        json_body(get_authed(router.clone(), "/api/reports/trial-balance", &owner).await).await;
    assert_eq!(tb["total_debit"], tb["total_credit"]);
    let pnl =
        json_body(get_authed(router.clone(), "/api/reports/profit-and-loss", &accountant).await)
            .await;
    assert!(pnl["net_result"].as_str().is_some());
    let bs =
        json_body(get_authed(router.clone(), "/api/reports/balance-sheet", &owner).await).await;
    assert_eq!(bs["total_assets"], bs["total_liabilities_and_equity"]);
    let stock =
        json_body(get_authed(router.clone(), "/api/reports/stock-valuation", &owner).await).await;
    let stock_total = crate::parse_numeric(stock["total"].as_str().unwrap()).unwrap();
    let inv_net = {
        let (dev_dr, dev_cr) = tb_purpose(&tb, "inventory_device");
        let (acc_dr, acc_cr) = tb_purpose(&tb, "inventory_accessory");
        crate::parse_numeric(&dev_dr).unwrap() - crate::parse_numeric(&dev_cr).unwrap()
            + crate::parse_numeric(&acc_dr).unwrap()
            - crate::parse_numeric(&acc_cr).unwrap()
    };
    assert_eq!(inv_net, stock_total, "stock {stock} vs inventory GL");

    let ar = json_body(get_authed(router.clone(), "/api/reports/ar", &owner).await).await;
    let ap = json_body(get_authed(router.clone(), "/api/reports/ap", &owner).await).await;
    let ar_gl_row = tb["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_id"] == ar_id)
        .unwrap();
    let ap_gl_row = tb["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_id"] == ap_id)
        .unwrap();
    let ar_gl = crate::parse_numeric(ar_gl_row["debit"].as_str().unwrap()).unwrap()
        - crate::parse_numeric(ar_gl_row["credit"].as_str().unwrap()).unwrap();
    let ap_gl = crate::parse_numeric(ap_gl_row["credit"].as_str().unwrap()).unwrap()
        - crate::parse_numeric(ap_gl_row["debit"].as_str().unwrap()).unwrap();
    let ar_open: rust_decimal::Decimal = ar
        .as_array()
        .unwrap()
        .iter()
        .map(|row| crate::parse_numeric(row["open_amount"].as_str().unwrap()).unwrap())
        .sum();
    let ap_open: rust_decimal::Decimal = ap
        .as_array()
        .unwrap()
        .iter()
        .map(|row| crate::parse_numeric(row["open_amount"].as_str().unwrap()).unwrap())
        .sum();
    assert_eq!(ar_gl, ar_open, "AR GL vs subledger");
    assert_eq!(ap_gl, ap_open, "AP GL vs subledger");

    let cashier_tb = get_authed(router.clone(), "/api/reports/trial-balance", &cashier).await;
    assert_eq!(cashier_tb.status(), StatusCode::FORBIDDEN);

    let pnl_csv = get_authed(
        router.clone(),
        "/api/reports/profit-and-loss?format=csv",
        &owner,
    )
    .await;
    assert_eq!(pnl_csv.status(), StatusCode::OK);
    let bs_csv = get_authed(
        router.clone(),
        "/api/reports/balance-sheet?format=csv",
        &owner,
    )
    .await;
    assert_eq!(bs_csv.status(), StatusCode::OK);

    let closed_period = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/periods/{period_id}/close"),
            serde_json::json!({}),
            Some(&accountant),
            true,
        ),
    )
    .await;
    assert_eq!(closed_period.status(), StatusCode::OK);
    let blocked = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/expenses",
            serde_json::json!({
                "idempotency_key": "ex-closed",
                "period_id": period_id,
                "amount": "1.00",
                "settlements": [{"method": "cash", "amount": "1.00"}]
            }),
            Some(&accountant),
            true,
        ),
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::CONFLICT);
    assert_eq!(json_body(blocked).await["error"]["code"], "period_closed");

    let _ = (cash_id, inv_device, inv_acc, device_used, buyback_id);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn receipt_line_identity_survives_catalog_rename_and_old_fallback() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");

    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let (created_cashier, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "till",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(created_cashier, StatusCode::CREATED);
    let cashier = login(router.clone(), "till", "cashier-pass-1").await;

    let period = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/periods",
                serde_json::json!({
                    "name": "2026-09",
                    "starts_on": "1900-01-01",
                    "ends_on": "2200-12-31"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().unwrap().to_string();

    let supplier = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "QA Supplier",
                    "is_supplier": true,
                    "is_customer": false
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let supplier_id = supplier["id"].as_str().unwrap().to_string();
    let customer = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "QA Customer",
                    "is_supplier": false,
                    "is_customer": true
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_id = customer["id"].as_str().unwrap().to_string();

    let product = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/products",
                serde_json::json!({"name": "QA Phone", "brand": "QA"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap().to_string();
    let phone = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "QA-PHONE",
                    "name": "128GB",
                    "tracking_mode": "serialized",
                    "condition_default": "new",
                    "required_identifier_kind": "imei"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let phone_id = phone["id"].as_str().unwrap().to_string();
    let service = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/services",
                serde_json::json!({"name": "QA Setup"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let service_id = service["id"].as_str().unwrap().to_string();

    let (purchase_status, purchase) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-ident",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "1000.00",
                "identifiers": [
                    {"identifier_type": "imei", "value": "111111111111111"},
                    {"identifier_type": "imei", "value": "222222222222222"}
                ]
            }],
            "settlements": [{"method": "cash", "amount": "1000.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(purchase_status, StatusCode::CREATED, "{purchase}");
    let device =
        json_body(get_authed(router.clone(), "/api/devices?imei=111111111111111", &owner).await)
            .await;
    let device_id = device[0]["id"].as_str().unwrap().to_string();

    let (sale_status, sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-ident",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [
                {"kind": "device", "device_id": device_id, "unit_price": "1500.00"},
                {"kind": "service", "service_id": service_id, "unit_price": "50.00"}
            ],
            "settlements": [
                {"method": "cash", "amount": "1000.00"},
                {"method": "on_account", "amount": "550.00"}
            ]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sale_status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap().to_string();
    assert!(sale["journal_lines"].as_array().unwrap().is_empty());
    assert_eq!(sale["original_on_account"], "550.00");
    let sale_settlements = sale["settlements"].as_array().unwrap();
    assert_eq!(sale_settlements.len(), 1);
    assert_eq!(sale_settlements[0]["method"], "cash");
    assert_eq!(sale_settlements[0]["amount"], "1000.00");
    assert!(
        sale_settlements
            .iter()
            .all(|row| row["method"] != "on_account")
    );
    let sale_lines = sale["lines"].as_array().unwrap();
    let device_line = sale_lines
        .iter()
        .find(|line| line["line_kind"] == "device")
        .unwrap();
    let service_line = sale_lines
        .iter()
        .find(|line| line["line_kind"] == "service")
        .unwrap();
    assert!(device_line["unit_cost"].is_null());
    assert_eq!(device_line["identity"]["recorded_at_posting"], true);
    assert_eq!(device_line["identity"]["product_name"], "QA Phone");
    assert_eq!(device_line["identity"]["variant_name"], "128GB");
    assert_eq!(device_line["identity"]["sku"], "QA-PHONE");
    assert_eq!(
        device_line["identity"]["imeis"],
        serde_json::json!(["111111111111111", "222222222222222"])
    );
    assert!(device_line["identity"].get("unit_cost").is_none());
    assert_eq!(service_line["identity"]["service_name"], "QA Setup");
    assert!(service_line["unit_cost"].is_null());

    let rename_product = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/products/{product_id}"),
            serde_json::json!({"name": "RENAMED PHONE", "brand": "QA"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rename_product.status(), StatusCode::OK);
    let rename_variant = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/variants/{phone_id}"),
            serde_json::json!({
                "sku": "QA-PHONE-NEW",
                "name": "RENAMED VARIANT",
                "tracking_mode": "serialized",
                "condition_default": "new",
                "required_identifier_kind": "imei"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rename_variant.status(), StatusCode::OK, "variant rename");
    let rename_service = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/services/{service_id}"),
            serde_json::json!({"name": "RENAMED SETUP"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rename_service.status(), StatusCode::OK);

    let cashier_get = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{sale_id}"),
            &cashier,
        )
        .await,
    )
    .await;
    assert!(cashier_get["journal_lines"].as_array().unwrap().is_empty());
    assert_eq!(cashier_get["original_on_account"], "550.00");
    let after = cashier_get["lines"].as_array().unwrap();
    let device_after = after
        .iter()
        .find(|line| line["line_kind"] == "device")
        .unwrap();
    let service_after = after
        .iter()
        .find(|line| line["line_kind"] == "service")
        .unwrap();
    assert!(device_after["unit_cost"].is_null());
    assert_eq!(device_after["identity"]["product_name"], "QA Phone");
    assert_eq!(device_after["identity"]["variant_name"], "128GB");
    assert_eq!(device_after["identity"]["sku"], "QA-PHONE");
    assert_eq!(
        device_after["identity"]["imeis"],
        serde_json::json!(["111111111111111", "222222222222222"])
    );
    assert_eq!(service_after["identity"]["service_name"], "QA Setup");
    assert_ne!(device_after["identity"]["product_name"], "RENAMED PHONE");
    assert_ne!(service_after["identity"]["service_name"], "RENAMED SETUP");

    let books_get =
        json_body(get_authed(router.clone(), &format!("/api/documents/{sale_id}"), &owner).await)
            .await;
    let books_device = books_get["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "device")
        .unwrap();
    assert_eq!(books_device["unit_cost"], "1000.00");
    assert_eq!(books_device["identity"]["product_name"], "QA Phone");
    assert!(!books_get["journal_lines"].as_array().unwrap().is_empty());
    assert_eq!(books_get["original_on_account"], "550.00");

    let (receipt_status, receipt) = post(
        router.clone(),
        "/api/receipts",
        serde_json::json!({
            "idempotency_key": "cr-ident",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "550.00"}],
            "allocations": [{"document_id": sale_id, "amount": "550.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(receipt_status, StatusCode::CREATED, "{receipt}");
    assert_eq!(receipt["original_on_account"], "0.00");
    assert!(receipt["journal_lines"].as_array().unwrap().is_empty());
    let sale_after_receipt = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{sale_id}"),
            &cashier,
        )
        .await,
    )
    .await;
    assert_eq!(sale_after_receipt["original_on_account"], "550.00");
    assert!(
        sale_after_receipt["journal_lines"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(
        sale_after_receipt["settlements"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["method"] != "on_account")
    );
    let open_after = json_body(
        get_authed(
            router.clone(),
            &format!("/api/parties/{customer_id}/open-documents?entry_kind=receivable"),
            &cashier,
        )
        .await,
    )
    .await;
    assert!(
        open_after
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["document_id"] != sale_id),
        "current open balance must change; original on-account must not"
    );

    let device_row =
        json_body(get_authed(router.clone(), &format!("/api/devices/{device_id}"), &owner).await)
            .await;
    let ident_id = device_row["identifiers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["value"] == "111111111111111")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let correct_status = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/devices/{device_id}/identifier-corrections"),
            serde_json::json!({
                "identifier_id": ident_id,
                "new_value": "999999999999999",
                "reason": "qa correction"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(
        correct_status.status(),
        StatusCode::OK,
        "identifier correct"
    );
    // Correcting to the value it already has records nothing.
    let unchanged = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/devices/{device_id}/identifier-corrections"),
            serde_json::json!({
                "identifier_id": ident_id,
                "new_value": " 999999999999999 ",
                "reason": "qa correction again"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(unchanged.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        json_body(unchanged).await["error"]["message"],
        "Nothing to correct."
    );

    let (sr_status, sr) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-ident-svc",
            "period_id": period_id,
            "original_sale_id": sale_id,
            "services": [{"service_id": service_id, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "50.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sr_status, StatusCode::CREATED, "{sr}");
    let sr_service = sr["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "service")
        .unwrap();
    assert_eq!(sr_service["identity"]["recorded_at_posting"], true);
    assert_eq!(sr_service["identity"]["service_name"], "QA Setup");
    assert_ne!(sr_service["identity"]["service_name"], "RENAMED SETUP");
    assert!(sr_service["unit_cost"].is_null());
    assert!(sr["journal_lines"].as_array().unwrap().is_empty());

    let case_product = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/products",
                serde_json::json!({"name": "QA Case", "brand": "QA", "attributes": [{"name": "Color", "value": "Clear"}]}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let case_product_id = case_product["id"].as_str().unwrap().to_string();
    let each_unit = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/catalog/base-units",
                serde_json::json!({"name": "Each", "symbol": "ea"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let each_unit_id = each_unit["id"].as_str().unwrap().to_string();
    let case_variant = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{case_product_id}/variants"),
                serde_json::json!({
                    "sku": "QA-CASE",
                    "name": "Clear",
                    "tracking_mode": "quantity",
                    "condition_default": "new",
                    "base_unit_id": each_unit_id
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let case_id = case_variant["id"].as_str().unwrap().to_string();
    sqlx::query(
        "INSERT INTO product_trims (id,product_id,name) VALUES ('identity-pro-trim',$1,'Pro')",
    )
    .bind(&case_product_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE variants SET trim_id='identity-pro-trim' WHERE id=$1")
        .bind(&case_id)
        .execute(&pool)
        .await
        .unwrap();
    let suppliers_url = format!("/api/variants/{case_id}/suppliers");
    let before_suppliers =
        json_body(get_authed(router.clone(), &suppliers_url, &owner).await).await;
    assert_eq!(before_suppliers, serde_json::json!([]));
    let (po_case_status, po_case) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-ident-case",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "2",
                "unit_cost": "10.00"
            }],
            "settlements": [{"method": "cash", "amount": "20.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_case_status, StatusCode::CREATED, "{po_case}");
    let po_case_id = po_case["id"].as_str().unwrap().to_string();
    assert_eq!(po_case["lines"][0]["identity"]["brand"], "QA");
    assert_eq!(po_case["lines"][0]["identity"]["trim_name"], "Pro");
    assert_eq!(
        po_case["lines"][0]["identity"]["attributes"],
        serde_json::json!([{"name":"Color","value":"Clear"}])
    );
    let suppliers = json_body(get_authed(router.clone(), &suppliers_url, &owner).await).await;
    assert_eq!(suppliers[0]["supplier_id"], supplier_id);
    assert_eq!(suppliers[0]["supplier_name"], "QA Supplier");
    assert_eq!(suppliers[0]["receipt_count"], 1);
    assert_eq!(
        get_authed(router.clone(), &suppliers_url, &cashier)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );

    let rename_case = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/products/{case_product_id}"),
            serde_json::json!({"name": "RENAMED CASE", "brand": "RENAMED BRAND", "attributes": [{"name":"Color","value":"Red"}]}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rename_case.status(), StatusCode::OK);
    let (rv_status, rv) = post(
        router.clone(),
        &format!("/api/documents/{po_case_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-ident-case",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rv_status, StatusCode::CREATED, "{rv}");
    let rv_id = rv["id"].as_str().unwrap().to_string();
    let rv_acc = rv["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "accessory")
        .unwrap();
    assert_eq!(rv_acc["quantity"], "-2.0000");
    assert_eq!(rv_acc["line_amount"], "-20.00");
    assert_eq!(rv_acc["unit_price"], "10.00");
    assert_eq!(rv_acc["unit_cost"], "10.00");
    assert_eq!(rv_acc["identity"]["recorded_at_posting"], true);
    assert_eq!(rv_acc["identity"]["product_name"], "QA Case");
    assert_eq!(rv_acc["identity"]["sku"], "QA-CASE");
    assert_eq!(rv_acc["identity"]["brand"], "QA");
    assert_eq!(rv_acc["identity"]["trim_name"], "Pro");
    assert_eq!(rv_acc["identity"]["attributes"][0]["value"], "Clear");
    let after_reversal = json_body(get_authed(router.clone(), &suppliers_url, &owner).await).await;
    assert_eq!(after_reversal, serde_json::json!([]));

    assert_eq!(rv_acc["identity"]["base_unit_name"], "Each");
    assert_eq!(rv_acc["identity"]["base_unit_symbol"], "ea");
    assert_ne!(rv_acc["identity"]["product_name"], "RENAMED CASE");
    assert!(rv_acc["identity"].get("unit_cost").is_none());
    assert!(!rv["journal_lines"].as_array().unwrap().is_empty());

    let source_after = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{po_case_id}"),
            &owner,
        )
        .await,
    )
    .await;
    let source_acc = source_after["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "accessory")
        .unwrap();
    assert_eq!(source_acc["quantity"], "2.0000");
    assert_eq!(source_acc["line_amount"], "20.00");
    assert_eq!(source_acc["unit_price"], "10.00");
    assert_eq!(source_acc["unit_cost"], "10.00");
    assert_eq!(source_acc["identity"]["product_name"], "QA Case");
    assert_eq!(source_acc["identity"]["base_unit_name"], "Each");
    assert_eq!(source_acc["identity"]["base_unit_symbol"], "ea");

    let source_event: (Decimal, Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, unit_cost, value_amount FROM stock_cost_events
         WHERE document_id = $1 AND device_id IS NULL",
    )
    .bind(&po_case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let reversal_event: (Decimal, Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, unit_cost, value_amount FROM stock_cost_events
         WHERE document_id = $1 AND device_id IS NULL",
    )
    .bind(&rv_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(source_event.0), "2.0000");
    assert_eq!(crate::money::money_string(source_event.2), "20.00");
    assert_eq!(crate::money::quantity_string(reversal_event.0), "-2.0000");
    assert_eq!(crate::money::money_string(reversal_event.1), "10.00");
    assert_eq!(crate::money::money_string(reversal_event.2), "-20.00");
    assert_eq!(reversal_event.0, -source_event.0);
    assert_eq!(reversal_event.1, source_event.1);
    assert_eq!(reversal_event.2, -source_event.2);

    let accounts = json_body(get_authed(router.clone(), "/api/accounts", &owner).await).await;
    let cash_id = account_id(&accounts, "cash");
    let inv_acc = account_id(&accounts, "inventory_accessory");
    let source_inv = source_after["journal_lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["account_id"] == inv_acc)
        .unwrap();
    let rv_inv = rv["journal_lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["account_id"] == inv_acc)
        .unwrap();
    assert_eq!(source_inv["debit"], "20.00");
    assert_eq!(source_inv["credit"], "0.00");
    assert_eq!(rv_inv["debit"], "0.00");
    assert_eq!(rv_inv["credit"], "20.00");
    let source_cash = source_after["journal_lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["account_id"] == cash_id)
        .unwrap();
    let rv_cash = rv["journal_lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["account_id"] == cash_id)
        .unwrap();
    assert_eq!(source_cash["debit"], "0.00");
    assert_eq!(source_cash["credit"], "20.00");
    assert_eq!(rv_cash["debit"], "20.00");
    assert_eq!(rv_cash["credit"], "0.00");

    let cashier_rv = get_authed(router.clone(), &format!("/api/documents/{rv_id}"), &cashier).await;
    assert_eq!(cashier_rv.status(), StatusCode::FORBIDDEN);
    let cashier_source = get_authed(
        router.clone(),
        &format!("/api/documents/{po_case_id}"),
        &cashier,
    )
    .await;
    assert_eq!(cashier_source.status(), StatusCode::FORBIDDEN);

    // Keep the modern invoice above intact. A separate legitimately stocked
    // device exercises the legacy NULL identity path; its line is constructed
    // before the first sale commit rather than mutating a sealed document.
    let (legacy_purchase_status, legacy_purchase) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-ident-legacy",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "1000.00",
                "identifiers": [{"identifier_type":"imei","value":"333333333333333"}]
            }],
            "settlements": [{"method":"cash","amount":"1000.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(
        legacy_purchase_status,
        StatusCode::CREATED,
        "{legacy_purchase}"
    );
    let legacy_devices =
        json_body(get_authed(router.clone(), "/api/devices?imei=333333333333333", &owner).await)
            .await;
    let legacy_device_id = legacy_devices[0]["id"].as_str().unwrap().to_string();
    let payload = serde_json::json!({
        "idempotency_key":"si-ident-legacy",
        "period_id":period_id,
        "party_id":customer_id,
        "lines":[{"kind":"device","device_id":legacy_device_id,"unit_price":"1500.00"}],
        "settlements":[{"method":"cash","amount":"1500.00"}]
    });
    let request: crate::domain::sale::SaleRequest =
        serde_json::from_value(payload.clone()).unwrap();
    let hash = crate::domain::ledger::hash_payload(&serde_json::to_value(&request).unwrap());
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mut tx = pool.begin().await.unwrap();
    assert!(
        crate::domain::ledger::lock_idempotency(
            &mut tx,
            &actor_id,
            &request.idempotency_key,
            &hash,
        )
        .await
        .unwrap()
        .is_none()
    );
    crate::domain::transaction_date::admit_today(&mut tx, &actor_id)
        .await
        .unwrap();
    let legacy_sale = crate::domain::sale::post_sale_tx(
        &mut tx,
        &actor_id,
        true,
        true,
        request,
        None,
        None,
        Some(hash),
        true,
        false,
        true,
    )
    .await
    .unwrap();
    let legacy_sale_id = legacy_sale.id;
    let line =
        sqlx::query("UPDATE document_lines SET identity_snapshot = NULL WHERE document_id = $1")
            .bind(&legacy_sale_id)
            .execute(&mut *tx)
            .await
            .unwrap();
    assert_eq!(line.rows_affected(), 1);
    tx.commit().await.unwrap();
    let modern_unchanged = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{sale_id}"),
            &cashier,
        )
        .await,
    )
    .await;
    assert_eq!(modern_unchanged["render_document"], sale["render_document"]);

    let fallback = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{legacy_sale_id}"),
            &cashier,
        )
        .await,
    )
    .await;
    let fallback_device = fallback["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "device")
        .unwrap();
    assert_eq!(fallback_device["identity"]["recorded_at_posting"], false);
    assert!(fallback_device["identity"]["product_name"].is_null());
    assert!(fallback_device["identity"]["sku"].is_null());
    assert_eq!(fallback_device["identity"]["imeis"], serde_json::json!([]));
    assert_ne!(fallback_device["identity"]["product_name"], "RENAMED PHONE");
    assert_ne!(fallback_device["identity"]["product_name"], "QA Phone");
    assert!(fallback_device["unit_cost"].is_null());
    assert!(fallback["journal_lines"].as_array().unwrap().is_empty());

    let (sr_dev_status, sr_dev) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-ident-legacy-dev",
            "period_id": period_id,
            "original_sale_id": legacy_sale_id,
            "devices": [{"device_id": legacy_device_id}],
            "settlements": [{"method": "cash", "amount": "1500.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sr_dev_status, StatusCode::CREATED, "{sr_dev}");
    let sr_device = sr_dev["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "device")
        .unwrap();
    assert_eq!(sr_device["identity"]["recorded_at_posting"], false);
    assert!(sr_device["identity"]["product_name"].is_null());
    assert_eq!(sr_device["identity"]["imeis"], serde_json::json!([]));
    assert_ne!(sr_device["identity"]["product_name"], "RENAMED PHONE");
    assert_ne!(sr_device["identity"]["sku"], "QA-PHONE-NEW");
    assert!(!format!("{}", sr_device["identity"]).contains("999999999999999"));
    assert!(sr_device["unit_cost"].is_null());
    assert!(!format!("{}", sr_device["identity"]).contains("333333333333333"));

    // Preserve the original modern sale's full device-return financial path;
    // its frozen identity survives both catalogue and identifier correction.
    let (modern_return_status, modern_return) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-ident-dev",
            "period_id": period_id,
            "original_sale_id": sale_id,
            "devices": [{"device_id": device_id}],
            "settlements": [{"method": "cash", "amount": "1500.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(modern_return_status, StatusCode::CREATED, "{modern_return}");
    let modern_device = modern_return["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["line_kind"] == "device")
        .unwrap();
    assert_eq!(modern_device["identity"]["recorded_at_posting"], true);
    assert_eq!(modern_device["identity"]["product_name"], "QA Phone");
    assert_eq!(
        modern_device["identity"]["imeis"],
        serde_json::json!(["111111111111111", "222222222222222"])
    );
    assert!(modern_device["unit_cost"].is_null());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn opening_on_account_memo_does_not_fabricate_credit() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");

    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let customer = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Opening customer",
                    "is_supplier": false,
                    "is_customer": true
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_id = customer["id"].as_str().unwrap().to_string();
    let supplier = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Opening supplier",
                    "is_supplier": true,
                    "is_customer": false
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let supplier_id = supplier["id"].as_str().unwrap().to_string();
    let product = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/products",
                serde_json::json!({"name": "Credit Guard", "brand": "QA"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap();
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CG-CASE",
                    "name": "Case",
                    "tracking_mode": "quantity",
                    "condition_default": "new"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let case_id = case["id"].as_str().unwrap().to_string();
    let period = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/periods",
                serde_json::json!({
                    "name": "2026-09",
                    "starts_on": "1900-01-01",
                    "ends_on": "2200-12-31"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().unwrap().to_string();
    let accounts = json_body(get_authed(router.clone(), "/api/accounts", &owner).await).await;
    let ar_id = account_id(&accounts, "ar");
    let ap_id = account_id(&accounts, "ap");
    let capital_id = account_id(&accounts, "capital");

    let (opening_status, opening) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-onacct-collision",
            "period_id": period_id,
            "lines": [
                {
                    "account_id": ar_id,
                    "debit": "50.00",
                    "credit": "0.00",
                    "party_id": customer_id,
                    "memo": "opening ar"
                },
                {
                    "account_id": ap_id,
                    "debit": "0.00",
                    "credit": "30.00",
                    "party_id": supplier_id,
                    "memo": "opening ap"
                },
                {
                    "account_id": capital_id,
                    "debit": "0.00",
                    "credit": "20.00",
                    "memo": "on_account"
                }
            ]
        }),
        &owner,
    )
    .await;
    assert_eq!(opening_status, StatusCode::CREATED, "{opening}");
    assert_eq!(opening["doc_type"], "opening_balance");
    assert_eq!(opening["original_on_account"], "0.00");
    let opening_id = opening["id"].as_str().unwrap().to_string();

    let (rev_open_status, opening_reversal) = post(
        router.clone(),
        &format!("/api/documents/{opening_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-ob-onacct",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_open_status, StatusCode::CREATED, "{opening_reversal}");
    assert_eq!(opening_reversal["doc_type"], "reversal");
    assert_eq!(opening_reversal["original_on_account"], "0.00");

    let (purchase_status, purchase) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-onacct-guard",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "1",
                "unit_cost": "40.00"
            }],
            "settlements": [{"method": "on_account", "amount": "40.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(purchase_status, StatusCode::CREATED, "{purchase}");
    assert_eq!(purchase["doc_type"], "supplier_purchase");
    assert_eq!(purchase["original_on_account"], "40.00");
    let purchase_id = purchase["id"].as_str().unwrap().to_string();

    let (rev_po_status, purchase_reversal) = post(
        router.clone(),
        &format!("/api/documents/{purchase_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-po-onacct",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_po_status, StatusCode::CREATED, "{purchase_reversal}");
    assert_eq!(purchase_reversal["doc_type"], "reversal");
    assert_eq!(purchase_reversal["original_on_account"], "-40.00");
}

async fn insert_lock_scope_stock(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO stock_cost_events (
            id, occurred_at, variant_id, quantity, unit_cost, value_amount, event_kind,
            location_id, location_provenance
         ) SELECT $1, now(), 'lock-scope-variant', 1, 5, 5,
                  'opening', current_location_id, 'captured_current_shop'
           FROM shop_settings WHERE id = 1",
    )
    .bind(id)
    .execute(&mut **tx)
    .await
    .map(|_| ())
}

/// REV-2: the location-state lock taken by the stock-location triggers
/// (migration 0094) and by `lock_location_state` is one business-scoped key,
/// so one shop's stock writes no longer queue behind another shop's.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn location_state_lock_is_scoped_to_one_business() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "lock_scope_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'lock_scope_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    sqlx::raw_sql(
        "INSERT INTO products (id, name) VALUES ('lock-scope-product', 'Lock scope');
         INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default)
         VALUES ('lock-scope-variant', 'lock-scope-product', 'LOCK-SCOPE-1', 'Lock scope',
                 'quantity', 'new');
         CREATE SCHEMA lock_scope_other_shop;
         -- Each business has its own date cursor in its own schema.
         CREATE TABLE lock_scope_other_shop.transaction_date_cursor
             (LIKE public.transaction_date_cursor INCLUDING ALL);
         INSERT INTO lock_scope_other_shop.transaction_date_cursor
             SELECT * FROM public.transaction_date_cursor;",
    )
    .execute(&pool)
    .await
    .expect("lock scope fixture");

    // The trigger takes the business-scoped key, never the old global one,
    // and it is the same key the Rust lock takes.
    let mut first = crate::test_support::fixture_transaction(&pool).await;
    insert_lock_scope_stock(&mut first, "lock-scope-stock-1")
        .await
        .expect("first stock write");
    let (scoped, global): (bool, bool) = sqlx::query_as(
        "SELECT
            EXISTS (SELECT 1 FROM pg_locks
                    WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted
                      AND objsubid = 2
                      AND classid = hashtext(current_schema())::oid
                      AND objid = hashtext('location_state')::oid),
            EXISTS (SELECT 1 FROM pg_locks
                    WHERE locktype = 'advisory' AND pid = pg_backend_pid()
                      AND objsubid = 1 AND classid = 0 AND objid = 740017)",
    )
    .fetch_one(&mut *first)
    .await
    .expect("held advisory locks");
    assert!(
        scoped,
        "stock write must hold the business-scoped location lock"
    );
    assert!(
        !global,
        "stock write must not take the old database-wide key"
    );
    crate::domain::locations::lock_location_state(&mut first)
        .await
        .expect("Rust lock re-enters the trigger's lock");
    let held: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pg_locks
         WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND objsubid = 2
           AND classid = hashtext(current_schema())::oid
           AND objid = hashtext('location_state')::oid",
    )
    .fetch_one(&mut *first)
    .await
    .expect("location lock count");
    assert_eq!(held, 1, "trigger and Rust lock are one lock");

    // Another business (its own schema) is not held up by this one.
    let mut other = pool.begin().await.expect("other business transaction");
    sqlx::query("SET LOCAL search_path TO lock_scope_other_shop, public")
        .execute(&mut *other)
        .await
        .expect("other business schema");
    sqlx::query("SET LOCAL lock_timeout = '5s'")
        .execute(&mut *other)
        .await
        .expect("other business lock timeout");
    crate::domain::transaction_date::admit_today(&mut other, &actor_id)
        .await
        .expect("other business date");
    let other_schema: String = sqlx::query_scalar("SELECT current_schema()")
        .fetch_one(&mut *other)
        .await
        .expect("other business current schema");
    assert_eq!(other_schema, "lock_scope_other_shop");
    insert_lock_scope_stock(&mut other, "lock-scope-stock-2")
        .await
        .expect("another business does not wait on this business's location lock");
    other
        .rollback()
        .await
        .expect("discard other business write");

    // The same business still serializes on the location lock. (A second
    // stock write here would first queue on the shared date cursor row, so
    // probe the lock key the trigger and `lock_location_state` share.)
    let mut same = pool.begin().await.expect("same business transaction");
    sqlx::query("SET LOCAL lock_timeout = '300ms'")
        .execute(&mut *same)
        .await
        .expect("same business lock timeout");
    let blocked = sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('location_state'))",
    )
    .execute(&mut *same)
    .await
    .expect_err("same business waits for the location lock");
    assert_eq!(
        blocked
            .as_database_error()
            .and_then(|error| error.code())
            .as_deref(),
        Some("55P03")
    );
    same.rollback().await.expect("discard blocked write");
    first.commit().await.expect("commit first stock write");
    let stocked: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM stock_cost_events WHERE variant_id = 'lock-scope-variant'",
    )
    .fetch_one(&pool)
    .await
    .expect("stock rows");
    assert_eq!(stocked, 1);
}

/// BE-1: the deferred balance trigger (migration 0095) lets balanced
/// postings through and refuses an unbalanced journal at commit.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn unbalanced_journal_is_refused_at_commit() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "balance_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'balance_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
         VALUES('balance-period','Balance','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
         VALUES('balance-party','Balance party',TRUE,FALSE,TRUE);",
    )
    .execute(&pool)
    .await
    .expect("balance fixture");
    let account = |purpose: &'static str| {
        let pool = pool.clone();
        async move {
            sqlx::query_scalar::<_, String>("SELECT id FROM accounts WHERE account_purpose = $1")
                .bind(purpose)
                .fetch_one(&pool)
                .await
                .expect("seeded account")
        }
    };
    let opex = account("opex").await;
    let cash = account("cash").await;

    // A balanced manual journal with a party line still posts: parties are
    // locked before the period and the deferred check passes at commit.
    let posted = crate::domain::posting::post_accountant_journal(
        &pool,
        &actor_id,
        crate::domain::posting::PostJournalRequest {
            idempotency_key: "balanced-1".into(),
            period_id: "balance-period".into(),
            memo: None,
            lines: vec![
                crate::domain::posting::JournalLineInput {
                    account_id: opex.clone(),
                    debit: "12.50".into(),
                    credit: "0.00".into(),
                    party_id: Some("balance-party".into()),
                    memo: None,
                },
                crate::domain::posting::JournalLineInput {
                    account_id: cash.clone(),
                    debit: "0.00".into(),
                    credit: "12.50".into(),
                    party_id: None,
                    memo: None,
                },
            ],
        },
    )
    .await
    .expect("balanced journal posts");
    assert_eq!(posted.lines.len(), 2);

    // A path that skips the Rust check cannot commit an unbalanced journal.
    let mut tx = crate::test_support::fixture_transaction(&pool).await;
    sqlx::query(
        "INSERT INTO documents (
            id, doc_type, status, doc_number, period_id, memo, posted_at, posted_by_user_id,
            created_by_user_id
         ) VALUES ('unbalanced-doc','accountant_journal','posted','AJ-UNBALANCED',
                   'balance-period','',now(),$1,$1)",
    )
    .bind(&actor_id)
    .execute(&mut *tx)
    .await
    .expect("unbalanced document");
    sqlx::query(
        "INSERT INTO journals (id, document_id, period_id, source, memo, posted_at, posted_by_user_id)
         VALUES ('unbalanced-journal','unbalanced-doc','balance-period','accountant_journal','',now(),$1)",
    )
    .bind(&actor_id)
    .execute(&mut *tx)
    .await
    .expect("unbalanced journal");
    for (line_no, account_id, debit, credit) in [
        (1, &opex, Decimal::new(1000, 2), Decimal::ZERO),
        (2, &cash, Decimal::ZERO, Decimal::new(900, 2)),
    ] {
        sqlx::query(
            "INSERT INTO journal_lines (id, journal_id, line_no, account_id, debit_amount, credit_amount)
             VALUES ($1,'unbalanced-journal',$2,$3,$4,$5)",
        )
        .bind(format!("unbalanced-line-{line_no}"))
        .bind(line_no)
        .bind(account_id)
        .bind(debit)
        .bind(credit)
        .execute(&mut *tx)
        .await
        .expect("each line passes its own checks");
    }
    let error = tx
        .commit()
        .await
        .expect_err("unbalanced journal must fail at commit");
    assert_eq!(
        error.as_database_error().and_then(|db| db.constraint()),
        Some("journal_lines_balanced")
    );
    let mapped = crate::error::AppError::from(error);
    assert_eq!(mapped.status, StatusCode::BAD_REQUEST);
    assert_eq!(mapped.code, "unbalanced_journal");
    let committed: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM journals WHERE id = 'unbalanced-journal')")
            .fetch_one(&pool)
            .await
            .expect("unbalanced journal lookup");
    assert!(!committed);
}

async fn patch_json(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router,
        json_request(Method::PATCH, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

/// BE-5: the per-person `stock_manage` permission also covers location
/// writes, lot settings and lot attribution. Reads stay role-based.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stock_manage_permission_covers_locations_and_lots() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let (status, body) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({"username": "stock_books", "password": "stock-books-1", "role": "accountant"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let accountant_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'stock_books'")
            .fetch_one(&pool)
            .await
            .expect("accountant id");
    let accountant = login(router.clone(), "stock_books", "stock-books-1").await;
    let (status, product) = post(
        router.clone(),
        "/api/products",
        serde_json::json!({"name": "Lot goods", "brand": "Acme"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{product}");
    let (status, variant) = post(
        router.clone(),
        &format!("/api/products/{}/variants", product["id"].as_str().unwrap()),
        serde_json::json!({
            "sku": "LOT-PERM-1",
            "name": "Lot item",
            "tracking_mode": "quantity",
            "condition_default": "new"
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{variant}");
    let variant_id = variant["id"].as_str().unwrap().to_string();
    let lot_settings = serde_json::json!({"lot_tracking": true, "expiry_tracking": false});
    let attribution = serde_json::json!({
        "idempotency_key": "lot-perm-attr",
        "location_id": "loc_current_shop",
        "supplier_id": "no-such-supplier",
        "supplier_lot_code": "LOT-1",
        "quantity": "1",
        "reason": "checked"
    });

    // By default an accountant manages stock places.
    let (status, branch) = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "PERM-1", "name": "Permitted branch"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{branch}");
    let branch_id = branch["id"].as_str().unwrap().to_string();

    // The owner turns stock_manage off for this accountant.
    let (status, body) = put(
        router.clone(),
        &format!("/api/business/staff/{accountant_id}/permissions"),
        serde_json::json!({"overrides": {"stock_manage": false},
            "expected_permissions_version": 1, "current_password": "correct-horse-battery"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _) = post(
        router.clone(),
        "/api/inventory/locations",
        serde_json::json!({"code": "PERM-2", "name": "Refused branch"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = patch_json(
        router.clone(),
        &format!("/api/inventory/locations/{branch_id}"),
        serde_json::json!({"name": "Renamed branch"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = put(
        router.clone(),
        &format!("/api/variants/{variant_id}/lot-settings"),
        lot_settings.clone(),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = post(
        router.clone(),
        &format!("/api/variants/{variant_id}/lot-attribution"),
        attribution.clone(),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // Reads stay role-based.
    let listed = get_authed(router.clone(), "/api/inventory/locations", &accountant).await;
    assert_eq!(listed.status(), StatusCode::OK);
    let settings = get_authed(
        router.clone(),
        &format!("/api/variants/{variant_id}/lot-settings"),
        &accountant,
    )
    .await;
    assert_eq!(settings.status(), StatusCode::OK);
    let unchanged: String =
        sqlx::query_scalar("SELECT name FROM inventory_locations WHERE id = $1")
            .bind(&branch_id)
            .fetch_one(&pool)
            .await
            .expect("branch name");
    assert_eq!(unchanged, "Permitted branch");

    // The owner keeps every stock write.
    let (status, body) = patch_json(
        router.clone(),
        &format!("/api/inventory/locations/{branch_id}"),
        serde_json::json!({"name": "Renamed branch"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = put(
        router.clone(),
        &format!("/api/variants/{variant_id}/lot-settings"),
        lot_settings,
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

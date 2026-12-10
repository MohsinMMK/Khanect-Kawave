use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::db::{DatabaseState, connect_database};
use crate::domain::catalog_units::{
    CreatePackRequest, RevisePackRequest, create_pack, revise_pack,
};
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
    wait_until_ready,
};
use crate::{AppState, app};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn populated_migration_29_keeps_legacy_units_and_history_unchanged() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let DatabaseState::Configured(pool) = connect_database(Some(&postgres.url)) else {
        panic!("owned database URL must parse");
    };
    let migrator = sqlx::migrate!("./migrations");
    migrator
        .run_to(28, &pool)
        .await
        .expect("migrate populated fixture through 28");

    sqlx::query("INSERT INTO products (id, name) VALUES ('upgrade-product', 'Upgrade product')")
        .execute(&pool)
        .await
        .expect("upgrade product");
    sqlx::query(
        "INSERT INTO variants (
            id, product_id, sku, name, tracking_mode, condition_default
         ) VALUES (
            'upgrade-variant', 'upgrade-product', 'UPGRADE-1', 'Upgrade variant',
            'quantity', 'new'
         )",
    )
    .execute(&pool)
    .await
    .expect("upgrade variant");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number)
         VALUES ('upgrade-document', 'inventory_adjustment', 'draft', 'UPGRADE-1')",
    )
    .execute(&pool)
    .await
    .expect("upgrade document");
    sqlx::query(
        "INSERT INTO document_lines (
            id, document_id, line_no, line_kind, variant_id, quantity,
            unit_price, line_amount, identity_snapshot
         ) VALUES (
            'upgrade-line', 'upgrade-document', 1, 'accessory', 'upgrade-variant',
            3.2500, 2.00, 6.50,
            '{\"base_unit_name\":null,\"base_unit_symbol\":null}'::jsonb
         )",
    )
    .execute(&pool)
    .await
    .expect("upgrade history");
    let before_snapshot: serde_json::Value =
        sqlx::query_scalar("SELECT identity_snapshot FROM document_lines WHERE id='upgrade-line'")
            .fetch_one(&pool)
            .await
            .expect("before snapshot");

    migrator
        .run_to(29, &pool)
        .await
        .expect("apply migration 29");
    let variant: (Option<String>, Option<String>, i32) = sqlx::query_as(
        "SELECT base_unit_id, stock_precision_class, unit_configuration_version
         FROM variants WHERE id='upgrade-variant'",
    )
    .fetch_one(&pool)
    .await
    .expect("upgraded variant");
    assert_eq!(variant, (None, None, 0));
    let line: (rust_decimal::Decimal, serde_json::Value) = sqlx::query_as(
        "SELECT quantity, identity_snapshot FROM document_lines WHERE id='upgrade-line'",
    )
    .fetch_one(&pool)
    .await
    .expect("upgraded history");
    assert_eq!(line.0, rust_decimal::Decimal::new(325, 2));
    assert_eq!(line.1, before_snapshot);
    let pack_count: i64 = sqlx::query_scalar("SELECT count(*) FROM catalog_pack_versions")
        .fetch_one(&pool)
        .await
        .expect("pack count");
    assert_eq!(pack_count, 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn catalog_unit_profiles_are_exact_versioned_authorized_and_idempotent() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "unit_owner", "owner-password-1")
        .await
        .expect("owner");
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='unit_owner'")
        .fetch_one(&pool)
        .await
        .expect("owner id");
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "unit_cashier".into(),
            password: "cashier-pass-1".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .expect("cashier");

    sqlx::query("INSERT INTO products (id, name) VALUES ('unit-product', 'Unit product')")
        .execute(&pool)
        .await
        .expect("product");
    sqlx::query(
        "INSERT INTO catalog_base_units (id, name, symbol)
         VALUES ('unit-each', 'Each', 'ea'), ('unit-kilo', 'Kilogram', 'kg')",
    )
    .execute(&pool)
    .await
    .expect("units");
    sqlx::query(
        "INSERT INTO variants (
            id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind
         )
         VALUES
           ('unit-quantity', 'unit-product', 'UNIT-Q', 'Quantity', 'quantity', 'new', NULL),
           ('unit-history', 'unit-product', 'UNIT-H', 'History', 'quantity', 'new', NULL),
           ('unit-serial', 'unit-product', 'UNIT-S', 'Serial', 'serialized', 'new', 'imei')",
    )
    .execute(&pool)
    .await
    .expect("legacy variants");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number)
         VALUES ('unit-history-document', 'inventory_adjustment', 'draft', 'UNIT-H')",
    )
    .execute(&pool)
    .await
    .expect("history document");
    sqlx::query(
        "INSERT INTO document_lines (
            id, document_id, line_no, line_kind, variant_id, quantity,
            unit_price, line_amount, identity_snapshot
         ) VALUES (
            'unit-history-line', 'unit-history-document', 1, 'accessory', 'unit-history', 7,
            1, 7, '{\"base_unit_symbol\":null}'::jsonb
         )",
    )
    .execute(&pool)
    .await
    .expect("legacy null-unit history");

    let unchanged: (Option<String>, Option<String>, rust_decimal::Decimal) = sqlx::query_as(
        "SELECT v.base_unit_id, v.stock_precision_class, dl.quantity
         FROM variants v JOIN document_lines dl ON dl.variant_id = v.id
         WHERE v.id = 'unit-history'",
    )
    .fetch_one(&pool)
    .await
    .expect("legacy state");
    assert_eq!(unchanged.0, None);
    assert_eq!(unchanged.1, None);
    assert_eq!(unchanged.2, rust_decimal::Decimal::from(7));

    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    let owner_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"unit_owner","password":"owner-password-1"}),
            None,
            true,
        ),
    )
    .await;
    let owner = cookies_from(&owner_login);
    let cashier_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username":"unit_cashier","password":"cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    let cashier = cookies_from(&cashier_login);
    assert_eq!(
        get_authed(router.clone(), "/api/catalog/unit-profiles", &cashier)
            .await
            .status(),
        StatusCode::OK
    );

    let configure_body = serde_json::json!({
        "idempotency_key":"unit-configure-1",
        "expected_version":0,
        "base_unit_id":"unit-each",
        "stock_precision_class":"whole"
    });
    let configured = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-quantity/unit-profile",
            configure_body.clone(),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(configured.status(), StatusCode::OK);
    assert_eq!(json_body(configured).await["configuration_version"], 1);
    let replay = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-quantity/unit-profile",
            configure_body,
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::OK);
    let mismatch = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-quantity/unit-profile",
            serde_json::json!({
                "idempotency_key":"unit-configure-1",
                "expected_version":0,
                "base_unit_id":"unit-each",
                "stock_precision_class":"measured"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events
         WHERE action='catalog.unit.configure' AND entity_id='unit-quantity'",
    )
    .fetch_one(&pool)
    .await
    .expect("audit count");
    assert_eq!(audit_count, 1);
    let configuration_audit: serde_json::Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events
         WHERE action='catalog.unit.configure' AND entity_id='unit-quantity'",
    )
    .fetch_one(&pool)
    .await
    .expect("configuration audit");
    assert_eq!(
        configuration_audit["before"]["base_unit_id"],
        serde_json::Value::Null
    );
    assert_eq!(configuration_audit["before"]["configuration_version"], 0);
    assert_eq!(configuration_audit["after"]["base_unit_id"], "unit-each");
    assert_eq!(configuration_audit["after"]["configuration_version"], 1);

    let cashier_write = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-quantity/unit-profile",
            serde_json::json!({
                "idempotency_key":"cashier-unit-write",
                "expected_version":1,
                "base_unit_id":"unit-each",
                "stock_precision_class":"whole"
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_write.status(), StatusCode::FORBIDDEN);

    for variant in ["unit-history", "unit-serial"] {
        let direct_pack = sqlx::query(
            "INSERT INTO catalog_pack_versions (
                id, pack_key, version, variant_id, name, symbol,
                stock_numerator, stock_denominator, created_by_user_id
             ) VALUES ($1,$2,1,$3,'Invalid','invalid',1,1,$4)",
        )
        .bind(format!("direct-pack-{variant}"))
        .bind(format!("direct-key-{variant}"))
        .bind(variant)
        .bind(&owner_id)
        .execute(&pool)
        .await;
        assert!(
            direct_pack.is_err(),
            "direct pack insert must reject {variant}"
        );
    }

    for variant in ["unit-history", "unit-serial"] {
        let response = send(
            router.clone(),
            json_request(
                Method::PUT,
                &format!("/api/variants/{variant}/unit-profile"),
                serde_json::json!({
                    "idempotency_key":format!("blocked-{variant}"),
                    "expected_version":0,
                    "base_unit_id":"unit-each",
                    "stock_precision_class":"whole"
                }),
                Some(&owner),
                true,
            ),
        )
        .await;
        assert!(matches!(
            response.status(),
            StatusCode::BAD_REQUEST | StatusCode::CONFLICT
        ));
    }

    sqlx::query(
        "INSERT INTO variants (
            id, product_id, sku, name, tracking_mode, condition_default, base_unit_id
         ) VALUES (
            'unit-history-assigned', 'unit-product', 'UNIT-HA', 'History assigned',
            'quantity', 'new', 'unit-each'
         )",
    )
    .execute(&pool)
    .await
    .expect("assigned history variant");
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number)
         VALUES ('unit-history-assigned-document', 'inventory_adjustment', 'draft', 'UNIT-HA')",
    )
    .execute(&pool)
    .await
    .expect("assigned history document");
    sqlx::query(
        "INSERT INTO document_lines (
            id, document_id, line_no, line_kind, variant_id, quantity,
            unit_price, line_amount, identity_snapshot
         ) VALUES (
            'unit-history-assigned-line', 'unit-history-assigned-document', 1, 'accessory',
            'unit-history-assigned', 3.2500, 2.00, 6.50,
            '{\"base_unit_name\":\"Each\",\"base_unit_symbol\":\"ea\"}'::jsonb
         )",
    )
    .execute(&pool)
    .await
    .expect("assigned history line");
    let first_precision = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-history-assigned/unit-profile",
            serde_json::json!({
                "idempotency_key":"history-assigned-configure",
                "expected_version":0,
                "base_unit_id":"unit-each",
                "stock_precision_class":"whole"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(first_precision.status(), StatusCode::OK);
    let assigned_history: (Option<String>, rust_decimal::Decimal, serde_json::Value) =
        sqlx::query_as(
            "SELECT v.stock_precision_class, dl.quantity, dl.identity_snapshot
             FROM variants v JOIN document_lines dl ON dl.variant_id = v.id
             WHERE v.id='unit-history-assigned'",
        )
        .fetch_one(&pool)
        .await
        .expect("assigned history after configure");
    assert_eq!(assigned_history.0.as_deref(), Some("whole"));
    assert_eq!(assigned_history.1, rust_decimal::Decimal::new(325, 2));
    assert_eq!(
        assigned_history.2["base_unit_symbol"],
        serde_json::json!("ea")
    );
    let change_precision = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-history-assigned/unit-profile",
            serde_json::json!({
                "idempotency_key":"history-assigned-reconfigure",
                "expected_version":1,
                "base_unit_id":"unit-each",
                "stock_precision_class":"measured"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(change_precision.status(), StatusCode::CONFLICT);

    let pack = create_pack(
        &pool,
        &owner_id,
        "unit-quantity",
        CreatePackRequest {
            idempotency_key: "pack-create-1".into(),
            expected_variant_version: 1,
            name: "Box".into(),
            symbol: "box".into(),
            stock_numerator: "12".into(),
            stock_denominator: "1".into(),
        },
    )
    .await
    .expect("create box");
    let replay_pack = create_pack(
        &pool,
        &owner_id,
        "unit-quantity",
        CreatePackRequest {
            idempotency_key: "pack-create-1".into(),
            expected_variant_version: 1,
            name: "Box".into(),
            symbol: "box".into(),
            stock_numerator: "12".into(),
            stock_denominator: "1".into(),
        },
    )
    .await
    .expect("idempotent pack replay");
    assert_eq!(pack.id, replay_pack.id);

    let cashier_pack_write = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/variants/unit-quantity/packs",
            serde_json::json!({
                "idempotency_key":"cashier-pack-write",
                "expected_variant_version":2,
                "name":"Cashier box",
                "symbol":"cbox",
                "stock_numerator":"4",
                "stock_denominator":"1"
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_pack_write.status(), StatusCode::FORBIDDEN);

    let conversion = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/conversions/validate",
            serde_json::json!({"pack_version_id":pack.id,"quantity":"2"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(conversion.status(), StatusCode::OK);
    assert_eq!(json_body(conversion).await["stock_quantity"], "24.0000");

    let revised = revise_pack(
        &pool,
        &owner_id,
        &pack.id,
        RevisePackRequest {
            idempotency_key: "pack-revise-1".into(),
            expected_variant_version: 2,
            name: "Large box".into(),
            symbol: "lbox".into(),
            stock_numerator: "24".into(),
            stock_denominator: "1".into(),
        },
    )
    .await
    .expect("revision must activate successor");
    assert_eq!(revised.version, 2);
    assert!(revised.is_active);
    let old: (bool, i64, Option<String>) = sqlx::query_as(
        "SELECT is_active, stock_numerator, superseded_by_id
         FROM catalog_pack_versions WHERE id=$1",
    )
    .bind(&pack.id)
    .fetch_one(&pool)
    .await
    .expect("old version");
    assert_eq!(old, (false, 12, Some(revised.id.clone())));
    assert!(
        sqlx::query("UPDATE catalog_pack_versions SET is_active=TRUE WHERE id=$1")
            .bind(&pack.id)
            .execute(&pool)
            .await
            .is_err()
    );

    let inactive_conversion = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/catalog/conversions/validate",
            serde_json::json!({"pack_version_id":pack.id,"quantity":"1"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(inactive_conversion.status(), StatusCode::BAD_REQUEST);

    let audit_payload: serde_json::Value = sqlx::query_scalar(
        "SELECT payload FROM audit_events
         WHERE action='catalog.pack.revise' AND entity_id=$1",
    )
    .bind(&revised.id)
    .fetch_one(&pool)
    .await
    .expect("revision audit");
    assert_eq!(audit_payload["before"]["stock_numerator"], "12");
    assert_eq!(audit_payload["after"]["stock_numerator"], "24");

    let reinterpret_pack = send(
        router.clone(),
        json_request(
            Method::PUT,
            "/api/variants/unit-quantity/unit-profile",
            serde_json::json!({
                "idempotency_key":"reinterpret-pack",
                "expected_version":3,
                "base_unit_id":"unit-kilo",
                "stock_precision_class":"measured"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(reinterpret_pack.status(), StatusCode::CONFLICT);
    let legacy_reassignment = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/variants/unit-quantity/base-unit",
            serde_json::json!({"base_unit_id":"unit-kilo"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(legacy_reassignment.status(), StatusCode::CONFLICT);

    let version: i32 = sqlx::query_scalar(
        "SELECT unit_configuration_version FROM variants WHERE id='unit-quantity'",
    )
    .fetch_one(&pool)
    .await
    .expect("current version");
    let left_pool = pool.clone();
    let right_pool = pool.clone();
    let left_owner = owner_id.clone();
    let right_owner = owner_id.clone();
    let left = tokio::spawn(async move {
        create_pack(
            &left_pool,
            &left_owner,
            "unit-quantity",
            CreatePackRequest {
                idempotency_key: "pack-race-left".into(),
                expected_variant_version: version,
                name: "Case".into(),
                symbol: "case".into(),
                stock_numerator: "6".into(),
                stock_denominator: "1".into(),
            },
        )
        .await
    });
    let right = tokio::spawn(async move {
        create_pack(
            &right_pool,
            &right_owner,
            "unit-quantity",
            CreatePackRequest {
                idempotency_key: "pack-race-right".into(),
                expected_variant_version: version,
                name: "Tray".into(),
                symbol: "tray".into(),
                stock_numerator: "3".into(),
                stock_denominator: "1".into(),
            },
        )
        .await
    });
    let outcomes = [
        left.await.expect("left join"),
        right.await.expect("right join"),
    ];
    assert_eq!(outcomes.iter().filter(|result| result.is_ok()).count(), 1);
    assert_eq!(outcomes.iter().filter(|result| result.is_err()).count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn catalog_patches_are_partial_and_renames_respect_unit_use() {
    use crate::domain::catalog::{
        CatalogBaseUnitPatch, CatalogCategoryPatch, ServicePatch, VariantPatch, update_base_unit,
        update_category, update_service, update_variant,
    };

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "patch_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    sqlx::raw_sql(
        "INSERT INTO catalog_categories (id, name) VALUES ('cat-a', 'Cases'), ('cat-b', 'Chargers');
         INSERT INTO catalog_base_units (id, name, symbol)
         VALUES ('unit-used', 'Each', 'ea'), ('unit-free', 'Metre', 'mm');
         INSERT INTO products (id, name) VALUES ('patch-product', 'Patch product');
         INSERT INTO variants (
             id, product_id, sku, barcode, name, tracking_mode, condition_default,
             base_unit_id, is_active
         ) VALUES (
             'patch-variant', 'patch-product', 'PATCH-1', '0099', 'Patch variant',
             'quantity', 'used', 'unit-used', FALSE
         );
         INSERT INTO services (id, name, notes, is_active, created_by_user_id)
         SELECT 'patch-service', 'Screen fitting', 'Keep these notes', FALSE, id
         FROM users WHERE username = 'patch_owner';",
    )
    .execute(&pool)
    .await
    .expect("catalog fixture");

    let renamed = update_variant(
        &pool,
        "catalog-test-actor",
        "patch-variant",
        VariantPatch {
            name: Some("Renamed variant".into()),
            ..VariantPatch::default()
        },
    )
    .await
    .expect("name-only variant patch");
    assert_eq!(renamed.name, "Renamed variant");
    assert_eq!(renamed.sku, "PATCH-1");
    assert_eq!(renamed.barcode.as_deref(), Some("0099"));
    assert_eq!(renamed.condition_default, "used");
    assert_eq!(renamed.base_unit_id.as_deref(), Some("unit-used"));
    assert!(!renamed.is_active, "a missing is_active never reactivates");

    let cleared = update_variant(
        &pool,
        "catalog-test-actor",
        "patch-variant",
        VariantPatch {
            barcode: Some(None),
            ..VariantPatch::default()
        },
    )
    .await
    .expect("explicit barcode clear");
    assert_eq!(cleared.barcode, None);
    assert_eq!(cleared.name, "Renamed variant");
    assert!(!cleared.is_active);

    let service = update_service(
        &pool,
        "catalog-test-actor",
        "patch-service",
        ServicePatch {
            name: Some("Screen fitting plus".into()),
            ..ServicePatch::default()
        },
    )
    .await
    .expect("name-only service patch");
    assert_eq!(service.name, "Screen fitting plus");
    assert_eq!(service.notes, "Keep these notes");
    assert!(!service.is_active, "a missing is_active never reactivates");

    let category = update_category(
        &pool,
        "units-owner",
        "cat-a",
        CatalogCategoryPatch {
            name: Some("Phone cases".into()),
            colour: None,
            icon: None,
        },
    )
    .await
    .expect("category rename");
    assert_eq!(category.name, "Phone cases");
    let duplicate = update_category(
        &pool,
        "units-owner",
        "cat-b",
        CatalogCategoryPatch {
            name: Some("phone CASES".into()),
            colour: None,
            icon: None,
        },
    )
    .await
    .expect_err("case-insensitive duplicate category name");
    assert_eq!(duplicate.code, "conflict");

    let free_unit = update_base_unit(
        &pool,
        "unit-free",
        CatalogBaseUnitPatch {
            name: None,
            symbol: Some("m".into()),
            is_active: None,
        },
    )
    .await
    .expect("rename an unused unit");
    assert_eq!(free_unit.name, "Metre");
    assert_eq!(free_unit.symbol, "m");
    assert!(free_unit.is_active);

    let used_rename = update_base_unit(
        &pool,
        "unit-used",
        CatalogBaseUnitPatch {
            name: Some("Piece".into()),
            symbol: None,
            is_active: None,
        },
    )
    .await
    .expect("a unit that items use can be renamed");
    assert_eq!(used_rename.name, "Piece");
    assert_eq!(used_rename.symbol, "ea");
    assert!(used_rename.is_active);
    let used_off = update_base_unit(
        &pool,
        "unit-used",
        CatalogBaseUnitPatch {
            name: None,
            symbol: None,
            is_active: Some(false),
        },
    )
    .await
    .expect_err("a unit that items use stays on");
    assert_eq!(used_off.code, "conflict");
    let same_name = update_base_unit(
        &pool,
        "unit-used",
        CatalogBaseUnitPatch {
            name: Some("Each".into()),
            symbol: Some("ea".into()),
            is_active: Some(true),
        },
    )
    .await
    .expect("renaming a used unit back is allowed too");
    assert_eq!(same_name.name, "Each");
    assert_eq!(same_name.symbol, "ea");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn category_and_unit_patches_need_catalog_write_over_http() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "patch_http_owner", "owner-password-1")
        .await
        .expect("owner");
    let owner_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='patch_http_owner'")
            .fetch_one(&pool)
            .await
            .expect("owner id");
    create_user(
        &pool,
        &owner_id,
        CreateUserRequest {
            username: "patch_http_cashier".into(),
            password: "cashier-pass-1".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .expect("cashier");
    sqlx::raw_sql(
        "INSERT INTO catalog_categories (id, name) VALUES ('http-cat', 'Cases');
         INSERT INTO catalog_base_units (id, name, symbol) VALUES ('http-unit', 'Each', 'ea');
         INSERT INTO products (id, name) VALUES ('http-product', 'HTTP product');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, base_unit_id
         ) VALUES (
             'http-variant', 'http-product', 'HTTP-1', 'HTTP variant', 'quantity', 'new', 'http-unit'
         );",
    )
    .execute(&pool)
    .await
    .expect("catalog fixture");

    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    let login = |username: &'static str, password: &'static str| {
        let router = router.clone();
        async move {
            let response = send(
                router,
                json_request(
                    Method::POST,
                    "/api/auth/login",
                    serde_json::json!({"username":username,"password":password}),
                    None,
                    true,
                ),
            )
            .await;
            assert_eq!(response.status(), StatusCode::OK);
            cookies_from(&response)
        }
    };
    let owner = login("patch_http_owner", "owner-password-1").await;
    let cashier = login("patch_http_cashier", "cashier-pass-1").await;

    // Without catalog_write nothing changes.
    let cashier_category = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/catalog/categories/http-cat",
            serde_json::json!({"name":"Cashier cases"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_category.status(), StatusCode::FORBIDDEN);
    let cashier_unit = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/catalog/base-units/http-unit",
            serde_json::json!({"name":"Piece","symbol":"pc"}),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_unit.status(), StatusCode::FORBIDDEN);
    let untouched: (String, String, String) = sqlx::query_as(
        "SELECT c.name, u.name, u.symbol FROM catalog_categories c, catalog_base_units u
         WHERE c.id = 'http-cat' AND u.id = 'http-unit'",
    )
    .fetch_one(&pool)
    .await
    .expect("untouched rows");
    assert_eq!(
        untouched,
        ("Cases".to_string(), "Each".to_string(), "ea".to_string())
    );

    // The owner renames the category and a unit an item uses.
    let category = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/catalog/categories/http-cat",
            serde_json::json!({"name":"Phone cases"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(category.status(), StatusCode::OK);
    assert_eq!(json_body(category).await["name"], "Phone cases");
    let unit = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/catalog/base-units/http-unit",
            serde_json::json!({"name":"Piece","symbol":"pc"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(unit.status(), StatusCode::OK);
    let unit = json_body(unit).await;
    assert_eq!(unit["name"], "Piece");
    assert_eq!(unit["symbol"], "pc");
    let item =
        json_body(get_authed(router.clone(), "/api/variants/http-variant", &owner).await).await;
    assert_eq!(item["base_unit_symbol"], "pc");

    // Turning off a unit an item uses stays blocked.
    let turn_off = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/catalog/base-units/http-unit",
            serde_json::json!({"is_active":false}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(turn_off.status(), StatusCode::CONFLICT);
}

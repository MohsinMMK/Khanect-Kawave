use base64::{Engine, engine::general_purpose::STANDARD};

use crate::db::{DatabaseState, connect_database};
use crate::domain::catalog_import::{
    self, CatalogImportCommitRequest, CatalogImportPreviewRequest,
};
use crate::domain::catalog_media::{self, BrandCreate, BrandPatch, ImageCreate, ImagePatch};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; run focused test only"]
async fn brand_and_variant_image_crud_on_postgres18() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query("INSERT INTO users (id, username, password_hash, role) VALUES ('media-owner', 'media-owner', 'test', 'owner')")
        .execute(&pool).await.unwrap();
    let first = catalog_media::create_brand(
        &pool,
        "media-owner",
        BrandCreate {
            name: " Mobitron ".into(),
            logo_base64: None,
            logo_mime: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(first.name, "Mobitron");
    assert!(!first.has_logo);
    assert!(
        catalog_media::create_brand(
            &pool,
            "media-owner",
            BrandCreate {
                name: "mobitron".into(),
                logo_base64: None,
                logo_mime: None,
            }
        )
        .await
        .is_err()
    );
    let updated = catalog_media::update_brand(
        &pool,
        "media-owner",
        &first.id,
        BrandPatch {
            name: None,
            is_active: None,
            logo_base64: Some(Some(STANDARD.encode(b"<svg/>"))),
            logo_mime: Some("image/svg+xml".into()),
        },
    )
    .await
    .unwrap();
    assert!(updated.has_logo);
    assert_eq!(
        catalog_media::brand_logo(&pool, &first.id)
            .await
            .unwrap()
            .bytes,
        b"<svg/>"
    );
    let product = crate::domain::catalog::create_product(
        &pool,
        "media-owner",
        serde_json::from_value(serde_json::json!({"name":"Phone", "brand":"mobitron"})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(product.brand_id.as_deref(), Some(first.id.as_str()));
    assert_eq!(product.brand_name.as_deref(), Some("Mobitron"));
    assert!(product.brand_has_logo);
    let changed = crate::domain::catalog::update_product(
        &pool,
        "catalog-test-actor",
        &product.id,
        serde_json::from_value(serde_json::json!({"brand_id": first.id})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(changed.brand, "Mobitron");
    let cleared = catalog_media::update_brand(
        &pool,
        "media-owner",
        &first.id,
        BrandPatch {
            name: None,
            is_active: Some(false),
            logo_base64: Some(None),
            logo_mime: None,
        },
    )
    .await
    .unwrap();
    assert!(!cleared.has_logo);
    assert!(!cleared.is_active);
    assert!(catalog_media::brand_logo(&pool, &first.id).await.is_err());
    let rejected = crate::domain::catalog::update_product(
        &pool,
        "catalog-test-actor",
        &product.id,
        serde_json::from_value(serde_json::json!({"brand_id": first.id})).unwrap(),
    )
    .await;
    assert!(rejected.is_err());
    sqlx::query("INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind) VALUES ('media-variant', $1, 'MEDIA-1', 'Phone', 'serialized', 'new', 'imei')")
        .bind(&product.id).execute(&pool).await.unwrap();
    let pixel_png = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC").unwrap();
    let image = |position| ImageCreate {
        bytes_base64: STANDARD.encode(&pixel_png),
        mime: "image/png".into(),
        small: None,
        position,
        is_primary: false,
    };
    let one = catalog_media::create_image(&pool, "media-owner", "media-variant", image(1))
        .await
        .unwrap();
    assert!(one.is_primary);
    let two = catalog_media::create_image(&pool, "media-owner", "media-variant", image(2))
        .await
        .unwrap();
    assert!(!two.is_primary);

    // A small copy answers when asked for; a photo without one answers whole.
    let small_bytes = [pixel_png.as_slice(), b"small"].concat();
    let sized = async |id: &str, small: bool| {
        catalog_media::image_bytes_if_changed(&pool, "media-variant", id, small, None)
            .await
            .unwrap()
            .bytes
            .unwrap()
    };
    let replace = |small: Option<&[u8]>| ImagePatch {
        position: None,
        is_primary: None,
        is_active: None,
        bytes_base64: Some(STANDARD.encode(&pixel_png)),
        mime: Some("image/png".into()),
        small: small.map(|bytes| catalog_media::SmallImage {
            bytes_base64: STANDARD.encode(bytes),
            mime: "image/png".into(),
        }),
    };
    assert_eq!(sized(&two.id, true).await, pixel_png);
    for (small, expected) in [
        (Some(small_bytes.as_slice()), &small_bytes),
        (None, &pixel_png),
    ] {
        catalog_media::update_image(
            &pool,
            "media-owner",
            "media-variant",
            &two.id,
            replace(small),
        )
        .await
        .unwrap();
        assert_eq!(&sized(&two.id, true).await, expected);
        assert_eq!(sized(&two.id, false).await, pixel_png);
    }
    let too_big = [pixel_png.as_slice(), &vec![0; 64 * 1024]].concat();
    assert!(
        catalog_media::update_image(
            &pool,
            "media-owner",
            "media-variant",
            &two.id,
            replace(Some(&too_big)),
        )
        .await
        .is_err()
    );
    let promoted = catalog_media::update_image(
        &pool,
        "media-owner",
        "media-variant",
        &two.id,
        ImagePatch {
            position: None,
            is_primary: Some(true),
            is_active: None,
            bytes_base64: None,
            mime: None,
            small: None,
        },
    )
    .await
    .unwrap();
    assert!(promoted.is_primary);
    assert!(
        !catalog_media::get_image(&pool, "media-variant", &one.id)
            .await
            .unwrap()
            .is_primary
    );
    let disabled = catalog_media::update_image(
        &pool,
        "media-owner",
        "media-variant",
        &two.id,
        ImagePatch {
            position: None,
            is_primary: None,
            is_active: Some(false),
            bytes_base64: None,
            mime: None,
            small: None,
        },
    )
    .await
    .unwrap();
    assert!(!disabled.is_primary);
    assert!(
        catalog_media::get_image(&pool, "media-variant", &one.id)
            .await
            .unwrap()
            .is_primary
    );
    catalog_media::delete_image(&pool, "media-owner", "media-variant", &two.id)
        .await
        .unwrap();
    assert!(
        catalog_media::get_image(&pool, "media-variant", &one.id)
            .await
            .unwrap()
            .is_primary
    );
    assert_eq!(
        catalog_media::image_bytes(&pool, "media-variant", &one.id)
            .await
            .unwrap()
            .bytes,
        pixel_png
    );
    assert_eq!(
        catalog_media::list_images(&pool, "media-variant")
            .await
            .unwrap()
            .len(),
        1
    );
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE entity_type IN ('brand', 'product_image')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit_count, 10);

    // Exercise route-local JSON limit: 512 KiB raw logo exceeds global 256 KiB limit.
    use axum::http::{Method, Request, StatusCode};
    use tower::ServiceExt;
    sqlx::query("INSERT INTO sessions (id, token_hash, csrf_token, user_id, expires_at) VALUES ('media-session', $1, 'media-csrf', 'media-owner', now() + interval '1 hour')")
        .bind(crate::auth::session::hash_token("media-token"))
        .execute(&pool).await.unwrap();
    let router = crate::app(crate::AppState::for_tests(
        crate::db::DatabaseState::Configured(pool.clone()),
    ));
    let mut large_png = b"\x89PNG\r\n\x1a\n".to_vec();
    large_png.extend(vec![b'x'; 300_000]);
    let logo = STANDARD.encode(large_png);
    let request = Request::builder().method(Method::POST).uri("/api/brands")
        .header("content-type", "application/json")
        .header("origin", "http://127.0.0.1:5173")
        .header("x-csrf-token", "media-csrf")
        .header("cookie", "khanect_session=media-token; khanect_csrf=media-csrf")
        .body(axum::body::Body::from(serde_json::json!({"name":"Route upload", "logo_base64": logo, "logo_mime": "image/png"}).to_string())).unwrap();
    let response = router.oneshot(request).await.unwrap();
    let status = response.status();
    let body = crate::test_support::json_body(response).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; run focused test only"]
async fn product_brand_patch_and_renamed_brand_import_on_postgres18() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query("INSERT INTO users (id, username, password_hash, role) VALUES ('brand-owner', 'brand-owner', 'test', 'owner')")
        .execute(&pool).await.unwrap();
    let brand = catalog_media::create_brand(
        &pool,
        "brand-owner",
        BrandCreate {
            name: "Original".into(),
            logo_base64: None,
            logo_mime: None,
        },
    )
    .await
    .unwrap();
    assert!(
        crate::domain::catalog::create_product(
            &pool,
            "brand-owner",
            serde_json::from_value(serde_json::json!({"name":"Missing brand"})).unwrap(),
        )
        .await
        .is_err()
    );
    let product = crate::domain::catalog::create_product(
        &pool,
        "brand-owner",
        serde_json::from_value(serde_json::json!({"name":"Phone", "brand":"Original"})).unwrap(),
    )
    .await
    .unwrap();
    let unmatched = crate::domain::catalog::update_product(
        &pool,
        "catalog-test-actor",
        &product.id,
        serde_json::from_value(serde_json::json!({"brand":"Other"})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(unmatched.brand, "Other");
    assert_eq!(unmatched.brand_id, None);
    let matched = crate::domain::catalog::update_product(
        &pool,
        "catalog-test-actor",
        &product.id,
        serde_json::from_value(serde_json::json!({"brand":"oRiGiNaL"})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(matched.brand, "oRiGiNaL");
    assert_eq!(matched.brand_id.as_deref(), Some(brand.id.as_str()));
    assert!(
        crate::domain::catalog::update_product(
            &pool,
            "catalog-test-actor",
            &product.id,
            serde_json::from_value(serde_json::json!({"brand_id":null,"brand":"Other"})).unwrap(),
        )
        .await
        .is_err()
    );
    assert_eq!(
        crate::domain::catalog::get_product(&pool, &product.id)
            .await
            .unwrap()
            .brand_id
            .as_deref(),
        Some(brand.id.as_str())
    );
    let cleared = crate::domain::catalog::update_product(
        &pool,
        "catalog-test-actor",
        &product.id,
        serde_json::from_value(serde_json::json!({"brand_id":null})).unwrap(),
    )
    .await;
    assert!(cleared.is_err());
    assert_eq!(
        crate::domain::catalog::get_product(&pool, &product.id)
            .await
            .unwrap()
            .brand_id
            .as_deref(),
        Some(brand.id.as_str())
    );
    let linked = crate::domain::catalog::update_product(
        &pool,
        "catalog-test-actor",
        &product.id,
        serde_json::from_value(serde_json::json!({"brand_id":brand.id})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(linked.brand, "Original");
    catalog_media::update_brand(
        &pool,
        "brand-owner",
        &brand.id,
        BrandPatch {
            name: Some("Renamed".into()),
            is_active: None,
            logo_base64: None,
            logo_mime: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        crate::domain::catalog::get_product(&pool, &product.id)
            .await
            .unwrap()
            .brand,
        "Original"
    );
    let rows: Vec<catalog_import::CatalogImportRow> = vec![
        serde_json::from_value(serde_json::json!({
            "row_number":1, "product_name":"Phone", "brand":"Renamed", "sku":"BRAND-IMPORT-1",
            "variant_name":"Phone", "tracking_mode":"quantity", "condition_default":"new"
        }))
        .unwrap(),
    ];
    let preview = catalog_import::preview_import(
        &pool,
        CatalogImportPreviewRequest {
            rows: rows.clone(),
            services: Vec::new(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        preview.error_count,
        0,
        "{:?}",
        preview
            .issues
            .iter()
            .map(|issue| &issue.message)
            .collect::<Vec<_>>()
    );
    assert_eq!(preview.product_create_count, 0);
    let committed = catalog_import::commit_import(
        &pool,
        "brand-owner",
        CatalogImportCommitRequest {
            idempotency_key: "brand-rename-import-1".into(),
            preview_token: preview.preview_token,
            rows,
            services: Vec::new(),
        },
    )
    .await
    .unwrap();
    assert_eq!(committed.products_created, 0);
    let variant_product: String =
        sqlx::query_scalar("SELECT product_id FROM variants WHERE sku = 'BRAND-IMPORT-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(variant_product, product.id);

    // Sizes imported together list in the file's order, not by item code.
    let size_rows: Vec<catalog_import::CatalogImportRow> = [
        ("SIZE-C", "Small"),
        ("SIZE-A", "Medium"),
        ("SIZE-B", "Large"),
    ]
    .iter()
    .enumerate()
    .map(|(index, (sku, size))| {
        serde_json::from_value(serde_json::json!({
            "row_number": index + 1, "product_name":"Karak", "brand":"House", "sku": sku,
            "variant_name": size, "tracking_mode":"quantity", "condition_default":"new"
        }))
        .unwrap()
    })
    .collect();
    let size_preview = catalog_import::preview_import(
        &pool,
        CatalogImportPreviewRequest {
            rows: size_rows.clone(),
            services: Vec::new(),
        },
    )
    .await
    .unwrap();
    assert_eq!(size_preview.error_count, 0);
    catalog_import::commit_import(
        &pool,
        "brand-owner",
        CatalogImportCommitRequest {
            idempotency_key: "size-order-import-1".into(),
            preview_token: size_preview.preview_token,
            rows: size_rows,
            services: Vec::new(),
        },
    )
    .await
    .unwrap();
    let karak: String = sqlx::query_scalar("SELECT product_id FROM variants WHERE sku = 'SIZE-A'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let sizes: Vec<String> = crate::domain::catalog::list_variants(&pool, Some(&karak))
        .await
        .unwrap()
        .into_iter()
        .map(|variant| variant.name)
        .collect();
    assert_eq!(sizes, ["Small", "Medium", "Large"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; run focused test only"]
async fn migration_43_backfills_case_and_whitespace_brand_duplicates_on_postgres18() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let DatabaseState::Configured(pool) = connect_database(Some(&postgres.url)) else {
        panic!("owned database URL must parse");
    };
    let migrator = sqlx::migrate!("./migrations");
    migrator.run_to(42, &pool).await.unwrap();
    sqlx::query(
        "INSERT INTO products (id, name, brand) VALUES
        ('backfill-a', 'A', ' Samsung '),
        ('backfill-b', 'B', 'sAmSuNg'),
        ('backfill-c', 'C', '  samsung  '),
        ('backfill-blank', 'Blank', '   ')",
    )
    .execute(&pool)
    .await
    .unwrap();
    migrator.run_to(43, &pool).await.unwrap();
    let rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT id, brand, brand_id FROM products WHERE id LIKE 'backfill-%' ORDER BY id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0].1, " Samsung ");
    assert_eq!(rows[1].1, "sAmSuNg");
    assert_eq!(rows[2].1, "   ");
    assert_eq!(rows[3].1, "  samsung  ");
    let brand_id = rows[0].2.as_ref().unwrap();
    assert_eq!(rows[1].2.as_ref(), Some(brand_id));
    assert_eq!(rows[3].2.as_ref(), Some(brand_id));
    assert_eq!(rows[2].2, None);
    let brands: i64 = sqlx::query_scalar("SELECT count(*) FROM brands")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(brands, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; run focused test only"]
async fn product_trim_crud_and_import_on_postgres18() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query("INSERT INTO users (id, username, password_hash, role) VALUES ('trim-owner', 'trim-owner', 'test', 'owner')")
        .execute(&pool).await.unwrap();
    let product = crate::domain::catalog::create_product(
        &pool,
        "trim-owner",
        serde_json::from_value(serde_json::json!({"name":"iPhone 17","brand":"Apple"})).unwrap(),
    )
    .await
    .unwrap();
    let pro = crate::domain::catalog::create_trim(
        &pool,
        &product.id,
        serde_json::from_value(serde_json::json!({"name":"Pro"})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(pro.position, 0);
    assert!(
        crate::domain::catalog::create_trim(
            &pool,
            &product.id,
            serde_json::from_value(serde_json::json!({"name":"pro"})).unwrap(),
        )
        .await
        .is_err()
    );
    let max = crate::domain::catalog::create_trim(
        &pool,
        &product.id,
        serde_json::from_value(serde_json::json!({"name":"Pro Max"})).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(max.position, 1);
    let variant = crate::domain::catalog::create_variant(
        &pool,
        "trim-owner",
        &product.id,
        serde_json::from_value(serde_json::json!({
            "sku":"TRIM-1","name":"Pro Black","tracking_mode":"serialized",
            "condition_default":"new","required_identifier_kind":"imei",
            "trim_id": pro.id,
        }))
        .unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(variant.trim_id.as_deref(), Some(pro.id.as_str()));
    assert_eq!(variant.trim_name.as_deref(), Some("Pro"));
    let other = crate::domain::catalog::create_product(
        &pool,
        "trim-owner",
        serde_json::from_value(serde_json::json!({"name":"Galaxy S25","brand":"Samsung"})).unwrap(),
    )
    .await
    .unwrap();
    assert!(
        crate::domain::catalog::create_variant(
            &pool,
            "trim-owner",
            &other.id,
            serde_json::from_value(serde_json::json!({
                "sku":"TRIM-X","name":"Wrong","tracking_mode":"serialized",
                "condition_default":"new","trim_id": pro.id,
            }))
            .unwrap(),
        )
        .await
        .is_err()
    );
    crate::domain::catalog::delete_trim(&pool, &pro.id)
        .await
        .unwrap();
    let cleared = crate::domain::catalog::get_variant(&pool, &variant.id)
        .await
        .unwrap();
    assert_eq!(cleared.trim_id, None);
    let rows: Vec<catalog_import::CatalogImportRow> = vec![
        serde_json::from_value(serde_json::json!({
            "row_number":1,"product_name":"iPhone 17","brand":"Apple","category":"",
            "sku":"TRIM-IMP-1","barcode":"","variant_name":"Pro Max Black",
            "tracking_mode":"serialized","condition_default":"new",
            "required_identifier_kind":"imei","trim":"Pro Max","base_selling_price":"3400",
        }))
        .unwrap(),
    ];
    let services = vec![serde_json::from_value(serde_json::json!({
        "row_number":101,"name":"Screen replacement","notes":"walk-in","base_selling_price":"450",
    }))
    .unwrap()];
    let mut missing_brand_rows = rows.clone();
    missing_brand_rows[0].brand.clear();
    let missing_brand_preview = catalog_import::preview_import(
        &pool,
        CatalogImportPreviewRequest {
            rows: missing_brand_rows,
            services: vec![],
        },
    )
    .await
    .unwrap();
    assert!(
        missing_brand_preview
            .issues
            .iter()
            .any(|issue| issue.field == "brand")
    );
    let preview = catalog_import::preview_import(
        &pool,
        CatalogImportPreviewRequest {
            rows: rows.clone(),
            services: services.clone(),
        },
    )
    .await
    .unwrap();
    assert_eq!(preview.error_count, 0);
    assert_eq!(preview.service_create_count, 1);
    let committed = catalog_import::commit_import(
        &pool,
        "trim-owner",
        CatalogImportCommitRequest {
            idempotency_key: "trim-import-1".into(),
            preview_token: preview.preview_token,
            rows,
            services,
        },
    )
    .await
    .unwrap();
    assert_eq!(committed.trims_created, 0);
    assert_eq!(committed.services_created, 1);
    let imported_trim: Option<String> =
        sqlx::query_scalar("SELECT trim_id FROM variants WHERE sku = 'TRIM-IMP-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(imported_trim.as_deref(), Some(max.id.as_str()));
    let imported_price: Option<rust_decimal::Decimal> =
        sqlx::query_scalar("SELECT base_selling_price FROM variants WHERE sku = 'TRIM-IMP-1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(imported_price, Some(rust_decimal::Decimal::new(3400, 0)));
    let service_price: Option<rust_decimal::Decimal> = sqlx::query_scalar(
        "SELECT base_selling_price FROM services WHERE name = 'Screen replacement'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(service_price, Some(rust_decimal::Decimal::new(450, 0)));
}

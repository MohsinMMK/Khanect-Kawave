use axum::http::{Method, StatusCode};
use std::time::Instant;

use crate::bootstrap_owner;
use crate::domain::devices::{get_device, list_device_page, list_devices};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn device_pages_batch_related_rows_and_preserve_role_redaction() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");

    sqlx::query("INSERT INTO products (id, name, brand) VALUES ('page-product', 'Phone', 'Acme')")
        .execute(&pool)
        .await
        .expect("insert product");
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind)
         VALUES ('page-variant', 'page-product', 'PAGE-PHONE', 'Phone', 'serialized', 'new', 'imei')",
    )
    .execute(&pool)
    .await
    .expect("insert variant");
    sqlx::query(
        "INSERT INTO devices (id, variant_id, condition_at_acquisition, status, acquisition_cost, current_cost)
         SELECT 'page-device-' || lpad(n::text, 4, '0'), 'page-variant', 'new', 'sold', 100, 0
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert devices");
    sqlx::query(
        "INSERT INTO device_identifiers (id, device_id, identifier_type, value)
         SELECT 'page-imei-' || lpad(n::text, 4, '0'),
                'page-device-' || lpad(n::text, 4, '0'), 'imei', lpad(n::text, 15, '0')
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert identifiers");
    sqlx::query(
        "INSERT INTO device_warranties (id, device_id, coverage_text, status)
         SELECT 'page-warranty-' || lpad(n::text, 4, '0'),
                'page-device-' || lpad(n::text, 4, '0'), 'Two years', 'active'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert warranties");

    let batched_start = Instant::now();
    let legacy = list_devices(&pool, None, None, None)
        .await
        .expect("legacy first 200 devices");
    let batched_elapsed = batched_start.elapsed();
    assert_eq!(legacy.len(), 200);
    let individual_start = Instant::now();
    for item in &legacy {
        let detail = get_device(&pool, &item.id).await.expect("detail device");
        assert_eq!(
            serde_json::to_value(item).expect("serialize list device"),
            serde_json::to_value(&detail).expect("serialize detail device")
        );
    }
    let individual_elapsed = individual_start.elapsed();
    eprintln!(
        "device fixture (200 rows): batched list {:?}, 200 individual details {:?}",
        batched_elapsed, individual_elapsed
    );

    let mut cursor: Option<String> = None;
    let mut device_ids = Vec::new();
    for expected_page_size in [50, 50, 50, 50, 50] {
        let page = list_device_page(&pool, None, None, None, cursor.as_deref(), 50)
            .await
            .expect("device page");
        assert_eq!(page.items.len(), expected_page_size);
        assert!(page.items.iter().all(|item| item.identifiers.len() == 1));
        assert!(page.items.iter().all(|item| item.warranties.len() == 1));
        device_ids.extend(page.items.into_iter().map(|item| item.id));
        cursor = page.next_cursor;
    }
    assert_eq!(device_ids.len(), 250);
    assert_eq!(device_ids[0], "page-device-0001");
    assert_eq!(device_ids[249], "page-device-0250");
    assert!(cursor.is_none());

    let matched = list_device_page(&pool, Some("000000000000250"), None, None, None, 50)
        .await
        .expect("exact identifier page");
    assert_eq!(matched.items[0].id, "page-device-0250");
    assert!(matched.next_cursor.is_none());

    let login_response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login_response.status(), StatusCode::OK);
    let cookies = cookies_from(&login_response);
    let page_response = get_authed(router.clone(), "/api/devices/page?limit=10", &cookies).await;
    assert_eq!(page_response.status(), StatusCode::OK);
    let page_body = json_body(page_response).await;
    assert_eq!(page_body["items"].as_array().unwrap().len(), 10);
    assert_eq!(page_body["next_cursor"], "page-device-0010");
    assert_eq!(page_body["items"][0]["acquisition_cost"], "100.00");
    assert_eq!(page_body["items"][0]["product_name"], "Phone");
    assert_eq!(page_body["items"][0]["product_brand"], "Acme");
    assert_eq!(page_body["items"][0]["variant_name"], "Phone");
    assert_eq!(page_body["items"][0]["sku"], "PAGE-PHONE");
    // A linked brand shows its current catalog name, not the product's stored text.
    sqlx::raw_sql(
        "INSERT INTO brands (id, name) VALUES ('page-brand', 'Acme Renamed');
         UPDATE products SET brand_id = 'page-brand' WHERE id = 'page-product';",
    )
    .execute(&pool)
    .await
    .expect("link renamed brand");
    let branded =
        json_body(get_authed(router.clone(), "/api/devices/page-device-0001", &cookies).await)
            .await;
    assert_eq!(branded["product_brand"], "Acme Renamed");
    // The product category comes from the linked catalog category; none is null.
    assert!(page_body["items"][0]["product_category"].is_null());
    sqlx::raw_sql(
        "INSERT INTO catalog_categories (id, name) VALUES ('page-category', 'Phones');
         UPDATE products SET category_id = 'page-category' WHERE id = 'page-product';",
    )
    .execute(&pool)
    .await
    .expect("link category");
    let categorized =
        json_body(get_authed(router.clone(), "/api/devices/page-device-0001", &cookies).await)
            .await;
    assert_eq!(categorized["product_category"], "Phones");
    let categorized_page =
        json_body(get_authed(router.clone(), "/api/devices/page?limit=1", &cookies).await).await;
    assert_eq!(categorized_page["items"][0]["product_category"], "Phones");

    let noted = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/devices/page-device-0001",
            serde_json::json!({"notes": "  Small scratch on the back  "}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(noted.status(), StatusCode::OK);
    let noted_body = json_body(noted).await;
    assert_eq!(noted_body["notes"], "Small scratch on the back");
    assert_eq!(noted_body["status"], "sold", "notes never touch the status");
    assert_eq!(noted_body["current_cost"], "0.00");
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events
         WHERE action = 'device.notes_update' AND entity_id = 'page-device-0001'",
    )
    .fetch_one(&pool)
    .await
    .expect("notes audit");
    assert_eq!(audit_count, 1);
    let unknown_field = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/devices/page-device-0001",
            serde_json::json!({"status": "available"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(unknown_field.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        json_body(unknown_field).await["error"]["code"],
        "validation_failed"
    );

    let invalid_response =
        get_authed(router.clone(), "/api/devices/page?limit=101", &cookies).await;
    assert_eq!(invalid_response.status(), StatusCode::BAD_REQUEST);

    // `ids` names exactly the devices a screen shows, past the legacy cap.
    let by_ids = json_body(
        get_authed(
            router.clone(),
            "/api/devices?ids=page-device-0250,page-device-0001,page-device-0250,missing",
            &cookies,
        )
        .await,
    )
    .await;
    let by_ids: Vec<&str> = by_ids
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["id"].as_str().unwrap())
        .collect();
    assert_eq!(by_ids, vec!["page-device-0001", "page-device-0250"]);
    let blank_ids = get_authed(router.clone(), "/api/devices?ids=,", &cookies).await;
    assert_eq!(blank_ids.status(), StatusCode::BAD_REQUEST);
    // `location_id` narrows the list (and its pages) to one stock location.
    sqlx::raw_sql(
        "INSERT INTO inventory_locations (id, code, name) VALUES ('page-loc', 'PAGE', 'Page shelf');
         UPDATE devices
         SET status = 'available', location_id = 'page-loc',
             location_provenance = 'captured_current_shop'
         WHERE id IN ('page-device-0201', 'page-device-0249');",
    )
    .execute(&pool)
    .await
    .expect("place two devices");
    let located = json_body(
        get_authed(
            router.clone(),
            "/api/devices/page?location_id=page-loc&variant_id=page-variant&limit=1",
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(located["items"][0]["id"], "page-device-0201");
    assert_eq!(located["next_cursor"], "page-device-0201");
    let located_rest = json_body(
        get_authed(
            router.clone(),
            "/api/devices/page?location_id=page-loc&cursor=page-device-0201",
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(located_rest["items"].as_array().unwrap().len(), 1);
    assert_eq!(located_rest["items"][0]["id"], "page-device-0249");
    assert!(located_rest["next_cursor"].is_null());

    let create_cashier = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({"username": "till", "password": "cashier-pass-1", "role": "cashier"}),
            Some(&cookies),
            true,
        ),
    )
    .await;
    assert_eq!(create_cashier.status(), StatusCode::CREATED);
    let cashier_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "till", "password": "cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(cashier_login.status(), StatusCode::OK);
    let cashier_cookies = cookies_from(&cashier_login);
    let cashier_page = json_body(
        get_authed(
            router.clone(),
            "/api/devices/page?limit=10",
            &cashier_cookies,
        )
        .await,
    )
    .await;
    assert!(cashier_page["items"][0]["acquisition_cost"].is_null());
    assert!(cashier_page["items"][0]["current_cost"].is_null());
    let cashier_note = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/devices/page-device-0001",
            serde_json::json!({"notes": "Cashier note"}),
            Some(&cashier_cookies),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_note.status(), StatusCode::FORBIDDEN);
    // A cashier is refused before the body is read, even when it is invalid.
    let cashier_bad_body = send(
        router.clone(),
        json_request(
            Method::PATCH,
            "/api/devices/page-device-0001",
            serde_json::json!({"status": "available"}),
            Some(&cashier_cookies),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_bad_body.status(), StatusCode::FORBIDDEN);
}

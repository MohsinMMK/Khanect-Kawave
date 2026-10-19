use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::warranty::{get_warranty_snapshot, list_warranty_snapshot_page};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, call, cookies_from, get_authed, json_body, json_request, send,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn snapshot_pages_search_before_load_and_keep_cost_free_context() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");

    sqlx::query("INSERT INTO products (id, name, brand) VALUES ('snap-product', 'Phone', 'Acme')")
        .execute(&pool)
        .await
        .expect("insert product");
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind)
         VALUES ('snap-variant', 'snap-product', 'SNAP-PHONE', 'Phone', 'serialized', 'new', 'imei')",
    )
    .execute(&pool)
    .await
    .expect("insert variant");
    sqlx::query(
        "INSERT INTO devices (id, variant_id, condition_at_acquisition, status)
         SELECT 'snap-device-' || lpad(n::text, 4, '0'), 'snap-variant', 'new', 'sold'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert devices");
    sqlx::query(
        "INSERT INTO device_identifiers (id, device_id, identifier_type, value)
         SELECT 'snap-imei-' || lpad(n::text, 4, '0'),
                'snap-device-' || lpad(n::text, 4, '0'), 'imei', lpad(n::text, 15, '0')
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert identifiers");
    sqlx::query(
        "INSERT INTO device_identifiers (id, device_id, identifier_type, value, manufacturer_scope)
         SELECT 'snap-serial-' || lpad(n::text, 4, '0'),
                'snap-device-' || lpad(n::text, 4, '0'), 'serial',
                'SER-' || lpad(n::text, 6, '0'),
                CASE WHEN n = 1 THEN 'ScopeOldest' ELSE 'Scope' END
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert serial identifiers");
    sqlx::query(
        "INSERT INTO device_warranties (id, device_id, coverage_text, status, created_at)
         SELECT 'snap-warranty-' || lpad(n::text, 4, '0'),
                'snap-device-' || lpad(n::text, 4, '0'),
                CASE WHEN n = 1 THEN 'Oldest saved coverage alpha'
                     WHEN n = 2 THEN '100% genuine_parts coverage'
                     ELSE 'Saved coverage' END,
                CASE WHEN n <= 2 THEN 'expired' ELSE 'active' END,
                '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 second'
         FROM generate_series(1, 250) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert warranties");
    // Same-device bundle: 210 snapshots sharing one timestamp proves no
    // per-device cap and deterministic id DESC order on ties.
    sqlx::query(
        "INSERT INTO devices (id, variant_id, condition_at_acquisition, status)
         VALUES ('snap-device-solo', 'snap-variant', 'new', 'sold')",
    )
    .execute(&pool)
    .await
    .expect("insert solo device");
    sqlx::query(
        "INSERT INTO device_identifiers (id, device_id, identifier_type, value)
         VALUES ('snap-imei-solo', 'snap-device-solo', 'imei', '999999999999991')",
    )
    .execute(&pool)
    .await
    .expect("insert solo identifier");
    sqlx::query(
        "INSERT INTO device_identifiers (id, device_id, identifier_type, value, manufacturer_scope)
         VALUES ('snap-serial-solo', 'snap-device-solo', 'serial', 'SOLO-SER-1', 'SoloScope')",
    )
    .execute(&pool)
    .await
    .expect("insert solo serial identifier");
    sqlx::query(
        "INSERT INTO device_warranties (id, device_id, coverage_text, status, created_at)
         SELECT 'snap-solo-' || lpad(n::text, 4, '0'), 'snap-device-solo',
                'Solo coverage', 'active', '2026-08-01T00:00:00Z'::timestamptz
         FROM generate_series(1, 210) AS n",
    )
    .execute(&pool)
    .await
    .expect("insert solo warranties");

    // Full walk: 460 snapshots, newest first, no duplicates or omissions.
    let mut cursor = None;
    let mut ids = Vec::new();
    for expected_size in [50, 50, 50, 50, 50, 50, 50, 50, 50, 10] {
        let page = list_warranty_snapshot_page(&pool, None, None, cursor.as_deref(), 50)
            .await
            .expect("snapshot page");
        assert_eq!(page.items.len(), expected_size);
        ids.extend(page.items.iter().map(|record| record.snapshot.id.clone()));
        cursor = page.next_cursor;
    }
    assert_eq!(ids.len(), 460);
    assert_eq!(ids[0], "snap-warranty-0250");
    assert_eq!(ids[249], "snap-warranty-0001");
    assert_eq!(ids[250], "snap-solo-0210");
    assert_eq!(ids[459], "snap-solo-0001");
    assert!(cursor.is_none());
    let mut sorted = ids.clone();
    sorted.sort();
    sorted.dedup();
    assert_eq!(sorted.len(), 460);

    // Same-device bundle pages alone with equal timestamps in id DESC order.
    let mut solo_cursor = None;
    let mut solo_ids = Vec::new();
    for expected_size in [50, 50, 50, 50, 10] {
        let page = list_warranty_snapshot_page(
            &pool,
            Some("Solo coverage"),
            None,
            solo_cursor.as_deref(),
            50,
        )
        .await
        .expect("solo snapshot page");
        assert_eq!(page.items.len(), expected_size);
        assert!(
            page.items
                .iter()
                .all(|record| record.device.id == "snap-device-solo")
        );
        solo_ids.extend(page.items.iter().map(|record| record.snapshot.id.clone()));
        solo_cursor = page.next_cursor;
    }
    assert_eq!(solo_ids.len(), 210);
    let mut expected_solo: Vec<String> = (1..=210).map(|n| format!("snap-solo-{n:04}")).collect();
    expected_solo.reverse();
    assert_eq!(solo_ids, expected_solo);
    assert!(solo_cursor.is_none());

    // Oldest-row searches succeed before any paging of the full history.
    let oldest_identifier =
        list_warranty_snapshot_page(&pool, Some("000000000000001"), None, None, 50)
            .await
            .expect("oldest identifier search");
    assert_eq!(oldest_identifier.items.len(), 1);
    assert_eq!(oldest_identifier.items[0].snapshot.id, "snap-warranty-0001");
    assert_eq!(oldest_identifier.items[0].device.identifiers.len(), 2);
    let scope_search = list_warranty_snapshot_page(&pool, Some("scopeoldest"), None, None, 50)
        .await
        .expect("scope search is case-insensitive");
    assert_eq!(scope_search.items.len(), 1);
    assert_eq!(scope_search.items[0].snapshot.id, "snap-warranty-0001");
    let coverage_search =
        list_warranty_snapshot_page(&pool, Some("oldest saved coverage"), None, None, 50)
            .await
            .expect("saved coverage search");
    assert_eq!(coverage_search.items.len(), 1);
    assert_eq!(coverage_search.items[0].snapshot.id, "snap-warranty-0001");
    // Latest policy text is never consulted even when a policy is linked:
    // snap-policy attaches to snap-warranty-0003 but its saved coverage stays
    // distinct from the policy text.
    sqlx::query(
        "INSERT INTO warranty_policies (id, name, coverage_text) VALUES ('snap-policy', 'Policy', 'PolicyOnlyPhrase')",
    )
    .execute(&pool)
    .await
    .expect("insert policy");
    sqlx::query(
        "UPDATE device_warranties SET policy_id = 'snap-policy' WHERE id = 'snap-warranty-0003'",
    )
    .execute(&pool)
    .await
    .expect("link policy to warranty");
    let policy_search =
        list_warranty_snapshot_page(&pool, Some("PolicyOnlyPhrase"), None, None, 50)
            .await
            .expect("policy text search");
    assert!(policy_search.items.is_empty());
    let mut linked_cursor: Option<String> = None;
    let linked_policy = loop {
        let page = list_warranty_snapshot_page(
            &pool,
            Some("Saved coverage"),
            None,
            linked_cursor.as_deref(),
            100,
        )
        .await
        .expect("saved coverage search");
        if let Some(record) = page
            .items
            .iter()
            .find(|record| record.snapshot.id == "snap-warranty-0003")
        {
            break record.snapshot.policy_id.clone();
        }
        match page.next_cursor {
            Some(cursor) => linked_cursor = Some(cursor),
            None => panic!("linked snapshot missing from saved coverage search"),
        }
    };
    assert_eq!(linked_policy.as_deref(), Some("snap-policy"));

    // Status filter applies before paging: both expired rows, newest first.
    let expired = list_warranty_snapshot_page(&pool, None, Some("expired"), None, 50)
        .await
        .expect("expired snapshots");
    assert_eq!(expired.items.len(), 2);
    assert_eq!(expired.items[0].snapshot.id, "snap-warranty-0002");
    assert_eq!(expired.items[1].snapshot.id, "snap-warranty-0001");
    assert!(expired.next_cursor.is_none());

    // `%` and `_` are literal: LIKE-style wildcards must not broaden matches.
    let percent = list_warranty_snapshot_page(&pool, Some("100%"), None, None, 50)
        .await
        .expect("percent search");
    assert_eq!(percent.items.len(), 1);
    assert_eq!(percent.items[0].snapshot.id, "snap-warranty-0002");
    let underscore = list_warranty_snapshot_page(&pool, Some("genuine_parts"), None, None, 50)
        .await
        .expect("underscore search");
    assert_eq!(underscore.items.len(), 1);
    let wildcard_miss = list_warranty_snapshot_page(&pool, Some("genuineXparts"), None, None, 50)
        .await
        .expect("wildcard miss search");
    assert!(wildcard_miss.items.is_empty());

    // Blank search behaves as no filter; oversized and invalid inputs fail.
    let blank = list_warranty_snapshot_page(&pool, Some("   "), None, None, 50)
        .await
        .expect("blank search");
    assert_eq!(blank.items.len(), 50);
    assert!(
        list_warranty_snapshot_page(&pool, Some(&"x".repeat(201)), None, None, 50)
            .await
            .is_err()
    );
    assert!(
        list_warranty_snapshot_page(&pool, None, Some("unknown"), None, 50)
            .await
            .is_err()
    );
    assert!(
        list_warranty_snapshot_page(&pool, None, None, Some("invalid"), 50)
            .await
            .is_err()
    );
    assert!(
        list_warranty_snapshot_page(&pool, None, None, None, 0)
            .await
            .is_err()
    );
    assert!(
        list_warranty_snapshot_page(&pool, None, None, None, 101)
            .await
            .is_err()
    );

    // HTTP: selected-tenant pool and staff gate mirror the claim pager.
    let login = send(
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
    assert_eq!(login.status(), StatusCode::OK);
    let cookies = cookies_from(&login);

    let denied = call(router.clone(), "/api/device-warranties/page?limit=10").await;
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);

    let default_page =
        json_body(get_authed(router.clone(), "/api/device-warranties/page", &cookies).await).await;
    assert_eq!(default_page["items"].as_array().unwrap().len(), 50);
    assert!(default_page["next_cursor"].is_string());
    assert_eq!(
        default_page["items"][0]["snapshot"]["id"],
        "snap-warranty-0250"
    );
    assert_eq!(
        default_page["items"][0]["snapshot"]["coverage_text"],
        "Saved coverage"
    );
    assert!(
        default_page["items"][0]["device"]
            .get("current_cost")
            .is_none()
    );
    assert!(
        default_page["items"][0]["device"]
            .get("acquisition_cost")
            .is_none()
    );

    let max_page = json_body(
        get_authed(
            router.clone(),
            "/api/device-warranties/page?limit=100",
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(max_page["items"].as_array().unwrap().len(), 100);

    // Cursor from an unfiltered page still honors a newly applied filter.
    // The `+` in RFC3339 `+00:00` must be percent-encoded: raw interpolation
    // decodes `+` as space and fails cursor parsing.
    let first_cursor = default_page["next_cursor"].as_str().unwrap().to_string();
    let refilter_query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("status", "expired")
        .append_pair("cursor", &first_cursor)
        .finish();
    let refilter_response = get_authed(
        router.clone(),
        &format!("/api/device-warranties/page?{refilter_query}"),
        &cookies,
    )
    .await;
    assert_eq!(refilter_response.status(), StatusCode::OK);
    let refiltered = json_body(refilter_response).await;
    assert_eq!(refiltered["items"].as_array().unwrap().len(), 2);
    // Same cursor with a different page size keeps working: the cursor marks a
    // position, only search/status must stay unchanged for coherent paging.
    let resize_query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("limit", "10")
        .append_pair("cursor", &first_cursor)
        .finish();
    let resized_response = get_authed(
        router.clone(),
        &format!("/api/device-warranties/page?{resize_query}"),
        &cookies,
    )
    .await;
    assert_eq!(resized_response.status(), StatusCode::OK);
    let resized = json_body(resized_response).await;
    assert_eq!(resized["items"].as_array().unwrap().len(), 10);

    for bad in [
        "/api/device-warranties/page?limit=0",
        "/api/device-warranties/page?limit=101",
        "/api/device-warranties/page?limit=abc",
        "/api/device-warranties/page?status=unknown",
        "/api/device-warranties/page?cursor=invalid",
    ] {
        assert_eq!(
            get_authed(router.clone(), bad, &cookies).await.status(),
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    // AppError serializes as a structured envelope, not a plain string.
    let envelope = json_body(
        get_authed(
            router.clone(),
            "/api/device-warranties/page?status=unknown",
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(envelope["error"]["code"], "validation_failed");
    assert_eq!(
        envelope["error"]["message"],
        "This status is not recognised."
    );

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
    let cashier_response = get_authed(
        router.clone(),
        "/api/device-warranties/page?limit=10",
        &cashier_cookies,
    )
    .await;
    assert_eq!(cashier_response.status(), StatusCode::OK);
    let cashier_page = json_body(cashier_response).await;
    assert_eq!(cashier_page["items"].as_array().unwrap().len(), 10);
    let cashier_item = &cashier_page["items"][0];
    assert!(cashier_item["device"].get("current_cost").is_none());
    assert!(cashier_item["device"].get("acquisition_cost").is_none());
    assert_eq!(
        cashier_item["device"]["identifiers"][0]["value"],
        "000000000000250"
    );
    assert!(cashier_item["snapshot"]["coverage_text"].is_string());

    // Legacy endpoint keeps its existing contract.
    let legacy =
        json_body(get_authed(router.clone(), "/api/device-warranties", &cookies).await).await;
    assert_eq!(legacy.as_array().unwrap().len(), 200);
    assert!(
        legacy
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["id"] != "snap-warranty-0001")
    );

    // One warranty by id: the oldest snapshot, outside the 200 newest, opens
    // by link in the paged row shape without costs.
    let one_response = get_authed(
        router.clone(),
        "/api/device-warranties/snap-warranty-0001",
        &cookies,
    )
    .await;
    assert_eq!(one_response.status(), StatusCode::OK);
    let one = json_body(one_response).await;
    assert_eq!(one["snapshot"]["id"], "snap-warranty-0001");
    assert_eq!(one["snapshot"]["device_id"], "snap-device-0001");
    assert_eq!(
        one["snapshot"]["coverage_text"],
        "Oldest saved coverage alpha"
    );
    assert_eq!(one["snapshot"]["status"], "expired");
    assert_eq!(one["snapshot"]["not_legal_guidance"], true);
    assert_eq!(one["device"]["id"], "snap-device-0001");
    let one_identifiers = one["device"]["identifiers"].as_array().unwrap();
    assert_eq!(one_identifiers.len(), 2);
    assert_eq!(one_identifiers[0]["identifier_type"], "imei");
    assert_eq!(one_identifiers[0]["value"], "000000000000001");
    assert_eq!(one_identifiers[1]["manufacturer_scope"], "ScopeOldest");
    assert!(one["device"].get("current_cost").is_none());
    assert!(one["device"].get("acquisition_cost").is_none());
    // The linked policy id is the saved snapshot's, never re-read text.
    let linked = json_body(
        get_authed(
            router.clone(),
            "/api/device-warranties/snap-warranty-0003",
            &cookies,
        )
        .await,
    )
    .await;
    assert_eq!(linked["snapshot"]["policy_id"], "snap-policy");
    assert_eq!(linked["snapshot"]["coverage_text"], "Saved coverage");
    // The static paging route still wins over the id route.
    assert_eq!(
        get_authed(
            router.clone(),
            "/api/device-warranties/page?limit=1",
            &cookies
        )
        .await
        .status(),
        StatusCode::OK
    );

    let cashier_one = get_authed(
        router.clone(),
        "/api/device-warranties/snap-warranty-0001",
        &cashier_cookies,
    )
    .await;
    assert_eq!(cashier_one.status(), StatusCode::OK);
    let cashier_one = json_body(cashier_one).await;
    assert_eq!(cashier_one["snapshot"]["id"], "snap-warranty-0001");
    assert!(cashier_one["device"].get("current_cost").is_none());

    let anonymous_one = call(router.clone(), "/api/device-warranties/snap-warranty-0001").await;
    assert_eq!(anonymous_one.status(), StatusCode::UNAUTHORIZED);

    let long_id = format!("/api/device-warranties/{}", "w".repeat(129));
    for missing in [
        "/api/device-warranties/snap-warranty-9999",
        "/api/device-warranties/snap-device-0001",
        long_id.as_str(),
    ] {
        let response = get_authed(router.clone(), missing, &cookies).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{missing}");
        let envelope = json_body(response).await;
        assert_eq!(envelope["error"]["code"], "not_found");
        assert_eq!(
            envelope["error"]["message"],
            "This device warranty could not be found."
        );
    }

    // Business isolation: a separately provisioned business cannot read this
    // business's warranty by id; it is not found, exactly like a missing id.
    let control = crate::tenancy::connect_control_pool(&postgres.url).unwrap();
    let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().unwrap();
    let registry = crate::tenancy::TenantRegistry::new();
    let business_id = uuid::Uuid::new_v4().to_string();
    crate::tenancy::provision_business_with_id(
        &control,
        &base,
        &business_id,
        "Other warranty shop",
        &registry,
    )
    .await
    .unwrap();
    let lease = registry
        .acquire(&control, &base, &business_id)
        .await
        .unwrap();
    let foreign = get_warranty_snapshot(lease.pool(), "snap-warranty-0001")
        .await
        .expect_err("another business's warranty is not found");
    let foreign = axum::response::IntoResponse::into_response(foreign);
    assert_eq!(foreign.status(), StatusCode::NOT_FOUND);
    let own = get_warranty_snapshot(&pool, "snap-warranty-0001")
        .await
        .expect("own business still reads its warranty");
    assert_eq!(own.snapshot.id, "snap-warranty-0001");
}

use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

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
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn stock_event_count(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM stock_cost_events")
        .fetch_one(pool)
        .await
        .expect("count stock events")
}

async fn journal_count(pool: &sqlx::PgPool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM journals")
        .fetch_one(pool)
        .await
        .expect("count journals")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stocktake_drafts_count_preview_rebase_without_posting() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Wholesaler",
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
                serde_json::json!({"name": "Counter goods", "brand": "Acme"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap();
    let variant = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "STOCKTAKE-QTY",
                    "name": "Counted item",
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
    let variant_id = variant["id"].as_str().unwrap().to_string();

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

    let posted = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            serde_json::json!({
                "idempotency_key": "stocktake-po-1",
                "period_id": period_id,
                "party_id": supplier_id,
                "source": "supplier",
                "devices": [],
                "accessories": [{
                    "variant_id": variant_id,
                    "quantity": "2",
                    "unit_cost": "60.00"
                }],
                "settlements": [{"method": "on_account", "amount": "120.00"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(posted.status(), StatusCode::CREATED);

    // Cashier is locked out of the whole slice.
    let cashier_create = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "till",
                "password": "cashier-pass-1",
                "role": "cashier"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_create.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "till", "cashier-pass-1").await;
    let cashier_list = get_authed(router.clone(), "/api/stocktakes", &cashier).await;
    assert_eq!(cashier_list.status(), StatusCode::FORBIDDEN);

    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/stocktakes",
            serde_json::json!({"note": "Counter check", "idempotency_key": "draft-1"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let draft = json_body(created).await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    assert_eq!(draft["location_code"].as_str().unwrap(), "MAIN");
    assert!(!draft["stale"].as_bool().unwrap());
    // BE-14: while a posting holds the shop's location lock, the counts list
    // and the draft still open; "Out of date" is read from a snapshot.
    let mut posting = pool.begin().await.unwrap();
    crate::domain::business_lock::lock_business_key(
        &mut posting,
        crate::domain::locations::LOCATION_STATE_LOCK_NAME,
    )
    .await
    .unwrap();
    for path in [
        "/api/stocktakes".to_string(),
        format!("/api/stocktakes/{draft_id}"),
    ] {
        let response = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            get_authed(router.clone(), &path, &owner),
        )
        .await
        .expect("the count waited behind the location lock");
        assert_eq!(response.status(), StatusCode::OK);
    }
    posting.rollback().await.unwrap();
    let lines = draft["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0]["expected_quantity"].as_str().unwrap(), "2.0000");
    let version = draft["version"].as_i64().unwrap();

    // Idempotent replay returns the same draft; a changed note conflicts.
    let replay = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/stocktakes",
            serde_json::json!({"note": "Counter check", "idempotency_key": "draft-1"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::CREATED);
    assert_eq!(json_body(replay).await["id"].as_str().unwrap(), draft_id);
    let mismatch = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/stocktakes",
            serde_json::json!({"note": "Different note", "idempotency_key": "draft-1"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);

    let events_before = stock_event_count(&pool).await;
    let journals_before = journal_count(&pool).await;

    // Count below expected: non-posting variance preview.
    let counted = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [{"variant_id": variant_id, "counted_quantity": "1.5000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(counted.status(), StatusCode::OK);
    let counted_view = json_body(counted).await;
    let counted_lines = counted_view["lines"].as_array().unwrap();
    assert_eq!(
        counted_lines[0]["counted_quantity"].as_str().unwrap(),
        "1.5000"
    );
    assert_eq!(
        counted_lines[0]["variance_quantity"].as_str().unwrap(),
        "-0.5000"
    );
    assert!(!counted_view["stale"].as_bool().unwrap());
    let version_after_count = counted_view["version"].as_i64().unwrap();

    // Stale version is rejected optimistically.
    let stale_write = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [{"variant_id": variant_id, "counted_quantity": "1.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(stale_write.status(), StatusCode::CONFLICT);

    // An intervening purchase makes the snapshot stale.
    let second = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/purchases",
            serde_json::json!({
                "idempotency_key": "stocktake-po-2",
                "period_id": period_id,
                "party_id": supplier_id,
                "source": "supplier",
                "devices": [],
                "accessories": [{
                    "variant_id": variant_id,
                    "quantity": "1",
                    "unit_cost": "60.00"
                }],
                "settlements": [{"method": "on_account", "amount": "60.00"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(second.status(), StatusCode::CREATED);

    let refreshed = json_body(
        get_authed(
            router.clone(),
            &format!("/api/stocktakes/{draft_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert!(refreshed["stale"].as_bool().unwrap());

    // Saving over a stale snapshot without confirmation is rejected.
    let unconfirmed = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version_after_count,
                "lines": [{"variant_id": variant_id, "counted_quantity": "3.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(unconfirmed.status(), StatusCode::CONFLICT);

    // Rebase refreshes the snapshot; counts still post nothing.
    let rebased = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/stocktakes/{draft_id}/rebase"),
            serde_json::json!({"expected_version": version_after_count}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rebased.status(), StatusCode::OK);
    let rebased_view = json_body(rebased).await;
    assert!(!rebased_view["stale"].as_bool().unwrap());
    assert_eq!(
        rebased_view["lines"].as_array().unwrap()[0]["expected_quantity"]
            .as_str()
            .unwrap(),
        "3.0000"
    );
    let version_after_rebase = rebased_view["version"].as_i64().unwrap();

    // Rebase keeps outstanding recount work visible even though the snapshot is
    // fresh again, and an unconfirmed save is rejected.
    assert!(rebased_view["recount_required"].as_bool().unwrap());
    let outstanding_save = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version_after_rebase,
                "lines": [{"variant_id": variant_id, "counted_quantity": "3.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(outstanding_save.status(), StatusCode::CONFLICT);

    let confirmed = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version_after_rebase,
                "recount_confirmed": true,
                "lines": [{"variant_id": variant_id, "counted_quantity": "3.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(confirmed.status(), StatusCode::OK);
    let confirmed_view = json_body(confirmed).await;
    assert_eq!(
        confirmed_view["lines"].as_array().unwrap()[0]["variance_quantity"]
            .as_str()
            .unwrap(),
        "0.0000"
    );
    assert!(!confirmed_view["recount_required"].as_bool().unwrap());

    // Drafts, counts, and rebases never post stock or journals.
    let stocktakes_events: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM stock_cost_events WHERE event_kind NOT IN
         ('receipt','sale','return_in','return_out','adjustment','opening')",
    )
    .fetch_one(&pool)
    .await
    .expect("unknown stock kinds");
    assert_eq!(stocktakes_events, 0);
    assert_eq!(stock_event_count(&pool).await, events_before + 1);
    assert_eq!(journal_count(&pool).await, journals_before + 1);

    // Audited, and only for writes: create, count, count, rebase.
    let audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events
         WHERE entity_type = 'stocktake_session' AND entity_id = $1",
    )
    .bind(&draft_id)
    .fetch_one(&pool)
    .await
    .expect("count audits");
    assert_eq!(audits, 4);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stocktake_review_regressions() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    async fn post(
        router: axum::Router,
        path: &str,
        body: serde_json::Value,
        owner: &SessionCookies,
    ) -> axum::response::Response {
        send(
            router,
            json_request(Method::POST, path, body, Some(owner), true),
        )
        .await
    }

    let supplier = json_body(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({
                "display_name": "Reg supplier",
                "is_supplier": true,
                "is_customer": false
            }),
            &owner,
        )
        .await,
    )
    .await;
    let supplier_id = supplier["id"].as_str().unwrap().to_string();
    let customer = json_body(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({
                "display_name": "Reg customer",
                "is_supplier": false,
                "is_customer": true
            }),
            &owner,
        )
        .await,
    )
    .await;
    let customer_id = customer["id"].as_str().unwrap().to_string();

    let product = json_body(
        post(
            router.clone(),
            "/api/products",
            serde_json::json!({"name": "Regression goods", "brand": "Acme"}),
            &owner,
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap();
    let qty_variant = json_body(
        post(
            router.clone(),
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "REG-QTY",
                "name": "Counted item",
                "tracking_mode": "quantity",
                "condition_default": "new"
            }),
            &owner,
        )
        .await,
    )
    .await;
    let qty_id = qty_variant["id"].as_str().unwrap().to_string();
    let qty2_variant = json_body(
        post(
            router.clone(),
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "REG-QTY2",
                "name": "Untouched item",
                "tracking_mode": "quantity",
                "condition_default": "new"
            }),
            &owner,
        )
        .await,
    )
    .await;
    let qty2_id = qty2_variant["id"].as_str().unwrap().to_string();
    let ser_variant = json_body(
        post(
            router.clone(),
            &format!("/api/products/{product_id}/variants"),
            serde_json::json!({
                "sku": "REG-SER",
                "name": "Serialized item",
                "tracking_mode": "serialized",
                "condition_default": "new",
                "required_identifier_kind": "imei"
            }),
            &owner,
        )
        .await,
    )
    .await;
    let ser_id = ser_variant["id"].as_str().unwrap().to_string();

    let period = json_body(
        post(
            router.clone(),
            "/api/periods",
            serde_json::json!({
                "name": "2026-09-reg",
                "starts_on": "1900-01-01",
                "ends_on": "2200-12-31"
            }),
            &owner,
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().unwrap().to_string();

    async fn purchase(
        router: axum::Router,
        key: &str,
        period: &str,
        supplier: &str,
        accessories: serde_json::Value,
        devices: serde_json::Value,
        amount: &str,
        owner: &SessionCookies,
    ) {
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/purchases",
                serde_json::json!({
                    "idempotency_key": key,
                    "period_id": period,
                    "party_id": supplier,
                    "source": "supplier",
                    "devices": devices,
                    "accessories": accessories,
                    "settlements": [{"method": "on_account", "amount": amount}]
                }),
                Some(owner),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED);
    }

    purchase(
        router.clone(),
        "reg-po-0",
        &period_id,
        &supplier_id,
        serde_json::json!([{"variant_id": qty2_id, "quantity": "5", "unit_cost": "10.00"}]),
        serde_json::json!([]),
        "50.00",
        &owner,
    )
    .await;
    // Pool quantity 3 with pool value exactly 10.00 and rounded average 3.33.
    purchase(
        router.clone(),
        "reg-po-1",
        &period_id,
        &supplier_id,
        serde_json::json!([{"variant_id": qty_id, "quantity": "2", "unit_cost": "3.33"}]),
        serde_json::json!([]),
        "6.66",
        &owner,
    )
    .await;
    purchase(
        router.clone(),
        "reg-po-2",
        &period_id,
        &supplier_id,
        serde_json::json!([{"variant_id": qty_id, "quantity": "1", "unit_cost": "3.34"}]),
        serde_json::json!([]),
        "3.34",
        &owner,
    )
    .await;
    purchase(
        router.clone(),
        "reg-po-3",
        &period_id,
        &supplier_id,
        serde_json::json!([]),
        serde_json::json!([{
            "variant_id": ser_id,
            "condition": "new",
            "unit_cost": "500.00",
            "identifiers": [{"identifier_type": "imei", "value": "490154203237518"}]
        }]),
        "500.00",
        &owner,
    )
    .await;
    let device_id: String = sqlx::query_scalar("SELECT id FROM devices WHERE variant_id = $1")
        .bind(&ser_id)
        .fetch_one(&pool)
        .await
        .expect("device id");

    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "Regression draft", "idempotency_key": "reg-a"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    assert_eq!(draft["lines"].as_array().unwrap().len(), 3);
    let version = draft["version"].as_i64().unwrap();

    // Full shortage exhausts the pool value instead of rounding the average.
    // Only the quantity line is submitted; the serialized row stays uncounted.
    let counted = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [
                    {"variant_id": qty_id, "counted_quantity": "0"},
                    {"variant_id": ser_id, "device_id": device_id, "counted_quantity": "1"}
                ]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(counted.status(), StatusCode::OK);
    let counted_view = json_body(counted).await;
    let qty_line = counted_view["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["variant_id"].as_str().unwrap() == qty_id)
        .unwrap()
        .clone();
    assert_eq!(qty_line["variance_quantity"].as_str().unwrap(), "-3.0000");
    assert_eq!(qty_line["variance_value"].as_str().unwrap(), "-10.00");
    let ser_line = counted_view["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["variant_id"].as_str().unwrap() == ser_id)
        .unwrap()
        .clone();
    assert_eq!(ser_line["counted_quantity"].as_str().unwrap(), "1.0000");
    assert_eq!(ser_line["variance_quantity"].as_str().unwrap(), "0.0000");
    // The count row names the phone by its own IMEI, not a device lookup.
    assert_eq!(
        ser_line["device_identifiers"],
        serde_json::json!(["490154203237518"])
    );
    assert_eq!(qty_line["device_identifiers"], serde_json::json!([]));
    let untouched = counted_view["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["variant_id"].as_str().unwrap() == qty2_id)
        .unwrap()
        .clone();
    assert!(untouched["counted_quantity"].is_null());
    let uncounted: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM stocktake_count_lines WHERE session_id = $1 AND variant_id = $2",
    )
    .bind(&draft_id)
    .bind(&qty2_id)
    .fetch_one(&pool)
    .await
    .expect("uncounted rows");
    assert_eq!(uncounted, 0);
    let version = counted_view["version"].as_i64().unwrap();

    // Sale followed by equivalent replenishment restores aggregate equality
    // but must still read stale through the mutation watermark.
    async fn sell_qty(
        router: axum::Router,
        key: &str,
        period: &str,
        customer: &str,
        variant: &str,
        owner: &SessionCookies,
    ) {
        let token = preview_token(router.clone(), customer, variant, "5.00", owner).await;
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/sales",
                serde_json::json!({
                    "idempotency_key": key,
                    "period_id": period,
                    "party_id": customer,
                    "discount_amount": "0.00",
                    "promotion_preview_token": token,
                    "lines": [{
                        "kind": "accessory",
                        "variant_id": variant,
                        "quantity": "1",
                        "unit_price": "5.00"
                    }],
                    "settlements": [{"method": "on_account", "amount": "5.00"}]
                }),
                Some(owner),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED);
    }

    async fn preview_token(
        router: axum::Router,
        customer: &str,
        item_id: &str,
        gross: &str,
        owner: &SessionCookies,
    ) -> String {
        let preview = send(
            router,
            json_request(
                Method::POST,
                "/api/promotions/preview",
                serde_json::json!({
                    "party_id": customer,
                    "lines": [{"item_kind": "variant", "item_id": item_id, "gross": gross}]
                }),
                Some(owner),
                true,
            ),
        )
        .await;
        assert_eq!(preview.status(), StatusCode::OK);
        json_body(preview).await["token"]
            .as_str()
            .unwrap()
            .to_string()
    }
    sell_qty(
        router.clone(),
        "reg-si-1",
        &period_id,
        &customer_id,
        &qty_id,
        &owner,
    )
    .await;
    purchase(
        router.clone(),
        "reg-po-4",
        &period_id,
        &supplier_id,
        serde_json::json!([{"variant_id": qty_id, "quantity": "1", "unit_cost": "3.33"}]),
        serde_json::json!([]),
        "3.33",
        &owner,
    )
    .await;
    let stale_view = json_body(
        get_authed(
            router.clone(),
            &format!("/api/stocktakes/{draft_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert!(stale_view["stale"].as_bool().unwrap());

    // Rebase keeps the recount flag until an explicit confirmed recount.
    let rebased = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/stocktakes/{draft_id}/rebase"),
            serde_json::json!({"expected_version": version}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rebased.status(), StatusCode::OK);
    let rebased_view = json_body(rebased).await;
    assert!(!rebased_view["stale"].as_bool().unwrap());
    assert!(rebased_view["recount_required"].as_bool().unwrap());
    let version = rebased_view["version"].as_i64().unwrap();
    let unconfirmed = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [{"variant_id": qty_id, "counted_quantity": "3.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(unconfirmed.status(), StatusCode::CONFLICT);
    let confirmed = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "recount_confirmed": true,
                "lines": [{"variant_id": qty_id, "counted_quantity": "3.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(confirmed.status(), StatusCode::OK);
    let confirmed_view = json_body(confirmed).await;
    // Confirming only the quantity line must not clear recount work while
    // the retained serialized count stays unconfirmed.
    assert!(confirmed_view["recount_required"].as_bool().unwrap());
    let version = confirmed_view["version"].as_i64().unwrap();
    let confirm_device = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "recount_confirmed": true,
                "lines": [{"variant_id": ser_id, "device_id": device_id, "counted_quantity": "1"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(confirm_device.status(), StatusCode::OK);
    let device_confirmed_view = json_body(confirm_device).await;
    assert!(!device_confirmed_view["recount_required"].as_bool().unwrap());
    let version = device_confirmed_view["version"].as_i64().unwrap();

    // A counted device that leaves stock keeps its identity after rebase.
    let device_token = preview_token(router.clone(), &customer_id, &ser_id, "600.00", &owner).await;
    let sold = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": "reg-si-2",
                "period_id": period_id,
                "party_id": customer_id,
                "discount_amount": "0.00",
                "promotion_preview_token": device_token,
                "lines": [{"kind": "device", "device_id": device_id, "unit_price": "600.00"}],
                "settlements": [{"method": "on_account", "amount": "600.00"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(sold.status(), StatusCode::CREATED);
    let rebased = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/stocktakes/{draft_id}/rebase"),
            serde_json::json!({"expected_version": version}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rebased.status(), StatusCode::OK);
    let rebased_view = json_body(rebased).await;
    let obsolete = rebased_view["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["device_id"].as_str().unwrap_or("") == device_id)
        .unwrap()
        .clone();
    assert_eq!(obsolete["variant_id"].as_str().unwrap(), ser_id);
    assert_eq!(
        obsolete["id"].as_str().unwrap(),
        format!("{ser_id}~{device_id}")
    );
    let version = rebased_view["version"].as_i64().unwrap();
    // The departed device keeps a correctable zero count through the count
    // API, while a positive count of it stays rejected.
    let positive = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "recount_confirmed": true,
                "lines": [{"variant_id": ser_id, "device_id": device_id, "counted_quantity": "1"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(positive.status(), StatusCode::BAD_REQUEST);
    let zeroed = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "recount_confirmed": true,
                "lines": [
                    {"variant_id": qty_id, "counted_quantity": "3.0000"},
                    {"variant_id": ser_id, "device_id": device_id, "counted_quantity": "0"}
                ]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(zeroed.status(), StatusCode::OK);
    let zeroed_view = json_body(zeroed).await;
    assert!(!zeroed_view["recount_required"].as_bool().unwrap());
    let fixed = zeroed_view["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["device_id"].as_str().unwrap_or("") == device_id)
        .unwrap()
        .clone();
    assert_eq!(fixed["counted_quantity"].as_str().unwrap(), "0.0000");
    assert_eq!(fixed["variance_quantity"].as_str().unwrap(), "0.0000");
    assert_eq!(fixed["variance_value"].as_str().unwrap(), "0.00");

    // Concurrent identical creates replay the same draft instead of failing.
    let first = post(
        router.clone(),
        "/api/stocktakes",
        serde_json::json!({"note": "Race draft", "idempotency_key": "reg-race"}),
        &owner,
    );
    let second = post(
        router.clone(),
        "/api/stocktakes",
        serde_json::json!({"note": "Race draft", "idempotency_key": "reg-race"}),
        &owner,
    );
    let (first, second) = tokio::join!(first, second);
    assert_eq!(first.status(), StatusCode::CREATED);
    assert_eq!(second.status(), StatusCode::CREATED);
    let first_id = json_body(first).await["id"].as_str().unwrap().to_string();
    let second_id = json_body(second).await["id"].as_str().unwrap().to_string();
    assert_eq!(first_id, second_id);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stocktake_inactive_variants_stay_countable() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    async fn post(
        router: axum::Router,
        path: &str,
        body: serde_json::Value,
        owner: &SessionCookies,
    ) -> axum::response::Response {
        send(
            router,
            json_request(Method::POST, path, body, Some(owner), true),
        )
        .await
    }

    let supplier = json_body(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({
                "display_name": "Inactive supplier",
                "is_supplier": true,
                "is_customer": false
            }),
            &owner,
        )
        .await,
    )
    .await;
    let supplier_id = supplier["id"].as_str().unwrap().to_string();
    let product = json_body(
        post(
            router.clone(),
            "/api/products",
            serde_json::json!({"name": "Inactive goods", "brand": "Acme"}),
            &owner,
        )
        .await,
    )
    .await;
    let product_id = product["id"].as_str().unwrap();

    async fn make_variant(
        router: axum::Router,
        product_id: &str,
        sku: &str,
        owner: &SessionCookies,
    ) -> String {
        json_body(
            send(
                router,
                json_request(
                    Method::POST,
                    &format!("/api/products/{product_id}/variants"),
                    serde_json::json!({
                        "sku": sku,
                        "name": "Counted item",
                        "tracking_mode": "quantity",
                        "condition_default": "new"
                    }),
                    Some(owner),
                    true,
                ),
            )
            .await,
        )
        .await["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    async fn purchase(
        router: axum::Router,
        key: &str,
        period: &str,
        supplier: &str,
        variant: &str,
        owner: &SessionCookies,
    ) {
        let response = send(
            router,
            json_request(
                Method::POST,
                "/api/purchases",
                serde_json::json!({
                    "idempotency_key": key,
                    "period_id": period,
                    "party_id": supplier,
                    "source": "supplier",
                    "devices": [],
                    "accessories": [{
                        "variant_id": variant,
                        "quantity": "5",
                        "unit_cost": "10.00"
                    }],
                    "settlements": [{"method": "on_account", "amount": "50.00"}]
                }),
                Some(owner),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED);
    }

    // An item with stock cannot be made inactive through the API any more
    // (BE-4), so this asserts the refusal and then flips the flag directly to
    // stand in for items deactivated before that rule.
    async fn deactivate(
        router: axum::Router,
        pool: &sqlx::PgPool,
        variant: &str,
        sku: &str,
        owner: &SessionCookies,
    ) {
        let response = send(
            router,
            json_request(
                Method::PATCH,
                &format!("/api/variants/{variant}"),
                serde_json::json!({
                    "sku": sku,
                    "name": "Counted item",
                    "tracking_mode": "quantity",
                    "condition_default": "new",
                    "is_active": false
                }),
                Some(owner),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = json_body(response).await;
        assert_eq!(body["error"]["details"]["fields"]["is_active"], "has_stock");
        sqlx::query("UPDATE variants SET is_active = FALSE WHERE id = $1")
            .bind(variant)
            .execute(pool)
            .await
            .expect("legacy inactive item with stock");
    }

    let period = json_body(
        post(
            router.clone(),
            "/api/periods",
            serde_json::json!({
                "name": "2026-09-inactive",
                "starts_on": "1900-01-01",
                "ends_on": "2200-12-31"
            }),
            &owner,
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().unwrap().to_string();

    // Deactivation before creation: stock-bearing inactive variant snapshots.
    let before_id = make_variant(router.clone(), product_id, "INACTIVE-BEFORE", &owner).await;
    purchase(
        router.clone(),
        "inactive-po-1",
        &period_id,
        &supplier_id,
        &before_id,
        &owner,
    )
    .await;
    deactivate(router.clone(), &pool, &before_id, "INACTIVE-BEFORE", &owner).await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "Inactive before", "idempotency_key": "inactive-a"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    assert!(!draft["stale"].as_bool().unwrap());
    let line = draft["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|line| line["variant_id"].as_str().unwrap() == before_id)
        .unwrap()
        .clone();
    assert_eq!(line["expected_quantity"].as_str().unwrap(), "5.0000");
    let version = draft["version"].as_i64().unwrap();
    let counted = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [{"variant_id": before_id, "counted_quantity": "4.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(counted.status(), StatusCode::OK);
    assert_eq!(
        json_body(counted).await["lines"].as_array().unwrap()[0]["variance_quantity"]
            .as_str()
            .unwrap(),
        "-1.0000"
    );

    // Deactivation after counting: rebase keeps the variant and stays fresh.
    let after_id = make_variant(router.clone(), product_id, "INACTIVE-AFTER", &owner).await;
    purchase(
        router.clone(),
        "inactive-po-2",
        &period_id,
        &supplier_id,
        &after_id,
        &owner,
    )
    .await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "Inactive after", "idempotency_key": "inactive-b"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap();
    let counted = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [{"variant_id": after_id, "counted_quantity": "5.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(counted.status(), StatusCode::OK);
    let version = json_body(counted).await["version"].as_i64().unwrap();
    deactivate(router.clone(), &pool, &after_id, "INACTIVE-AFTER", &owner).await;
    let rebased = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/stocktakes/{draft_id}/rebase"),
            serde_json::json!({"expected_version": version}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(rebased.status(), StatusCode::OK);
    let rebased_view = json_body(rebased).await;
    assert!(!rebased_view["stale"].as_bool().unwrap());
    assert!(
        rebased_view["lines"]
            .as_array()
            .unwrap()
            .iter()
            .any(|line| line["variant_id"].as_str().unwrap() == after_id
                && line["expected_quantity"].as_str().unwrap() == "5.0000")
    );
    let version = rebased_view["version"].as_i64().unwrap();
    let recounted = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "recount_confirmed": true,
                "lines": [{"variant_id": after_id, "counted_quantity": "5.0000"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(recounted.status(), StatusCode::OK);
    assert!(
        !json_body(recounted).await["recount_required"]
            .as_bool()
            .unwrap()
    );
}

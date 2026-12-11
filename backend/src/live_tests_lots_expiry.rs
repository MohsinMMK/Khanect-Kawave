use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, assert_owned_container_removed, cookies_from,
    get_authed, json_body, json_request, send, wait_until_ready,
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

async fn post(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    user: &SessionCookies,
) -> axum::response::Response {
    send(
        router,
        json_request(Method::POST, path, body, Some(user), true),
    )
    .await
}

async fn put(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    user: &SessionCookies,
) -> axum::response::Response {
    send(
        router,
        json_request(Method::PUT, path, body, Some(user), true),
    )
    .await
}

// Caller owns the container for the whole scenario, including setup failure/unwind.
async fn setup(
    postgres: &OwnedTestPostgres,
) -> (
    axum::Router,
    sqlx::PgPool,
    SessionCookies,
    String,
    String,
    String,
    String,
) {
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "lot_owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "lot_owner", "correct-horse-battery").await;
    let supplier = json_body(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({"display_name": "Lot supplier", "is_supplier": true, "is_customer": false}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let customer = json_body(
        post(
            router.clone(),
            "/api/parties",
            serde_json::json!({"display_name": "Lot customer", "is_supplier": false, "is_customer": true}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let product = json_body(
        post(
            router.clone(),
            "/api/products",
            serde_json::json!({"name": "Lot goods", "brand": "Acme"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let variant = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product}/variants"),
                serde_json::json!({
                    "sku": "LOT-ITEM",
                    "name": "Lot item",
                    "tracking_mode": "quantity",
                    "condition_default": "new"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let period = json_body(
        post(
            router.clone(),
            "/api/periods",
            serde_json::json!({
                "name": "2026-09-lots",
                "starts_on": "2026-09-01",
                "ends_on": "2026-12-31"
            }),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    (router, pool, owner, supplier, customer, variant, period)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_fixture_cleans_up_on_success_and_setup_failure() {
    let _guard = LIVE_DB.lock().await;
    let success_container_name = {
        let postgres = OwnedTestPostgres::spawn_dedicated();
        let (_router, pool, ..) = setup(&postgres).await;
        let value: i32 = sqlx::query_scalar("SELECT 1")
            .fetch_one(&pool)
            .await
            .expect("fixture remains alive after setup returns");
        assert_eq!(value, 1);
        postgres.name.clone()
    };
    assert_owned_container_removed(&success_container_name);

    let postgres = OwnedTestPostgres::spawn_dedicated();
    let failure_container_name = postgres.name.clone();
    let failure = tokio::spawn(async move {
        // The second bootstrap intentionally fails during setup, after DB/router
        // initialization. Unwinding must still drop the caller-owned guard.
        let _fixture = setup(&postgres).await;
        let _duplicate_fixture = setup(&postgres).await;
    })
    .await
    .expect_err("second owner bootstrap must fail");
    let panic = failure.into_panic();
    let message = panic
        .downcast_ref::<String>()
        .map(String::as_str)
        .or_else(|| panic.downcast_ref::<&str>().copied())
        .expect("setup panic message");
    assert!(
        message.starts_with("bootstrap:"),
        "unexpected panic: {message}"
    );
    assert_owned_container_removed(&failure_container_name);
}

async fn enable_lots(router: axum::Router, owner: &SessionCookies, variant: &str, expiry: bool) {
    let response = put(
        router,
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({
            "lot_tracking": true,
            "expiry_tracking": expiry,
            "alert_window_days": 30
        }),
        owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}

async fn purchase_lot(
    router: axum::Router,
    key: &str,
    period: &str,
    supplier: &str,
    variant: &str,
    qty: &str,
    lot: &str,
    expiry: Option<&str>,
    owner: &SessionCookies,
) -> axum::response::Response {
    let mut line = serde_json::json!({
        "variant_id": variant,
        "quantity": qty,
        "unit_cost": "10.00",
        "supplier_lot_code": lot
    });
    if let Some(expiry) = expiry {
        line["expiry_date"] = serde_json::json!(expiry);
    }
    let qty_dec: Decimal = qty.parse().expect("qty");
    let total = qty_dec * Decimal::new(1000, 2);
    post(
        router,
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": key,
            "period_id": period,
            "party_id": supplier,
            "source": "supplier",
            "devices": [],
        "accessories": [line],
            "settlements": [{"method": "cash", "amount": format!("{total:.2}")}]
        }),
        owner,
    )
    .await
}

async fn preview_token(
    router: axum::Router,
    customer: &str,
    variant: &str,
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
                "lines": [{"item_kind": "variant", "item_id": variant, "gross": gross}]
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

async fn sell(
    router: axum::Router,
    key: &str,
    period: &str,
    customer: &str,
    variant: &str,
    qty: &str,
    owner: &SessionCookies,
) -> axum::response::Response {
    let qty_dec: Decimal = qty.parse().expect("qty");
    let gross = qty_dec * Decimal::new(1500, 2);
    let token = preview_token(
        router.clone(),
        customer,
        variant,
        &format!("{gross:.2}"),
        owner,
    )
    .await;
    post(
        router,
        "/api/sales",
        serde_json::json!({
            "idempotency_key": key,
            "period_id": period,
            "party_id": customer,
            "promotion_preview_token": token,
            "lines": [{"kind": "accessory", "variant_id": variant,
                       "quantity": qty, "unit_price": "15.00"}],
            "settlements": [{"method": "cash", "amount": format!("{gross:.2}")}]
        }),
        owner,
    )
    .await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_intake_requires_real_facts_and_fefo_sells_earliest_expiry() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;

    // Missing lot code is rejected, never fabricated.
    let missing = purchase_lot(
        router.clone(),
        "lot-missing",
        &period,
        &supplier,
        &variant,
        "2",
        "",
        Some("2027-06-01"),
        &owner,
    )
    .await;
    assert_eq!(missing.status(), StatusCode::BAD_REQUEST);

    // Missing expiry is rejected for expiry-tracked variants.
    let no_expiry = purchase_lot(
        router.clone(),
        "lot-no-expiry",
        &period,
        &supplier,
        &variant,
        "2",
        "LOT-A",
        None,
        &owner,
    )
    .await;
    assert_eq!(no_expiry.status(), StatusCode::BAD_REQUEST);

    // Two lots: earlier expiry first.
    assert_eq!(
        purchase_lot(
            router.clone(),
            "lot-a",
            &period,
            &supplier,
            &variant,
            "2",
            "LOT-A",
            Some("2027-01-10"),
            &owner,
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        purchase_lot(
            router.clone(),
            "lot-b",
            &period,
            &supplier,
            &variant,
            "2",
            "LOT-B",
            Some("2027-06-10"),
            &owner,
        )
        .await
        .status(),
        StatusCode::CREATED
    );

    // Sell 2 units: FEFO must drain LOT-A first.
    assert_eq!(
        sell(
            router.clone(),
            "lot-sale-1",
            &period,
            &customer,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let rows: Vec<(Option<String>, Decimal)> = sqlx::query_as(
        "SELECT l.supplier_lot_code, SUM(e.quantity)
         FROM inventory_lot_events e JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 GROUP BY l.supplier_lot_code ORDER BY 1",
    )
    .bind(&variant)
    .fetch_all(&pool)
    .await
    .expect("lot balances");
    let balance = |code: &str| {
        rows.iter()
            .find(|(lot, _)| lot.as_deref() == Some(code))
            .map(|(_, qty)| *qty)
            .unwrap_or(Decimal::ZERO)
    };
    assert_eq!(balance("LOT-A"), Decimal::ZERO);
    assert_eq!(balance("LOT-B"), Decimal::from(2));

    // Financial pool still uses location average: 4 bought at 10, 2 sold.
    let pool: (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("pool");
    assert_eq!(pool.0, Decimal::from(2));
    assert_eq!(pool.1, Decimal::new(2000, 2));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn legacy_stock_is_quarantined_and_attribution_is_audited() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    // Legacy purchase before tracking is enabled.
    assert_eq!(
        purchase_lot(
            router.clone(),
            "legacy-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "LEGACY-IGNORED",
            None,
            &owner,
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, true).await;

    // Legacy stock cannot be sold once expiry tracking is on: quarantined.
    let blocked = sell(
        router.clone(),
        "legacy-sale",
        &period,
        &customer,
        &variant,
        "1",
        &owner,
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::CONFLICT);

    // Audited attribution moves legacy identity to a real lot, quantity kept.
    let attr = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        serde_json::json!({
            "idempotency_key": "attr-key-1",
            "location_id": "loc_current_shop",
            "supplier_id": supplier,
            "supplier_lot_code": "REAL-1",
            "expiry_date": "2027-03-01",
            "quantity": "2",
            "reason": "counted supplier cartons against invoice 7"
        }),
        &owner,
    )
    .await;
    assert_eq!(attr.status(), StatusCode::CREATED);
    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM inventory_lot_attributions WHERE variant_id = $1")
            .bind(&variant)
            .fetch_one(&pool)
            .await
            .expect("audit");
    assert_eq!(count, 1);

    // Now the sale succeeds from the attributed lot.
    assert_eq!(
        sell(
            router.clone(),
            "legacy-sale-2",
            &period,
            &customer,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn expired_lots_cannot_be_sold_and_alerts_list_them() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    // Match the production expiry calendar instead of a dated fixture.
    let (soon, fresh): (String, String) = sqlx::query_as(
        "SELECT ((clock_timestamp() AT TIME ZONE business_time_zone())::date + 1)::text,
                ((clock_timestamp() AT TIME ZONE business_time_zone())::date + 365)::text",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    // Far-future lot sells fine; near lot created via attribution with past
    // expiry is impossible (intake rejects past dates), so expire by update.
    assert_eq!(
        purchase_lot(
            router.clone(),
            "exp-future",
            &period,
            &supplier,
            &variant,
            "2",
            "FRESH",
            Some(&fresh),
            &owner,
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        purchase_lot(
            router.clone(),
            "exp-soon",
            &period,
            &supplier,
            &variant,
            "1",
            "SOON",
            Some(&soon),
            &owner,
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let alerts =
        json_body(get_authed(router.clone(), "/api/inventory/lot-alerts", &owner).await).await;
    assert!(
        alerts
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["supplier_lot_code"] == "SOON")
    );

    // The Batches & expiry register lists every batch with its status.
    let register = json_body(get_authed(router.clone(), "/api/inventory/lots", &owner).await).await;
    assert_eq!(register["total"], 2);
    assert_eq!(register["has_more"], false);
    let rows = register["rows"].as_array().unwrap();
    // Soonest expiry first.
    assert_eq!(rows[0]["supplier_lot_code"], "SOON");
    assert_eq!(rows[0]["status"], "expiring");
    let units = |value: &serde_json::Value| value.as_str().unwrap().parse::<Decimal>().unwrap();
    assert_eq!(units(&rows[0]["quantity"]), Decimal::ONE);
    assert_eq!(rows[0]["supplier_name"], "Lot supplier");
    assert_eq!(rows[0]["sku"], "LOT-ITEM");
    assert_eq!(rows[1]["supplier_lot_code"], "FRESH");
    assert_eq!(rows[1]["status"], "open");
    let place = &rows[1]["locations"][0];
    assert_eq!(units(&place["quantity"]), Decimal::TWO);
    assert_eq!(place["in_transit"], false);
    let location = place["location_id"].as_str().unwrap().to_owned();
    let expiring = json_body(
        get_authed(
            router.clone(),
            "/api/inventory/lots?status=expiring",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(expiring["total"], 1);
    assert_eq!(expiring["rows"][0]["supplier_lot_code"], "SOON");
    let searched = json_body(
        get_authed(
            router.clone(),
            &format!("/api/inventory/lots?search=fresh&location_id={location}&sort=quantity_desc"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(searched["total"], 1);
    assert_eq!(searched["rows"][0]["supplier_lot_code"], "FRESH");
    let paged = json_body(
        get_authed(
            router.clone(),
            "/api/inventory/lots?limit=1&sort=batch_asc",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(paged["has_more"], true);
    assert_eq!(paged["total"], 2);
    assert_eq!(paged["rows"][0]["supplier_lot_code"], "FRESH");
    assert!(
        !get_authed(router.clone(), "/api/inventory/lots?sort=date_desc", &owner)
            .await
            .status()
            .is_success()
    );
    assert!(
        !get_authed(router.clone(), "/api/inventory/lots?status=soon", &owner)
            .await
            .status()
            .is_success()
    );

    // Sale of 2 drains SOON then FRESH (both unexpired on Qatar calendar).
    assert_eq!(
        sell(
            router.clone(),
            "exp-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // SOON has nothing left; it stays in the register as empty.
    let empty =
        json_body(get_authed(router.clone(), "/api/inventory/lots?status=empty", &owner).await)
            .await;
    assert_eq!(empty["total"], 1);
    assert_eq!(empty["rows"][0]["supplier_lot_code"], "SOON");
    assert_eq!(empty["rows"][0]["locations"], serde_json::json!([]));
}

async fn purchase_plain(
    router: axum::Router,
    key: &str,
    period: &str,
    supplier: &str,
    variant: &str,
    qty: &str,
    owner: &SessionCookies,
) -> axum::response::Response {
    let qty_dec: Decimal = qty.parse().expect("qty");
    let total = qty_dec * Decimal::new(1000, 2);
    post(
        router,
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": key,
            "period_id": period,
            "party_id": supplier,
            "source": "supplier",
            "devices": [],
            "accessories": [{
                "variant_id": variant,
                "quantity": qty,
                "unit_cost": "10.00"
            }],
            "settlements": [{"method": "cash", "amount": format!("{total:.2}")}]
        }),
        owner,
    )
    .await
}

async fn lot_qty_at(pool: &sqlx::PgPool, variant: &str, location: &str, lot_code: &str) -> Decimal {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(e.quantity),0)
         FROM inventory_lot_events e JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = $2 AND l.supplier_lot_code = $3",
    )
    .bind(variant)
    .bind(location)
    .bind(lot_code)
    .fetch_one(pool)
    .await
    .expect("lot qty")
}

async fn make_branch(router: axum::Router, owner: &SessionCookies) -> String {
    json_body(
        post(
            router,
            "/api/inventory/locations",
            serde_json::json!({"code": "LOT-BR", "name": "Lot branch"}),
            owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string()
}

async fn lot_page(router: axum::Router, owner: &SessionCookies, query: &str) -> serde_json::Value {
    json_body(get_authed(router, &format!("/api/inventory/lots{query}"), owner).await).await
}

async fn transfer_create(
    router: axum::Router,
    key: &str,
    source: &str,
    dest: &str,
    variant: &str,
    qty: &str,
    owner: &SessionCookies,
) -> String {
    let draft = json_body(
        post(
            router,
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": source,
                "dest_location_id": dest,
                "idempotency_key": key,
                "lines": [{"variant_id": variant, "quantity": qty}]
            }),
            owner,
        )
        .await,
    )
    .await;
    draft["id"].as_str().unwrap().to_string()
}

async fn transfer_dispatch(router: axum::Router, id: &str, key: &str, owner: &SessionCookies) {
    let response = post(
        router,
        &format!("/api/inventory/transfers/{id}/dispatch"),
        serde_json::json!({"idempotency_key": key}),
        owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}

async fn transfer_receive(
    router: axum::Router,
    id: &str,
    key: &str,
    variant: &str,
    qty: &str,
    owner: &SessionCookies,
) {
    let response = post(
        router,
        &format!("/api/inventory/transfers/{id}/receive"),
        serde_json::json!({
            "idempotency_key": key,
            "lines": [{"variant_id": variant, "quantity": qty}]
        }),
        owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}

async fn transfer_return(
    router: axum::Router,
    id: &str,
    key: &str,
    variant: &str,
    qty: &str,
    owner: &SessionCookies,
) {
    let response = post(
        router,
        &format!("/api/inventory/transfers/{id}/return"),
        serde_json::json!({
            "idempotency_key": key,
            "lines": [{"variant_id": variant, "quantity": qty}]
        }),
        owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn concurrent_attributions_cannot_double_claim_legacy() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "conc-buy",
            &period,
            &supplier,
            &variant,
            "4",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(2));
    let run = |code: &'static str, key: &'static str| {
        let key = key.to_string();
        let router = router.clone();
        let owner = SessionCookies {
            cookie_header: owner.cookie_header.clone(),
            csrf: owner.csrf.clone(),
        };
        let variant = variant.clone();
        let supplier = supplier.clone();
        let barrier = barrier.clone();
        tokio::spawn(async move {
            barrier.wait().await;
            post(
                router,
                &format!("/api/variants/{variant}/lot-attribution"),
                serde_json::json!({
                    "idempotency_key": key,
                    "location_id": "loc_current_shop",
                    "supplier_id": supplier,
                    "supplier_lot_code": code,
                    "quantity": "4",
                    "reason": "concurrent attribution race probe"
                }),
                &owner,
            )
            .await
            .status()
        })
    };
    let (first, second) = tokio::join!(run("RACE-A", "race-a"), run("RACE-B", "race-b"));
    let (first, second) = (first.expect("task"), second.expect("task"));
    assert!(
        (first == StatusCode::CREATED && second == StatusCode::CONFLICT)
            || (first == StatusCode::CONFLICT && second == StatusCode::CREATED),
        "exactly one attribution wins, got {first} and {second}"
    );
    let identified: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND lot_id IS NOT NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("identified");
    assert_eq!(identified, Decimal::from(4));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_tracking_cannot_be_disabled_while_lots_live() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, _pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "dis-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "DIS-A",
            Some("2027-05-01"),
            &owner,
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let denied = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(denied.status(), StatusCode::CONFLICT);
    // Selling everything out still leaves zero balances, so disable works.
    assert_eq!(
        sell(
            router.clone(),
            "dis-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let allowed = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(allowed.status(), StatusCode::OK);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn transfer_receipt_consumes_only_its_own_dispatched_lots() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("tident-a", "EARLY", "2027-01-10"),
        ("tident-b", "LATE", "2027-06-10"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "2",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    // Transfer A dispatches first (takes EARLY via FEFO), then B takes LATE.
    let transfer_a = transfer_create(
        router.clone(),
        "tident-tr-a",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer_a, "tident-d-a", &owner).await;
    let transfer_b = transfer_create(
        router.clone(),
        "tident-tr-b",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer_b, "tident-d-b", &owner).await;
    // Receiving B must move only B's LATE lot, not A's earlier-expiring lot.
    transfer_receive(
        router.clone(),
        &transfer_b,
        "tident-r-b",
        &variant,
        "2",
        &owner,
    )
    .await;
    assert_eq!(
        lot_qty_at(&pool, &variant, &branch, "LATE").await,
        Decimal::from(2)
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, &branch, "EARLY").await,
        Decimal::ZERO
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_transit", "EARLY").await,
        Decimal::from(2)
    );
    transfer_receive(
        router.clone(),
        &transfer_a,
        "tident-r-a",
        &variant,
        "2",
        &owner,
    )
    .await;
    assert_eq!(
        lot_qty_at(&pool, &variant, &branch, "EARLY").await,
        Decimal::from(2)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_register_location_filter_lists_only_batches_held_there() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, _pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("lreg-a", "MOVED", "2027-01-10"),
        ("lreg-b", "STAYS", "2027-06-10"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "2",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop";
    // FEFO dispatches MOVED (earliest expiry) to the branch.
    let transfer = transfer_create(
        router.clone(),
        "lreg-tr",
        main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "lreg-d", &owner).await;
    let codes = |page: &serde_json::Value| -> Vec<String> {
        page["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["supplier_lot_code"].as_str().unwrap().to_owned())
            .collect()
    };

    // In transit: MOVED has left the shop, so the shop lists only STAYS.
    let at_shop = lot_page(router.clone(), &owner, &format!("?location_id={main}")).await;
    assert_eq!(codes(&at_shop), vec!["STAYS"]);
    assert_eq!(at_shop["total"], 1);
    let on_its_way = lot_page(router.clone(), &owner, "?location_id=loc_transit").await;
    assert_eq!(codes(&on_its_way), vec!["MOVED"]);
    let transit_place = &on_its_way["rows"][0]["locations"][0];
    assert_eq!(transit_place["in_transit"], true);
    // Every batch's quantity matches the sum of its locations.
    let all = lot_page(router.clone(), &owner, "").await;
    for row in all["rows"].as_array().unwrap() {
        let units = |value: &serde_json::Value| value.as_str().unwrap().parse::<Decimal>().unwrap();
        let held: Decimal = row["locations"]
            .as_array()
            .unwrap()
            .iter()
            .map(|place| units(&place["quantity"]))
            .sum();
        assert_eq!(units(&row["quantity"]), held);
    }

    // Received: MOVED is at the branch; the shop still names it only as empty.
    transfer_receive(router.clone(), &transfer, "lreg-r", &variant, "2", &owner).await;
    assert_eq!(
        codes(&lot_page(router.clone(), &owner, &format!("?location_id={branch}")).await),
        vec!["MOVED"]
    );
    assert_eq!(
        codes(&lot_page(router.clone(), &owner, &format!("?location_id={main}")).await),
        vec!["STAYS"]
    );
    assert_eq!(
        codes(
            &lot_page(
                router.clone(),
                &owner,
                &format!("?location_id={main}&status=empty")
            )
            .await
        ),
        vec!["MOVED"]
    );
    assert!(
        lot_page(router.clone(), &owner, "?location_id=loc_transit").await["rows"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    // `in_stock=true` leaves out batches with nothing left anywhere.
    assert_eq!(
        lot_page(router.clone(), &owner, "?in_stock=true").await["total"],
        2
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lots_expiring_in_transit_still_reach_destination_and_return() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "texp-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "FRESH",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "texp-tr",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "texp-d", &owner).await;
    // Expire the lot while in transit.
    sqlx::query(
        "UPDATE inventory_lots SET expiry_date = (now() AT TIME ZONE business_time_zone())::date - 1
         WHERE variant_id = $1 AND supplier_lot_code = 'FRESH'",
    )
    .bind(&variant)
    .execute(&pool)
    .await
    .expect("expire lot");
    // Receipt preserves identity even though the lot is now expired.
    transfer_receive(router.clone(), &transfer, "texp-r", &variant, "2", &owner).await;
    assert_eq!(
        lot_qty_at(&pool, &variant, &branch, "FRESH").await,
        Decimal::from(2)
    );
    let expired: bool = sqlx::query_scalar(
        "SELECT expiry_date < (now() AT TIME ZONE business_time_zone())::date
         FROM inventory_lots WHERE variant_id = $1 AND supplier_lot_code = 'FRESH'",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("expired flag");
    assert!(expired);
    // A second transfer back also preserves the expired identity.
    let back = transfer_create(
        router.clone(),
        "texp-back",
        &branch,
        &main,
        &variant,
        "2",
        &owner,
    )
    .await;
    // Dispatch of expired stock is blocked (sellable-only), so return legs
    // are covered by the first transfer's return path instead: create a fresh
    // transfer, expire after dispatch is already covered above. Here assert
    // the expired dispatch is rejected rather than silently moving stock.
    let denied = post(
        router.clone(),
        &format!("/api/inventory/transfers/{back}/dispatch"),
        serde_json::json!({"idempotency_key": "texp-d-back"}),
        &owner,
    )
    .await;
    assert_eq!(denied.status(), StatusCode::CONFLICT);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn expired_in_transit_lot_can_return_to_source() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "tret-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "RET",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "tret-tr",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "tret-d", &owner).await;
    sqlx::query(
        "UPDATE inventory_lots SET expiry_date = (now() AT TIME ZONE business_time_zone())::date - 1
         WHERE variant_id = $1 AND supplier_lot_code = 'RET'",
    )
    .bind(&variant)
    .execute(&pool)
    .await
    .expect("expire lot");
    transfer_return(router.clone(), &transfer, "tret-ret", &variant, "2", &owner).await;
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "RET").await,
        Decimal::from(2)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reversal_compensates_lot_identity() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    let purchase = json_body(
        purchase_lot(
            router.clone(),
            "rev-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "REV",
            Some("2027-04-01"),
            &owner,
        )
        .await,
    )
    .await;
    let purchase_id = purchase["id"].as_str().unwrap().to_string();
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "REV").await,
        Decimal::from(2)
    );
    // Reversing the intake removes its identified lots, not just finances.
    let reversed = post(
        router.clone(),
        &format!("/api/documents/{purchase_id}/reverse"),
        serde_json::json!({"idempotency_key": "rev-1", "period_id": period}),
        &owner,
    )
    .await;
    assert_eq!(reversed.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "REV").await,
        Decimal::ZERO
    );
    // Sale reversal restores lot identity alongside financial stock.
    let purchase2 = json_body(
        purchase_lot(
            router.clone(),
            "rev-buy-2",
            &period,
            &supplier,
            &variant,
            "2",
            "REV2",
            Some("2027-04-01"),
            &owner,
        )
        .await,
    )
    .await;
    assert!(purchase2["id"].as_str().is_some());
    let sale = json_body(
        sell(
            router.clone(),
            "rev-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "REV2").await,
        Decimal::ZERO
    );
    let sale_reversed = post(
        router.clone(),
        &format!("/api/documents/{sale_id}/reverse"),
        serde_json::json!({"idempotency_key": "rev-2", "period_id": period}),
        &owner,
    )
    .await;
    assert_eq!(sale_reversed.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "REV2").await,
        Decimal::from(2)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn single_lot_partial_return_inherits_identity_without_quarantine() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "sret-buy",
            &period,
            &supplier,
            &variant,
            "4",
            "ONLY",
            Some("2027-08-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "sret-sale",
            &period,
            &customer,
            &variant,
            "4",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let returned = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sret-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    // The single known lot covers the partial return: identity restored,
    // nothing quarantined.
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "ONLY").await,
        Decimal::from(1)
    );
    let return_id = json_body(returned).await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let quarantined: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE document_id = $1 AND lot_id IS NULL",
    )
    .bind(&return_id)
    .fetch_one(&pool)
    .await
    .expect("quarantine rows");
    assert_eq!(quarantined, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn return_to_lot_without_expiry_is_not_quarantined() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, false).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "nexp-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "NOEXP",
            None,
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "nexp-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let returned = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "nexp-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "2"}],
            "settlements": [{"method": "cash", "amount": "30.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "NOEXP").await,
        Decimal::from(2)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn balances_show_legacy_residual_and_attribution_shrinks_it() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "bal-buy",
            &period,
            &supplier,
            &variant,
            "4",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    let balances = json_body(
        get_authed(
            router.clone(),
            &format!("/api/variants/{variant}/lot-balances"),
            &owner,
        )
        .await,
    )
    .await;
    let rows = balances.as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0]["lot_id"].is_null());
    assert_eq!(rows[0]["quantity"], "4.0000");
    assert_eq!(rows[0]["quarantined"], false);
    assert_eq!(rows[0]["sellable"], true);
    let attr = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        serde_json::json!({
            "idempotency_key": "attr-key-3",
            "location_id": "loc_current_shop",
            "supplier_id": supplier,
            "supplier_lot_code": "REAL-9",
            "quantity": "1",
            "reason": "identified one carton"
        }),
        &owner,
    )
    .await;
    assert_eq!(attr.status(), StatusCode::CREATED);
    let balances = json_body(
        get_authed(
            router.clone(),
            &format!("/api/variants/{variant}/lot-balances"),
            &owner,
        )
        .await,
    )
    .await;
    let rows = balances.as_array().unwrap();
    let legacy = rows
        .iter()
        .find(|row| row["lot_id"].is_null())
        .expect("legacy row");
    assert_eq!(legacy["quantity"], "3.0000");
    let identified = rows
        .iter()
        .find(|row| row["supplier_lot_code"] == "REAL-9")
        .expect("lot row");
    assert_eq!(identified["quantity"], "1.0000");
    // No double counting: financial stock still 4.
    let stock: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    assert_eq!(stock, Decimal::from(4));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn multi_lot_partial_return_is_quarantined_full_return_restores() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("mret-a", "LOT-A", "2027-02-01"),
        ("mret-b", "LOT-B", "2027-07-01"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "2",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let sale = json_body(
        sell(
            router.clone(),
            "mret-sale",
            &period,
            &customer,
            &variant,
            "4",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    // One unit back from a two-lot issue is physically ambiguous: quarantine.
    let partial = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "mret-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(partial.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-A").await,
        Decimal::ZERO
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-B").await,
        Decimal::ZERO
    );
    let partial_id = json_body(partial).await["id"].as_str().unwrap().to_string();
    let quarantined: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE document_id = $1 AND lot_id IS NULL",
    )
    .bind(&partial_id)
    .fetch_one(&pool)
    .await
    .expect("quarantine rows");
    assert_eq!(quarantined, Decimal::from(1));
    // The remaining three are still ambiguous (one quarantined unit of
    // unknown identity): they join quarantine, lots stay empty.
    let rest = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "mret-2",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "3"}],
            "settlements": [{"method": "cash", "amount": "45.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(rest.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-A").await,
        Decimal::ZERO
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-B").await,
        Decimal::ZERO
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn multi_lot_full_return_restores_each_lot() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("fret-a", "LOT-A", "2027-02-01"),
        ("fret-b", "LOT-B", "2027-07-01"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "2",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let sale = json_body(
        sell(
            router.clone(),
            "fret-sale",
            &period,
            &customer,
            &variant,
            "4",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    // Returning everything outstanding at once is unambiguous.
    let full = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "fret-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "4"}],
            "settlements": [{"method": "cash", "amount": "60.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(full.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-A").await,
        Decimal::from(2)
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-B").await,
        Decimal::from(2)
    );
    let full_id = json_body(full).await["id"].as_str().unwrap().to_string();
    let quarantined: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE document_id = $1 AND lot_id IS NULL",
    )
    .bind(&full_id)
    .fetch_one(&pool)
    .await
    .expect("quarantine rows");
    assert_eq!(quarantined, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reversal_after_legacy_attribution_is_rejected() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    let purchase = json_body(
        purchase_plain(
            router.clone(),
            "arev-buy",
            &period,
            &supplier,
            &variant,
            "4",
            &owner,
        )
        .await,
    )
    .await;
    let purchase_id = purchase["id"].as_str().unwrap().to_string();
    enable_lots(router.clone(), &owner, &variant, false).await;
    let attr = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        serde_json::json!({
            "idempotency_key": "attr-key-4",
            "location_id": "loc_current_shop",
            "supplier_id": supplier,
            "supplier_lot_code": "ATTR",
            "quantity": "4",
            "reason": "identified cartons before reversal probe"
        }),
        &owner,
    )
    .await;
    assert_eq!(attr.status(), StatusCode::CREATED);
    // Financial reversal would zero physical stock while the attributed lot
    // stays positive: reject instead of stranding phantom lots.
    let reversed = post(
        router.clone(),
        &format!("/api/documents/{purchase_id}/reverse"),
        serde_json::json!({"idempotency_key": "arev-1", "period_id": period}),
        &owner,
    )
    .await;
    assert_eq!(reversed.status(), StatusCode::CONFLICT);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "ATTR").await,
        Decimal::from(4)
    );
    let stock: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    assert_eq!(stock, Decimal::from(4));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn transit_attribution_rejected_and_legacy_transit_conserved() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    // Dispatch while untracked, then enable tracking: transit holds legacy.
    assert_eq!(
        purchase_plain(
            router.clone(),
            "tattr-buy",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "tattr-tr",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "tattr-d", &owner).await;
    enable_lots(router.clone(), &owner, &variant, false).await;
    // Attribution in transit is rejected: it cannot preserve transfer
    // provenance and would strand lots while financial stock moves on.
    let denied = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        serde_json::json!({
            "idempotency_key": "attr-key-5",
            "location_id": "loc_transit",
            "supplier_id": supplier,
            "supplier_lot_code": "STRAND",
            "quantity": "2",
            "reason": "must be rejected"
        }),
        &owner,
    )
    .await;
    assert_eq!(denied.status(), StatusCode::BAD_REQUEST);
    // Legacy transit still receives cleanly with no phantom scoped lots.
    transfer_receive(router.clone(), &transfer, "tattr-r", &variant, "2", &owner).await;
    let transit_identified: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = 'loc_transit' AND lot_id IS NOT NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("transit lots");
    assert_eq!(transit_identified, Decimal::ZERO);
    let balances = json_body(
        get_authed(
            router.clone(),
            &format!("/api/variants/{variant}/lot-balances"),
            &owner,
        )
        .await,
    )
    .await;
    let legacy: Decimal = balances
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["lot_id"].is_null())
        .map(|row| row["quantity"].as_str().unwrap().parse().unwrap())
        .unwrap_or(Decimal::ZERO);
    assert_eq!(legacy, Decimal::new(20000, 4));
    // Loss of an identified transit remainder leaves nothing stranded.
    assert_eq!(
        purchase_lot(
            router.clone(),
            "tattr-buy2",
            &period,
            &supplier,
            &variant,
            "2",
            "DOOMED",
            None,
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let transfer2 = transfer_create(
        router.clone(),
        "tattr-tr2",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer2, "tattr-d2", &owner).await;
    let loss = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer2}/loss"),
        serde_json::json!({
            "idempotency_key": "tattr-loss",
            "period_id": period,
            "reason_code": "loss",
            "lines": [{"variant_id": variant, "quantity": "2"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(loss.status(), StatusCode::OK);
    let transit_after: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = 'loc_transit'",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("transit after loss");
    assert_eq!(transit_after, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn attribution_retry_replays_without_doubling() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "idem-buy",
            &period,
            &supplier,
            &variant,
            "10",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    let body = serde_json::json!({
        "idempotency_key": "idem-retry-1",
        "location_id": "loc_current_shop",
        "supplier_id": supplier,
        "supplier_lot_code": "RETRY",
        "quantity": "3",
        "reason": "retry probe"
    });
    let first = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        body.clone(),
        &owner,
    )
    .await;
    assert_eq!(first.status(), StatusCode::CREATED);
    let first_body = json_body(first).await;
    // Sequential retry with the identical payload replays the same lot.
    let second = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        body.clone(),
        &owner,
    )
    .await;
    assert_eq!(second.status(), StatusCode::OK);
    assert_eq!(json_body(second).await["lot_id"], first_body["lot_id"]);
    let identified: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND lot_id IS NOT NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("identified");
    assert_eq!(identified, Decimal::from(3));
    // Same key with a different payload is a conflict, never a second claim.
    let mismatch = post(
        router.clone(),
        &format!("/api/variants/{variant}/lot-attribution"),
        serde_json::json!({
            "idempotency_key": "idem-retry-1",
            "location_id": "loc_current_shop",
            "supplier_id": supplier,
            "supplier_lot_code": "OTHER",
            "quantity": "3",
            "reason": "retry probe"
        }),
        &owner,
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn concurrent_identical_retries_attribute_once() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "idemc-buy",
            &period,
            &supplier,
            &variant,
            "10",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(3));
    let run = || {
        let router = router.clone();
        let owner = SessionCookies {
            cookie_header: owner.cookie_header.clone(),
            csrf: owner.csrf.clone(),
        };
        let variant = variant.clone();
        let supplier = supplier.clone();
        let barrier = barrier.clone();
        tokio::spawn(async move {
            barrier.wait().await;
            post(
                router,
                &format!("/api/variants/{variant}/lot-attribution"),
                serde_json::json!({
                    "idempotency_key": "idem-conc-1",
                    "location_id": "loc_current_shop",
                    "supplier_id": supplier,
                    "supplier_lot_code": "CONC",
                    "quantity": "3",
                    "reason": "concurrent retry probe"
                }),
                &owner,
            )
            .await
            .status()
        })
    };
    let (a, b, c) = tokio::join!(run(), run(), run());
    let statuses = [a.expect("task"), b.expect("task"), c.expect("task")];
    assert!(
        statuses
            .iter()
            .all(|status| *status == StatusCode::CREATED || *status == StatusCode::OK),
        "retries replay, got {statuses:?}"
    );
    let identified: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND lot_id IS NOT NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("identified");
    assert_eq!(identified, Decimal::from(3));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn disable_blocked_by_quarantine_and_quarantine_stays_unsellable() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("qdis-a", "LOT-A", "2027-02-01"),
        ("qdis-b", "LOT-B", "2027-07-01"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "2",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let sale = json_body(
        sell(
            router.clone(),
            "qdis-sale",
            &period,
            &customer,
            &variant,
            "4",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let partial = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "qdis-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(partial.status(), StatusCode::CREATED);
    // Identified balances are zero, yet disable must fail: the quarantined
    // return would otherwise become sellable.
    let denied = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(denied.status(), StatusCode::CONFLICT);
    // The single quarantined unit on hand is not sellable.
    let blocked = sell(
        router.clone(),
        "qdis-sale-2",
        &period,
        &customer,
        &variant,
        "1",
        &owner,
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::CONFLICT);
    let stock: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    assert_eq!(stock, Decimal::from(1));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn historical_returns_keep_identity_after_zero_stock_disable() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "hdis-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "HIST",
            Some("2027-05-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "hdis-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    // Disable at zero stock: allowed, no quarantine outstanding.
    let disabled = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(disabled.status(), StatusCode::OK);
    // Historical single-lot return still inherits identity post-disable.
    let returned = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "hdis-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "HIST").await,
        Decimal::from(1)
    );
    let return_id = json_body(returned).await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let quarantined: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE document_id = $1 AND lot_id IS NULL",
    )
    .bind(&return_id)
    .fetch_one(&pool)
    .await
    .expect("quarantine rows");
    assert_eq!(quarantined, Decimal::ZERO);
    // The restored identified unit is sellable through FEFO.
    assert_eq!(
        sell(
            router.clone(),
            "hdis-sale-2",
            &period,
            &customer,
            &variant,
            "1",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // New untracked intake stays opt-out (no lot facts required) and sells.
    assert_eq!(
        purchase_plain(
            router.clone(),
            "hdis-buy-2",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale2 = json_body(
        sell(
            router.clone(),
            "hdis-sale-3",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    assert!(sale2["id"].as_str().is_some());
    let sale2_id = sale2["id"].as_str().unwrap().to_string();
    // Returns against the untracked sale quarantine (no identity to inherit)
    // and stay unsellable after disable.
    let returned2 = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "hdis-2",
            "period_id": period,
            "original_sale_id": sale2_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned2.status(), StatusCode::CREATED);
    let blocked = sell(
        router.clone(),
        "hdis-sale-4",
        &period,
        &customer,
        &variant,
        "1",
        &owner,
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::CONFLICT);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn expired_historical_return_blocks_unmatched_sale_after_opt_out() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "xret-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "XRET",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "xret-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    // Zero-stock disable first (allowed), then legacy intake.
    let disabled = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(disabled.status(), StatusCode::OK);
    assert_eq!(
        purchase_plain(
            router.clone(),
            "xret-buy-2",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // Historical single-lot return restores identity post-disable.
    let returned = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "xret-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "2"}],
            "settlements": [{"method": "cash", "amount": "30.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "XRET").await,
        Decimal::from(2)
    );
    // The restored lot expires: stock is 4 (2 legacy + 2 expired), but only
    // the 2 legacy units are sellable.
    sqlx::query(
        "UPDATE inventory_lots SET expiry_date = (now() AT TIME ZONE business_time_zone())::date - 1
         WHERE variant_id = $1 AND supplier_lot_code = 'XRET'",
    )
    .bind(&variant)
    .execute(&pool)
    .await
    .expect("expire lot");
    let blocked = sell(
        router.clone(),
        "xret-sale-2",
        &period,
        &customer,
        &variant,
        "4",
        &owner,
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::CONFLICT);
    let over = sell(
        router.clone(),
        "xret-sale-3",
        &period,
        &customer,
        &variant,
        "3",
        &owner,
    )
    .await;
    assert_eq!(over.status(), StatusCode::CONFLICT);
    // Exactly the legacy remainder still sells.
    assert_eq!(
        sell(
            router.clone(),
            "xret-sale-4",
            &period,
            &customer,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
}
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn quarantine_attribution_releases_and_flows_to_disable() {
    for tracked in [true, false] {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
        enable_lots(router.clone(), &owner, &variant, true).await;
        for (key, code, expiry) in [
            ("qrel-a", "LOT-A", "2027-02-01"),
            ("qrel-b", "LOT-B", "2027-07-01"),
        ] {
            assert_eq!(
                purchase_lot(
                    router.clone(),
                    key,
                    &period,
                    &supplier,
                    &variant,
                    "2",
                    code,
                    Some(expiry),
                    &owner
                )
                .await
                .status(),
                StatusCode::CREATED
            );
        }
        let sale = json_body(
            sell(
                router.clone(),
                "qrel-sale",
                &period,
                &customer,
                &variant,
                "4",
                &owner,
            )
            .await,
        )
        .await;
        let sale_id = sale["id"].as_str().unwrap().to_string();
        // Ambiguous single-unit return lands in quarantine.
        let partial = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "qrel-1",
                "period_id": period,
                "original_sale_id": sale_id,
                "accessories": [{"variant_id": variant, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": "15.00"}]
            }),
            &owner,
        )
        .await;
        assert_eq!(partial.status(), StatusCode::CREATED);
        if !tracked {
            let disabled = put(
                router.clone(),
                &format!("/api/variants/{variant}/lot-settings"),
                serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
                &owner,
            )
            .await;
            // Quarantine blocks disable until identified: expect conflict here
            // and attribute first below. (Keeps both flag states on one path.)
            assert_eq!(disabled.status(), StatusCode::CONFLICT);
        }
        // Attributing the quarantined unit releases quarantine without
        // touching the immutable return allocation or financial totals.
        let attr = post(
            router.clone(),
            &format!("/api/variants/{variant}/lot-attribution"),
            serde_json::json!({
                "idempotency_key": "qrel-attr-1",
                "location_id": "loc_current_shop",
                "supplier_id": supplier,
                "supplier_lot_code": "FOUND",
                "expiry_date": "2027-09-01",
                "quantity": "1",
                "reason": "identified the quarantined return against packing slip"
            }),
            &owner,
        )
        .await;
        assert_eq!(attr.status(), StatusCode::CREATED);
        let null_sum: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND location_id = 'loc_current_shop' AND lot_id IS NULL",
        )
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("null sum");
        assert_eq!(null_sum, Decimal::ZERO);
        assert_eq!(
            lot_qty_at(&pool, &variant, "loc_current_shop", "FOUND").await,
            Decimal::from(1)
        );
        let stock: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
             WHERE variant_id = $1 AND device_id IS NULL",
        )
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("stock");
        assert_eq!(stock, Decimal::from(1));
        // The identified unit sells, then disable succeeds at zero.
        assert_eq!(
            sell(
                router.clone(),
                "qrel-sale-2",
                &period,
                &customer,
                &variant,
                "1",
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let disabled = put(
            router.clone(),
            &format!("/api/variants/{variant}/lot-settings"),
            serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
            &owner,
        )
        .await;
        assert_eq!(disabled.status(), StatusCode::OK);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn mixed_identified_and_legacy_transfer_legs_conserve_after_opt_out() {
    for action in ["receive", "return", "loss"] {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
        enable_lots(router.clone(), &owner, &variant, true).await;
        assert_eq!(
            purchase_lot(
                router.clone(),
                "mix-buy",
                &period,
                &supplier,
                &variant,
                "2",
                "MIX",
                Some("2028-01-01"),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let sale = json_body(
            sell(
                router.clone(),
                "mix-sale",
                &period,
                &customer,
                &variant,
                "2",
                &owner,
            )
            .await,
        )
        .await;
        let sale_id = sale["id"].as_str().unwrap().to_string();
        // Zero-stock disable, then legacy intake plus one historical return:
        // mixed 2 legacy + 1 identified (MIX) at main, post-opt-out.
        let disabled = put(
            router.clone(),
            &format!("/api/variants/{variant}/lot-settings"),
            serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
            &owner,
        )
        .await;
        assert_eq!(disabled.status(), StatusCode::OK);
        assert_eq!(
            purchase_plain(
                router.clone(),
                "mix-buy-2",
                &period,
                &supplier,
                &variant,
                "2",
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let returned = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "mix-1",
                "period_id": period,
                "original_sale_id": sale_id,
                "accessories": [{"variant_id": variant, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": "15.00"}]
            }),
            &owner,
        )
        .await;
        assert_eq!(returned.status(), StatusCode::CREATED);
        assert_eq!(
            lot_qty_at(&pool, &variant, "loc_current_shop", "MIX").await,
            Decimal::from(1)
        );
        let branch = make_branch(router.clone(), &owner).await;
        let main = "loc_current_shop".to_string();
        // A second transfer must not disturb the first's scoped lots: stage
        // a decoy transfer holding a different lot in transit first.
        assert_eq!(
            purchase_lot(
                router.clone(),
                "mix-decoy",
                &period,
                &supplier,
                &variant,
                "1",
                "DECOY",
                Some("2028-06-01"),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        // Dispatch the mixed leg first so it captures MIX; the decoy then
        // holds legacy only. DECOY intake post-opt-out carries no lot facts.
        let transfer = transfer_create(
            router.clone(),
            "mix-tr",
            &main,
            &branch,
            &variant,
            "3",
            &owner,
        )
        .await;
        transfer_dispatch(router.clone(), &transfer, "mix-d", &owner).await;
        let decoy = transfer_create(
            router.clone(),
            "mix-decoy-tr",
            &main,
            &branch,
            &variant,
            "1",
            &owner,
        )
        .await;
        transfer_dispatch(router.clone(), &decoy, "mix-decoy-d", &owner).await;
        // Transit holds MIX 1 scoped to `transfer`; decoy holds no lots.
        assert_eq!(
            lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
            Decimal::from(1)
        );
        match action {
            "receive" => {
                transfer_receive(router.clone(), &transfer, "mix-r", &variant, "3", &owner).await;
                assert_eq!(
                    lot_qty_at(&pool, &variant, &branch, "MIX").await,
                    Decimal::from(1)
                );
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
                let dest_fin: Decimal = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
                )
                .bind(&variant)
                .bind(&branch)
                .fetch_one(&pool)
                .await
                .expect("dest financial");
                assert_eq!(dest_fin, Decimal::from(3));
                let transit_fin: Decimal = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = 'loc_transit' AND device_id IS NULL",
                )
                .bind(&variant)
                .fetch_one(&pool)
                .await
                .expect("transit financial");
                // Only the decoy unit remains in transit.
                assert_eq!(transit_fin, Decimal::from(1));
            }
            "return" => {
                transfer_return(router.clone(), &transfer, "mix-ret", &variant, "3", &owner).await;
                assert_eq!(
                    lot_qty_at(&pool, &variant, &main, "MIX").await,
                    Decimal::from(1)
                );
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
                let main_fin: Decimal = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
                )
                .bind(&variant)
                .bind(&main)
                .fetch_one(&pool)
                .await
                .expect("main financial");
                assert_eq!(main_fin, Decimal::from(3));
            }
            _ => {
                let loss = post(
                    router.clone(),
                    &format!("/api/inventory/transfers/{transfer}/loss"),
                    serde_json::json!({
                        "idempotency_key": "mix-loss",
                        "period_id": period,
                        "reason_code": "loss",
                        "lines": [{"variant_id": variant, "quantity": "3"}]
                    }),
                    &owner,
                )
                .await;
                assert_eq!(loss.status(), StatusCode::OK);
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
                let transit_fin: Decimal = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = 'loc_transit' AND device_id IS NULL",
                )
                .bind(&variant)
                .fetch_one(&pool)
                .await
                .expect("transit financial");
                assert_eq!(transit_fin, Decimal::from(1));
            }
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn mixed_post_opt_out_sale_partial_returns_quarantine_repeatedly() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "mx-buy",
            &period,
            &supplier,
            &variant,
            "1",
            "ONE",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "mx-sale",
            &period,
            &customer,
            &variant,
            "1",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let disabled = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(disabled.status(), StatusCode::OK);
    // Two new untracked units join the one historical identified unit.
    let returned = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "mx-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    assert_eq!(
        purchase_plain(
            router.clone(),
            "mx-buy-2",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // Mixed sale: 1 identified (ONE) + 2 legacy. The legacy remainder must
    // persist as an immutable issue allocation.
    let sale2 = json_body(
        sell(
            router.clone(),
            "mx-sale-2",
            &period,
            &customer,
            &variant,
            "3",
            &owner,
        )
        .await,
    )
    .await;
    assert!(sale2["id"].as_str().is_some());
    let sale2_id = sale2["id"].as_str().unwrap().to_string();
    let legacy_alloc: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM document_lot_allocations
         WHERE document_id = $1 AND variant_id = $2 AND lot_id IS NULL",
    )
    .bind(&sale2_id)
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("legacy alloc");
    assert_eq!(legacy_alloc, Decimal::new(-2, 0));
    // Returning 1 of 3 is ambiguous (could be legacy): quarantined, and the
    // identified lot stays empty — never auto-restored.
    for (key, amount) in [("mx-2", "15.00"), ("mx-3", "15.00")] {
        let ret = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": key,
                "period_id": period,
                "original_sale_id": sale2_id,
                "accessories": [{"variant_id": variant, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": amount}]
            }),
            &owner,
        )
        .await;
        assert_eq!(ret.status(), StatusCode::CREATED);
    }
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "ONE").await,
        Decimal::ZERO
    );
    let null_sum: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = 'loc_current_shop' AND lot_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("null sum");
    // Exactly the two quarantined units: no negative quarantine balances.
    assert_eq!(null_sum, Decimal::from(2));
    // Third return: uncertainty survives — ONE could already be among the
    // quarantined units, so no identified identity is fabricated.
    let ret3 = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "mx-4",
            "period_id": period,
            "original_sale_id": sale2_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(ret3.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "ONE").await,
        Decimal::ZERO
    );
    let null_sum3: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = 'loc_current_shop' AND lot_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("null sum 3");
    assert_eq!(null_sum3, Decimal::from(3));
    // The identified lot remains sellable-free: nothing became sellable
    // through the ambiguous returns.
    let expired_check: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(e.quantity),0)
         FROM inventory_lot_events e JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = 'loc_current_shop'",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("identified sum");
    assert_eq!(expired_check, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn quarantine_cannot_be_consumed_as_legacy_shortage() {
    for flow in ["adjustment", "stocktake", "supplier_return"] {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
        enable_lots(router.clone(), &owner, &variant, true).await;
        for (key, code, expiry) in [
            ("qcon-a", "LOT-A", "2027-02-01"),
            ("qcon-b", "LOT-B", "2027-07-01"),
        ] {
            assert_eq!(
                purchase_lot(
                    router.clone(),
                    key,
                    &period,
                    &supplier,
                    &variant,
                    "2",
                    code,
                    Some(expiry),
                    &owner
                )
                .await
                .status(),
                StatusCode::CREATED
            );
        }
        let purchase_id = json_body(
            purchase_lot(
                router.clone(),
                "qcon-buy-id",
                &period,
                &supplier,
                &variant,
                "1",
                "LOT-C",
                Some("2027-03-01"),
                &owner,
            )
            .await,
        )
        .await["id"]
            .as_str()
            .unwrap()
            .to_string();
        // Sell everything (5 units), then one ambiguous unit back.
        let sale = json_body(
            sell(
                router.clone(),
                "qcon-sale",
                &period,
                &customer,
                &variant,
                "5",
                &owner,
            )
            .await,
        )
        .await;
        let sale_id = sale["id"].as_str().unwrap().to_string();
        let partial = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "qcon-1",
                "period_id": period,
                "original_sale_id": sale_id,
                "accessories": [{"variant_id": variant, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": "15.00"}]
            }),
            &owner,
        )
        .await;
        assert_eq!(partial.status(), StatusCode::CREATED);
        // One physical unit on hand, all of it quarantined.
        let attempt = match flow {
            "adjustment" => {
                post(
                    router.clone(),
                    "/api/inventory/adjustments",
                    serde_json::json!({
                        "idempotency_key": "qcon-adj",
                        "period_id": period,
                        "reason_code": "loss",
                        "note": "probe",
                        "lines": [{"variant_id": variant, "quantity_change": "-1",
                            "shortage_lots": [{"lot_id": null, "quantity": "1"}]}]
                    }),
                    &owner,
                )
                .await
            }
            "stocktake" => {
                let draft = json_body(
                    post(
                        router.clone(),
                        "/api/stocktakes",
                        serde_json::json!({"note": "probe", "idempotency_key": "qcon-stk"}),
                        &owner,
                    )
                    .await,
                )
                .await;
                let draft_id = draft["id"].as_str().unwrap().to_string();
                let version = draft["version"].as_i64().unwrap() as i32;
                let counted = json_body(
                    send(
                        router.clone(),
                        json_request(
                            Method::PUT,
                            &format!("/api/stocktakes/{draft_id}/counts"),
                            serde_json::json!({
                                "expected_version": version,
                                "lines": [{"variant_id": variant, "counted_quantity": "0"}]
                            }),
                            Some(&owner),
                            true,
                        ),
                    )
                    .await,
                )
                .await;
                let counted_version = counted["version"].as_i64().unwrap() as i32;
                post(
                    router.clone(),
                    &format!("/api/stocktakes/{draft_id}/approve"),
                    serde_json::json!({
                        "expected_version": counted_version,
                        "period_id": period,
                        "reason_code": "loss",
                        "note": "probe",
                        "idempotency_key": "qcon-ap",
                        "shortage_lots": [{"variant_id": variant, "lot_id": null, "quantity": "1"}]
                    }),
                    &owner,
                )
                .await
            }
            _ => {
                post(
                    router.clone(),
                    "/api/purchases/returns",
                    serde_json::json!({
                        "idempotency_key": "qcon-pr",
                        "period_id": period,
                        "original_purchase_id": purchase_id,
                        "accessories": [{"variant_id": variant, "quantity": "1"}],
                        "settlements": [{"method": "cash", "amount": "10.00"}]
                    }),
                    &owner,
                )
                .await
            }
        };
        // Quarantine cannot be written off as legacy: identification first.
        assert_eq!(attempt.status(), StatusCode::CONFLICT, "flow {flow}");
        // After audited identification the same shortage succeeds with an
        // explicit allocation to the attributed lot.
        let attr = post(
            router.clone(),
            &format!("/api/variants/{variant}/lot-attribution"),
            serde_json::json!({
                "idempotency_key": "qcon-attr",
                "location_id": "loc_current_shop",
                "supplier_id": supplier,
                "supplier_lot_code": "FOUND",
                "expiry_date": "2027-09-01",
                "quantity": "1",
                "reason": "identified the quarantined return"
            }),
            &owner,
        )
        .await;
        assert_eq!(attr.status(), StatusCode::CREATED, "flow {flow}");
        let found_lot: String = sqlx::query_scalar(
            "SELECT id FROM inventory_lots WHERE variant_id = $1 AND supplier_lot_code = 'FOUND'",
        )
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("found lot");
        let retry = match flow {
            "adjustment" => {
                post(
                    router.clone(),
                    "/api/inventory/adjustments",
                    serde_json::json!({
                        "idempotency_key": "qcon-adj-2",
                        "period_id": period,
                        "reason_code": "loss",
                        "note": "probe",
                        "lines": [{"variant_id": variant, "quantity_change": "-1",
                                   "shortage_lots": [{"lot_id": found_lot, "quantity": "1"}]}]
                    }),
                    &owner,
                )
                .await
            }
            "stocktake" => {
                let draft = json_body(
                    post(
                        router.clone(),
                        "/api/stocktakes",
                        serde_json::json!({"note": "probe2", "idempotency_key": "qcon-stk-2"}),
                        &owner,
                    )
                    .await,
                )
                .await;
                let draft_id = draft["id"].as_str().unwrap().to_string();
                let version = draft["version"].as_i64().unwrap() as i32;
                let counted = json_body(
                    send(
                        router.clone(),
                        json_request(
                            Method::PUT,
                            &format!("/api/stocktakes/{draft_id}/counts"),
                            serde_json::json!({
                                "expected_version": version,
                                "lines": [{"variant_id": variant, "counted_quantity": "0"}]
                            }),
                            Some(&owner),
                            true,
                        ),
                    )
                    .await,
                )
                .await;
                let counted_version = counted["version"].as_i64().unwrap() as i32;
                post(
                    router.clone(),
                    &format!("/api/stocktakes/{draft_id}/approve"),
                    serde_json::json!({
                        "expected_version": counted_version,
                        "period_id": period,
                        "reason_code": "loss",
                        "note": "probe",
                        "idempotency_key": "qcon-ap-2",
                        "shortage_lots": [{"variant_id": variant, "lot_id": found_lot, "quantity": "1"}]
                    }),
                    &owner,
                )
                .await
            }
            _ => {
                post(
                    router.clone(),
                    "/api/purchases/returns",
                    serde_json::json!({
                        "idempotency_key": "qcon-pr-2",
                        "period_id": period,
                        "original_purchase_id": purchase_id,
                        "accessories": [{"variant_id": variant, "quantity": "1"}],
                        "settlements": [{"method": "cash", "amount": "10.00"}]
                    }),
                    &owner,
                )
                .await
            }
        };
        // Stocktake approval answers 200; adjustments and supplier
        // returns answer 201.
        let expected = if flow == "stocktake" {
            StatusCode::OK
        } else {
            StatusCode::CREATED
        };
        assert_eq!(retry.status(), expected, "flow {flow}");
        let stock: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
             WHERE variant_id = $1 AND device_id IS NULL",
        )
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("stock");
        assert_eq!(stock, Decimal::ZERO, "flow {flow}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn single_lot_excess_partial_return_preserves_ambiguity() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "sx-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "LOT-A",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale1 = json_body(
        sell(
            router.clone(),
            "sx-sale-1",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let sale1_id = sale1["id"].as_str().unwrap().to_string();
    let disabled = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(disabled.status(), StatusCode::OK);
    // Historical full return restores the identified lot post-disable.
    let back = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sx-1",
            "period_id": period,
            "original_sale_id": sale1_id,
            "accessories": [{"variant_id": variant, "quantity": "2"}],
            "settlements": [{"method": "cash", "amount": "30.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(back.status(), StatusCode::CREATED);
    assert_eq!(
        purchase_plain(
            router.clone(),
            "sx-buy-2",
            &period,
            &supplier,
            &variant,
            "1",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // Mixed sale issues lot=2/legacy=1.
    let sale2 = json_body(
        sell(
            router.clone(),
            "sx-sale-2",
            &period,
            &customer,
            &variant,
            "3",
            &owner,
        )
        .await,
    )
    .await;
    let sale2_id = sale2["id"].as_str().unwrap().to_string();
    // Returning 2 restores exactly the unavoidable identified unit; the
    // quarantined remainder stays ambiguous (it could be legacy or lot).
    let ret2 = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sx-2",
            "period_id": period,
            "original_sale_id": sale2_id,
            "accessories": [{"variant_id": variant, "quantity": "2"}],
            "settlements": [{"method": "cash", "amount": "30.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(ret2.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-A").await,
        Decimal::from(1)
    );
    // The final unit could still be legacy: quarantine, never auto-restore.
    let ret1 = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sx-3",
            "period_id": period,
            "original_sale_id": sale2_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(ret1.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "LOT-A").await,
        Decimal::from(1)
    );
    let null_sum: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = 'loc_current_shop' AND lot_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("null sum");
    assert_eq!(null_sum, Decimal::from(2));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn valid_legacy_depletion_succeeds_after_opt_out() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "vd-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "LOT-A",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "vd-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    assert!(sale["id"].as_str().is_some());
    let disabled = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(disabled.status(), StatusCode::OK);
    // Full supplier return of genuine untracked units (no quarantine).
    let buyback = json_body(
        purchase_plain(
            router.clone(),
            "vd-buy-2",
            &period,
            &supplier,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let buyback_id = buyback["id"].as_str().unwrap().to_string();
    let sret = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "vd-pr",
            "period_id": period,
            "original_purchase_id": buyback_id,
            "accessories": [{"variant_id": variant, "quantity": "2"}],
            "settlements": [{"method": "cash", "amount": "20.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(sret.status(), StatusCode::CREATED);
    // Partial adjustment shortage of genuine untracked units.
    assert_eq!(
        purchase_plain(
            router.clone(),
            "vd-buy-3",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let adj = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "vd-adj",
            "period_id": period,
            "reason_code": "loss",
            "note": "probe",
            "lines": [{"variant_id": variant, "quantity_change": "-1",
                       "shortage_lots": [{"lot_id": null, "quantity": "1"}]}]
        }),
        &owner,
    )
    .await;
    assert_eq!(adj.status(), StatusCode::CREATED);
    // Full stocktake shortage of the last genuine untracked unit.
    assert_eq!(
        purchase_plain(
            router.clone(),
            "vd-buy-4",
            &period,
            &supplier,
            &variant,
            "1",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "probe", "idempotency_key": "vd-stk"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;
    let counted = json_body(
        send(
            router.clone(),
            json_request(
                Method::PUT,
                &format!("/api/stocktakes/{draft_id}/counts"),
                serde_json::json!({
                    "expected_version": version,
                    "lines": [{"variant_id": variant, "counted_quantity": "1"}]
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let counted_version = counted["version"].as_i64().unwrap() as i32;
    let approved = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "loss",
            "note": "probe",
            "idempotency_key": "vd-ap",
            "shortage_lots": [{"variant_id": variant, "lot_id": null, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
    let stock: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    // 2 returned + 1 adjusted + 1 of 2 counted (2 on hand: 1 legacy + 1 new).
    assert_eq!(stock, Decimal::from(1));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn re_enable_before_settlement_conserves_mixed_transfer() {
    for action in ["receive", "return", "loss"] {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
        enable_lots(router.clone(), &owner, &variant, true).await;
        assert_eq!(
            purchase_lot(
                router.clone(),
                "ren-buy",
                &period,
                &supplier,
                &variant,
                "2",
                "MIX",
                Some("2028-01-01"),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let sale = json_body(
            sell(
                router.clone(),
                "ren-sale",
                &period,
                &customer,
                &variant,
                "2",
                &owner,
            )
            .await,
        )
        .await;
        let sale_id = sale["id"].as_str().unwrap().to_string();
        let disabled = put(
            router.clone(),
            &format!("/api/variants/{variant}/lot-settings"),
            serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
            &owner,
        )
        .await;
        assert_eq!(disabled.status(), StatusCode::OK);
        assert_eq!(
            purchase_plain(
                router.clone(),
                "ren-buy-2",
                &period,
                &supplier,
                &variant,
                "2",
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let returned = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "ren-1",
                "period_id": period,
                "original_sale_id": sale_id,
                "accessories": [{"variant_id": variant, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": "15.00"}]
            }),
            &owner,
        )
        .await;
        assert_eq!(returned.status(), StatusCode::CREATED);
        // Mixed source: 2 legacy + 1 identified (MIX).
        let branch = make_branch(router.clone(), &owner).await;
        let main = "loc_current_shop".to_string();
        let transfer = transfer_create(
            router.clone(),
            "ren-tr",
            &main,
            &branch,
            &variant,
            "3",
            &owner,
        )
        .await;
        transfer_dispatch(router.clone(), &transfer, "ren-d", &owner).await;
        // Re-enable before settlement: the mixed leg must still settle.
        enable_lots(router.clone(), &owner, &variant, true).await;
        // Financial rows carry (qty, value); query helper returns tuple via row.
        match action {
            "receive" => {
                transfer_receive(router.clone(), &transfer, "ren-r", &variant, "3", &owner).await;
                assert_eq!(
                    lot_qty_at(&pool, &variant, &branch, "MIX").await,
                    Decimal::from(1)
                );
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
                let row: (Decimal, Decimal) = sqlx::query_as(
                    "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
                     FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
                )
                .bind(&variant)
                .bind(&branch)
                .fetch_one(&pool)
                .await
                .expect("dest financial");
                assert_eq!(row, (Decimal::from(3), Decimal::new(3000, 2)));
                let transit: (Decimal, Decimal) = sqlx::query_as(
                    "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
                     FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = 'loc_transit' AND device_id IS NULL",
                )
                .bind(&variant)
                .fetch_one(&pool)
                .await
                .expect("transit financial");
                assert_eq!(transit, (Decimal::ZERO, Decimal::ZERO));
            }
            "return" => {
                transfer_return(router.clone(), &transfer, "ren-ret", &variant, "3", &owner).await;
                assert_eq!(
                    lot_qty_at(&pool, &variant, &main, "MIX").await,
                    Decimal::from(1)
                );
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
                let row: (Decimal, Decimal) = sqlx::query_as(
                    "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
                     FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
                )
                .bind(&variant)
                .bind(&main)
                .fetch_one(&pool)
                .await
                .expect("main financial");
                assert_eq!(row, (Decimal::from(3), Decimal::new(3000, 2)));
            }
            _ => {
                let loss = post(
                    router.clone(),
                    &format!("/api/inventory/transfers/{transfer}/loss"),
                    serde_json::json!({
                        "idempotency_key": "ren-loss",
                        "period_id": period,
                        "reason_code": "loss",
                        "lines": [{"variant_id": variant, "quantity": "3"}]
                    }),
                    &owner,
                )
                .await;
                assert_eq!(loss.status(), StatusCode::OK);
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
                let transit: (Decimal, Decimal) = sqlx::query_as(
                    "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
                     FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = 'loc_transit' AND device_id IS NULL",
                )
                .bind(&variant)
                .fetch_one(&pool)
                .await
                .expect("transit financial");
                assert_eq!(transit, (Decimal::ZERO, Decimal::ZERO));
            }
        }
    }
}

/// The exact backfill from migration 0039, applied to rows simulated as
/// pre-migration (budget zeroed). Kept verbatim so drift fails loudly.
async fn backfill_legacy_budget(pool: &sqlx::PgPool) {
    sqlx::query(
        "UPDATE inventory_transfer_lines AS line
         SET lot_legacy_remaining = GREATEST(
             0,
             line.dispatched_quantity
                 - line.received_quantity
                 - line.returned_quantity
                 - line.lost_quantity
                 - COALESCE(
                     (
                         SELECT SUM(quantity)
                         FROM inventory_lot_events AS scoped
                         WHERE scoped.transfer_id = line.transfer_id
                           AND scoped.variant_id = line.variant_id
                           AND scoped.location_id = 'loc_transit'
                           AND scoped.lot_id IS NOT NULL
                     ),
                     0
                 )
         )
         WHERE line.device_id IS NULL",
    )
    .execute(pool)
    .await
    .expect("backfill");
}

async fn line_budget(pool: &sqlx::PgPool, transfer: &str, variant: &str) -> Decimal {
    sqlx::query_scalar(
        "SELECT lot_legacy_remaining FROM inventory_transfer_lines
         WHERE transfer_id = $1 AND variant_id = $2 AND device_id IS NULL",
    )
    .bind(transfer)
    .bind(variant)
    .fetch_one(pool)
    .await
    .expect("budget")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn premigration_mixed_transfer_backfills_and_settles_after_reenable() {
    for action in ["receive", "return", "loss"] {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
        enable_lots(router.clone(), &owner, &variant, true).await;
        assert_eq!(
            purchase_lot(
                router.clone(),
                "bck-buy",
                &period,
                &supplier,
                &variant,
                "2",
                "MIX",
                Some("2028-01-01"),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let sale = json_body(
            sell(
                router.clone(),
                "bck-sale",
                &period,
                &customer,
                &variant,
                "2",
                &owner,
            )
            .await,
        )
        .await;
        let sale_id = sale["id"].as_str().unwrap().to_string();
        let disabled = put(
            router.clone(),
            &format!("/api/variants/{variant}/lot-settings"),
            serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
            &owner,
        )
        .await;
        assert_eq!(disabled.status(), StatusCode::OK);
        assert_eq!(
            purchase_plain(
                router.clone(),
                "bck-buy-2",
                &period,
                &supplier,
                &variant,
                "2",
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
        let returned = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": "bck-1",
                "period_id": period,
                "original_sale_id": sale_id,
                "accessories": [{"variant_id": variant, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": "15.00"}]
            }),
            &owner,
        )
        .await;
        assert_eq!(returned.status(), StatusCode::CREATED);
        let branch = make_branch(router.clone(), &owner).await;
        let main = "loc_current_shop".to_string();
        let transfer = transfer_create(
            router.clone(),
            "bck-tr",
            &main,
            &branch,
            &variant,
            "3",
            &owner,
        )
        .await;
        transfer_dispatch(router.clone(), &transfer, "bck-d", &owner).await;
        // Simulate a pre-migration row, then upgrade.
        sqlx::query(
            "UPDATE inventory_transfer_lines SET lot_legacy_remaining = 0 WHERE transfer_id = $1",
        )
        .bind(&transfer)
        .execute(&pool)
        .await
        .expect("zero budget");
        backfill_legacy_budget(&pool).await;
        // Mixed: 3 dispatched, 1 scoped identified in transit => budget 2.
        assert_eq!(
            line_budget(&pool, &transfer, &variant).await,
            Decimal::from(2)
        );
        enable_lots(router.clone(), &owner, &variant, true).await;
        match action {
            "receive" => {
                transfer_receive(router.clone(), &transfer, "bck-r", &variant, "3", &owner).await;
                assert_eq!(
                    lot_qty_at(&pool, &variant, &branch, "MIX").await,
                    Decimal::from(1)
                );
                let row: (Decimal, Decimal) = sqlx::query_as(
                    "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
                     FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
                )
                .bind(&variant)
                .bind(&branch)
                .fetch_one(&pool)
                .await
                .expect("dest financial");
                assert_eq!(row, (Decimal::from(3), Decimal::new(3000, 2)));
            }
            "return" => {
                transfer_return(router.clone(), &transfer, "bck-ret", &variant, "3", &owner).await;
                assert_eq!(
                    lot_qty_at(&pool, &variant, &main, "MIX").await,
                    Decimal::from(1)
                );
                let row: (Decimal, Decimal) = sqlx::query_as(
                    "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
                     FROM stock_cost_events
                     WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
                )
                .bind(&variant)
                .bind(&main)
                .fetch_one(&pool)
                .await
                .expect("main financial");
                assert_eq!(row, (Decimal::from(3), Decimal::new(3000, 2)));
            }
            _ => {
                let loss = post(
                    router.clone(),
                    &format!("/api/inventory/transfers/{transfer}/loss"),
                    serde_json::json!({
                        "idempotency_key": "bck-loss",
                        "period_id": period,
                        "reason_code": "loss",
                        "lines": [{"variant_id": variant, "quantity": "3"}]
                    }),
                    &owner,
                )
                .await;
                assert_eq!(loss.status(), StatusCode::OK);
                assert_eq!(
                    lot_qty_at(&pool, &variant, "loc_transit", "MIX").await,
                    Decimal::ZERO
                );
            }
        }
        // No other transfer's lots touched and no identity fabricated.
        let lots: Vec<(String, Decimal)> = sqlx::query_as(
            "SELECT l.supplier_lot_code, SUM(e.quantity)
             FROM inventory_lot_events e JOIN inventory_lots l ON l.id = e.lot_id
             WHERE e.variant_id = $1 GROUP BY l.supplier_lot_code ORDER BY 1",
        )
        .bind(&variant)
        .fetch_all(&pool)
        .await
        .expect("lots");
        assert_eq!(
            lots.iter().map(|(_, q)| *q).sum::<Decimal>(),
            if action == "loss" {
                Decimal::ZERO
            } else {
                Decimal::from(1)
            },
            "action {action}"
        );
        assert!(
            lots.iter().all(|(code, _)| code == "MIX"),
            "action {action}"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn premigration_pure_legacy_and_partial_transfers_backfill() {
    let _guard = LIVE_DB.lock().await;
    // Pure legacy: never tracked, dispatched, then tracking enabled.
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "bckp-buy",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "bckp-tr",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "bckp-d", &owner).await;
    sqlx::query(
        "UPDATE inventory_transfer_lines SET lot_legacy_remaining = 0 WHERE transfer_id = $1",
    )
    .bind(&transfer)
    .execute(&pool)
    .await
    .expect("zero budget");
    backfill_legacy_budget(&pool).await;
    assert_eq!(
        line_budget(&pool, &transfer, &variant).await,
        Decimal::from(2)
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    transfer_receive(router.clone(), &transfer, "bckp-r", &variant, "2", &owner).await;
    let dest: (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events
         WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
    )
    .bind(&variant)
    .bind(&branch)
    .fetch_one(&pool)
    .await
    .expect("dest financial");
    assert_eq!(dest, (Decimal::from(2), Decimal::new(2000, 2)));

    // Partially settled mixed transfer: receive 1 identified pre-upgrade,
    // backfill the rest, settle after re-enable.
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "bckq-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "MIX",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let sale = json_body(
        sell(
            router.clone(),
            "bckq-sale",
            &period,
            &customer,
            &variant,
            "2",
            &owner,
        )
        .await,
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let disabled = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(disabled.status(), StatusCode::OK);
    assert_eq!(
        purchase_plain(
            router.clone(),
            "bckq-buy-2",
            &period,
            &supplier,
            &variant,
            "2",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let returned = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "bckq-1",
            "period_id": period,
            "original_sale_id": sale_id,
            "accessories": [{"variant_id": variant, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "15.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::CREATED);
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "bckq-tr",
        &main,
        &branch,
        &variant,
        "3",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "bckq-d", &owner).await;
    // Partial settlement while still opted out (scoped MIX moves, no budget
    // tracking yet): receive 1 of 3.
    transfer_receive(router.clone(), &transfer, "bckq-r1", &variant, "1", &owner).await;
    assert_eq!(
        lot_qty_at(&pool, &variant, &branch, "MIX").await,
        Decimal::from(1)
    );
    // Simulate the upgrade now: outstanding 2 financial, 0 scoped transit.
    sqlx::query(
        "UPDATE inventory_transfer_lines SET lot_legacy_remaining = 0 WHERE transfer_id = $1",
    )
    .bind(&transfer)
    .execute(&pool)
    .await
    .expect("zero budget");
    backfill_legacy_budget(&pool).await;
    assert_eq!(
        line_budget(&pool, &transfer, &variant).await,
        Decimal::from(2)
    );
    enable_lots(router.clone(), &owner, &variant, true).await;
    transfer_receive(router.clone(), &transfer, "bckq-r2", &variant, "2", &owner).await;
    let dest: (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events
         WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
    )
    .bind(&variant)
    .bind(&branch)
    .fetch_one(&pool)
    .await
    .expect("dest financial");
    assert_eq!(dest, (Decimal::from(3), Decimal::new(3000, 2)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_settings_changes_append_before_after_audit() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    // Successive changes: enable with expiry, change only the window, then a
    // blocked disable attempt must leave no audit row.
    let first = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": true, "expiry_tracking": true, "alert_window_days": 30}),
        &owner,
    )
    .await;
    assert_eq!(first.status(), StatusCode::OK);
    let second = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": true, "expiry_tracking": true, "alert_window_days": 45}),
        &owner,
    )
    .await;
    assert_eq!(second.status(), StatusCode::OK);
    // Identified stock blocks disable; the rejected change writes nothing.
    assert_eq!(
        purchase_lot(
            router.clone(),
            "aud-buy",
            &period,
            &supplier,
            &variant,
            "1",
            "AUD",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let denied = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": false, "expiry_tracking": false}),
        &owner,
    )
    .await;
    assert_eq!(denied.status(), StatusCode::CONFLICT);
    let rows: Vec<(serde_json::Value,)> = sqlx::query_as(
        "SELECT payload FROM audit_events
         WHERE entity_type = 'variant_lot_settings' AND entity_id = $1
         ORDER BY occurred_at ASC, id ASC",
    )
    .bind(&variant)
    .fetch_all(&pool)
    .await
    .expect("audit rows");
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].0["before"]["lot_tracking"], false);
    assert_eq!(rows[0].0["after"]["lot_tracking"], true);
    assert_eq!(rows[0].0["after"]["expiry_tracking"], true);
    assert_eq!(rows[0].0["after"]["alert_window_days"], 30);
    assert_eq!(rows[1].0["before"]["alert_window_days"], 30);
    assert_eq!(rows[1].0["after"]["alert_window_days"], 45);
    assert_eq!(rows[1].0["after"]["expiry_tracking"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn transit_balances_are_never_reported_sellable() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, _pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "trb-buy",
            &period,
            &supplier,
            &variant,
            "2",
            "TRANS",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "trb-tr",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "trb-d", &owner).await;
    // Entire lot sits in transit: aggregate and transit-filtered reports
    // must both mark it ineligible, never sellable.
    for query in ["", "?location_id=loc_transit"] {
        let balances = json_body(
            get_authed(
                router.clone(),
                &format!("/api/variants/{variant}/lot-balances{query}"),
                &owner,
            )
            .await,
        )
        .await;
        let rows = balances.as_array().unwrap();
        assert_eq!(rows.len(), 1, "query {query}");
        assert_eq!(rows[0]["supplier_lot_code"], "TRANS");
        assert_eq!(rows[0]["quantity"], "2.0000");
        assert_eq!(rows[0]["sellable"], false, "query {query}");
        assert_eq!(rows[0]["in_transit"], true, "query {query}");
        assert_eq!(rows[0]["location_id"], "loc_transit", "query {query}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn mixed_location_balances_distinguish_eligibility() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, _pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "mxb-buy",
            &period,
            &supplier,
            &variant,
            "4",
            "SPLIT",
            Some("2028-01-01"),
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let branch = make_branch(router.clone(), &owner).await;
    let main = "loc_current_shop".to_string();
    let transfer = transfer_create(
        router.clone(),
        "mxb-tr",
        &main,
        &branch,
        &variant,
        "2",
        &owner,
    )
    .await;
    transfer_dispatch(router.clone(), &transfer, "mxb-d", &owner).await;
    transfer_receive(router.clone(), &transfer, "mxb-r", &variant, "1", &owner).await;
    // Main 2 (sellable), transit 1 (ineligible), branch 1 (sellable).
    let balances = json_body(
        get_authed(
            router.clone(),
            &format!("/api/variants/{variant}/lot-balances"),
            &owner,
        )
        .await,
    )
    .await;
    let rows = balances.as_array().unwrap();
    assert_eq!(rows.len(), 3);
    let by_location = |id: &str| {
        rows.iter()
            .find(|row| row["location_id"] == id)
            .unwrap_or_else(|| panic!("missing row for {id}"))
            .clone()
    };
    let main_row = by_location(&main);
    assert_eq!(main_row["quantity"], "2.0000");
    assert_eq!(main_row["sellable"], true);
    assert_eq!(main_row["in_transit"], false);
    let transit_row = by_location("loc_transit");
    assert_eq!(transit_row["quantity"], "1.0000");
    assert_eq!(transit_row["sellable"], false);
    assert_eq!(transit_row["in_transit"], true);
    let branch_row = by_location(&branch);
    assert_eq!(branch_row["quantity"], "1.0000");
    assert_eq!(branch_row["sellable"], true);
    assert_eq!(branch_row["in_transit"], false);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn attribution_rejects_over_precision_quantities_unchanged() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "prec-buy",
            &period,
            &supplier,
            &variant,
            "10",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    for (key, qty) in [
        ("prec-1", "0.00006"),
        ("prec-2", "0.000001"),
        ("prec-3", "1.23455"),
    ] {
        let rejected = post(
            router.clone(),
            &format!("/api/variants/{variant}/lot-attribution"),
            serde_json::json!({
                "idempotency_key": key,
                "location_id": "loc_current_shop",
                "supplier_id": supplier,
                "supplier_lot_code": "PREC",
                "quantity": qty,
                "reason": "over-precision probe"
            }),
            &owner,
        )
        .await;
        assert_eq!(rejected.status(), StatusCode::BAD_REQUEST, "qty {qty}");
    }
    // Nothing posted: no lots, no quarantine movement, stock and value intact.
    let lots: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM inventory_lots WHERE variant_id = $1")
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("lots");
    assert_eq!(lots, 0);
    let events: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM inventory_lot_events WHERE variant_id = $1")
            .bind(&variant)
            .fetch_one(&pool)
            .await
            .expect("events");
    assert_eq!(events, 0);
    let attributions: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM inventory_lot_attributions WHERE variant_id = $1")
            .bind(&variant)
            .fetch_one(&pool)
            .await
            .expect("attributions");
    assert_eq!(attributions, 0);
    let stock: (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    assert_eq!(stock, (Decimal::from(10), Decimal::new(10000, 2)));
}

async fn lot_id_at(pool: &sqlx::PgPool, variant: &str, lot_code: &str) -> String {
    sqlx::query_scalar(
        "SELECT id FROM inventory_lots WHERE variant_id = $1 AND supplier_lot_code = $2",
    )
    .bind(variant)
    .bind(lot_code)
    .fetch_one(pool)
    .await
    .expect("lot id")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn adjustment_shortage_hits_only_the_selected_lot() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("sel-a", "SEL-A", "2030-06-01"),
        ("sel-b", "SEL-B", "2031-06-01"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "10",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let main = "loc_current_shop".to_string();
    let lot_b = lot_id_at(&pool, &variant, "SEL-B").await;
    // No allocation on a tracked variant: rejected before any posting.
    let missing = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "sel-missing",
            "period_id": period,
            "reason_code": "damage",
            "lines": [{"variant_id": variant, "quantity_change": "-4"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(missing.status(), StatusCode::BAD_REQUEST);
    // Unknown lot: rejected without touching either balance.
    let bogus = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "sel-bogus",
            "period_id": period,
            "reason_code": "damage",
            "lines": [{"variant_id": variant, "quantity_change": "-1",
                       "shortage_lots": [{"lot_id": "no-such-lot", "quantity": "1"}]}]
        }),
        &owner,
    )
    .await;
    assert_eq!(bogus.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "SEL-A").await,
        Decimal::from(10)
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "SEL-B").await,
        Decimal::from(10)
    );
    // Damage to lot B decrements only lot B; value conservation holds
    // (20 units at 10.00, shortage of 4 removes exactly 40.00).
    let damaged = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "sel-damage-b",
            "period_id": period,
            "reason_code": "damage",
            "lines": [{"variant_id": variant, "quantity_change": "-4",
                       "shortage_lots": [{"lot_id": lot_b, "quantity": "4"}]}]
        }),
        &owner,
    )
    .await;
    assert_eq!(damaged.status(), StatusCode::CREATED);
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "SEL-A").await,
        Decimal::from(10)
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "SEL-B").await,
        Decimal::from(6)
    );
    let stock: (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    assert_eq!(stock, (Decimal::from(16), Decimal::new(16000, 2)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stocktake_shortage_hits_only_the_selected_lot() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, _customer, variant, period) = setup(&postgres).await;
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("stk-a", "STK-A", "2030-06-01"),
        ("stk-b", "STK-B", "2031-06-01"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "10",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    let main = "loc_current_shop".to_string();
    let lot_b = lot_id_at(&pool, &variant, "STK-B").await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "two-lot", "idempotency_key": "stk-two"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;
    let counted = json_body(
        send(
            router.clone(),
            json_request(
                Method::PUT,
                &format!("/api/stocktakes/{draft_id}/counts"),
                serde_json::json!({
                    "expected_version": version,
                    "lines": [{"variant_id": variant, "counted_quantity": "16"}]
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let counted_version = counted["version"].as_i64().unwrap() as i32;
    // Approval without allocations is rejected on a tracked variant.
    let bare = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "loss",
            "idempotency_key": "stk-two-bare"
        }),
        &owner,
    )
    .await;
    assert_eq!(bare.status(), StatusCode::BAD_REQUEST);
    let approved = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "loss",
            "idempotency_key": "stk-two-ok",
            "shortage_lots": [{"variant_id": variant, "lot_id": lot_b, "quantity": "4"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
    let changed_replay = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "loss",
            "idempotency_key": "stk-two-ok",
            "shortage_lots": [{"variant_id": variant, "lot_id": lot_b, "quantity": "3"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(changed_replay.status(), StatusCode::CONFLICT);
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "STK-A").await,
        Decimal::from(10)
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, &main, "STK-B").await,
        Decimal::from(6)
    );
    let stock: (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&variant)
    .fetch_one(&pool)
    .await
    .expect("stock");
    assert_eq!(stock, (Decimal::from(16), Decimal::new(16000, 2)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lot_only_tracking_keeps_legacy_sellable_while_expiry_quarantines() {
    let _guard = LIVE_DB.lock().await;
    // Lot-only opt-in: pre-existing unattributed stock stays sellable;
    // only explicit quarantine and expired identified stock are excluded.
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    assert_eq!(
        purchase_plain(
            router.clone(),
            "mode-legacy",
            &period,
            &supplier,
            &variant,
            "4",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    enable_lots(router.clone(), &owner, &variant, false).await;
    assert_eq!(
        purchase_lot(
            router.clone(),
            "mode-identified",
            &period,
            &supplier,
            &variant,
            "2",
            "MODE-LOT",
            None,
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    let main = "loc_current_shop".to_string();
    {
        let mut tx = pool.begin().await.unwrap();
        let sellable = crate::domain::lots::sellable_quantity(&mut tx, &variant, &main)
            .await
            .unwrap();
        assert_eq!(sellable, Decimal::from(6));
        let balances = crate::domain::lots::lot_balances(&mut tx, &variant, Some(&main))
            .await
            .unwrap();
        let legacy = balances.iter().find(|row| row.lot_id.is_none()).unwrap();
        assert!(legacy.sellable);
        assert!(!legacy.quarantined);
        tx.rollback().await.unwrap();
    }
    // Legacy units sell in lot-only mode.
    assert_eq!(
        sell(
            router.clone(),
            "mode-sale",
            &period,
            &customer,
            &variant,
            "4",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // Fresh identified intake, then enabling expiry tracking quarantines
    // the remaining legacy stock while identified units stay sellable.
    assert_eq!(
        purchase_lot(
            router.clone(),
            "mode-identified-2",
            &period,
            &supplier,
            &variant,
            "2",
            "MODE-LOT-2",
            None,
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    // Enabling expiry tracking quarantines the remaining legacy stock.
    let switched = put(
        router.clone(),
        &format!("/api/variants/{variant}/lot-settings"),
        serde_json::json!({"lot_tracking": true, "expiry_tracking": true, "alert_window_days": 30}),
        &owner,
    )
    .await;
    assert_eq!(switched.status(), StatusCode::OK);
    {
        let mut tx = pool.begin().await.unwrap();
        let sellable = crate::domain::lots::sellable_quantity(&mut tx, &variant, &main)
            .await
            .unwrap();
        // Only the 2 identified units remain sellable; legacy is quarantined.
        assert_eq!(sellable, Decimal::from(2));
        tx.rollback().await.unwrap();
    }

    // Explicit quarantine and expired identities stay excluded in both modes.
    sqlx::query("UPDATE inventory_lots SET expiry_date=(now() AT TIME ZONE business_time_zone())::date - 1 WHERE variant_id=$1 AND supplier_lot_code='MODE-LOT-2'")
        .bind(&variant).execute(&pool).await.unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='lot_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let mut tx = pool.begin().await.unwrap();
    crate::domain::lots::record_lot_event(
        &mut tx,
        &variant,
        &main,
        None,
        Decimal::ONE,
        "sale_return",
        None,
        None,
        &actor,
    )
    .await
    .unwrap();
    assert_eq!(
        crate::domain::lots::sellable_quantity(&mut tx, &variant, &main)
            .await
            .unwrap(),
        Decimal::ZERO
    );
    tx.commit().await.unwrap();
    enable_lots(router.clone(), &owner, &variant, false).await;
    let mut tx = pool.begin().await.unwrap();
    assert_eq!(
        crate::domain::lots::sellable_quantity(&mut tx, &variant, &main)
            .await
            .unwrap(),
        Decimal::ONE
    );
    let balances = crate::domain::lots::lot_balances(&mut tx, &variant, Some(&main))
        .await
        .unwrap();
    assert!(balances.iter().any(|row| row.lot_id.is_none()
        && row.sellable
        && row.quantity.parse::<Decimal>().unwrap() == Decimal::ONE));
    assert!(balances.iter().any(|row| row.lot_id.is_none()
        && row.quarantined
        && !row.sellable
        && row.quantity.parse::<Decimal>().unwrap() == Decimal::ONE));
    tx.rollback().await.unwrap();
    assert_eq!(
        sell(
            router.clone(),
            "mode-only-eligible",
            &period,
            &customer,
            &variant,
            "1",
            &owner
        )
        .await
        .status(),
        StatusCode::CREATED
    );
    assert_eq!(
        sell(
            router.clone(),
            "mode-excluded",
            &period,
            &customer,
            &variant,
            "1",
            &owner
        )
        .await
        .status(),
        StatusCode::CONFLICT
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn explicit_shortage_cannot_use_unselected_expired_lots_to_cover_holds() {
    use crate::domain::{reservations, sales_work};
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool, owner, supplier, customer, variant, period) = setup(&postgres).await;
    sqlx::query("INSERT INTO catalog_base_units (id,name,symbol,is_active) VALUES ('shortage-unit','Piece','pc',TRUE)")
        .execute(&pool).await.unwrap();
    sqlx::query(
        "UPDATE variants SET base_unit_id='shortage-unit', base_selling_price=10 WHERE id=$1",
    )
    .bind(&variant)
    .execute(&pool)
    .await
    .unwrap();
    enable_lots(router.clone(), &owner, &variant, true).await;
    for (key, code, expiry) in [
        ("hold-expired", "HOLD-EXPIRED", "2030-01-01"),
        ("hold-fresh", "HOLD-FRESH", "2031-06-01"),
    ] {
        assert_eq!(
            purchase_lot(
                router.clone(),
                key,
                &period,
                &supplier,
                &variant,
                "10",
                code,
                Some(expiry),
                &owner
            )
            .await
            .status(),
            StatusCode::CREATED
        );
    }
    sqlx::query("UPDATE inventory_lots SET expiry_date=(now() AT TIME ZONE business_time_zone())::date - 1 WHERE variant_id=$1 AND supplier_lot_code='HOLD-EXPIRED'")
        .bind(&variant).execute(&pool).await.unwrap();
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='lot_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let draft = sales_work::create_sales_work(
        &pool,
        &actor,
        true,
        sales_work::SalesWorkCreate {
            appearance: None,
            title: None,
            idempotency_key: "hold-shortage-order".into(),
            kind: "sales_order".into(),
            party_id: Some(customer),
            memo: None,
            warranty_policy_id: None,
            valid_until: None,
            terms: None,
            customer_reference: None,
            lines: vec![sales_work::SalesWorkLineWrite {
                id: None,
                kind: "accessory".into(),
                device_id: None,
                variant_id: Some(variant.clone()),
                service_id: None,
                quantity: Some("8".into()),
                unit_price: "10.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .unwrap();
    let accepted = sales_work::accept_sales_work(
        &pool,
        &actor,
        &draft.id,
        sales_work::SalesWorkAccept {
            expected_version: draft.version,
            revalidation_token: draft.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .unwrap();
    reservations::reserve(
        &pool,
        &actor,
        &accepted.id,
        reservations::ReserveRequest {
            idempotency_key: "hold-shortage-reserve".into(),
            location_id: None,
            expires_at: None,
            lines: vec![reservations::ReserveLineRequest {
                work_line_id: accepted.lines[0].id.clone(),
                quantity: Some("8".into()),
                device_id: None,
            }],
        },
    )
    .await
    .unwrap();
    for (code, expected) in [
        ("HOLD-FRESH", StatusCode::CONFLICT),
        ("HOLD-EXPIRED", StatusCode::CREATED),
    ] {
        let lot = lot_id_at(&pool, &variant, code).await;
        let response = post(
            router.clone(),
            "/api/inventory/adjustments",
            serde_json::json!({
                "idempotency_key": format!("shortage-{code}"), "period_id": period,
                "reason_code": "damage",
                "lines": [{"variant_id": variant, "quantity_change": "-4",
                    "shortage_lots": [{"lot_id": lot, "quantity": "4"}]}]
            }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), expected, "{}", json_body(response).await);
    }
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "HOLD-FRESH").await,
        Decimal::from(10)
    );
    assert_eq!(
        lot_qty_at(&pool, &variant, "loc_current_shop", "HOLD-EXPIRED").await,
        Decimal::from(6)
    );
}

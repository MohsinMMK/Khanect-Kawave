use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;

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

async fn make_party(router: axum::Router, owner: &SessionCookies, supplier: bool) -> String {
    let body = json_body(
        post(
            router,
            "/api/parties",
            serde_json::json!({
                "display_name": if supplier { "Phase4 supplier" } else { "Phase4 customer" },
                "is_supplier": supplier,
                "is_customer": !supplier,
            }),
            owner,
        )
        .await,
    )
    .await;
    body["id"].as_str().unwrap().to_string()
}

async fn make_qty_variant(
    router: axum::Router,
    owner: &SessionCookies,
    product_id: &str,
    sku: &str,
) -> String {
    json_body(
        send(
            router,
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": sku,
                    "name": "Phase4 item",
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

async fn make_product(router: axum::Router, owner: &SessionCookies) -> String {
    json_body(
        post(
            router,
            "/api/products",
            serde_json::json!({"name": "Phase4 goods", "brand": "Acme"}),
            owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string()
}

async fn make_period(router: axum::Router, owner: &SessionCookies, name: &str) -> String {
    json_body(
        post(
            router,
            "/api/periods",
            serde_json::json!({
                "name": name,
                "starts_on": "1901-01-01",
                "ends_on": "2200-12-31"
            }),
            owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string()
}

async fn purchase_qty(
    router: axum::Router,
    key: &str,
    period: &str,
    supplier: &str,
    variant: &str,
    qty: &str,
    unit_cost: &str,
    amount: &str,
    owner: &SessionCookies,
) {
    let response = post(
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
                "unit_cost": unit_cost
            }],
            "settlements": [{"method": "on_account", "amount": amount}]
        }),
        owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
}

async fn pool_qty(pool: &sqlx::PgPool, variant: &str, location: &str) -> (Decimal, Decimal) {
    let row = sqlx::query_as::<_, (Decimal, Decimal)>(
        "SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(value_amount), 0)
         FROM stock_cost_events WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
    )
    .bind(variant)
    .bind(location)
    .fetch_one(pool)
    .await
    .expect("pool qty");
    (row.0, row.1)
}

async fn locations(router: axum::Router, user: &SessionCookies) -> serde_json::Value {
    json_body(get_authed(router, "/api/inventory/locations", user).await).await
}

/// What Sell shows on hand for an item: only stock at the shop's current
/// location counts, never transit or another branch.
async fn sell_on_hand(router: axum::Router, user: &SessionCookies, variant: &str) -> String {
    let sell = json_body(get_authed(router, "/api/pos/sell-variants", user).await).await;
    sell.as_array()
        .or_else(|| sell["variants"].as_array())
        .expect("sell items")
        .iter()
        .find(|item| item["id"] == variant)
        .expect("the item sells")["on_hand"]
        .as_str()
        .expect("a counted item shows its stock")
        .to_owned()
}

fn location_id(list: &serde_json::Value, code: &str) -> String {
    list.as_array()
        .unwrap()
        .iter()
        .find(|row| row["code"] == code)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stocktake_approval_posts_loss_and_gain_atomically() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-APPROVE").await;
    let period = make_period(router.clone(), &owner, "2026-09-p4a").await;
    // Quantity 3, pool value exactly 10.00 (rounded average 3.33).
    purchase_qty(
        router.clone(),
        "p4a-po-1",
        &period,
        &supplier,
        &variant,
        "2",
        "3.33",
        "6.66",
        &owner,
    )
    .await;
    purchase_qty(
        router.clone(),
        "p4a-po-2",
        &period,
        &supplier,
        &variant,
        "1",
        "3.34",
        "3.34",
        &owner,
    )
    .await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");

    // Accountant and cashier cannot approve or adjust.
    let staff = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "books",
                "password": "accountant-pass-1",
                "role": "accountant"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(staff.status(), StatusCode::CREATED);
    let accountant = login(router.clone(), "books", "accountant-pass-1").await;

    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "Approve me", "idempotency_key": "p4a-draft"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;

    // Accountant approval is forbidden even with a valid body.
    let denied = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{draft_id}/counts"),
            serde_json::json!({
                "expected_version": version,
                "lines": [{"variant_id": variant, "counted_quantity": "0"}]
            }),
            Some(&accountant),
            true,
        ),
    )
    .await;
    assert_eq!(denied.status(), StatusCode::OK);
    let counted = json_body(denied).await;
    let counted_version = counted["version"].as_i64().unwrap() as i32;
    let forbidden = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "loss",
            "idempotency_key": "p4a-ap-1"
        }),
        &accountant,
    )
    .await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

    // Owner approval without a reason code is rejected; 'other' needs a note.
    let no_reason = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "other",
            "idempotency_key": "p4a-ap-2"
        }),
        &owner,
    )
    .await;
    assert_eq!(no_reason.status(), StatusCode::BAD_REQUEST);

    // Full shortage exhausts the pool value (10.00, not 3 x 3.33).
    let approved = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": counted_version,
            "period_id": period,
            "reason_code": "loss",
            "note": "counter recount verified",
            "idempotency_key": "p4a-ap-3"
        }),
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
    let session = json_body(approved).await;
    assert!(session["posted_at"].is_string());
    let document_id = session["posted_document_id"].as_str().unwrap().to_string();

    let (qty, value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty, Decimal::ZERO);
    assert_eq!(value, Decimal::ZERO);

    // Loss posts Dr dedicated inventory-loss, Cr accessory inventory.
    let accounts = json_body(get_authed(router.clone(), "/api/accounts", &owner).await).await;
    let loss_id = accounts
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "inventory_loss")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let gain_id = accounts
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "inventory_gain")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let document = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{document_id}"),
            &owner,
        )
        .await,
    )
    .await;
    let lines = document["journal_lines"].as_array().unwrap();
    assert!(
        lines
            .iter()
            .any(|line| line["account_id"] == loss_id && line["debit"] == "10.00")
    );
    assert!(!lines.iter().any(|line| line["account_id"] == gain_id));

    // Posted sessions cannot be approved again; no silent undo via reversal.
    let replay = post(
        router.clone(),
        &format!("/api/stocktakes/{draft_id}/approve"),
        serde_json::json!({
            "expected_version": session["version"].as_i64().unwrap() as i32,
            "period_id": period,
            "reason_code": "loss",
            "note": "counter recount verified",
            "idempotency_key": "p4a-ap-4"
        }),
        &owner,
    )
    .await;
    assert_eq!(replay.status(), StatusCode::CONFLICT);
    let reverse = post(
        router.clone(),
        &format!("/api/documents/{document_id}/reverse"),
        serde_json::json!({"idempotency_key": "p4a-rv-1", "period_id": period}),
        &owner,
    )
    .await;
    assert!(
        reverse.status() == StatusCode::BAD_REQUEST || reverse.status() == StatusCode::CONFLICT
    );

    // Surplus on an empty pool uses the owner-supplied documented unit cost.
    let draft2 = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "Surplus", "idempotency_key": "p4a-draft-2"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft2_id = draft2["id"].as_str().unwrap().to_string();
    let version2 = draft2["version"].as_i64().unwrap() as i32;
    let counted2 = json_body(
        send(
            router.clone(),
            json_request(
                Method::PUT,
                &format!("/api/stocktakes/{draft2_id}/counts"),
                serde_json::json!({
                    "expected_version": version2,
                    "lines": [{"variant_id": variant, "counted_quantity": "2"}]
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    // Without a documented cost the empty-pool surplus is rejected.
    let missing_cost = post(
        router.clone(),
        &format!("/api/stocktakes/{draft2_id}/approve"),
        serde_json::json!({
            "expected_version": counted2["version"].as_i64().unwrap() as i32,
            "period_id": period,
            "reason_code": "found_stock",
            "idempotency_key": "p4a-ap-5"
        }),
        &owner,
    )
    .await;
    assert_eq!(missing_cost.status(), StatusCode::BAD_REQUEST);
    let approval_payload = serde_json::json!({
        "expected_version": counted2["version"].as_i64().unwrap() as i32,
        "period_id": period, "reason_code": "found_stock", "idempotency_key": "p4a-ap-6",
        "surplus_costs": [{"variant_id": variant, "unit_cost": "4.00",
            "supplier_id": "supplier-original", "supplier_lot_code": "LOT-ORIGINAL", "expiry_date": "2099-01-01"}]
    });
    let approved2 = post(
        router.clone(),
        &format!("/api/stocktakes/{draft2_id}/approve"),
        approval_payload.clone(),
        &owner,
    )
    .await;
    assert_eq!(approved2.status(), StatusCode::OK);
    let identical = post(
        router.clone(),
        &format!("/api/stocktakes/{draft2_id}/approve"),
        approval_payload.clone(),
        &owner,
    )
    .await;
    assert_eq!(identical.status(), StatusCode::OK);
    for field in [
        None,
        Some("supplier_id"),
        Some("supplier_lot_code"),
        Some("expiry_date"),
    ] {
        let mut retry = approval_payload.clone();
        if let Some(field) = field {
            retry["surplus_costs"][0][field] = serde_json::json!(if field == "expiry_date" {
                "2099-02-02"
            } else {
                "changed"
            });
        } else {
            retry["surplus_costs"][0]["supplier_lot_code"] = serde_json::json!(" LOT-ORIGINAL ");
            retry["surplus_costs"][0]["supplier_id"] = serde_json::json!(" supplier-original ");
        }
        let response = post(
            router.clone(),
            &format!("/api/stocktakes/{draft2_id}/approve"),
            retry,
            &owner,
        )
        .await;
        assert_eq!(
            response.status(),
            if field.is_none() {
                StatusCode::OK
            } else {
                StatusCode::CONFLICT
            }
        );
    }
    let (qty2, value2) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty2, Decimal::new(2, 0));
    assert_eq!(value2, Decimal::new(800, 2));
    let document2_id = json_body(approved2).await["posted_document_id"]
        .as_str()
        .unwrap()
        .to_string();
    let document2 = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{document2_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert!(
        document2["journal_lines"]
            .as_array()
            .unwrap()
            .iter()
            .any(|line| line["account_id"] == gain_id && line["credit"] == "8.00")
    );

    // Stale sessions refuse approval until rebase plus confirmed recount.
    let draft3 = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "Stale", "idempotency_key": "p4a-draft-3"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft3_id = draft3["id"].as_str().unwrap().to_string();
    let version3 = draft3["version"].as_i64().unwrap() as i32;
    let counted3 = json_body(
        send(
            router.clone(),
            json_request(
                Method::PUT,
                &format!("/api/stocktakes/{draft3_id}/counts"),
                serde_json::json!({
                    "expected_version": version3,
                    "lines": [{"variant_id": variant, "counted_quantity": "2"}]
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    purchase_qty(
        router.clone(),
        "p4a-po-3",
        &period,
        &supplier,
        &variant,
        "1",
        "4.00",
        "4.00",
        &owner,
    )
    .await;
    let stale_approve = post(
        router.clone(),
        &format!("/api/stocktakes/{draft3_id}/approve"),
        serde_json::json!({
            "expected_version": counted3["version"].as_i64().unwrap() as i32,
            "period_id": period,
            "reason_code": "count_correction",
            "idempotency_key": "p4a-ap-7"
        }),
        &owner,
    )
    .await;
    assert_eq!(stale_approve.status(), StatusCode::CONFLICT);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn standalone_adjustments_and_transfer_lifecycle_conserve_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let staff = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "books",
                "password": "accountant-pass-1",
                "role": "accountant"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(staff.status(), StatusCode::CREATED);
    let accountant = login(router.clone(), "books", "accountant-pass-1").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-TRANSFER").await;
    let period = make_period(router.clone(), &owner, "2026-09-p4b").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-2", "name": "Branch counter"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Owner-only standalone adjustments; accountants are forbidden.
    let denied_adjust = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "p4b-adj-denied",
            "period_id": period,
            "reason_code": "damage",
            "lines": [{"variant_id": variant, "quantity_change": "-1"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(denied_adjust.status(), StatusCode::FORBIDDEN);

    purchase_qty(
        router.clone(),
        "p4b-po-1",
        &period,
        &supplier,
        &variant,
        "10",
        "10.00",
        "100.00",
        &owner,
    )
    .await;
    let damage = json_body(
        post(
            router.clone(),
            "/api/inventory/adjustments",
            serde_json::json!({
                "idempotency_key": "p4b-adj-1",
                "period_id": period,
                "reason_code": "damage",
                "note": "two broken units",
                "lines": [{"variant_id": variant, "quantity_change": "-2"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(damage["lines"].as_array().unwrap().len(), 1);
    let (qty, value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty, Decimal::new(8, 0));
    assert_eq!(value, Decimal::new(8000, 2));

    // Drafts move nothing and are cancellable.
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "note": "restock",
                "idempotency_key": "p4b-tr-1",
                "lines": [{"variant_id": variant, "quantity": "4"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    assert_eq!(draft["status"].as_str().unwrap(), "draft");
    let (qty_before, _) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty_before, Decimal::new(8, 0));

    // Dispatch removes source availability into explicit transit.
    let dispatched = json_body(
        post(
            router.clone(),
            &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
            serde_json::json!({"idempotency_key": "p4b-dispatch-1"}),
            &accountant,
        )
        .await,
    )
    .await;
    assert_eq!(dispatched["status"].as_str().unwrap(), "dispatched");
    let (source_qty, source_value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(source_qty, Decimal::new(4, 0));
    assert_eq!(source_value, Decimal::new(4000, 2));
    let transit = location_id(&locations(router.clone(), &owner).await, "TRANSIT");
    let (transit_qty, transit_value) = pool_qty(&pool, &variant, &transit).await;
    assert_eq!(transit_qty, Decimal::new(4, 0));
    assert_eq!(transit_value, Decimal::new(4000, 2));

    // Transit cannot be used as a transfer endpoint.
    let transit_endpoint = post(
        router.clone(),
        "/api/inventory/transfers",
        serde_json::json!({
            "source_location_id": transit,
            "dest_location_id": branch,
            "idempotency_key": "p4b-tr-transit",
            "lines": [{"variant_id": variant, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(transit_endpoint.status(), StatusCode::BAD_REQUEST);

    // Partial receipt carries exact source value into the destination average.
    let received = json_body(
        post(
            router.clone(),
            &format!("/api/inventory/transfers/{transfer_id}/receive"),
            serde_json::json!({
                "idempotency_key": "p4b-receive-1",
                "lines": [{"variant_id": variant, "quantity": "1.5"}]
            }),
            &accountant,
        )
        .await,
    )
    .await;
    assert_eq!(received["status"].as_str().unwrap(), "partially_received");
    let (dest_qty, dest_value) = pool_qty(&pool, &variant, &branch).await;
    assert_eq!(dest_qty, Decimal::new(15, 1));
    assert_eq!(dest_value, Decimal::new(1500, 2));
    assert_eq!(
        sell_on_hand(router.clone(), &owner, &variant).await,
        "4.0000"
    );

    // Over-receipt beyond the undelivered remainder is rejected.
    let over = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "p4b-receive-over",
            "lines": [{"variant_id": variant, "quantity": "3"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(over.status(), StatusCode::CONFLICT);

    // Undelivered remainder may return to source at carried value.
    let returned = json_body(
        post(
            router.clone(),
            &format!("/api/inventory/transfers/{transfer_id}/return"),
            serde_json::json!({
                "idempotency_key": "p4b-return-1",
                "lines": [{"variant_id": variant, "quantity": "1"}]
            }),
            &accountant,
        )
        .await,
    )
    .await;
    assert_eq!(returned["status"].as_str().unwrap(), "partially_received");
    let (source_qty2, source_value2) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(source_qty2, Decimal::new(5, 0));
    assert_eq!(source_value2, Decimal::new(5000, 2));

    // Transit loss needs the owner plus a reason; accountants are forbidden.
    let loss_denied = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/loss"),
        serde_json::json!({
            "idempotency_key": "p4b-loss-denied",
            "period_id": period,
            "reason_code": "loss",
            "lines": [{"variant_id": variant, "quantity": "1.5"}]
        }),
        &accountant,
    )
    .await;
    assert_eq!(loss_denied.status(), StatusCode::FORBIDDEN);
    let loss = json_body(
        post(
            router.clone(),
            &format!("/api/inventory/transfers/{transfer_id}/loss"),
            serde_json::json!({
                "idempotency_key": "p4b-loss-1",
                "period_id": period,
                "reason_code": "loss",
                "note": "courier confirmed breakage",
                "lines": [{"variant_id": variant, "quantity": "1.5"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(loss["status"].as_str().unwrap(), "closed");

    // Value conservation: source + dest + loss == pre-transfer pool value.
    let (final_source_qty, final_source_value) = pool_qty(&pool, &variant, &main).await;
    let (final_dest_qty, final_dest_value) = pool_qty(&pool, &variant, &branch).await;
    let (final_transit_qty, final_transit_value) = pool_qty(&pool, &variant, &transit).await;
    assert_eq!(final_source_qty, Decimal::new(5, 0));
    assert_eq!(final_dest_qty, Decimal::new(15, 1));
    assert_eq!(final_transit_qty, Decimal::ZERO);
    assert_eq!(final_transit_value, Decimal::ZERO);
    assert_eq!(
        final_source_value + final_dest_value,
        Decimal::new(6500, 2),
        "80.00 pre-transfer pool minus 15.00 transit loss"
    );

    // Closed transfers reject further legs; stock moves back only via a new
    // reverse-direction transfer.
    let late_receive = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "p4b-receive-late",
            "lines": [{"variant_id": variant, "quantity": "0.5"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(late_receive.status(), StatusCode::CONFLICT);

    // Dispatching more than source availability is rejected: no negatives.
    let short = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": branch,
                "dest_location_id": main,
                "idempotency_key": "p4b-tr-short",
                "lines": [{"variant_id": variant, "quantity": "9"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let short_id = short["id"].as_str().unwrap().to_string();
    let short_dispatch = post(
        router.clone(),
        &format!("/api/inventory/transfers/{short_id}/dispatch"),
        serde_json::json!({"idempotency_key": "p4b-dispatch-short"}),
        &owner,
    )
    .await;
    assert_eq!(short_dispatch.status(), StatusCode::CONFLICT);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn device_transfers_move_atomically_with_location() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product}/variants"),
                serde_json::json!({
                    "sku": "P4-DEVICE",
                    "name": "Phase4 phone",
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
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let period = make_period(router.clone(), &owner, "2026-09-p4c").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-3", "name": "Device branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();

    let bought = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "p4c-po-1",
            "period_id": period,
            "party_id": supplier,
            "source": "supplier",
            "devices": [{
                "variant_id": variant,
                "condition": "new",
                "unit_cost": "500.00",
                "identifiers": [{"identifier_type": "imei", "value": "490154203237518"}]
            }],
            "accessories": [],
            "settlements": [{"method": "on_account", "amount": "500.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(bought.status(), StatusCode::CREATED);
    let purchase = json_body(bought).await;
    let purchase_id = purchase["id"].as_str().unwrap();
    let device_id: String = sqlx::query_scalar("SELECT id FROM devices WHERE variant_id = $1")
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("device id");

    // Accept at MAIN before moving the device; fulfillment must still enforce
    // current-shop stock truth when it eventually posts.
    use crate::domain::sales_work::{
        SalesWorkAccept, accept_sales_work, create_sales_work, fulfill_sales_work, get_sales_work,
    };
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let customer = make_party(router.clone(), &owner, false).await;
    let order = create_sales_work(
        &pool,
        &actor,
        true,
        serde_json::from_value(serde_json::json!({
            "idempotency_key": "p4c-device-order", "kind": "sales_order", "party_id": customer,
            "lines": [{"kind": "device", "device_id": device_id, "unit_price": "600.00"}]
        }))
        .unwrap(),
    )
    .await
    .unwrap();
    let fresh = get_sales_work(&pool, &order.id).await.unwrap();
    let accepted = accept_sales_work(
        &pool,
        &actor,
        &order.id,
        SalesWorkAccept {
            expected_version: fresh.version,
            revalidation_token: fresh.revalidation_token,
            price_action: "keep".into(),
        },
    )
    .await
    .unwrap();

    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "p4c-tr-1",
                "lines": [{
                    "variant_id": variant,
                    "device_id": device_id,
                    "quantity": "1"
                }]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();

    let dispatched = json_body(
        post(
            router.clone(),
            &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
            serde_json::json!({"idempotency_key": "p4c-dispatch-1"}),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(dispatched["status"].as_str().unwrap(), "dispatched");
    let in_transit: (String, String) =
        sqlx::query_as("SELECT status, location_id FROM devices WHERE id = $1")
            .bind(&device_id)
            .fetch_one(&pool)
            .await
            .expect("device row");
    let transit = location_id(&locations(router.clone(), &owner).await, "TRANSIT");
    assert_eq!(in_transit.0, "in_transit");
    assert_eq!(in_transit.1, transit);

    // A device in transit cannot be sold: no available device exists at MAIN.
    let received = json_body(
        post(
            router.clone(),
            &format!("/api/inventory/transfers/{transfer_id}/receive"),
            serde_json::json!({
                "idempotency_key": "p4c-receive-1",
                "lines": [{
                    "variant_id": variant,
                    "device_id": device_id,
                    "quantity": "1"
                }]
            }),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(received["status"].as_str().unwrap(), "received");
    let at_dest: (String, String, Decimal) =
        sqlx::query_as("SELECT status, location_id, current_cost FROM devices WHERE id = $1")
            .bind(&device_id)
            .fetch_one(&pool)
            .await
            .expect("device row");
    assert_eq!(at_dest.0, "available");
    assert_eq!(at_dest.1, branch);
    assert_eq!(at_dest.2, Decimal::new(50000, 2));
    // Available at the branch is not sellable at this till.
    assert_eq!(
        sell_on_hand(router.clone(), &owner, &variant).await,
        "0.0000"
    );

    let before: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM stock_cost_events), (SELECT COUNT(*) FROM journals)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let balances_before: Vec<(String, Decimal, Decimal)> = sqlx::query_as(
        "SELECT location_id, SUM(quantity), SUM(value_amount) FROM stock_cost_events WHERE device_id=$1 GROUP BY location_id ORDER BY location_id",
    ).bind(&device_id).fetch_all(&pool).await.unwrap();
    let documents_before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    let remote_sale = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "p4c-remote-sale", "period_id": period, "party_id": customer,
            "lines": [{"kind": "device", "device_id": device_id, "unit_price": "600.00"}],
            "settlements": [{"method": "on_account", "amount": "600.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(remote_sale.status(), StatusCode::CONFLICT);
    assert!(
        json_body(remote_sale)
            .await
            .to_string()
            .contains("not at this location")
    );
    let remote_fulfillment = fulfill_sales_work(
        &pool,
        &actor,
        &order.id,
        serde_json::from_value(serde_json::json!({
            "idempotency_key": "p4c-remote-fulfillment", "expected_version": accepted.version,
            "period_id": period,
            "lines": [{"work_line_id": accepted.lines[0].id, "quantity": "1"}],
            "settlements": [{"method": "on_account", "amount": "600.00"}]
        }))
        .unwrap(),
    )
    .await
    .expect_err("remote device fulfillment rejected");
    assert_eq!(remote_fulfillment.status, StatusCode::CONFLICT);
    assert!(format!("{remote_fulfillment:?}").contains("not at this location"));
    let unchanged_order = get_sales_work(&pool, &order.id).await.unwrap();
    assert_eq!(unchanged_order.version, accepted.version);
    assert_eq!(unchanged_order.status, "accepted");

    let supplier_return = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "p4c-return-moved-intake",
            "period_id": period,
            "original_purchase_id": purchase_id,
            "devices": [{"device_id": device_id}],
            "settlements": [{"method": "on_account", "amount": "500.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(supplier_return.status(), StatusCode::CONFLICT);
    assert!(
        json_body(supplier_return)
            .await
            .to_string()
            .contains("location it was bought into")
    );
    let documents_after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(documents_before, documents_after);
    let reversal = post(
        router.clone(),
        &format!("/api/documents/{purchase_id}/reverse"),
        serde_json::json!({"idempotency_key": "p4c-reverse-moved-intake", "period_id": period}),
        &owner,
    )
    .await;
    assert_eq!(reversal.status(), StatusCode::CONFLICT);
    assert!(
        json_body(reversal)
            .await
            .to_string()
            .contains("devices were already moved or sold")
    );
    let after: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM stock_cost_events), (SELECT COUNT(*) FROM journals)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(before, after);
    let unchanged: (String, String, Decimal) =
        sqlx::query_as("SELECT status, location_id, current_cost FROM devices WHERE id = $1")
            .bind(&device_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(unchanged, at_dest);
    let balances: Vec<(String, Decimal, Decimal)> = sqlx::query_as(
        "SELECT location_id, SUM(quantity), SUM(value_amount) FROM stock_cost_events WHERE device_id=$1 GROUP BY location_id ORDER BY location_id"
    ).bind(&device_id).fetch_all(&pool).await.unwrap();
    assert_eq!(balances, balances_before);
    for (location, quantity, value) in balances {
        assert_eq!(
            quantity,
            if location == branch {
                Decimal::ONE
            } else {
                Decimal::ZERO
            }
        );
        assert_eq!(
            value,
            if location == branch {
                Decimal::new(50000, 2)
            } else {
                Decimal::ZERO
            }
        );
    }

    // Device identity is never duplicated by the move.
    let duplicates: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM device_identifiers
         WHERE identifier_type = 'imei' AND value = '490154203237518'",
    )
    .fetch_one(&pool)
    .await
    .expect("identifier count");
    assert_eq!(duplicates, 1);
}

async fn put_counts(
    router: axum::Router,
    session: &str,
    version: i32,
    lines: serde_json::Value,
    user: &SessionCookies,
    confirmed: bool,
) -> axum::response::Response {
    send(
        router,
        json_request(
            Method::PUT,
            &format!("/api/stocktakes/{session}/counts"),
            serde_json::json!({
                "expected_version": version,
                "recount_confirmed": confirmed,
                "lines": lines
            }),
            Some(user),
            true,
        ),
    )
    .await
}

async fn approve(
    router: axum::Router,
    session: &str,
    version: i32,
    period: &str,
    key: &str,
    user: &SessionCookies,
) -> axum::response::Response {
    post(
        router,
        &format!("/api/stocktakes/{session}/approve"),
        serde_json::json!({
            "expected_version": version,
            "period_id": period,
            "reason_code": "count_correction",
            "note": "review fix regression",
            "idempotency_key": key
        }),
        user,
    )
    .await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn transfer_mixed_return_then_receive_conserves_carried_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-MIX").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix1").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-9", "name": "Fix branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let transit = location_id(&locations(router.clone(), &owner).await, "TRANSIT");

    purchase_qty(
        router.clone(),
        "fix1-po",
        &period,
        &supplier,
        &variant,
        "4",
        "10.00",
        "40.00",
        &owner,
    )
    .await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "fix1-tr",
                "lines": [{"variant_id": variant, "quantity": "4"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "fix1-dispatch"}),
        &owner,
    )
    .await;
    // Return 1 unit first, then receive the remaining 3: the receipt must
    // carry 30.00, not the full 40.00.
    post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/return"),
        serde_json::json!({
            "idempotency_key": "fix1-return",
            "lines": [{"variant_id": variant, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    let received = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "fix1-receive",
            "lines": [{"variant_id": variant, "quantity": "3"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(received.status(), StatusCode::OK);
    let (_, dest_value) = pool_qty(&pool, &variant, &branch).await;
    assert_eq!(dest_value, Decimal::new(3000, 2));
    let (transit_qty, transit_value) = pool_qty(&pool, &variant, &transit).await;
    assert_eq!(transit_qty, Decimal::ZERO);
    assert_eq!(transit_value, Decimal::ZERO);
    let (source_qty, source_value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(source_qty, Decimal::new(1, 0));
    assert_eq!(source_value, Decimal::new(1000, 2));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn transfer_tiny_pool_never_over_allocates() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-TINY").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix2").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-8", "name": "Tiny branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Pool of 3 units worth exactly 0.05 (rounded average 0.02, so a
    // rounded-unit allocation of the 2.9-unit leg would exceed the total).
    purchase_qty(
        router.clone(),
        "fix2-po-a",
        &period,
        &supplier,
        &variant,
        "2",
        "0.02",
        "0.04",
        &owner,
    )
    .await;
    purchase_qty(
        router.clone(),
        "fix2-po-b",
        &period,
        &supplier,
        &variant,
        "1",
        "0.01",
        "0.01",
        &owner,
    )
    .await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "fix2-tr",
                "lines": [{"variant_id": variant, "quantity": "3"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "fix2-dispatch"}),
        &owner,
    )
    .await;
    let first = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "fix2-r1",
            "lines": [{"variant_id": variant, "quantity": "2.9"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(first.status(), StatusCode::OK);
    let (_, dest_value) = pool_qty(&pool, &variant, &branch).await;
    assert_eq!(dest_value, Decimal::new(5, 2));
    // The 0.1-unit remainder carries zero value; settling it as loss must
    // still post atomically through a journal shell.
    let loss = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/loss"),
        serde_json::json!({
            "idempotency_key": "fix2-loss",
            "period_id": period,
            "reason_code": "loss",
            "note": "dust remainder",
            "lines": [{"variant_id": variant, "quantity": "0.1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(loss.status(), StatusCode::OK);
    let lost_view = json_body(loss).await;
    assert_eq!(lost_view["status"].as_str().unwrap(), "closed");
    let (transit_qty, transit_value) = pool_qty(
        &pool,
        &variant,
        &location_id(&locations(router.clone(), &owner).await, "TRANSIT"),
    )
    .await;
    assert_eq!(transit_qty, Decimal::ZERO);
    assert_eq!(transit_value, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn transfer_final_leg_retry_replays_idempotently() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-REPLAY").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix3").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-7", "name": "Replay branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();

    purchase_qty(
        router.clone(),
        "fix3-po",
        &period,
        &supplier,
        &variant,
        "2",
        "5.00",
        "10.00",
        &owner,
    )
    .await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "fix3-tr",
                "lines": [{"variant_id": variant, "quantity": "2"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "fix3-dispatch"}),
        &owner,
    )
    .await;
    let first = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "fix3-receive",
            "lines": [{"variant_id": variant, "quantity": "2"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(first.status(), StatusCode::OK);
    // Retrying the successful final leg replays instead of conflicting.
    let retry = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "fix3-receive",
            "lines": [{"variant_id": variant, "quantity": "2"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(retry.status(), StatusCode::OK);
    // Same key with different quantities mismatches instead of succeeding.
    let changed = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "fix3-receive",
            "lines": [{"variant_id": variant, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(changed.status(), StatusCode::CONFLICT);
    let _ = pool;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn posted_stocktake_rejects_counts_and_rebase() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let staff = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "books",
                "password": "accountant-pass-1",
                "role": "accountant"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(staff.status(), StatusCode::CREATED);
    let accountant = login(router.clone(), "books", "accountant-pass-1").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-POSTED").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix4").await;
    purchase_qty(
        router.clone(),
        "fix4-po",
        &period,
        &supplier,
        &variant,
        "2",
        "5.00",
        "10.00",
        &owner,
    )
    .await;

    // Zero-variance session: count exact, approve, then mutations refuse.
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "exact", "idempotency_key": "fix4-draft"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;
    let counted = json_body(
        put_counts(
            router.clone(),
            &draft_id,
            version,
            serde_json::json!([{"variant_id": variant, "counted_quantity": "2"}]),
            &owner,
            false,
        )
        .await,
    )
    .await;
    let version = counted["version"].as_i64().unwrap() as i32;
    let approved = approve(
        router.clone(),
        &draft_id,
        version,
        &period,
        "fix4-approve",
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
    let posted_version = json_body(approved).await["version"].as_i64().unwrap() as i32;

    for user in [&owner, &accountant] {
        let recount = put_counts(
            router.clone(),
            &draft_id,
            posted_version,
            serde_json::json!([{"variant_id": variant, "counted_quantity": "1"}]),
            user,
            false,
        )
        .await;
        assert_eq!(recount.status(), StatusCode::CONFLICT);
        let rebase = post(
            router.clone(),
            &format!("/api/stocktakes/{draft_id}/rebase"),
            serde_json::json!({"expected_version": posted_version}),
            user,
        )
        .await;
        assert_eq!(rebase.status(), StatusCode::CONFLICT);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn partial_recount_confirmation_blocks_approval() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant_a = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-RA").await;
    let variant_b = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-RB").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix5").await;
    purchase_qty(
        router.clone(),
        "fix5-po-a",
        &period,
        &supplier,
        &variant_a,
        "2",
        "5.00",
        "10.00",
        &owner,
    )
    .await;
    purchase_qty(
        router.clone(),
        "fix5-po-b",
        &period,
        &supplier,
        &variant_b,
        "3",
        "4.00",
        "12.00",
        &owner,
    )
    .await;

    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "two lines", "idempotency_key": "fix5-draft"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;
    let counted = json_body(
        put_counts(
            router.clone(),
            &draft_id,
            version,
            serde_json::json!([
                {"variant_id": variant_a, "counted_quantity": "2"},
                {"variant_id": variant_b, "counted_quantity": "3"}
            ]),
            &owner,
            false,
        )
        .await,
    )
    .await;
    let version = counted["version"].as_i64().unwrap() as i32;
    // Intervening movement forces a rebase with outstanding recount work.
    purchase_qty(
        router.clone(),
        "fix5-po-c",
        &period,
        &supplier,
        &variant_a,
        "1",
        "5.00",
        "5.00",
        &owner,
    )
    .await;
    let rebased = json_body(
        post(
            router.clone(),
            &format!("/api/stocktakes/{draft_id}/rebase"),
            serde_json::json!({"expected_version": version}),
            &owner,
        )
        .await,
    )
    .await;
    let version = rebased["version"].as_i64().unwrap() as i32;
    // Confirming only one retained line must not clear the recount flag.
    let partial = json_body(
        put_counts(
            router.clone(),
            &draft_id,
            version,
            serde_json::json!([{"variant_id": variant_a, "counted_quantity": "3"}]),
            &owner,
            true,
        )
        .await,
    )
    .await;
    assert!(partial["recount_required"].as_bool().unwrap());
    let version = partial["version"].as_i64().unwrap() as i32;
    let blocked = approve(
        router.clone(),
        &draft_id,
        version,
        &period,
        "fix5-blocked",
        &owner,
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::CONFLICT);
    // Confirming every line unblocks approval.
    let full = json_body(
        put_counts(
            router.clone(),
            &draft_id,
            version,
            serde_json::json!([
                {"variant_id": variant_a, "counted_quantity": "3"},
                {"variant_id": variant_b, "counted_quantity": "3"}
            ]),
            &owner,
            true,
        )
        .await,
    )
    .await;
    assert!(!full["recount_required"].as_bool().unwrap());
    let version = full["version"].as_i64().unwrap() as i32;
    let approved = approve(
        router.clone(),
        &draft_id,
        version,
        &period,
        "fix5-approve",
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn zero_value_adjustment_posts_stock_without_invented_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-ZERO").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix6").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");

    // A fractional shortage whose issue value rounds to QAR0.00 posts
    // atomically: stock moves, the journal stays a valueless shell.
    purchase_qty(
        router.clone(),
        "fix6-po",
        &period,
        &supplier,
        &variant,
        "10000",
        "0.01",
        "100.00",
        &owner,
    )
    .await;
    let posted = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "fix6-adj",
            "period_id": period,
            "reason_code": "damage",
            "note": "dust-level breakage",
            "lines": [{"variant_id": variant, "quantity_change": "-0.0001"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(posted.status(), StatusCode::CREATED);
    let view = json_body(posted).await;
    assert_eq!(
        view["lines"].as_array().unwrap()[0]["value_amount"]
            .as_str()
            .unwrap(),
        "0.00"
    );
    let (qty, value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty, Decimal::new(99999999, 4));
    assert_eq!(value, Decimal::new(10000, 2));
    // The journal is a shell: no financial lines, no invented value.
    let document_id = view["document_id"].as_str().unwrap().to_string();
    let document = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{document_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert!(document["journal_lines"].as_array().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn zero_variance_approval_requires_open_period() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-PERIOD").await;
    let open_period = make_period(router.clone(), &owner, "2026-09-fix7").await;
    let closed_period = json_body(
        post(
            router.clone(),
            "/api/periods",
            serde_json::json!({
                "name": "1900-closed-fixture",
                "starts_on": "1900-01-01",
                "ends_on": "1900-12-31"
            }),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let close = post(
        router.clone(),
        &format!("/api/periods/{closed_period}/close"),
        serde_json::json!({}),
        &owner,
    )
    .await;
    assert_eq!(close.status(), StatusCode::OK);

    purchase_qty(
        router.clone(),
        "fix7-po",
        &open_period,
        &supplier,
        &variant,
        "2",
        "5.00",
        "10.00",
        &owner,
    )
    .await;
    // Exact count: zero variance, so approval moves no stock or value.
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "exact", "idempotency_key": "fix7-draft"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;
    let counted = json_body(
        put_counts(
            router.clone(),
            &draft_id,
            version,
            serde_json::json!([{"variant_id": variant, "counted_quantity": "2"}]),
            &owner,
            false,
        )
        .await,
    )
    .await;
    let version = counted["version"].as_i64().unwrap() as i32;

    async fn approve_with_period(
        router: axum::Router,
        session: &str,
        version: i32,
        period: &str,
        key: &str,
        user: &SessionCookies,
    ) -> axum::response::Response {
        post(
            router,
            &format!("/api/stocktakes/{session}/approve"),
            serde_json::json!({
                "expected_version": version,
                "period_id": period,
                "reason_code": "count_correction",
                "note": "verified",
                "idempotency_key": key
            }),
            user,
        )
        .await
    }
    // Closed and nonexistent periods refuse even valueless approval.
    let closed = approve_with_period(
        router.clone(),
        &draft_id,
        version,
        &closed_period,
        "fix7-closed",
        &owner,
    )
    .await;
    assert_eq!(closed.status(), StatusCode::CONFLICT);
    let missing = approve_with_period(
        router.clone(),
        &draft_id,
        version,
        "00000000-0000-4000-8000-000000000000",
        "fix7-missing",
        &owner,
    )
    .await;
    assert_eq!(missing.status(), StatusCode::CONFLICT);
    // The open period approves with no stock or ledger effect.
    let approved = approve_with_period(
        router.clone(),
        &draft_id,
        version,
        &open_period,
        "fix7-ok",
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
    let session = json_body(approved).await;
    assert!(session["posted_document_id"].is_null());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn deactivated_destination_blocks_dispatch_and_receipt() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-FIX-LOC").await;
    let period = make_period(router.clone(), &owner, "2026-09-fix8").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    async fn make_branch(router: axum::Router, owner: &SessionCookies, code: &str) -> String {
        json_body(
            post(
                router,
                "/api/inventory/locations",
                serde_json::json!({"code": code, "name": format!("Fix location {code}")}),
                owner,
            )
            .await,
        )
        .await["id"]
            .as_str()
            .unwrap()
            .to_string()
    }
    async fn deactivate(router: axum::Router, owner: &SessionCookies, id: &str) -> u16 {
        send(
            router,
            json_request(
                Method::PATCH,
                &format!("/api/inventory/locations/{id}"),
                serde_json::json!({"is_active": false}),
                Some(owner),
                true,
            ),
        )
        .await
        .status()
        .as_u16()
    }
    let branch = make_branch(router.clone(), &owner, "DOHA-6").await;

    purchase_qty(
        router.clone(),
        "fix8-po",
        &period,
        &supplier,
        &variant,
        "4",
        "10.00",
        "40.00",
        &owner,
    )
    .await;
    // Dispatch first, then deactivate the empty destination: receipt must
    // refuse to create inventory at an inactive location.
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "fix8-tr",
                "lines": [{"variant_id": variant, "quantity": "2"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    let dispatched = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "fix8-dispatch"}),
        &owner,
    )
    .await;
    assert_eq!(dispatched.status(), StatusCode::OK);
    assert_eq!(deactivate(router.clone(), &owner, &branch).await, 200);
    let received = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "fix8-receive",
            "lines": [{"variant_id": variant, "quantity": "2"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(received.status(), StatusCode::BAD_REQUEST);
    // The remainder can still return to the active source.
    let returned = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/return"),
        serde_json::json!({
            "idempotency_key": "fix8-return",
            "lines": [{"variant_id": variant, "quantity": "2"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::OK);

    // Deactivation before dispatch blocks the dispatch itself.
    let branch2 = make_branch(router.clone(), &owner, "DOHA-5").await;
    let draft2 = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch2,
                "idempotency_key": "fix8-tr2",
                "lines": [{"variant_id": variant, "quantity": "1"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer2_id = draft2["id"].as_str().unwrap().to_string();
    assert_eq!(deactivate(router.clone(), &owner, &branch2).await, 200);
    let blocked = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer2_id}/dispatch"),
        serde_json::json!({"idempotency_key": "fix8-dispatch2"}),
        &owner,
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::BAD_REQUEST);
    let _ = pool;
}

async fn tiny_pool(
    router: axum::Router,
    pool: &sqlx::PgPool,
    owner: &SessionCookies,
    sku: &str,
    period_name: &str,
) -> (String, String, String, String) {
    let supplier = make_party(router.clone(), owner, true).await;
    let product = make_product(router.clone(), owner).await;
    let variant = make_qty_variant(router.clone(), owner, &product, sku).await;
    let period = make_period(router.clone(), owner, period_name).await;
    // 3 units worth exactly 0.05 at rounded average 0.02: unbounded
    // pro-rata would issue 0.06 for 2.9 units.
    purchase_qty(
        router.clone(),
        &format!("{sku}-a"),
        &period,
        &supplier,
        &variant,
        "2",
        "0.02",
        "0.04",
        owner,
    )
    .await;
    purchase_qty(
        router.clone(),
        &format!("{sku}-b"),
        &period,
        &supplier,
        &variant,
        "1",
        "0.01",
        "0.01",
        owner,
    )
    .await;
    let main = location_id(&locations(router.clone(), owner).await, "MAIN");
    let _ = pool;
    (supplier, variant, period, main)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn partial_dispatch_bounds_issue_by_pool_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let (_, variant, _, main) = tiny_pool(
        router.clone(),
        &pool,
        &owner,
        "P4-FIX-SRC-D",
        "2026-09-fix9",
    )
    .await;
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-4", "name": "Source bound branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "fix9-tr",
                "lines": [{"variant_id": variant, "quantity": "2.9"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    let dispatched = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "fix9-dispatch"}),
        &owner,
    )
    .await;
    assert_eq!(dispatched.status(), StatusCode::OK);
    // Carried value is bounded by the pool: 0.05, not 0.06.
    assert_eq!(
        json_body(dispatched).await["lines"].as_array().unwrap()[0]["carried_value"]
            .as_str()
            .unwrap(),
        "0.05"
    );
    let (source_qty, source_value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(source_qty, Decimal::new(1, 1));
    assert_eq!(source_value, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn partial_adjustment_shortage_bounds_issue_by_pool_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let (_, variant, period, main) = tiny_pool(
        router.clone(),
        &pool,
        &owner,
        "P4-FIX-SRC-A",
        "2026-09-fix10",
    )
    .await;
    let posted = post(
        router.clone(),
        "/api/inventory/adjustments",
        serde_json::json!({
            "idempotency_key": "fix10-adj",
            "period_id": period,
            "reason_code": "damage",
            "note": "bounded shortage",
            "lines": [{"variant_id": variant, "quantity_change": "-2.9"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(posted.status(), StatusCode::CREATED);
    assert_eq!(
        json_body(posted).await["lines"].as_array().unwrap()[0]["value_amount"]
            .as_str()
            .unwrap(),
        "-0.05"
    );
    let (qty, value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty, Decimal::new(1, 1));
    assert_eq!(value, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn stocktake_shortage_bounds_issue_by_pool_value() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let (_, variant, period, main) = tiny_pool(
        router.clone(),
        &pool,
        &owner,
        "P4-FIX-SRC-S",
        "2026-09-fix11",
    )
    .await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/stocktakes",
            serde_json::json!({"note": "tiny", "idempotency_key": "fix11-draft"}),
            &owner,
        )
        .await,
    )
    .await;
    let draft_id = draft["id"].as_str().unwrap().to_string();
    let version = draft["version"].as_i64().unwrap() as i32;
    let counted = json_body(
        put_counts(
            router.clone(),
            &draft_id,
            version,
            serde_json::json!([{"variant_id": variant, "counted_quantity": "0.1"}]),
            &owner,
            false,
        )
        .await,
    )
    .await;
    let version = counted["version"].as_i64().unwrap() as i32;
    let approved = approve(
        router.clone(),
        &draft_id,
        version,
        &period,
        "fix11-ok",
        &owner,
    )
    .await;
    assert_eq!(approved.status(), StatusCode::OK);
    let (qty, value) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(qty, Decimal::new(1, 1));
    assert_eq!(value, Decimal::ZERO);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn migration_36_preserves_occupied_account_and_transit_codes() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let crate::db::DatabaseState::Configured(pool) =
        crate::db::connect_database(Some(&postgres.url))
    else {
        panic!("owned database URL must parse");
    };
    // Follow actual startup: control migrations precede business upgrades.
    crate::ensure_control_schema(&postgres.url).await.unwrap();
    let migrator = sqlx::migrate!("./migrations");
    migrator.run_to(35, &pool).await.unwrap();
    sqlx::raw_sql("INSERT INTO accounts (id,code,name,nature,report_group,account_purpose)
        VALUES ('acct-6200','6200','User expense','expense','operating_expenses','user_expense'),
               ('acct-4200','4200','User income','revenue','income','user_income'),
               ('occupied-fallback','6200-1','Other expense','expense','operating_expenses','other_expense');
        INSERT INTO inventory_locations (id,code,name) VALUES
            ('user-transit','TRANSIT','User warehouse'), ('user-fallback','TRANSIT-1','In transit');")
        .execute(&pool).await.unwrap();
    let accounts_before: Vec<serde_json::Value> =
        sqlx::query_scalar("SELECT to_jsonb(a) FROM accounts a ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    let locations_before: Vec<serde_json::Value> =
        sqlx::query_scalar("SELECT to_jsonb(l) FROM inventory_locations l ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    migrator.run(&pool).await.unwrap();
    // Repeat seed: must neither skip required purposes nor create duplicates.
    crate::seed::seed(&pool).await.unwrap();
    crate::seed::seed(&pool).await.unwrap();
    let accounts_after: Vec<serde_json::Value> = sqlx::query_scalar("SELECT to_jsonb(a) FROM accounts a WHERE account_purpose IN ('user_expense','user_income','other_expense') ORDER BY id").fetch_all(&pool).await.unwrap();
    assert_eq!(accounts_before, accounts_after);
    let locations_after: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT to_jsonb(l) FROM inventory_locations l WHERE id <> 'loc_transit' ORDER BY id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(locations_before, locations_after);
    let dedicated: Vec<(String, String, bool, bool)> = sqlx::query_as("SELECT account_purpose, code, is_system, manual_posting_allowed FROM accounts WHERE account_purpose IN ('inventory_loss','inventory_gain') ORDER BY account_purpose").fetch_all(&pool).await.unwrap();
    assert_eq!(
        dedicated,
        vec![
            ("inventory_gain".into(), "4200-1".into(), true, false),
            ("inventory_loss".into(), "6200-2".into(), true, false)
        ]
    );
    // Seed independently provisions missing purposes, using the same choices.
    sqlx::query(
        "DELETE FROM accounts WHERE account_purpose IN ('inventory_loss','inventory_gain')",
    )
    .execute(&pool)
    .await
    .unwrap();
    crate::seed::seed(&pool).await.unwrap();
    let reseeded: Vec<(String, String, bool, bool)> = sqlx::query_as("SELECT account_purpose, code, is_system, manual_posting_allowed FROM accounts WHERE account_purpose IN ('inventory_loss','inventory_gain') ORDER BY account_purpose")
        .fetch_all(&pool).await.unwrap();
    assert_eq!(dedicated, reseeded);

    bootstrap_owner(&pool, "upgrade_owner", "upgrade-password-1")
        .await
        .unwrap();
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='upgrade_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::raw_sql("INSERT INTO accounting_periods (id,name,starts_on,ends_on,status) VALUES ('upgrade-period','Upgrade','2026-01-01','2026-12-31','open');
        INSERT INTO products (id,name) VALUES ('upgrade-product','Upgrade product');
        INSERT INTO variants (id,product_id,sku,name,tracking_mode,condition_default) VALUES ('upgrade-variant','upgrade-product','UPGRADE','Upgrade variant','quantity','new');")
        .execute(&pool).await.unwrap();
    for (delta, purpose) in [("1", "inventory_gain"), ("-1", "inventory_loss")] {
        let posted = crate::domain::adjustments::post_standalone_adjustment(
            &pool,
            &actor_id,
            crate::domain::adjustments::StandaloneAdjustmentRequest {
                idempotency_key: format!("upgrade-{purpose}"),
                period_id: "upgrade-period".into(),
                location_id: Some("user-fallback".into()),
                reason_code: "count_correction".into(),
                note: None,
                lines: vec![crate::domain::adjustments::AdjustmentLineInput {
                    variant_id: "upgrade-variant".into(),
                    device_id: None,
                    quantity_change: delta.into(),
                    unit_cost: Some("2.00".into()),
                    supplier_lot_code: None,
                    expiry_date: None,
                    supplier_id: None,
                    shortage_lots: None,
                }],
            },
        )
        .await
        .unwrap();
        let used: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id WHERE jl.journal_id=$1 AND a.account_purpose=$2 AND jl.debit_amount+jl.credit_amount=2")
            .bind(&posted.journal_id).bind(purpose).fetch_one(&pool).await.unwrap();
        assert_eq!(used, 1);
    }
    let user_postings: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM journal_lines WHERE account_id IN ('acct-6200','acct-4200','occupied-fallback')").fetch_one(&pool).await.unwrap();
    assert_eq!(user_postings, 0);
    let transit_code: String =
        sqlx::query_scalar("SELECT code FROM inventory_locations WHERE id='loc_transit'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(transit_code, "TRANSIT-2");
    assert!(
        crate::domain::adjustments::validate_location_selectable("TRANSIT", true, "user-transit")
            .is_ok()
    );
    assert!(
        crate::domain::adjustments::validate_location_selectable(
            &transit_code,
            true,
            "loc_transit"
        )
        .is_err()
    );
    sqlx::query("UPDATE inventory_locations SET is_active=FALSE WHERE id='user-transit'")
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        sqlx::query("UPDATE inventory_locations SET is_active=FALSE WHERE id='loc_transit'")
            .execute(&pool)
            .await
            .is_err()
    );
    pool.close().await;
}

fn decimal_field(value: &serde_json::Value) -> Decimal {
    value.as_str().unwrap().parse().unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn variant_stock_reads_quantity_per_location_for_every_role() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let created_cashier = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "stock_cashier",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(created_cashier.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "stock_cashier", "cashier-pass-1").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-STOCK-READ").await;
    let period = make_period(router.clone(), &owner, "2026-10-stock-read").await;
    let stock_url = format!("/api/variants/{variant}/stock");

    let empty = json_body(get_authed(router.clone(), &stock_url, &cashier).await).await;
    assert_eq!(decimal_field(&empty["total"]), Decimal::ZERO);
    assert_eq!(decimal_field(&empty["in_transit"]), Decimal::ZERO);
    assert_eq!(empty["locations"], serde_json::json!([]));

    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-7", "name": "Stock branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    purchase_qty(
        router.clone(),
        "stock-read-po",
        &period,
        &supplier,
        &variant,
        "4",
        "10.00",
        "40.00",
        &owner,
    )
    .await;
    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "stock-read-tr",
                "lines": [{"variant_id": variant, "quantity": "3"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    let dispatched = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "stock-read-dispatch"}),
        &owner,
    )
    .await;
    assert_eq!(dispatched.status(), StatusCode::OK);
    let received = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "stock-read-receive",
            "lines": [{"variant_id": variant, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(received.status(), StatusCode::OK);

    // One unit stays at MAIN, one reached the branch and two are still moving.
    let response = get_authed(router.clone(), &stock_url, &cashier).await;
    assert_eq!(response.status(), StatusCode::OK);
    let stock = json_body(response).await;
    assert_eq!(stock["variant_id"], variant.as_str());
    assert_eq!(decimal_field(&stock["total"]), Decimal::new(2, 0));
    assert_eq!(decimal_field(&stock["in_transit"]), Decimal::new(2, 0));
    let rows = stock["locations"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["location_id"], main.as_str());
    assert_eq!(rows[0]["is_current"], true);
    assert_eq!(decimal_field(&rows[0]["quantity"]), Decimal::ONE);
    assert_eq!(rows[1]["location_id"], branch.as_str());
    assert_eq!(rows[1]["location_name"], "Stock branch");
    assert_eq!(rows[1]["is_current"], false);
    assert_eq!(decimal_field(&rows[1]["quantity"]), Decimal::ONE);
    // Quantities only: the books-role cost never reaches this read.
    assert!(stock.get("value").is_none());
    assert!(rows[0].get("average_unit_cost").is_none());
    let (main_qty, _) = pool_qty(&pool, &variant, &main).await;
    assert_eq!(main_qty, Decimal::ONE);

    let device_variant = json_body(
        post(
            router.clone(),
            &format!("/api/products/{product}/variants"),
            serde_json::json!({
                "sku": "P4-STOCK-DEVICE",
                "name": "Phase4 device",
                "tracking_mode": "serialized",
                "required_identifier_kind": "imei",
                "condition_default": "new"
            }),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        get_authed(
            router.clone(),
            &format!("/api/variants/{device_variant}/stock"),
            &cashier
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        get_authed(
            router.clone(),
            "/api/variants/missing-variant/stock",
            &cashier
        )
        .await
        .status(),
        StatusCode::NOT_FOUND
    );
    pool.close().await;
}

async fn set_variant_active(
    router: axum::Router,
    variant: &str,
    sku: &str,
    is_active: bool,
    owner: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router,
        json_request(
            Method::PATCH,
            &format!("/api/variants/{variant}"),
            serde_json::json!({
                "sku": sku,
                "name": "Phase4 item",
                "tracking_mode": "quantity",
                "condition_default": "new",
                "is_active": is_active
            }),
            Some(owner),
            true,
        ),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

/// BE-4: an item with stock on hand or in transit cannot be made inactive,
/// and stock already dispatched for an item made inactive (legacy data)
/// can still be received, returned or written off.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn inactive_item_finishes_transfer_and_stocked_item_stays_active() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;

    let supplier = make_party(router.clone(), &owner, true).await;
    let product = make_product(router.clone(), &owner).await;
    let variant = make_qty_variant(router.clone(), &owner, &product, "P4-INACTIVE").await;
    let period = make_period(router.clone(), &owner, "2026-10-inactive").await;
    let main = location_id(&locations(router.clone(), &owner).await, "MAIN");
    let branch = json_body(
        post(
            router.clone(),
            "/api/inventory/locations",
            serde_json::json!({"code": "DOHA-IN", "name": "Inactive branch"}),
            &owner,
        )
        .await,
    )
    .await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let transit = location_id(&locations(router.clone(), &owner).await, "TRANSIT");

    purchase_qty(
        router.clone(),
        "inactive-po",
        &period,
        &supplier,
        &variant,
        "6",
        "10.00",
        "60.00",
        &owner,
    )
    .await;
    // Stock on hand blocks deactivation.
    let (status, body) =
        set_variant_active(router.clone(), &variant, "P4-INACTIVE", false, &owner).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"]["code"], "validation_failed");
    assert_eq!(body["error"]["details"]["fields"]["is_active"], "has_stock");

    let draft = json_body(
        post(
            router.clone(),
            "/api/inventory/transfers",
            serde_json::json!({
                "source_location_id": main,
                "dest_location_id": branch,
                "idempotency_key": "inactive-tr",
                "lines": [{"variant_id": variant, "quantity": "6"}]
            }),
            &owner,
        )
        .await,
    )
    .await;
    let transfer_id = draft["id"].as_str().unwrap().to_string();
    let dispatched = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/dispatch"),
        serde_json::json!({"idempotency_key": "inactive-dispatch"}),
        &owner,
    )
    .await;
    assert_eq!(dispatched.status(), StatusCode::OK);
    assert_eq!(pool_qty(&pool, &variant, &main).await.0, Decimal::ZERO);

    // Stock only in transit still blocks deactivation.
    let (status, body) =
        set_variant_active(router.clone(), &variant, "P4-INACTIVE", false, &owner).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["error"]["details"]["fields"]["is_active"], "has_stock");
    let still_active: bool = sqlx::query_scalar("SELECT is_active FROM variants WHERE id = $1")
        .bind(&variant)
        .fetch_one(&pool)
        .await
        .expect("variant active flag");
    assert!(still_active);

    // Legacy data: the item was made inactive while stock was on the road.
    sqlx::query("UPDATE variants SET is_active = FALSE WHERE id = $1")
        .bind(&variant)
        .execute(&pool)
        .await
        .expect("legacy inactive item in transit");
    let returned = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/return"),
        serde_json::json!({
            "idempotency_key": "inactive-return",
            "lines": [{"variant_id": variant, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(returned.status(), StatusCode::OK);
    let received = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/receive"),
        serde_json::json!({
            "idempotency_key": "inactive-receive",
            "lines": [{"variant_id": variant, "quantity": "4"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(received.status(), StatusCode::OK);
    let lost = post(
        router.clone(),
        &format!("/api/inventory/transfers/{transfer_id}/loss"),
        serde_json::json!({
            "idempotency_key": "inactive-loss",
            "period_id": period,
            "reason_code": "loss",
            "note": "lost on the road",
            "lines": [{"variant_id": variant, "quantity": "1"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(lost.status(), StatusCode::OK);
    assert_eq!(json_body(lost).await["status"], "closed");
    assert_eq!(pool_qty(&pool, &variant, &transit).await.0, Decimal::ZERO);
    assert_eq!(
        pool_qty(&pool, &variant, &branch).await.0,
        Decimal::new(4, 0)
    );
    assert_eq!(pool_qty(&pool, &variant, &main).await.0, Decimal::new(1, 0));

    // An item with no stock anywhere can be made inactive.
    let empty = make_qty_variant(router.clone(), &owner, &product, "P4-EMPTY").await;
    let (status, body) =
        set_variant_active(router.clone(), &empty, "P4-EMPTY", false, &owner).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["is_active"], false);
}

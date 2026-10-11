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

fn assert_cashier_redacted(doc: &serde_json::Value) {
    let journal = doc["journal_lines"]
        .as_array()
        .expect("journal_lines array");
    assert!(journal.is_empty(), "cashier journal_lines leaked: {doc}");
    if let Some(lines) = doc["lines"].as_array() {
        for line in lines {
            assert!(
                line["unit_cost"].is_null(),
                "cashier unit_cost leaked: {line}"
            );
        }
    }
}

fn cashier_doc_type_ok(doc_type: &str) -> bool {
    matches!(
        doc_type,
        "sale"
            | "sale_return"
            | "customer_receipt"
            | "customer_deposit"
            | "customer_deposit_refund"
            | "cash_movement"
            | "warranty_claim"
    )
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn concurrent_bootstrap_creates_one_owner() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let (left, right) = tokio::join!(
        bootstrap_owner(&pool, "owner_a", "correct-horse-battery"),
        bootstrap_owner(&pool, "owner_b", "correct-horse-battery")
    );
    assert!(
        left.is_ok() ^ right.is_ok(),
        "exactly one concurrent bootstrap should succeed: {left:?} {right:?}"
    );
    let owners: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE role = 'owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(owners, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn login_throttle_threshold_case_expiry_and_record_failure() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "OwnerCase", "correct-horse-battery")
        .await
        .expect("bootstrap");

    for i in 0..7 {
        let failed = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/auth/login",
                serde_json::json!({"username": "ownercase", "password": "wrong-password-xx"}),
                None,
                true,
            ),
        )
        .await;
        assert_eq!(failed.status(), StatusCode::UNAUTHORIZED, "fail {i}");
    }
    let eighth = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "OwnerCase", "password": "wrong-password-xx"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(eighth.status(), StatusCode::TOO_MANY_REQUESTS);

    sqlx::query("UPDATE login_throttle SET blocked_until = now() - interval '1 second'")
        .execute(&pool)
        .await
        .unwrap();
    let after_expiry = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "OwnerCase", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(after_expiry.status(), StatusCode::OK);

    sqlx::query(
        "CREATE OR REPLACE FUNCTION khanect_fail_throttle() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'forced throttle write failure'; END; $$ LANGUAGE plpgsql",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "CREATE TRIGGER khanect_fail_throttle BEFORE INSERT OR UPDATE ON login_throttle
         FOR EACH ROW EXECUTE FUNCTION khanect_fail_throttle()",
    )
    .execute(&pool)
    .await
    .unwrap();
    let persist = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "OwnerCase", "password": "nope-nope-nope"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(persist.status(), StatusCode::INTERNAL_SERVER_ERROR);
    sqlx::query("DROP TRIGGER khanect_fail_throttle ON login_throttle")
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn user_create_rolls_back_when_audit_fails() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    sqlx::query(
        "CREATE OR REPLACE FUNCTION khanect_fail_audit() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'forced audit failure'; END; $$ LANGUAGE plpgsql",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "CREATE TRIGGER khanect_fail_audit BEFORE INSERT ON audit_events
         FOR EACH ROW EXECUTE FUNCTION khanect_fail_audit()",
    )
    .execute(&pool)
    .await
    .unwrap();
    let (status, _) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "ghost",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_ne!(status, StatusCode::CREATED);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE username = 'ghost'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    sqlx::query("DROP TRIGGER khanect_fail_audit ON audit_events")
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn user_disable_and_reset_roll_back_on_forced_failures() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let (created_status, created) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "till_rb",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(created_status, StatusCode::CREATED);
    let user_id = created["id"].as_str().unwrap().to_string();
    let till = login(router.clone(), "till_rb", "cashier-pass-1").await;

    sqlx::query(
        "CREATE OR REPLACE FUNCTION khanect_fail_audit() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'forced audit failure'; END; $$ LANGUAGE plpgsql",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "CREATE TRIGGER khanect_fail_audit BEFORE INSERT ON audit_events
         FOR EACH ROW EXECUTE FUNCTION khanect_fail_audit()",
    )
    .execute(&pool)
    .await
    .unwrap();

    let disable = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/users/{user_id}"),
            serde_json::json!({ "is_active": false }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_ne!(disable.status(), StatusCode::OK);
    let still_active: bool = sqlx::query_scalar("SELECT is_active FROM users WHERE id = $1")
        .bind(&user_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(still_active);
    let me_after_disable = get_authed(router.clone(), "/api/auth/me", &till).await;
    assert_eq!(me_after_disable.status(), StatusCode::OK);

    sqlx::query("DROP TRIGGER khanect_fail_audit ON audit_events")
        .execute(&pool)
        .await
        .unwrap();

    sqlx::query(
        "CREATE OR REPLACE FUNCTION khanect_fail_revoke() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'forced revoke failure'; END; $$ LANGUAGE plpgsql",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "CREATE TRIGGER khanect_fail_revoke BEFORE UPDATE ON sessions
         FOR EACH ROW WHEN (NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL)
         EXECUTE FUNCTION khanect_fail_revoke()",
    )
    .execute(&pool)
    .await
    .unwrap();

    let reset = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/users/{user_id}"),
            serde_json::json!({ "password": "cashier-pass-2" }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_ne!(reset.status(), StatusCode::OK);
    let me_after_reset = get_authed(router.clone(), "/api/auth/me", &till).await;
    assert_eq!(me_after_reset.status(), StatusCode::OK);
    let old_password_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "till_rb", "password": "cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(old_password_login.status(), StatusCode::OK);
    sqlx::query("DROP TRIGGER khanect_fail_revoke ON sessions")
        .execute(&pool)
        .await
        .unwrap();
}

/// Financial P1s: refund cap/race, AR cap, duplicate IDs/qty, consumed stock,
/// depletion + partial-return rounding, opening party, cash direction/reversal/
/// close idempotency, card source matching.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn review_fixes_money_stock_docs_and_sessions() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let (cashier_status, _) = post(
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
    assert_eq!(cashier_status, StatusCode::CREATED);
    let cashier = login(router.clone(), "till", "cashier-pass-1").await;

    let customer = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Buyer",
                    "is_customer": true,
                    "is_supplier": false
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
                    "display_name": "Wholesale",
                    "is_customer": false,
                    "is_supplier": true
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
                serde_json::json!({"name": "Phone R", "brand": "Acme"}),
                Some(&owner),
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
                    "sku": "PHONE-R",
                    "name": "Phone",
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
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CASE-R",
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
                    "name": "2026-05",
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
    let capital_id = account_id(&accounts, "capital");

    let (zero_refund, _) = post(
        router.clone(),
        "/api/deposits/refunds",
        serde_json::json!({
            "idempotency_key": "cdr-zero",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "10.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(zero_refund, StatusCode::CONFLICT);

    let (dep_status, deposit) = post(
        router.clone(),
        "/api/deposits",
        serde_json::json!({
            "idempotency_key": "cd-r",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "50.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dep_status, StatusCode::CREATED);
    let deposit_id = deposit["id"].as_str().unwrap().to_string();

    let (partial_refund, _) = post(
        router.clone(),
        "/api/deposits/refunds",
        serde_json::json!({
            "idempotency_key": "cdr-part",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "20.00"}],
            "allocations": [{"document_id": deposit_id, "amount": "20.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(partial_refund, StatusCode::CREATED);

    let refund_a = serde_json::json!({
        "idempotency_key": "cdr-race-a",
        "period_id": period_id,
        "party_id": customer_id,
        "settlements": [{"method": "cash", "amount": "30.00"}]
    });
    let refund_b = serde_json::json!({
        "idempotency_key": "cdr-race-b",
        "period_id": period_id,
        "party_id": customer_id,
        "settlements": [{"method": "cash", "amount": "30.00"}]
    });
    let (left, right) = tokio::join!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/deposits/refunds",
                refund_a,
                Some(&owner),
                true
            ),
        ),
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/deposits/refunds",
                refund_b,
                Some(&owner),
                true
            ),
        )
    );
    let statuses = [left.status(), right.status()];
    assert!(
        statuses.contains(&StatusCode::CREATED) && statuses.contains(&StatusCode::CONFLICT),
        "concurrent refund {statuses:?}"
    );

    let (po_status, purchase) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-r1",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "1000.00",
                "identifiers": [{"identifier_type": "imei", "value": "111111111111111"}]
            }, {
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "1000.00",
                "identifiers": [{"identifier_type": "imei", "value": "222222222222222"}]
            }, {
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "1000.00",
                "identifiers": [{"identifier_type": "imei", "value": "333333333333333"}]
            }],
            "accessories": [{
                "variant_id": case_id,
                "quantity": "5",
                "unit_cost": "10.00"
            }],
            "settlements": [{"method": "on_account", "amount": "3050.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_status, StatusCode::CREATED, "{purchase}");
    let purchase_id = purchase["id"].as_str().unwrap().to_string();
    let d1 =
        json_body(get_authed(router.clone(), "/api/devices?imei=111111111111111", &owner).await)
            .await;
    let d2 =
        json_body(get_authed(router.clone(), "/api/devices?imei=222222222222222", &owner).await)
            .await;
    let d3 =
        json_body(get_authed(router.clone(), "/api/devices?imei=333333333333333", &owner).await)
            .await;
    let device_a = d1[0]["id"].as_str().unwrap().to_string();
    let device_b = d2[0]["id"].as_str().unwrap().to_string();
    let device_c = d3[0]["id"].as_str().unwrap().to_string();

    let (dup_sale, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-dup",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [
                {"kind": "device", "device_id": device_a, "unit_price": "10.00"},
                {"kind": "device", "device_id": device_a, "unit_price": "10.00"}
            ],
            "settlements": [{"method": "cash", "amount": "20.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(dup_sale, StatusCode::BAD_REQUEST);

    let (sold_status, sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-ar",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [
                {"kind": "device", "device_id": device_a, "unit_price": "1800.00"}
            ],
            "settlements": [{"method": "on_account", "amount": "1800.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sold_status, StatusCode::CREATED, "{sale}");
    assert_cashier_redacted(&sale);
    let (sale_replay_status, sale_replay) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-ar",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [
                {"kind": "device", "device_id": device_a, "unit_price": "1800.00"}
            ],
            "settlements": [{"method": "on_account", "amount": "1800.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sale_replay_status, StatusCode::CREATED);
    assert_eq!(sale_replay["id"], sale["id"]);
    assert_cashier_redacted(&sale_replay);
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let (receipt, _) = post(
        router.clone(),
        "/api/receipts",
        serde_json::json!({
            "idempotency_key": "cr-ar",
            "period_id": period_id,
            "party_id": customer_id,
            "settlements": [{"method": "cash", "amount": "800.00"}],
            "allocations": [{"document_id": sale_id, "amount": "800.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(receipt, StatusCode::CREATED);
    let (over_ar, _) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-over-ar",
            "period_id": period_id,
            "original_sale_id": sale_id,
            "devices": [{"device_id": device_a}],
            "settlements": [{"method": "on_account", "amount": "1800.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(over_ar, StatusCode::CONFLICT);
    let (ok_return, returned) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-ok-ar",
            "period_id": period_id,
            "original_sale_id": sale_id,
            "devices": [{"device_id": device_a}],
            "settlements": [
                {"method": "on_account", "amount": "1000.00"},
                {"method": "cash", "amount": "800.00"}
            ]
        }),
        &cashier,
    )
    .await;
    assert_eq!(ok_return, StatusCode::CREATED, "{returned}");
    assert_cashier_redacted(&returned);

    let (dup_sr, _) = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key": "sr-dup-dev",
            "period_id": period_id,
            "original_sale_id": sale_id,
            "devices": [{"device_id": device_a}, {"device_id": device_a}],
            "settlements": [{"method": "cash", "amount": "1800.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(dup_sr, StatusCode::BAD_REQUEST);

    let (sold_acc, acc_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-acc",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "5",
                "unit_price": "12.00"
            }],
            "settlements": [{"method": "cash", "amount": "60.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(sold_acc, StatusCode::CREATED, "{acc_sale}");
    let (neg_pr, _) = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "pr-neg",
            "period_id": period_id,
            "original_purchase_id": purchase_id,
            "accessories": [{"variant_id": case_id, "quantity": "5"}],
            "settlements": [{"method": "on_account", "amount": "50.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(neg_pr, StatusCode::CONFLICT);

    let (dup_pr, _) = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "pr-dup",
            "period_id": period_id,
            "original_purchase_id": purchase_id,
            "devices": [{"device_id": device_b}, {"device_id": device_b}],
            "settlements": [{"method": "on_account", "amount": "2000.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dup_pr, StatusCode::BAD_REQUEST);
    let (dup_pr_qty, _) = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "pr-dup-qty",
            "period_id": period_id,
            "original_purchase_id": purchase_id,
            "accessories": [
                {"variant_id": case_id, "quantity": "1"},
                {"variant_id": case_id, "quantity": "1"}
            ],
            "settlements": [{"method": "on_account", "amount": "20.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dup_pr_qty, StatusCode::BAD_REQUEST);

    let (rev_consumed, _) = post(
        router.clone(),
        &format!("/api/documents/{purchase_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-consumed",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_consumed, StatusCode::CONFLICT);

    let (open_bad, _) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-bad",
            "period_id": period_id,
            "lines": [
                {"account_id": ar_id, "debit": "25.00", "credit": "0.00"},
                {"account_id": capital_id, "debit": "0.00", "credit": "25.00"}
            ]
        }),
        &owner,
    )
    .await;
    assert_eq!(open_bad, StatusCode::BAD_REQUEST);
    let (open_role, _) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-role",
            "period_id": period_id,
            "lines": [
                {"account_id": ar_id, "debit": "5.00", "credit": "0.00", "party_id": supplier_id},
                {"account_id": capital_id, "debit": "0.00", "credit": "5.00"}
            ]
        }),
        &owner,
    )
    .await;
    assert_eq!(open_role, StatusCode::BAD_REQUEST);

    let (open_ok, opening) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-ok",
            "period_id": period_id,
            "lines": [
                {"account_id": ar_id, "debit": "25.00", "credit": "0.00", "party_id": customer_id},
                {"account_id": capital_id, "debit": "0.00", "credit": "25.00"}
            ]
        }),
        &owner,
    )
    .await;
    assert_eq!(open_ok, StatusCode::CREATED, "{opening}");
    let opening_id = opening["id"].as_str().unwrap().to_string();
    let sub: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount),0) FROM subledger_entries WHERE document_id = $1",
    )
    .bind(&opening_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::money_string(sub), "25.00");

    let (po2_status, purchase2) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-r2",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "1",
                "unit_cost": "0.34"
            }],
            "settlements": [{"method": "cash", "amount": "0.34"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po2_status, StatusCode::CREATED, "{purchase2}");
    let (po3_status, _) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-r3",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "2",
                "unit_cost": "0.35"
            }],
            "settlements": [{"method": "cash", "amount": "0.70"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po3_status, StatusCode::CREATED);
    let (deplete, deplete_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-deplete",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "3",
                "unit_price": "1.00"
            }],
            "settlements": [{"method": "cash", "amount": "3.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(deplete, StatusCode::CREATED, "{deplete_sale}");
    let issued: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(value_amount),0) FROM stock_cost_events
         WHERE variant_id = $1 AND event_kind = 'sale' AND device_id IS NULL
           AND document_id = $2",
    )
    .bind(&case_id)
    .bind(deplete_sale["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::money_string(issued), "-1.04");
    let remain_qty: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let remain_value: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(value_amount),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(remain_qty), "0.0000");
    assert_eq!(crate::money::money_string(remain_value), "0.00");

    let (disc_po, _) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-disc",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "3",
                "unit_cost": "1.00"
            }],
            "settlements": [{"method": "cash", "amount": "3.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(disc_po, StatusCode::CREATED);
    let (disc_sale_status, disc_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-disc",
            "period_id": period_id,
            "party_id": customer_id,
            "discount_amount": "1.00",
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "3",
                "unit_price": "1.00"
            }],
            "settlements": [{"method": "cash", "amount": "2.00"}]
        }),
        &cashier,
    )
    .await;
    assert_eq!(disc_sale_status, StatusCode::CREATED, "{disc_sale}");
    let disc_sale_id = disc_sale["id"].as_str().unwrap().to_string();
    let mut refunded = Decimal::ZERO;
    for (i, key) in ["sr-d1", "sr-d2", "sr-d3"].iter().enumerate() {
        let (st, body) = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": key,
                "period_id": period_id,
                "original_sale_id": disc_sale_id,
                "accessories": [{"variant_id": case_id, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": if i == 2 { "0.66" } else { "0.67" }}]
            }),
            &cashier,
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{body}");
        let net: Decimal = body["settlements"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["amount"].as_str().unwrap().parse::<Decimal>().unwrap())
            .sum();
        refunded += net;
    }
    assert_eq!(crate::money::money_string(refunded), "2.00");

    // Genuinely legacy snapshot (no net entitlement, no allocation flag):
    // the cumulative document-return algorithm applies, so the same three
    // single-unit returns settle 0.67/0.66/0.67 instead of the
    // remaining-quantity sequence 0.67/0.67/0.66 above.
    // Construct the legacy commercial representation before first commit,
    // using the same posting engine and cashier permissions as the HTTP path.
    let payload = serde_json::json!({
        "idempotency_key": "si-disc-legacy",
        "period_id": period_id,
        "party_id": customer_id,
        "discount_amount": "1.00",
        "lines": [{
            "kind": "accessory",
            "variant_id": case_id,
            "quantity": "3",
            "unit_price": "1.00"
        }],
        "settlements": [{"method": "cash", "amount": "2.00"}]
    });
    let request: crate::domain::sale::SaleRequest =
        serde_json::from_value(payload.clone()).unwrap();
    let hash = crate::domain::ledger::hash_payload(&serde_json::to_value(&request).unwrap());
    let actor_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='till'")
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
        false,
        false,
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
    sqlx::query(
        "UPDATE document_lines SET pricing_snapshot = NULL,
                identity_snapshot = identity_snapshot - 'allocated_entitlement'
         WHERE document_id = $1",
    )
    .bind(&legacy_sale_id)
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let legacy_source = get_authed(
        router.clone(),
        &format!("/api/documents/{legacy_sale_id}"),
        &cashier,
    )
    .await;
    assert_eq!(legacy_source.status(), StatusCode::OK);
    let legacy_source = json_body(legacy_source).await;
    assert_eq!(legacy_source["render_document"]["amounts"]["total"], "2.00");
    assert!(legacy_source["render_document"]["lines"][0]["net_amount"].is_null());
    let mut legacy_refunded = Decimal::ZERO;
    for (i, key) in ["sr-l1", "sr-l2", "sr-l3"].iter().enumerate() {
        let expected = if i == 1 { "0.66" } else { "0.67" };
        let (st, body) = post(
            router.clone(),
            "/api/sales/returns",
            serde_json::json!({
                "idempotency_key": key,
                "period_id": period_id,
                "original_sale_id": legacy_sale_id,
                "accessories": [{"variant_id": case_id, "quantity": "1"}],
                "settlements": [{"method": "cash", "amount": expected}]
            }),
            &cashier,
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "{body}");
        legacy_refunded += expected.parse::<Decimal>().unwrap();
    }
    assert_eq!(crate::money::money_string(legacy_refunded), "2.00");

    let (session_status, session) = post(
        router.clone(),
        "/api/cash-sessions",
        serde_json::json!({"opening_cash": "0.00"}),
        &cashier,
    )
    .await;
    assert_eq!(session_status, StatusCode::CREATED);
    let session_id = session["id"].as_str().unwrap().to_string();
    let (pr_cash, pr_doc) = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "pr-cash-in",
            "period_id": period_id,
            "original_purchase_id": purchase_id,
            "devices": [{"device_id": device_b}],
            "settlements": [{"method": "cash", "amount": "1000.00", "cash_session_id": session_id}]
        }),
        &owner,
    )
    .await;
    assert_eq!(pr_cash, StatusCode::CREATED, "{pr_doc}");
    let pr_cash_id = pr_doc["id"].as_str().unwrap().to_string();

    let (adv_status, _) = post(
        router.clone(),
        "/api/advances",
        serde_json::json!({
            "idempotency_key": "sa-r",
            "period_id": period_id,
            "party_id": supplier_id,
            "settlements": [{"method": "cash", "amount": "15.00", "cash_session_id": session_id}]
        }),
        &owner,
    )
    .await;
    assert_eq!(adv_status, StatusCode::CREATED);
    let (adv_ref, _) = post(
        router.clone(),
        "/api/advances/refunds",
        serde_json::json!({
            "idempotency_key": "sar-r",
            "period_id": period_id,
            "party_id": supplier_id,
            "settlements": [{"method": "cash", "amount": "15.00", "cash_session_id": session_id}]
        }),
        &owner,
    )
    .await;
    assert_eq!(adv_ref, StatusCode::CREATED);

    let (exp_status, expense) = post(
        router.clone(),
        "/api/expenses",
        serde_json::json!({
            "idempotency_key": "ex-r",
            "period_id": period_id,
            "amount": "5.00",
            "settlements": [{"method": "cash", "amount": "5.00", "cash_session_id": session_id}]
        }),
        &owner,
    )
    .await;
    assert_eq!(exp_status, StatusCode::CREATED);
    let expense_id = expense["id"].as_str().unwrap().to_string();
    let (rev_exp, _) = post(
        router.clone(),
        &format!("/api/documents/{expense_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-ex",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_exp, StatusCode::CREATED);

    let close_body = serde_json::json!({
        "idempotency_key": "cc-zero",
        "period_id": period_id,
        "counted_cash": "1000.00",
        "notes": "first close"
    });
    let close = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/close"),
            close_body.clone(),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(close.status(), StatusCode::OK, "{}", json_body(close).await);
    let replay = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/close"),
            close_body,
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(replay.status(), StatusCode::OK);
    let mismatch = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/close"),
            serde_json::json!({
                "idempotency_key": "cc-zero",
                "period_id": period_id,
                "counted_cash": "1000.00",
                "notes": "changed notes"
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(mismatch.status(), StatusCode::CONFLICT);

    let closed_session = json_body(
        get_authed(
            router.clone(),
            &format!("/api/cash-sessions/{session_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(closed_session["expected_cash"], "1000.00");
    assert_eq!(closed_session["variance_amount"], "0.00");
    let (rev_closed, _) = post(
        router.clone(),
        &format!("/api/documents/{pr_cash_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-closed-till",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_closed, StatusCode::CONFLICT);

    let (card_sale_status, card_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-card",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{"kind": "device", "device_id": device_c, "unit_price": "200.00"}],
            "settlements": [{
                "method": "card_terminal",
                "amount": "200.00",
                "terminal_reference": "TERM-R"
            }]
        }),
        &cashier,
    )
    .await;
    assert_eq!(card_sale_status, StatusCode::CREATED, "{card_sale}");
    let (card_ok, _) = post(
        router.clone(),
        "/api/card-settlements",
        serde_json::json!({
            "idempotency_key": "cs-r1",
            "period_id": period_id,
            "clearing_amount": "200.00",
            "fee_amount": "2.00",
            "bank_amount": "198.00",
            "terminal_reference": "TERM-R"
        }),
        &owner,
    )
    .await;
    assert_eq!(card_ok, StatusCode::CREATED);
    let (card_dup, _) = post(
        router.clone(),
        "/api/card-settlements",
        serde_json::json!({
            "idempotency_key": "cs-r2",
            "period_id": period_id,
            "clearing_amount": "200.00",
            "fee_amount": "2.00",
            "bank_amount": "198.00",
            "terminal_reference": "TERM-R"
        }),
        &owner,
    )
    .await;
    assert_eq!(card_dup, StatusCode::CONFLICT);
    let (card_over, _) = post(
        router.clone(),
        "/api/card-settlements",
        serde_json::json!({
            "idempotency_key": "cs-over",
            "period_id": period_id,
            "clearing_amount": "50.00",
            "fee_amount": "0.00",
            "bank_amount": "50.00",
            "terminal_reference": "TERM-NONE"
        }),
        &owner,
    )
    .await;
    assert_eq!(card_over, StatusCode::CONFLICT);

    let purchase_get = get_authed(
        router.clone(),
        &format!("/api/documents/{purchase_id}"),
        &cashier,
    )
    .await;
    assert_eq!(purchase_get.status(), StatusCode::FORBIDDEN);
    let purchase_list =
        get_authed(router.clone(), "/api/documents?doc_type=purchase", &cashier).await;
    assert_eq!(purchase_list.status(), StatusCode::FORBIDDEN);
    let listed = json_body(get_authed(router.clone(), "/api/documents", &cashier).await).await;
    for row in listed.as_array().expect("document list") {
        let doc_type = row["doc_type"].as_str().unwrap();
        assert!(
            cashier_doc_type_ok(doc_type),
            "cashier list leaked {doc_type}"
        );
        assert!(row.get("lines").is_none(), "document list carries lines");
        assert!(
            row.get("journal_lines").is_none(),
            "document list carries journal lines"
        );
    }
    let sale_get = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{sale_id}"),
            &cashier,
        )
        .await,
    )
    .await;
    assert_cashier_redacted(&sale_get);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn concurrent_card_settlement_and_consumed_opening_reversal() {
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
                    "display_name": "Buyer",
                    "is_customer": true,
                    "is_supplier": false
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
                    "display_name": "Wholesale",
                    "is_customer": false,
                    "is_supplier": true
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
                serde_json::json!({"name": "Phone C", "brand": "Acme"}),
                Some(&owner),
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
                    "sku": "PHONE-C",
                    "name": "Phone",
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
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CASE-C",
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
                    "name": "2026-06",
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
    let capital_id = account_id(&accounts, "capital");

    let (open_status, opening) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-stock",
            "period_id": period_id,
            "accessories": [{
                "variant_id": case_id,
                "quantity": "2",
                "unit_cost": "4.00"
            }],
            "lines": [{
                "account_id": capital_id,
                "debit": "0.00",
                "credit": "8.00"
            }]
        }),
        &owner,
    )
    .await;
    assert_eq!(open_status, StatusCode::CREATED, "{opening}");
    let opening_id = opening["id"].as_str().unwrap().to_string();
    let (sold_open, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-open-acc",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "1",
                "unit_price": "5.00"
            }],
            "settlements": [{"method": "cash", "amount": "5.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(sold_open, StatusCode::CREATED);
    let (rev_open, _) = post(
        router.clone(),
        &format!("/api/documents/{opening_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-open",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_open, StatusCode::CONFLICT);

    let (po_status, _) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-card",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "80.00",
                "identifiers": [{"identifier_type": "imei", "value": "444444444444444"}]
            }],
            "settlements": [{"method": "on_account", "amount": "80.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_status, StatusCode::CREATED);
    let devices =
        json_body(get_authed(router.clone(), "/api/devices?imei=444444444444444", &owner).await)
            .await;
    let device_id = devices[0]["id"].as_str().unwrap().to_string();
    let (sale_status, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-card-race",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{"kind": "device", "device_id": device_id, "unit_price": "90.00"}],
            "settlements": [{
                "method": "card_terminal",
                "amount": "90.00",
                "terminal_reference": "TERM-RACE"
            }]
        }),
        &owner,
    )
    .await;
    assert_eq!(sale_status, StatusCode::CREATED);
    let left_body = serde_json::json!({
        "idempotency_key": "cs-race-a",
        "period_id": period_id,
        "clearing_amount": "90.00",
        "fee_amount": "1.00",
        "bank_amount": "89.00",
        "terminal_reference": "TERM-RACE"
    });
    let right_body = serde_json::json!({
        "idempotency_key": "cs-race-b",
        "period_id": period_id,
        "clearing_amount": "90.00",
        "fee_amount": "1.00",
        "bank_amount": "89.00",
        "terminal_reference": "TERM-RACE"
    });
    let (left, right) = tokio::join!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/card-settlements",
                left_body,
                Some(&owner),
                true
            ),
        ),
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/card-settlements",
                right_body,
                Some(&owner),
                true
            ),
        )
    );
    let statuses = [left.status(), right.status()];
    assert!(
        statuses.contains(&StatusCode::CREATED) && statuses.contains(&StatusCode::CONFLICT),
        "concurrent card settlement {statuses:?}"
    );
    let settled: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM card_settlements")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(settled, 1);
    let allocated: Decimal =
        sqlx::query_scalar("SELECT COALESCE(SUM(amount),0) FROM card_settlement_sources")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(crate::money::money_string(allocated), "90.00");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn review_round2_remaining_p1s() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let (cashier_status, cashier_user) = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "till2",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(cashier_status, StatusCode::CREATED);
    let cashier_id = cashier_user["id"].as_str().unwrap().to_string();
    let cashier = login(router.clone(), "till2", "cashier-pass-1").await;

    let customer_a = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Buyer A",
                    "is_customer": true,
                    "is_supplier": false
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_a_id = customer_a["id"].as_str().unwrap().to_string();
    let customer_b = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Buyer B",
                    "is_customer": true,
                    "is_supplier": false
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_b_id = customer_b["id"].as_str().unwrap().to_string();
    let supplier = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Parts Co",
                    "is_customer": false,
                    "is_supplier": true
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
                serde_json::json!({"name": "Phone R2", "brand": "Acme"}),
                Some(&owner),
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
                    "sku": "PHONE-R2",
                    "name": "Phone",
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
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CASE-R2",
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
                serde_json::json!({"name": "Setup R2"}),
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
                    "name": "2026-07",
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
    let capital_id = account_id(&accounts, "capital");

    let docs_before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    let (dup_po, _) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-dup",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [
                {"variant_id": case_id, "quantity": "1", "unit_cost": "10.00"},
                {"variant_id": case_id, "quantity": "1", "unit_cost": "20.00"}
            ],
            "settlements": [{"method": "on_account", "amount": "30.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dup_po, StatusCode::BAD_REQUEST);
    let (dup_sale, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-dup-acc",
            "period_id": period_id,
            "party_id": customer_a_id,
            "lines": [
                {"kind": "accessory", "variant_id": case_id, "quantity": "1", "unit_price": "10.00"},
                {"kind": "accessory", "variant_id": case_id, "quantity": "1", "unit_price": "12.00"}
            ],
            "settlements": [{"method": "cash", "amount": "22.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dup_sale, StatusCode::BAD_REQUEST);
    let (dup_svc, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-dup-svc",
            "period_id": period_id,
            "party_id": customer_a_id,
            "lines": [
                {"kind": "service", "service_id": service_id, "unit_price": "10.00"},
                {"kind": "service", "service_id": service_id, "unit_price": "12.00"}
            ],
            "settlements": [{"method": "cash", "amount": "22.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dup_svc, StatusCode::BAD_REQUEST);
    let docs_after_dup: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(docs_after_dup, docs_before);

    let (po_a, purchase_a) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-a",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{"variant_id": case_id, "quantity": "1", "unit_cost": "100.00"}],
            "settlements": [{"method": "on_account", "amount": "100.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_a, StatusCode::CREATED, "{purchase_a}");
    let purchase_a_id = purchase_a["id"].as_str().unwrap().to_string();
    let (po_b, purchase_b) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-b",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{"variant_id": case_id, "quantity": "1", "unit_cost": "200.00"}],
            "settlements": [{"method": "on_account", "amount": "200.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_b, StatusCode::CREATED, "{purchase_b}");
    let (sold, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-avg",
            "period_id": period_id,
            "party_id": customer_a_id,
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "1",
                "unit_price": "150.00"
            }],
            "settlements": [{"method": "cash", "amount": "150.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(sold, StatusCode::CREATED);
    let (ret, returned) = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key": "pr-a",
            "period_id": period_id,
            "original_purchase_id": purchase_a_id,
            "accessories": [{"variant_id": case_id, "quantity": "1"}],
            "settlements": [{"method": "on_account", "amount": "100.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(ret, StatusCode::CREATED, "{returned}");
    let (qty, value): (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(qty), "0.0000");
    assert_eq!(crate::money::money_string(value), "0.00");
    let tb =
        json_body(get_authed(router.clone(), "/api/reports/trial-balance", &owner).await).await;
    let inv_row = tb["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "inventory_accessory")
        .unwrap();
    assert_eq!(inv_row["debit"], inv_row["credit"]);
    let stock =
        json_body(get_authed(router.clone(), "/api/reports/stock-valuation", &owner).await).await;
    let acc_rows = stock["accessories"].as_array().unwrap();
    assert!(acc_rows.iter().all(|row| row["variant_id"] != case_id));
    let return_line = returned["lines"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["line_kind"] == "accessory")
        .unwrap();
    assert_eq!(return_line["line_amount"], "100.00");

    let (po_c, purchase_c) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-c",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{"variant_id": case_id, "quantity": "1", "unit_cost": "40.00"}],
            "settlements": [{"method": "on_account", "amount": "40.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_c, StatusCode::CREATED, "{purchase_c}");
    let purchase_c_id = purchase_c["id"].as_str().unwrap().to_string();
    let (sold_c, _) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-c",
            "period_id": period_id,
            "party_id": customer_a_id,
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "1",
                "unit_price": "50.00"
            }],
            "settlements": [{"method": "cash", "amount": "50.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(sold_c, StatusCode::CREATED);
    let (po_d, purchase_d) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-d",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{"variant_id": case_id, "quantity": "1", "unit_cost": "45.00"}],
            "settlements": [{"method": "on_account", "amount": "45.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_d, StatusCode::CREATED, "{purchase_d}");
    let (qty_b, value_b): (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let (rev_c, _) = post(
        router.clone(),
        &format!("/api/documents/{purchase_c_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-consumed-c",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_c, StatusCode::CONFLICT);
    let (qty_b2, value_b2): (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(qty_b2, qty_b);
    assert_eq!(value_b2, value_b);

    let (open_ok, opening) = post(
        router.clone(),
        "/api/opening-balances",
        serde_json::json!({
            "idempotency_key": "ob-multi",
            "period_id": period_id,
            "lines": [
                {"account_id": ar_id, "debit": "40.00", "credit": "0.00", "party_id": customer_a_id},
                {"account_id": ar_id, "debit": "60.00", "credit": "0.00", "party_id": customer_b_id},
                {"account_id": capital_id, "debit": "0.00", "credit": "100.00"}
            ]
        }),
        &owner,
    )
    .await;
    assert_eq!(open_ok, StatusCode::CREATED, "{opening}");
    let opening_id = opening["id"].as_str().unwrap().to_string();
    for (key, party, amount) in [
        ("cr-a1", &customer_a_id, "10.00"),
        ("cr-a2", &customer_a_id, "30.00"),
        ("cr-b1", &customer_b_id, "20.00"),
        ("cr-b2", &customer_b_id, "40.00"),
    ] {
        let (status, body) = post(
            router.clone(),
            "/api/receipts",
            serde_json::json!({
                "idempotency_key": key,
                "period_id": period_id,
                "party_id": party,
                "settlements": [{"method": "cash", "amount": amount}],
                "allocations": [{"document_id": opening_id, "amount": amount}]
            }),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{key} {body}");
    }

    let (po_dev, purchased) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-dev",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "80.00",
                "identifiers": [{"identifier_type": "imei", "value": "555555555555551"}]
            }],
            "settlements": [{"method": "on_account", "amount": "80.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_dev, StatusCode::CREATED, "{purchased}");
    let devices =
        json_body(get_authed(router.clone(), "/api/devices?imei=555555555555551", &owner).await)
            .await;
    assert_eq!(devices[0]["current_cost"], "80.00");
    assert_eq!(devices[0]["acquisition_cost"], "80.00");
    let device_id = devices[0]["id"].as_str().unwrap().to_string();
    let cashier_list = json_body(get_authed(router.clone(), "/api/devices", &cashier).await).await;
    let cashier_row = cashier_list
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == device_id)
        .unwrap();
    assert!(cashier_row["current_cost"].is_null());
    assert!(cashier_row["acquisition_cost"].is_null());
    let cashier_get = json_body(
        get_authed(
            router.clone(),
            &format!("/api/devices/{device_id}"),
            &cashier,
        )
        .await,
    )
    .await;
    assert!(cashier_get["current_cost"].is_null());
    assert!(cashier_get["acquisition_cost"].is_null());
    let owner_get =
        json_body(get_authed(router.clone(), &format!("/api/devices/{device_id}"), &owner).await)
            .await;
    assert_eq!(owner_get["current_cost"], "80.00");
    assert_eq!(owner_get["acquisition_cost"], "80.00");

    let (card_sale_status, card_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-card-r2",
            "period_id": period_id,
            "party_id": customer_a_id,
            "lines": [{"kind": "device", "device_id": device_id, "unit_price": "90.00"}],
            "settlements": [{
                "method": "card_terminal",
                "amount": "90.00",
                "terminal_reference": "TERM-R2"
            }]
        }),
        &owner,
    )
    .await;
    assert_eq!(card_sale_status, StatusCode::CREATED, "{card_sale}");
    let (card_ok, card_doc) = post(
        router.clone(),
        "/api/card-settlements",
        serde_json::json!({
            "idempotency_key": "cs-r2",
            "period_id": period_id,
            "clearing_amount": "90.00",
            "fee_amount": "0.00",
            "bank_amount": "90.00",
            "terminal_reference": "TERM-R2"
        }),
        &owner,
    )
    .await;
    assert_eq!(card_ok, StatusCode::CREATED, "{card_doc}");
    let card_id = card_doc["document"]["id"]
        .as_str()
        .or_else(|| card_doc["id"].as_str())
        .unwrap();
    let (card_rev, _) = post(
        router.clone(),
        &format!("/api/documents/{card_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-card",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(card_rev, StatusCode::CONFLICT);

    let session = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/cash-sessions",
                serde_json::json!({"opening_cash": "100.00"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let session_id = session["id"].as_str().unwrap().to_string();
    let (move_ok, movement) = post(
        router.clone(),
        &format!("/api/cash-sessions/{session_id}/movements"),
        serde_json::json!({
            "idempotency_key": "cm-in",
            "period_id": period_id,
            "kind": "in",
            "amount": "50.00"
        }),
        &owner,
    )
    .await;
    assert_eq!(move_ok, StatusCode::CREATED, "{movement}");
    let movement_id = movement["id"].as_str().unwrap().to_string();
    let (rev_move, _) = post(
        router.clone(),
        &format!("/api/documents/{movement_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-cm",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_move, StatusCode::CREATED);
    let close_before = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session_id}/close"),
            serde_json::json!({
                "idempotency_key": "cc-move",
                "period_id": period_id,
                "counted_cash": "100.00"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(close_before.status(), StatusCode::OK);
    let closed = json_body(
        get_authed(
            router.clone(),
            &format!("/api/cash-sessions/{session_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(closed["expected_cash"], "100.00");

    let session2 = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/cash-sessions",
                serde_json::json!({"opening_cash": "0.00"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let session2_id = session2["id"].as_str().unwrap().to_string();
    let (move2_ok, movement2) = post(
        router.clone(),
        &format!("/api/cash-sessions/{session2_id}/movements"),
        serde_json::json!({
            "idempotency_key": "cm-in-2",
            "period_id": period_id,
            "kind": "in",
            "amount": "25.00"
        }),
        &owner,
    )
    .await;
    assert_eq!(move2_ok, StatusCode::CREATED, "{movement2}");
    let movement2_id = movement2["id"].as_str().unwrap().to_string();
    let close2 = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!("/api/cash-sessions/{session2_id}/close"),
            serde_json::json!({
                "idempotency_key": "cc-move-2",
                "period_id": period_id,
                "counted_cash": "25.00"
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(close2.status(), StatusCode::OK);
    let (rev_after, _) = post(
        router.clone(),
        &format!("/api/documents/{movement2_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-cm-closed",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_after, StatusCode::CONFLICT);

    let session3 = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/cash-sessions",
                serde_json::json!({"opening_cash": "0.00"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let session3_id = session3["id"].as_str().unwrap().to_string();
    let (cash_sale_ok, cash_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-cash-race",
            "period_id": period_id,
            "party_id": customer_a_id,
            "lines": [{
                "kind": "service",
                "service_id": service_id,
                "unit_price": "25.00"
            }],
            "settlements": [{
                "method": "cash",
                "amount": "25.00",
                "cash_session_id": session3_id
            }]
        }),
        &owner,
    )
    .await;
    assert_eq!(cash_sale_ok, StatusCode::CREATED, "{cash_sale}");
    let cash_sale_id = cash_sale["id"].as_str().unwrap().to_string();
    let (close_race, reverse_race) = tokio::join!(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/cash-sessions/{session3_id}/close"),
                serde_json::json!({
                    "idempotency_key": "cc-race",
                    "period_id": period_id,
                    "counted_cash": "0.00"
                }),
                Some(&owner),
                true,
            ),
        ),
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/documents/{cash_sale_id}/reverse"),
                serde_json::json!({
                    "idempotency_key": "rv-cash-race",
                    "period_id": period_id
                }),
                Some(&owner),
                true,
            ),
        ),
    );
    assert_eq!(close_race.status(), StatusCode::OK);
    let reverse_ok = reverse_race.status() == StatusCode::CREATED;
    if !reverse_ok {
        assert_eq!(reverse_race.status(), StatusCode::CONFLICT);
    }
    let raced = json_body(
        get_authed(
            router.clone(),
            &format!("/api/cash-sessions/{session3_id}"),
            &owner,
        )
        .await,
    )
    .await;
    if reverse_ok {
        assert_eq!(raced["expected_cash"], "0.00");
    } else {
        assert_eq!(raced["expected_cash"], "25.00");
    }

    let (_, old_hash) = crate::domain::users::find_user_by_username(&pool, "till2")
        .await
        .expect("lookup till2")
        .expect("till2 exists");
    let new_hash =
        crate::auth::password::hash_password("cashier-pass-9").expect("hash new password");
    let mut reset_tx = pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("user-auth:{cashier_id}"))
        .execute(&mut *reset_tx)
        .await
        .unwrap();
    sqlx::query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1")
        .bind(&cashier_id)
        .bind(&new_hash)
        .execute(&mut *reset_tx)
        .await
        .unwrap();
    crate::auth::session::revoke_sessions_for_user_tx(&mut reset_tx, &cashier_id)
        .await
        .unwrap();
    let session_pool = pool.clone();
    let session_user = cashier_id.clone();
    let stale_hash = old_hash.clone();
    let session_task = tokio::spawn(async move {
        crate::auth::session::create_session(
            &session_pool,
            &session_user,
            std::time::Duration::from_secs(12 * 60 * 60),
            &stale_hash,
        )
        .await
    });
    let wait_started = std::time::Instant::now();
    loop {
        let waiting: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        if waiting > 0 {
            break;
        }
        if session_task.is_finished() {
            panic!("stale-hash session creation finished before reset commit");
        }
        if wait_started.elapsed() > std::time::Duration::from_secs(5) {
            panic!("create_session did not wait on user-auth advisory lock");
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    reset_tx.commit().await.unwrap();
    let stale_session = session_task.await.expect("session task join");
    match stale_session {
        Ok(_) => panic!("stale hash must reject"),
        Err(error) => assert_eq!(error.status, StatusCode::UNAUTHORIZED),
    }
    let active_old: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sessions
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()",
    )
    .bind(&cashier_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(active_old, 0);
    let new_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "till2", "password": "cashier-pass-9"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(new_login.status(), StatusCode::OK);
    let old_again = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({"username": "till2", "password": "cashier-pass-1"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(old_again.status(), StatusCode::UNAUTHORIZED);
}

async fn assert_reversed_return_denied(
    router: axum::Router,
    pool: &sqlx::PgPool,
    owner: &SessionCookies,
    body: serde_json::Value,
    purchase: bool,
) {
    let before: (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM documents), (SELECT COUNT(*) FROM stock_cost_events), (SELECT COUNT(*) FROM journals)",
    ).fetch_one(pool).await.unwrap();
    if !purchase {
        let (status, result) = post(
            router.clone(),
            "/api/sales/returns/preview",
            body.clone(),
            owner,
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{result}");
        assert!(result.to_string().contains("already cancelled"));
    }
    let path = if purchase {
        "/api/purchases/returns"
    } else {
        "/api/sales/returns"
    };
    let (status, result) = post(router, path, body, owner).await;
    assert_eq!(status, StatusCode::CONFLICT, "{result}");
    assert!(result.to_string().contains("already cancelled"));
    let after: (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM documents), (SELECT COUNT(*) FROM stock_cost_events), (SELECT COUNT(*) FROM journals)",
    ).fetch_one(pool).await.unwrap();
    assert_eq!(
        before, after,
        "denied return must not post financial or stock effects"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn sale_reversal_restores_exact_depletion_stock_value() {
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
                    "display_name": "Buyer",
                    "is_customer": true,
                    "is_supplier": false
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
                    "display_name": "Parts Co",
                    "is_customer": false,
                    "is_supplier": true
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
                serde_json::json!({"name": "Phone RV", "brand": "Acme"}),
                Some(&owner),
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
                    "sku": "PHONE-RV",
                    "name": "Phone",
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
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "CASE-RV",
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
                    "name": "2026-08",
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

    let (po1, _) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-dep-1",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "1",
                "unit_cost": "0.34"
            }],
            "settlements": [{"method": "cash", "amount": "0.34"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po1, StatusCode::CREATED);
    let (po2, _) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-dep-2",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "accessories": [{
                "variant_id": case_id,
                "quantity": "2",
                "unit_cost": "0.35"
            }],
            "settlements": [{"method": "cash", "amount": "0.70"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po2, StatusCode::CREATED);
    let (po_dev, purchase_dev) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-dev",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "1000.00",
                "identifiers": [{"identifier_type": "imei", "value": "444444444444444"}]
            }],
            "settlements": [{"method": "on_account", "amount": "1000.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_dev, StatusCode::CREATED, "{purchase_dev}");
    let (po_spare, purchase_spare) = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key": "po-spare",
            "period_id": period_id,
            "party_id": supplier_id,
            "source": "supplier",
            "devices": [{
                "variant_id": phone_id,
                "condition": "new",
                "unit_cost": "500.00",
                "identifiers": [{"identifier_type": "imei", "value": "555555555555555"}]
            }],
            "settlements": [{"method": "on_account", "amount": "500.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(po_spare, StatusCode::CREATED, "{purchase_spare}");
    let purchase_spare_id = purchase_spare["id"].as_str().unwrap().to_string();
    let sold_phone =
        json_body(get_authed(router.clone(), "/api/devices?imei=444444444444444", &owner).await)
            .await;
    let spare_phone =
        json_body(get_authed(router.clone(), "/api/devices?imei=555555555555555", &owner).await)
            .await;
    let device_sold_id = sold_phone[0]["id"].as_str().unwrap().to_string();
    let device_spare_id = spare_phone[0]["id"].as_str().unwrap().to_string();

    let inbound_qty: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let inbound_value: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(value_amount),0) FROM stock_cost_events
         WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(inbound_qty), "3.0000");
    assert_eq!(crate::money::money_string(inbound_value), "1.04");

    let (sale_status, sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-dep",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{
                "kind": "accessory",
                "variant_id": case_id,
                "quantity": "3",
                "unit_price": "1.00"
            }],
            "settlements": [{"method": "cash", "amount": "3.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(sale_status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let sale_event: (Decimal, Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, unit_cost, value_amount FROM stock_cost_events
         WHERE document_id = $1 AND device_id IS NULL",
    )
    .bind(&sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(sale_event.0), "-3.0000");
    assert_eq!(crate::money::money_string(sale_event.1), "0.35");
    assert_eq!(crate::money::money_string(sale_event.2), "-1.04");

    let (rev_status, reversal) = post(
        router.clone(),
        &format!("/api/documents/{sale_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-dep",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(rev_status, StatusCode::CREATED, "{reversal}");
    assert_reversed_return_denied(
        router.clone(),
        &pool,
        &owner,
        serde_json::json!({
            "idempotency_key": "return-after-quantity-reversal", "period_id": period_id,
            "original_sale_id": sale_id, "accessories": [{"variant_id": case_id, "quantity": "3"}],
            "settlements": [{"method": "cash", "amount": "3.00"}]
        }),
        false,
    )
    .await;
    let reversal_id = reversal["id"].as_str().unwrap().to_string();
    let rev_event: (Decimal, Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, unit_cost, value_amount FROM stock_cost_events
         WHERE document_id = $1 AND device_id IS NULL",
    )
    .bind(&reversal_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(rev_event.0, -sale_event.0);
    assert_eq!(rev_event.1, sale_event.1);
    assert_eq!(rev_event.2, -sale_event.2);
    assert_eq!(crate::money::quantity_string(rev_event.0), "3.0000");
    assert_eq!(crate::money::money_string(rev_event.2), "1.04");

    let (qty, value): (Decimal, Decimal) = sqlx::query_as(
        "SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(value_amount),0)
         FROM stock_cost_events WHERE variant_id = $1 AND device_id IS NULL",
    )
    .bind(&case_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(qty), "3.0000");
    assert_eq!(crate::money::money_string(value), "1.04");

    let tb =
        json_body(get_authed(router.clone(), "/api/reports/trial-balance", &owner).await).await;
    let inv_row = tb["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["account_purpose"] == "inventory_accessory")
        .unwrap();
    let inv_net = crate::parse_numeric(inv_row["debit"].as_str().unwrap()).unwrap()
        - crate::parse_numeric(inv_row["credit"].as_str().unwrap()).unwrap();
    assert_eq!(crate::money::money_string(inv_net), "1.04");
    assert_eq!(inv_net, value);

    let (dev_sale_status, dev_sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "si-dev",
            "period_id": period_id,
            "party_id": customer_id,
            "lines": [{
                "kind": "device",
                "device_id": device_sold_id,
                "unit_price": "1200.00"
            }],
            "settlements": [{"method": "cash", "amount": "1200.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(dev_sale_status, StatusCode::CREATED, "{dev_sale}");
    let dev_sale_id = dev_sale["id"].as_str().unwrap().to_string();
    let dev_sale_event: (Decimal, Decimal, Option<String>) = sqlx::query_as(
        "SELECT quantity, value_amount, device_id FROM stock_cost_events WHERE document_id = $1",
    )
    .bind(&dev_sale_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(crate::money::quantity_string(dev_sale_event.0), "-1.0000");
    assert_eq!(crate::money::money_string(dev_sale_event.1), "-1000.00");
    assert_eq!(dev_sale_event.2.as_deref(), Some(device_sold_id.as_str()));

    let (dev_rev_status, dev_rev) = post(
        router.clone(),
        &format!("/api/documents/{dev_sale_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-dev-sale",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(dev_rev_status, StatusCode::CREATED, "{dev_rev}");
    let dev_rev_id = dev_rev["id"].as_str().unwrap().to_string();
    let dev_rev_event: (Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, value_amount FROM stock_cost_events WHERE document_id = $1",
    )
    .bind(&dev_rev_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(dev_rev_event.0, -dev_sale_event.0);
    assert_eq!(dev_rev_event.1, -dev_sale_event.1);
    let restored_status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
        .bind(&device_sold_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(restored_status, "available");

    let purchase_event: (Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, value_amount FROM stock_cost_events
         WHERE document_id = $1 AND device_id = $2",
    )
    .bind(&purchase_spare_id)
    .bind(&device_spare_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(purchase_event.0 > Decimal::ZERO);
    assert!(purchase_event.1 > Decimal::ZERO);

    let (po_rev_status, po_rev) = post(
        router.clone(),
        &format!("/api/documents/{purchase_spare_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "rv-dev-po",
            "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(po_rev_status, StatusCode::CREATED, "{po_rev}");
    let po_rev_id = po_rev["id"].as_str().unwrap().to_string();
    let po_rev_event: (Decimal, Decimal) = sqlx::query_as(
        "SELECT quantity, value_amount FROM stock_cost_events
         WHERE document_id = $1 AND device_id = $2",
    )
    .bind(&po_rev_id)
    .bind(&device_spare_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(po_rev_event.0, -purchase_event.0);
    assert_eq!(po_rev_event.1, -purchase_event.1);
    let spare_status: String = sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
        .bind(&device_spare_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(spare_status, "returned_to_supplier");
    assert_reversed_return_denied(
        router.clone(),
        &pool,
        &owner,
        serde_json::json!({
            "idempotency_key": "return-after-purchase-reversal", "period_id": period_id,
            "original_purchase_id": purchase_spare_id, "devices": [{"device_id": device_spare_id}],
            "settlements": [{"method": "cash", "amount": "1000.00"}]
        }),
        true,
    )
    .await;

    let (status, service) = post(
        router.clone(),
        "/api/services",
        serde_json::json!({"name": "Reversed cash service"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{service}");
    let service_id = service["id"].as_str().unwrap();
    let (status, sale) = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key": "cash-service-before-reversal", "period_id": period_id,
            "lines": [{"kind": "service", "service_id": service_id, "unit_price": "10.00"}],
            "settlements": [{"method": "cash", "amount": "10.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sale}");
    let sale_id = sale["id"].as_str().unwrap();
    let (status, reversal) = post(
        router.clone(),
        &format!("/api/documents/{sale_id}/reverse"),
        serde_json::json!({
            "idempotency_key": "cash-service-reversal", "period_id": period_id
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{reversal}");
    assert_reversed_return_denied(
        router,
        &pool,
        &owner,
        serde_json::json!({
            "idempotency_key": "return-after-service-reversal", "period_id": period_id,
            "original_sale_id": sale_id, "services": [{"service_id": service_id, "quantity": "1"}],
            "settlements": [{"method": "cash", "amount": "10.00"}]
        }),
        false,
    )
    .await;
}

fn login_from(
    peer: Option<std::net::SocketAddr>,
    forwarded_for: Option<&str>,
    username: &str,
    password: &str,
) -> axum::http::Request<axum::body::Body> {
    let mut request = json_request(
        Method::POST,
        "/api/auth/login",
        serde_json::json!({"username": username, "password": password}),
        None,
        true,
    );
    if let Some(value) = forwarded_for {
        request
            .headers_mut()
            .insert("x-forwarded-for", value.parse().expect("header value"));
    }
    if let Some(peer) = peer {
        request
            .extensions_mut()
            .insert(axum::extract::ConnectInfo(peer));
    }
    request
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn login_burst_cannot_exceed_attempt_cap() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "burst_owner", "correct-horse-battery")
        .await
        .expect("bootstrap");

    // Twenty simultaneous wrong guesses: the atomic reservation lets exactly
    // seven reach the password check, the rest are refused unchecked.
    let mut attempts = tokio::task::JoinSet::new();
    for _ in 0..20 {
        let router = router.clone();
        attempts.spawn(async move {
            send(
                router,
                login_from(None, None, "burst_owner", "wrong-password-xx"),
            )
            .await
            .status()
        });
    }
    let mut unauthorized = 0;
    let mut limited = 0;
    while let Some(status) = attempts.join_next().await {
        match status.expect("login task") {
            StatusCode::UNAUTHORIZED => unauthorized += 1,
            StatusCode::TOO_MANY_REQUESTS => limited += 1,
            other => panic!("unexpected status {other}"),
        }
    }
    assert_eq!((unauthorized, limited), (7, 13));

    // The correct password is also refused while the key is blocked.
    let blocked = send(
        router.clone(),
        login_from(None, None, "burst_owner", "correct-horse-battery"),
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);

    // An expired block starts a fresh count; success clears it.
    sqlx::query("UPDATE login_throttle SET blocked_until = now() - interval '1 second'")
        .execute(&pool)
        .await
        .unwrap();
    let ok = send(
        router.clone(),
        login_from(None, None, "burst_owner", "correct-horse-battery"),
    )
    .await;
    assert_eq!(ok.status(), StatusCode::OK);
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM login_throttle")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0, "successful login clears the throttle row");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn login_throttle_uses_forwarded_client_only_when_trusted() {
    use std::net::SocketAddr;

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    bootstrap_owner(&pool, "proxy_owner", "correct-horse-battery")
        .await
        .expect("bootstrap");
    let proxy_peer: SocketAddr = "127.0.0.1:40000".parse().unwrap();

    for trusted in [false, true] {
        let mut state = crate::AppState::for_tests(crate::DatabaseState::Configured(pool.clone()));
        state.trust_loopback_proxy = trusted;
        let router = crate::app(state);
        sqlx::query("DELETE FROM login_throttle")
            .execute(&pool)
            .await
            .unwrap();
        // Visitor A exhausts the cap through the loopback proxy.
        for _ in 0..8 {
            send(
                router.clone(),
                login_from(
                    Some(proxy_peer),
                    Some("203.0.113.10"),
                    "proxy_owner",
                    "wrong-password-xx",
                ),
            )
            .await;
        }
        let a_blocked = send(
            router.clone(),
            login_from(
                Some(proxy_peer),
                Some("203.0.113.10"),
                "proxy_owner",
                "correct-horse-battery",
            ),
        )
        .await;
        assert_eq!(a_blocked.status(), StatusCode::TOO_MANY_REQUESTS);
        // Visitor B (another forwarded address, same username) is only
        // separate when the proxy is trusted. A spoofed leading entry never
        // changes the key because the right-most entry wins.
        let b = send(
            router.clone(),
            login_from(
                Some(proxy_peer),
                Some("203.0.113.10, 198.51.100.77"),
                "proxy_owner",
                "correct-horse-battery",
            ),
        )
        .await;
        if trusted {
            assert_eq!(b.status(), StatusCode::OK, "trusted: per-visitor key");
        } else {
            assert_eq!(
                b.status(),
                StatusCode::TOO_MANY_REQUESTS,
                "untrusted: one shared key"
            );
        }
        // A non-loopback peer can never choose its address.
        sqlx::query("DELETE FROM login_throttle")
            .execute(&pool)
            .await
            .unwrap();
        let outsider: SocketAddr = "192.0.2.50:5000".parse().unwrap();
        for forwarded in ["1.1.1.1", "2.2.2.2", "3.3.3.3", "4.4.4.4"] {
            for _ in 0..2 {
                send(
                    router.clone(),
                    login_from(
                        Some(outsider),
                        Some(forwarded),
                        "proxy_owner",
                        "wrong-pw-xx",
                    ),
                )
                .await;
            }
        }
        let outsider_blocked = send(
            router.clone(),
            login_from(
                Some(outsider),
                Some("5.5.5.5"),
                "proxy_owner",
                "correct-horse-battery",
            ),
        )
        .await;
        assert_eq!(outsider_blocked.status(), StatusCode::TOO_MANY_REQUESTS);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn public_route_throttle_caps_per_ip_and_resets() {
    use crate::auth::rate_limit::{PUBLIC_ROUTE_MAX_REQUESTS, check_public_route_rate};

    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let ip: std::net::IpAddr = "203.0.113.20".parse().unwrap();
    let other: std::net::IpAddr = "203.0.113.21".parse().unwrap();

    for _ in 0..PUBLIC_ROUTE_MAX_REQUESTS - 1 {
        check_public_route_rate(&pool, Some(ip)).await.unwrap();
    }
    let refused = check_public_route_rate(&pool, Some(ip)).await.unwrap_err();
    assert_eq!(refused.status, StatusCode::TOO_MANY_REQUESTS);
    // Another address has its own bucket.
    check_public_route_rate(&pool, Some(other)).await.unwrap();
    // The block lifts when its time passes.
    sqlx::query("UPDATE login_throttle SET blocked_until = now() - interval '1 second'")
        .execute(&pool)
        .await
        .unwrap();
    check_public_route_rate(&pool, Some(ip)).await.unwrap();

    // The periodic sweep deletes only rows whose window and block both expired,
    // in bounded batches, and keeps every row that still decides an attempt.
    sqlx::query(
        "INSERT INTO login_throttle (throttle_key, failure_count, window_started_at, blocked_until)
         VALUES
           ('sweep-expired-window', 3, now() - interval '16 minutes', NULL),
           ('sweep-expired-block', 8, now() - interval '20 minutes', now() - interval '1 second'),
           ('sweep-active-block', 8, now() - interval '20 minutes', now() + interval '10 minutes'),
           ('sweep-open-window', 2, now() - interval '1 minute', NULL)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO login_throttle (throttle_key, failure_count, window_started_at, blocked_until)
         SELECT 'sweep-bulk-' || n, 1, now() - interval '1 hour', NULL
         FROM generate_series(1, 1200) AS n",
    )
    .execute(&pool)
    .await
    .unwrap();
    let deleted = crate::auth::rate_limit::sweep_expired_login_throttle(&pool)
        .await
        .unwrap();
    assert_eq!(deleted, 1202);
    let mut left: Vec<String> =
        sqlx::query_scalar("SELECT throttle_key FROM login_throttle ORDER BY throttle_key")
            .fetch_all(&pool)
            .await
            .unwrap();
    left.sort();
    let mut expected = vec![
        "sweep-active-block".to_string(),
        "sweep-open-window".to_string(),
        format!("public-route\n{ip}"),
        format!("public-route\n{other}"),
    ];
    expected.sort();
    assert_eq!(left, expected);
}

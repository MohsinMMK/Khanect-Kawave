use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn saved_pricing_is_resolved_enforced_and_snapshotted() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;

    bootstrap_owner(&pool, "pricing_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let owner_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({
                "username": "pricing_owner",
                "password": "correct-horse-battery"
            }),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(owner_login.status(), StatusCode::OK);
    let owner = cookies_from(&owner_login);

    let create_cashier = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "pricing_cashier",
                "password": "cashier-pass-1",
                "role": "cashier"
            }),
            Some(&owner),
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
            serde_json::json!({
                "username": "pricing_cashier",
                "password": "cashier-pass-1"
            }),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(cashier_login.status(), StatusCode::OK);
    let cashier = cookies_from(&cashier_login);

    let period = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/periods",
                serde_json::json!({
                    "name": "Pricing acceptance 2026",
                    "starts_on": "2026-01-01",
                    "ends_on": "2026-12-31"
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let period_id = period["id"].as_str().expect("period id");

    let service = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/services",
                serde_json::json!({"name": "Pricing setup"}),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let service_id = service["id"].as_str().expect("service id");

    let price_group = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/pricing/groups",
                serde_json::json!({
                    "name": "Retail",
                    "is_default": true,
                    "is_active": true
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let price_group_id = price_group["id"].as_str().expect("price group id");

    let pricing = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/pricing/items/service/{service_id}"),
            serde_json::json!({
                "base_selling_price": "120.00",
                "group_prices": [{
                    "price_group_id": price_group_id,
                    "selling_price": "90.00"
                }]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(pricing.status(), StatusCode::OK);

    let customer_group = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/customer-groups",
                serde_json::json!({
                    "name": "Net 30 retail",
                    "price_group_id": price_group_id,
                    "payment_terms_days": 30,
                    "credit_limit": "500.00",
                    "is_active": true
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_group_id = customer_group["id"].as_str().expect("customer group id");

    let customer = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/parties",
                serde_json::json!({
                    "display_name": "Saved price customer",
                    "is_customer": true,
                    "is_supplier": false,
                    "customer_group_id": customer_group_id
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let customer_id = customer["id"].as_str().expect("customer id");
    assert_eq!(customer["effective_customer_payment_terms_days"], 30);
    assert_eq!(customer["effective_customer_credit_limit"], "500.00");

    let resolved = json_body(
        get_authed(
            router.clone(),
            &format!(
                "/api/pricing/resolve?party_id={customer_id}&item_kind=service&item_id={service_id}"
            ),
            &cashier,
        )
        .await,
    )
    .await;
    assert_eq!(resolved["price"], "90.00");
    assert_eq!(resolved["source_type"], "price_group");
    assert_eq!(resolved["source_label"], "Retail");

    // PERF-3: price groups are read once per document and each item in one
    // query; the order stays customer's group, default group, base, manual.
    let post = |path: &'static str, body: serde_json::Value| {
        let router = router.clone();
        let owner = &owner;
        async move {
            json_body(
                send(
                    router,
                    json_request(Method::POST, path, body, Some(owner), true),
                )
                .await,
            )
            .await
        }
    };
    let set_prices = |base: Option<&'static str>, groups: serde_json::Value| {
        let router = router.clone();
        let owner = &owner;
        let path = format!("/api/pricing/items/service/{service_id}");
        async move {
            let response = send(
                router,
                json_request(
                    Method::PUT,
                    &path,
                    serde_json::json!({"base_selling_price": base, "group_prices": groups}),
                    Some(owner),
                    true,
                ),
            )
            .await;
            assert_eq!(response.status(), StatusCode::OK);
        }
    };
    let resolve = |party: Option<String>| {
        let router = router.clone();
        let cashier = &cashier;
        let party = party
            .map(|id| format!("party_id={id}&"))
            .unwrap_or_default();
        let path = format!("/api/pricing/resolve?{party}item_kind=service&item_id={service_id}");
        async move { json_body(get_authed(router, &path, cashier).await).await }
    };
    let trade = post(
        "/api/pricing/groups",
        serde_json::json!({"name": "Wholesale", "is_default": false, "is_active": true}),
    )
    .await;
    let trade_id = trade["id"].as_str().expect("trade group id").to_string();
    let trade_terms = post(
        "/api/customer-groups",
        serde_json::json!({
            "name": "Wholesale terms",
            "price_group_id": trade_id,
            "payment_terms_days": 30,
            "credit_limit": "500.00",
            "is_active": true
        }),
    )
    .await;
    let trade_customer = post(
        "/api/parties",
        serde_json::json!({
            "display_name": "Wholesale customer",
            "is_customer": true,
            "is_supplier": false,
            "customer_group_id": trade_terms["id"]
        }),
    )
    .await;
    let trade_customer_id = trade_customer["id"]
        .as_str()
        .expect("trade customer")
        .to_string();
    set_prices(
        Some("120.00"),
        serde_json::json!([
            {"price_group_id": price_group_id, "selling_price": "90.00"},
            {"price_group_id": trade_id, "selling_price": "80.00"}
        ]),
    )
    .await;
    let by_party = resolve(Some(trade_customer_id.clone())).await;
    assert_eq!(
        (&by_party["price"], &by_party["source_label"]),
        (&serde_json::json!("80.00"), &serde_json::json!("Wholesale"))
    );
    let walk_in = resolve(None).await;
    assert_eq!(
        (&walk_in["price"], &walk_in["source_label"]),
        (&serde_json::json!("90.00"), &serde_json::json!("Retail"))
    );
    set_prices(Some("120.00"), serde_json::json!([])).await;
    let base = resolve(Some(trade_customer_id.clone())).await;
    assert_eq!(
        (&base["price"], &base["source_type"]),
        (&serde_json::json!("120.00"), &serde_json::json!("base"))
    );
    // The variant query is its own SQL and prices every sale line.
    let product = post(
        "/api/products",
        serde_json::json!({"name": "Price order case", "brand": "Acme"}),
    )
    .await;
    let product_id = product["id"].as_str().expect("product id").to_string();
    let case = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                &format!("/api/products/{product_id}/variants"),
                serde_json::json!({
                    "sku": "PRICE-ORDER-CASE",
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
    let case_id = case["id"].as_str().expect("variant id").to_string();
    let case_prices = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/pricing/items/variant/{case_id}"),
            serde_json::json!({
                "base_selling_price": "30.00",
                "group_prices": [
                    {"price_group_id": price_group_id, "selling_price": "25.00"},
                    {"price_group_id": trade_id, "selling_price": "20.00"}
                ]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(case_prices.status(), StatusCode::OK);
    for (party, price, label) in [
        (Some(trade_customer_id.as_str()), "20.00", "Wholesale"),
        (None, "25.00", "Retail"),
    ] {
        let party = party
            .map(|id| format!("party_id={id}&"))
            .unwrap_or_default();
        let variant_price = json_body(
            get_authed(
                router.clone(),
                &format!("/api/pricing/resolve?{party}item_kind=variant&item_id={case_id}"),
                &cashier,
            )
            .await,
        )
        .await;
        assert_eq!(variant_price["price"], price);
        assert_eq!(variant_price["source_label"], label);
    }

    set_prices(None, serde_json::json!([])).await;
    let manual = resolve(Some(trade_customer_id)).await;
    assert_eq!(manual["price"], serde_json::Value::Null);
    assert_eq!(manual["source_type"], "manual");
    set_prices(
        Some("120.00"),
        serde_json::json!([{"price_group_id": price_group_id, "selling_price": "90.00"}]),
    )
    .await;

    let before_forbidden: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .expect("document count");
    let forbidden = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": "pricing-cashier-override",
                "period_id": period_id,
                "party_id": customer_id,
                "lines": [{
                    "kind": "service",
                    "service_id": service_id,
                    "unit_price": "80.00"
                }],
                "settlements": [{"method": "on_account", "amount": "80.00"}]
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);
    let after_forbidden: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .expect("document count");
    assert_eq!(after_forbidden, before_forbidden);

    let posted = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/sales",
                serde_json::json!({
                    "idempotency_key": "pricing-cashier-saved",
                    "period_id": period_id,
                    "party_id": customer_id,
                    "lines": [{
                        "kind": "service",
                        "service_id": service_id,
                        "unit_price": "90.00"
                    }],
                    "settlements": [{"method": "on_account", "amount": "90.00"}]
                }),
                Some(&cashier),
                true,
            ),
        )
        .await,
    )
    .await;
    let posted_id = posted["id"].as_str().expect("posted sale id");
    assert_eq!(posted["lines"][0]["pricing"]["source_label"], "Retail");
    assert_eq!(posted["lines"][0]["pricing"]["configured_price"], "90.00");
    assert_eq!(posted["lines"][0]["pricing"]["overridden"], false);

    let owner_override = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": "pricing-owner-override",
                "period_id": period_id,
                "party_id": customer_id,
                "lines": [{
                    "kind": "service",
                    "service_id": service_id,
                    "unit_price": "80.00"
                }],
                "settlements": [{"method": "on_account", "amount": "80.00"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(owner_override.status(), StatusCode::CREATED);
    let owner_override = json_body(owner_override).await;
    assert_eq!(owner_override["lines"][0]["pricing"]["overridden"], true);
    assert_eq!(
        owner_override["lines"][0]["pricing"]["final_unit_price"],
        "80.00"
    );

    let changed = send(
        router.clone(),
        json_request(
            Method::PUT,
            &format!("/api/pricing/items/service/{service_id}"),
            serde_json::json!({
                "base_selling_price": "120.00",
                "group_prices": [{
                    "price_group_id": price_group_id,
                    "selling_price": "70.00"
                }]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(changed.status(), StatusCode::OK);
    let original = json_body(
        get_authed(
            router.clone(),
            &format!("/api/documents/{posted_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(original["lines"][0]["unit_price"], "90.00");
    assert_eq!(original["lines"][0]["pricing"]["configured_price"], "90.00");

    let forbidden_controls = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/parties/{customer_id}"),
            serde_json::json!({
                "display_name": "Saved price customer",
                "is_customer": true,
                "is_supplier": false,
                "customer_group_id": customer_group_id
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(forbidden_controls.status(), StatusCode::FORBIDDEN);

    let cashier_name_update = json_body(
        send(
            router.clone(),
            json_request(
                Method::PATCH,
                &format!("/api/parties/{customer_id}"),
                serde_json::json!({
                    "display_name": "Saved price customer renamed",
                    "is_customer": true,
                    "is_supplier": false,
                    "notes": "cashier-safe update"
                }),
                Some(&cashier),
                true,
            ),
        )
        .await,
    )
    .await;
    assert_eq!(
        cashier_name_update["customer_credit_limit"],
        serde_json::Value::Null
    );
    assert_eq!(
        cashier_name_update["customer_group_credit_limit"],
        serde_json::Value::Null
    );
    assert_eq!(
        cashier_name_update["effective_customer_credit_limit"],
        serde_json::Value::Null
    );

    // The POS bootstrap redacts credit limits for cashiers like /api/parties,
    // while owners still receive them.
    for (session, redacted) in [(&cashier, true), (&owner, false)] {
        let bootstrap =
            json_body(get_authed(router.clone(), "/api/pos/bootstrap", session).await).await;
        let party = bootstrap["parties"]
            .as_array()
            .expect("bootstrap parties")
            .iter()
            .find(|party| party["id"] == customer_id)
            .expect("bootstrap customer");
        if redacted {
            assert_eq!(
                party["effective_customer_credit_limit"],
                serde_json::Value::Null
            );
            assert_eq!(
                party["customer_group_credit_limit"],
                serde_json::Value::Null
            );
            assert_eq!(party["customer_credit_limit"], serde_json::Value::Null);
        } else {
            assert_eq!(party["effective_customer_credit_limit"], "500.00");
        }
    }

    let cashier_role_removal = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/parties/{customer_id}"),
            serde_json::json!({
                "display_name": "Saved price customer renamed",
                "is_customer": false,
                "is_supplier": true
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(cashier_role_removal.status(), StatusCode::FORBIDDEN);
    let preserved = json_body(
        get_authed(
            router.clone(),
            &format!("/api/parties/{customer_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(preserved["is_customer"], true);
    assert_eq!(preserved["customer_group_id"], customer_group_id);
    assert_eq!(preserved["effective_customer_credit_limit"], "500.00");

    let policy_audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events
         WHERE action IN (
            'price_group.create', 'customer_group.create',
            'item_pricing.replace', 'party.create', 'party.update'
         )",
    )
    .fetch_one(&pool)
    .await
    .expect("policy audit count");
    assert!(policy_audits >= 6);

    sqlx::query(
        "CREATE OR REPLACE FUNCTION khanect_fail_pricing_audit() RETURNS trigger AS $$
         BEGIN
            IF NEW.action = 'price_group.update' THEN
                RAISE EXCEPTION 'forced pricing audit failure';
            END IF;
            RETURN NEW;
         END; $$ LANGUAGE plpgsql",
    )
    .execute(&pool)
    .await
    .expect("create audit failure function");
    sqlx::query(
        "CREATE TRIGGER khanect_fail_pricing_audit BEFORE INSERT ON audit_events
         FOR EACH ROW EXECUTE FUNCTION khanect_fail_pricing_audit()",
    )
    .execute(&pool)
    .await
    .expect("create audit failure trigger");
    let failed_group_update = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/pricing/groups/{price_group_id}"),
            serde_json::json!({
                "name": "Retail should roll back",
                "is_default": true,
                "is_active": true
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(
        failed_group_update.status(),
        StatusCode::INTERNAL_SERVER_ERROR
    );
    sqlx::query("DROP TRIGGER khanect_fail_pricing_audit ON audit_events")
        .execute(&pool)
        .await
        .expect("drop audit failure trigger");
    let groups = json_body(get_authed(router.clone(), "/api/pricing/groups", &owner).await).await;
    assert_eq!(groups[0]["name"], "Retail");

    let concurrent_price_one = json_request(
        Method::PUT,
        &format!("/api/pricing/items/service/{service_id}"),
        serde_json::json!({
            "base_selling_price": "120.00",
            "group_prices": [{
                "price_group_id": price_group_id,
                "selling_price": "60.00"
            }]
        }),
        Some(&owner),
        true,
    );
    let concurrent_price_two = json_request(
        Method::PUT,
        &format!("/api/pricing/items/service/{service_id}"),
        serde_json::json!({
            "base_selling_price": "120.00",
            "group_prices": [{
                "price_group_id": price_group_id,
                "selling_price": "50.00"
            }]
        }),
        Some(&owner),
        true,
    );
    let (price_one, price_two) = tokio::join!(
        send(router.clone(), concurrent_price_one),
        send(router.clone(), concurrent_price_two)
    );
    assert_eq!(price_one.status(), StatusCode::OK);
    assert_eq!(price_two.status(), StatusCode::OK);
    let audit_edges: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT payload FROM audit_events
         WHERE action = 'item_pricing.replace' AND entity_id = $1",
    )
    .bind(service_id)
    .fetch_all(&pool)
    .await
    .expect("item pricing audits");
    let edges: Vec<(String, String)> = audit_edges
        .iter()
        .filter_map(|payload| {
            Some((
                payload["before"]["group_prices"][0]["selling_price"]
                    .as_str()?
                    .to_owned(),
                payload["after"]["group_prices"][0]["selling_price"]
                    .as_str()?
                    .to_owned(),
            ))
        })
        .collect();
    assert!(
        (edges.contains(&("70.00".into(), "60.00".into()))
            && edges.contains(&("60.00".into(), "50.00".into())))
            || (edges.contains(&("70.00".into(), "50.00".into()))
                && edges.contains(&("50.00".into(), "60.00".into())))
    );

    let trade_group = json_body(
        send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/pricing/groups",
                serde_json::json!({
                    "name": "Trade",
                    "is_default": false,
                    "is_active": true
                }),
                Some(&owner),
                true,
            ),
        )
        .await,
    )
    .await;
    let trade_group_id = trade_group["id"].as_str().expect("trade group id");
    let retail_default = json_request(
        Method::PATCH,
        &format!("/api/pricing/groups/{price_group_id}"),
        serde_json::json!({"name": "Retail", "is_default": true, "is_active": true}),
        Some(&owner),
        true,
    );
    let trade_default = json_request(
        Method::PATCH,
        &format!("/api/pricing/groups/{trade_group_id}"),
        serde_json::json!({"name": "Trade", "is_default": true, "is_active": true}),
        Some(&owner),
        true,
    );
    let (retail_result, trade_result) = tokio::join!(
        send(router.clone(), retail_default),
        send(router.clone(), trade_default)
    );
    assert_eq!(retail_result.status(), StatusCode::OK);
    assert_eq!(trade_result.status(), StatusCode::OK);
    let default_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM price_groups WHERE is_default")
            .fetch_one(&pool)
            .await
            .expect("default group count");
    assert_eq!(default_count, 1);
    let demotion_audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE action = 'price_group.default_demoted'",
    )
    .fetch_one(&pool)
    .await
    .expect("default demotion audits");
    assert!(demotion_audits >= 1);
}

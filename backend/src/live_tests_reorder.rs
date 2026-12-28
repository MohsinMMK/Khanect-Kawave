use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::commerce::SettlementInput;
use crate::domain::operational_reports::operational_alerts;
use crate::domain::purchase_orders::{
    PurchaseOrderCreate, PurchaseOrderLineWrite, PurchaseOrderReceiptLineInput,
    PurchaseOrderReceiptRequest, PurchaseOrderTransition, cancel_purchase_order,
    confirm_purchase_order, create_purchase_order, receive_purchase_order,
};
use crate::domain::reorder::{ReorderPolicyWrite, delete_policy, list_suggestions, upsert_policy};
use crate::error::AppError;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_request, send, wait_until_ready,
};

fn policy(point: &str, target: &str, supplier: Option<&str>) -> ReorderPolicyWrite {
    ReorderPolicyWrite {
        reorder_point: point.into(),
        target_quantity: target.into(),
        preferred_supplier_id: supplier.map(str::to_owned),
    }
}

async fn wait_for_advisory_waiters(pool: &sqlx::PgPool, expected: i64) {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let waiting: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
        )
        .fetch_one(pool)
        .await
        .expect("advisory wait count");
        if waiting >= expected {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "expected {expected} reorder-policy advisory waiters, observed {waiting}"
        );
        tokio::task::yield_now().await;
    }
}

async fn order(
    pool: &sqlx::PgPool,
    actor_id: &str,
    key: &str,
    quantity: &str,
) -> crate::domain::purchase_orders::PurchaseOrderView {
    create_purchase_order(
        pool,
        actor_id,
        PurchaseOrderCreate {
            idempotency_key: key.into(),
            supplier_id: "reorder-supplier".into(),
            supplier_reference: None,
            memo: Some("reorder test".into()),
            lines: vec![PurchaseOrderLineWrite {
                id: None,
                variant_id: "reorder-variant".into(),
                quantity: quantity.into(),
                unit_cost: "1.00".into(),
                pack_version_id: None,
            }],
        },
    )
    .await
    .expect("create purchase order")
}

async fn receive(
    pool: &sqlx::PgPool,
    actor_id: &str,
    order: &crate::domain::purchase_orders::PurchaseOrderView,
    key: &str,
    quantity: &str,
) -> crate::domain::purchase_orders::PurchaseOrderView {
    receive_purchase_order(
        pool,
        actor_id,
        &order.id,
        PurchaseOrderReceiptRequest {
            idempotency_key: key.into(),
            expected_version: order.version,
            period_id: "reorder-period".into(),
            memo: None,
            lines: vec![PurchaseOrderReceiptLineInput {
                order_line_id: order.lines[0].id.clone(),
                quantity: quantity.into(),
                devices: None,
                supplier_lot_code: None,
                expiry_date: None,
            }],
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: format!("{quantity}.00"),
                terminal_reference: None,
                cash_session_id: None,
            }],
        },
    )
    .await
    .expect("receive order")
    .order
}

/// The reorder alert counts what the reorder list says needs ordering.
async fn assert_alert_matches_list(pool: &sqlx::PgPool, actor_id: &str, expected: i64) {
    let needed = list_suggestions(pool)
        .await
        .unwrap()
        .iter()
        .filter(|row| row.needs_reorder)
        .count() as i64;
    let alerts = operational_alerts(pool, actor_id, true).await.unwrap();
    let counted = alerts
        .iter()
        .find(|alert| alert.id == "reorder")
        .map_or(0, |alert| alert.count);
    assert_eq!((needed, counted), (expected, expected));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reorder_planning_is_explicit_authoritative_audited_and_non_posting() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "reorder_owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'reorder_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::raw_sql(
        "INSERT INTO catalog_base_units (id, name, symbol)
         VALUES ('reorder-unit', 'Reorder pieces', 'pc')",
    )
    .execute(&pool)
    .await
    .unwrap();
    let base_unit_id: String = sqlx::query_scalar(
        "SELECT id FROM catalog_base_units WHERE is_active ORDER BY name LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let current_location_id: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query(
        "INSERT INTO accounting_periods (
            id, name, starts_on, ends_on, status, created_by_user_id
         ) VALUES ('reorder-period', 'Reorder period', '2026-01-01', '2026-12-31', 'open', $1)",
    )
    .bind(&actor_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('reorder-supplier', 'Reorder Supplier', FALSE, TRUE, TRUE),
                ('reorder-inactive', 'Inactive Supplier', FALSE, TRUE, TRUE);
         INSERT INTO products (id, name, is_active)
         VALUES ('reorder-product', 'Reorder Product', TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default,
             required_identifier_kind, is_active, base_unit_id
         ) VALUES
             ('reorder-variant', 'reorder-product', 'REORDER-1', 'Quantity Variant',
              'quantity', 'new', NULL, TRUE, $1),
             ('reorder-race', 'reorder-product', 'REORDER-RACE', 'Race Variant',
              'quantity', 'new', NULL, TRUE, $1),
             ('reorder-serialized', 'reorder-product', 'REORDER-SERIAL', 'Serialized Variant',
              'serialized', 'new', 'imei', TRUE, NULL)",
    )
    .bind(&base_unit_id)
    .execute(&pool)
    .await
    .unwrap();
    let mut fixture = crate::test_support::fixture_transaction(&pool).await;
    sqlx::query(
        "INSERT INTO stock_cost_events (
             id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount,
             event_kind, created_by_user_id, location_id, location_provenance
         ) VALUES ('reorder-opening', now(), 'reorder-variant', NULL, 2, 1, 2,
                   'opening', $1, $2, 'captured_current_shop')",
    )
    .bind(&actor_id)
    .bind(&current_location_id)
    .execute(&mut *fixture)
    .await
    .unwrap();

    fixture.commit().await.unwrap();

    for invalid in [
        policy("-1", "2", None),
        policy("1.00001", "2", None),
        policy("3", "2", None),
        policy("1", "2", Some("missing-supplier")),
    ] {
        assert_eq!(
            upsert_policy(&pool, &actor_id, "reorder-variant", invalid)
                .await
                .unwrap_err()
                .code,
            "validation_failed"
        );
    }
    assert_eq!(
        upsert_policy(
            &pool,
            &actor_id,
            "reorder-serialized",
            policy("1", "2", None),
        )
        .await
        .unwrap_err()
        .code,
        "validation_failed"
    );

    let baseline_side_effects: (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM documents), (SELECT COUNT(*) FROM journals),
                (SELECT COUNT(*) FROM stock_cost_events),
                (SELECT COUNT(*) FROM purchase_orders)",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let initial = upsert_policy(
        &pool,
        &actor_id,
        "reorder-variant",
        policy("10", "12", Some("reorder-supplier")),
    )
    .await
    .unwrap();
    assert_eq!(initial.on_hand, "2.0000");
    assert_eq!(initial.outstanding_quantity, "0.0000");
    assert_eq!(initial.suggested_quantity, "10.0000");
    assert!(initial.needs_reorder);
    assert_eq!(
        sqlx::query_as::<_, (i64, i64, i64, i64)>(
            "SELECT (SELECT COUNT(*) FROM documents), (SELECT COUNT(*) FROM journals),
                    (SELECT COUNT(*) FROM stock_cost_events),
                    (SELECT COUNT(*) FROM purchase_orders)",
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        baseline_side_effects
    );

    let draft = order(&pool, &actor_id, "reorder-draft", "7").await;
    assert_eq!(
        list_suggestions(&pool).await.unwrap()[0].inventory_position,
        "2.0000"
    );
    let confirmed_draft = order(&pool, &actor_id, "reorder-confirmed", "6").await;
    let mut confirmed = confirm_purchase_order(
        &pool,
        &actor_id,
        &confirmed_draft.id,
        PurchaseOrderTransition {
            expected_version: confirmed_draft.version,
        },
    )
    .await
    .unwrap();
    let with_outstanding = &list_suggestions(&pool).await.unwrap()[0];
    assert_eq!(with_outstanding.outstanding_quantity, "6.0000");
    assert_eq!(with_outstanding.inventory_position, "8.0000");
    assert_eq!(with_outstanding.suggested_quantity, "4.0000");

    confirmed = receive(&pool, &actor_id, &confirmed, "reorder-receipt-1", "2").await;
    let after_partial = &list_suggestions(&pool).await.unwrap()[0];
    assert_eq!(after_partial.on_hand, "4.0000");
    assert_eq!(after_partial.outstanding_quantity, "4.0000");
    assert_eq!(after_partial.inventory_position, "8.0000");
    assert_eq!(after_partial.suggested_quantity, "4.0000");
    let fully_received = receive(&pool, &actor_id, &confirmed, "reorder-receipt-2", "4").await;
    assert_eq!(fully_received.receipt_status, "fully_received");
    let after_full = &list_suggestions(&pool).await.unwrap()[0];
    assert_eq!(after_full.on_hand, "8.0000");
    assert_eq!(after_full.outstanding_quantity, "0.0000");
    assert_eq!(after_full.inventory_position, "8.0000");
    // 8 in stock against a reorder point of 10.
    assert_alert_matches_list(&pool, &actor_id, 1).await;

    let cancelled_draft = order(&pool, &actor_id, "reorder-cancelled", "5").await;
    let cancelled_confirmed = confirm_purchase_order(
        &pool,
        &actor_id,
        &cancelled_draft.id,
        PurchaseOrderTransition {
            expected_version: cancelled_draft.version,
        },
    )
    .await
    .unwrap();
    cancel_purchase_order(
        &pool,
        &actor_id,
        &cancelled_confirmed.id,
        PurchaseOrderTransition {
            expected_version: cancelled_confirmed.version,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        list_suggestions(&pool).await.unwrap()[0].inventory_position,
        "8.0000"
    );

    sqlx::query("UPDATE parties SET is_active = FALSE WHERE id = 'reorder-supplier'")
        .execute(&pool)
        .await
        .unwrap();
    let inactive = &list_suggestions(&pool).await.unwrap()[0];
    assert_eq!(inactive.preferred_supplier_active, Some(false));
    assert!(!inactive.preferred_supplier_eligible);
    assert_eq!(
        inactive.preferred_supplier_name.as_deref(),
        Some("Reorder Supplier")
    );
    sqlx::query(
        "UPDATE parties SET is_active = TRUE, is_supplier = FALSE, is_customer = TRUE
         WHERE id = 'reorder-supplier'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let supplier_role_removed = &list_suggestions(&pool).await.unwrap()[0];
    assert_eq!(supplier_role_removed.preferred_supplier_active, Some(true));
    assert!(!supplier_role_removed.preferred_supplier_eligible);
    assert_eq!(
        upsert_policy(
            &pool,
            &actor_id,
            "reorder-variant",
            policy("10", "12", Some("reorder-supplier")),
        )
        .await
        .unwrap_err()
        .code,
        "validation_failed"
    );
    sqlx::query(
        "UPDATE parties SET is_supplier = TRUE, is_customer = FALSE
         WHERE id = 'reorder-supplier'",
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::query("UPDATE products SET is_active = FALSE WHERE id = 'reorder-product'")
        .execute(&pool)
        .await
        .unwrap();
    let unavailable_item = &list_suggestions(&pool).await.unwrap()[0];
    assert!(!unavailable_item.item_eligible);
    assert!(!unavailable_item.needs_reorder);
    assert_alert_matches_list(&pool, &actor_id, 0).await;
    assert_eq!(
        unavailable_item.item_unavailable_reason.as_deref(),
        Some("Product is inactive")
    );
    assert_eq!(
        upsert_policy(
            &pool,
            &actor_id,
            "reorder-variant",
            policy("10", "12", None),
        )
        .await
        .unwrap_err()
        .code,
        "validation_failed"
    );
    sqlx::query("UPDATE products SET is_active = TRUE WHERE id = 'reorder-product'")
        .execute(&pool)
        .await
        .unwrap();
    let unit_deactivation =
        sqlx::query("UPDATE catalog_base_units SET is_active = FALSE WHERE id = 'reorder-unit'")
            .execute(&pool)
            .await
            .unwrap_err();
    assert_eq!(AppError::from(unit_deactivation).code, "conflict");
    assert!(list_suggestions(&pool).await.unwrap()[0].item_eligible);

    let semantic_error =
        sqlx::query("UPDATE variants SET base_unit_id = NULL WHERE id = 'reorder-variant'")
            .execute(&pool)
            .await
            .unwrap_err();
    assert_eq!(AppError::from(semantic_error).code, "conflict");

    sqlx::raw_sql(
        "CREATE FUNCTION fail_reorder_audit() RETURNS TRIGGER AS $$
         BEGIN
             IF NEW.entity_type = 'variant_reorder_policy' THEN
                 RAISE EXCEPTION 'forced audit failure';
             END IF;
             RETURN NEW;
         END; $$ LANGUAGE plpgsql;
         CREATE TRIGGER audit_reorder_failure BEFORE INSERT ON audit_events
         FOR EACH ROW EXECUTE FUNCTION fail_reorder_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(
        upsert_policy(&pool, &actor_id, "reorder-variant", policy("9", "11", None),)
            .await
            .is_err()
    );
    sqlx::raw_sql(
        "DROP TRIGGER audit_reorder_failure ON audit_events;
         DROP FUNCTION fail_reorder_audit();",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(
        list_suggestions(&pool).await.unwrap()[0].reorder_point,
        "10.0000"
    );

    let owner_login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            serde_json::json!({
                "username": "reorder_owner",
                "password": "correct-horse-battery"
            }),
            None,
            true,
        ),
    )
    .await;
    let owner_cookie = cookies_from(&owner_login);
    let create_cashier = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            serde_json::json!({
                "username": "reorder_cashier",
                "password": "cashier-pass-1",
                "role": "cashier"
            }),
            Some(&owner_cookie),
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
                "username": "reorder_cashier",
                "password": "cashier-pass-1"
            }),
            None,
            true,
        ),
    )
    .await;
    let cashier_cookie = cookies_from(&cashier_login);
    assert_eq!(
        get_authed(router.clone(), "/api/reorder-planning", &cashier_cookie)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(
            router.clone(),
            json_request(
                Method::PUT,
                "/api/reorder-policies/reorder-variant",
                serde_json::json!({"reorder_point": "1", "target_quantity": "2"}),
                Some(&cashier_cookie),
                true,
            ),
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );

    let lock_key = "reorder-policy:reorder-race";
    let mut create_blocker = pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(lock_key)
        .execute(&mut *create_blocker)
        .await
        .unwrap();
    let create_pool = pool.clone();
    let create_actor = actor_id.clone();
    let first_create = tokio::spawn(async move {
        upsert_policy(
            &create_pool,
            &create_actor,
            "reorder-race",
            policy("1", "4", None),
        )
        .await
    });
    wait_for_advisory_waiters(&pool, 1).await;
    let update_pool = pool.clone();
    let update_actor = actor_id.clone();
    let queued_update = tokio::spawn(async move {
        upsert_policy(
            &update_pool,
            &update_actor,
            "reorder-race",
            policy("2", "5", None),
        )
        .await
    });
    wait_for_advisory_waiters(&pool, 2).await;
    create_blocker.commit().await.unwrap();
    // Each writer answers with its own saved rule, read under its lock, never a
    // later writer's values.
    let created = first_create.await.unwrap().unwrap();
    assert_eq!(
        (
            created.reorder_point.as_str(),
            created.target_quantity.as_str()
        ),
        ("1.0000", "4.0000")
    );
    let updated = queued_update.await.unwrap().unwrap();
    assert_eq!(
        (
            updated.reorder_point.as_str(),
            updated.target_quantity.as_str()
        ),
        ("2.0000", "5.0000")
    );
    let create_chain: Vec<(String, serde_json::Value)> = sqlx::query_as(
        "SELECT action, payload FROM audit_events
         WHERE entity_type = 'variant_reorder_policy' AND entity_id = 'reorder-race'
         ORDER BY occurred_at, id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(create_chain.len(), 2);
    assert_eq!(create_chain[0].0, "reorder_policy.create");
    assert!(create_chain[0].1["before"].is_null());
    assert_eq!(create_chain[1].0, "reorder_policy.update");
    assert_eq!(create_chain[1].1["before"], create_chain[0].1["after"]);

    let mut update_blocker = pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(lock_key)
        .execute(&mut *update_blocker)
        .await
        .unwrap();
    let second_update_pool = pool.clone();
    let second_update_actor = actor_id.clone();
    let second_update = tokio::spawn(async move {
        upsert_policy(
            &second_update_pool,
            &second_update_actor,
            "reorder-race",
            policy("3", "6", None),
        )
        .await
    });
    wait_for_advisory_waiters(&pool, 1).await;
    let delete_pool = pool.clone();
    let delete_actor = actor_id.clone();
    let queued_delete =
        tokio::spawn(
            async move { delete_policy(&delete_pool, &delete_actor, "reorder-race").await },
        );
    wait_for_advisory_waiters(&pool, 2).await;
    update_blocker.commit().await.unwrap();
    // The queued delete runs as soon as this update commits; the update's answer
    // must not depend on reading the rule again after that.
    let second = second_update.await.unwrap().unwrap();
    assert_eq!(
        (
            second.reorder_point.as_str(),
            second.target_quantity.as_str()
        ),
        ("3.0000", "6.0000")
    );
    queued_delete.await.unwrap().unwrap();
    let final_policy_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM variant_reorder_policies WHERE variant_id = 'reorder-race'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(final_policy_count, 0);
    let final_chain: Vec<(String, serde_json::Value)> = sqlx::query_as(
        "SELECT action, payload FROM audit_events
         WHERE entity_type = 'variant_reorder_policy' AND entity_id = 'reorder-race'
         ORDER BY occurred_at, id",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(final_chain.len(), 4);
    assert_eq!(final_chain[2].0, "reorder_policy.update");
    assert_eq!(final_chain[2].1["before"], create_chain[1].1["after"]);
    assert_eq!(final_chain[3].0, "reorder_policy.delete");
    assert_eq!(final_chain[3].1["before"], final_chain[2].1["after"]);
    assert!(final_chain[3].1["after"].is_null());

    delete_policy(&pool, &actor_id, "reorder-variant")
        .await
        .unwrap();
    assert!(list_suggestions(&pool).await.unwrap().is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM audit_events
             WHERE entity_type = 'variant_reorder_policy' AND entity_id = 'reorder-variant'",
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        2
    );
    assert_eq!(draft.status, "draft");
}

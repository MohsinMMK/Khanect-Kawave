//! Created and edited stamps, a record's history and shop-wide names for
//! built-in columns (0108).
use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::db::{DatabaseState, connect_database};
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
            serde_json::json!({"username":username,"password":password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn write(
    router: axum::Router,
    method: Method,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> axum::response::Response {
    send(
        router,
        json_request(method, path, body, Some(cookies), true),
    )
    .await
}

async fn get_json(router: axum::Router, path: &str, cookies: &SessionCookies) -> serde_json::Value {
    let response = get_authed(router, path, cookies).await;
    assert_eq!(response.status(), StatusCode::OK, "{path}");
    json_body(response).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn records_carry_who_made_and_last_edited_them_and_their_history() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "stamp_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "stamp_owner", "correct-horse-battery").await;
    let owner_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'stamp_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "stamp_till", "password": "stamp-till-12", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "stamp_till", "stamp-till-12").await;
    let cashier_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username = 'stamp_till'")
            .fetch_one(&pool)
            .await
            .unwrap();

    // The owner adds a customer: made and last edited by the owner.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/parties",
        serde_json::json!({"display_name": "Aisha", "is_customer": true, "is_supplier": false,
                           "customer_credit_limit": "500"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let customer = json_body(response).await;
    let customer_id = customer["id"].as_str().unwrap().to_owned();
    let set = get_json(
        router.clone(),
        "/api/custom-properties?record_kind=customer",
        &owner,
    )
    .await;
    let stamp = &set["stamps"][&customer_id];
    assert_eq!(stamp["created_by"], owner_id.as_str());
    assert_eq!(stamp["edited_by"], owner_id.as_str());
    assert_eq!(set["records"][&owner_id], "stamp_owner");

    // The cashier changes the phone: the edit is theirs, the creation is not.
    let response = write(
        router.clone(),
        Method::PATCH,
        &format!("/api/parties/{customer_id}"),
        serde_json::json!({"display_name": "Aisha", "is_customer": true, "is_supplier": false,
                           "phone": "+97455551234"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let set = get_json(
        router.clone(),
        "/api/custom-properties?record_kind=customer",
        &owner,
    )
    .await;
    let stamp = &set["stamps"][&customer_id];
    assert_eq!(stamp["created_by"], owner_id.as_str());
    assert_eq!(stamp["edited_by"], cashier_id.as_str());
    assert!(stamp["edited_at"].as_str().unwrap() >= stamp["created_at"].as_str().unwrap());

    // A property value edit is an edit of the record too.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({"record_kind": "customer", "name": "Tier", "property_type": "text",
                           "idempotency_key": "stamp-tier-1"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let tier_id = json_body(response).await["id"].as_str().unwrap().to_owned();
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{tier_id}/values/{customer_id}"),
        serde_json::json!({"value": "Gold"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let set = get_json(
        router.clone(),
        "/api/custom-properties?record_kind=customer",
        &owner,
    )
    .await;
    assert_eq!(set["stamps"][&customer_id]["edited_by"], owner_id.as_str());

    // Sharing or reporting is not an edit.
    let before: chrono::DateTime<chrono::Utc> = sqlx::query_scalar(
        "SELECT edited_at FROM record_stamps WHERE entity_type = 'party' AND entity_id = $1",
    )
    .bind(&customer_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload, occurred_at)
         VALUES ('stamp-share', $1, 'invoice_share_link.create', 'party', $2, '{}', now() + interval '1 hour')",
    )
    .bind(&cashier_id)
    .bind(&customer_id)
    .execute(&pool)
    .await
    .unwrap();
    let after: chrono::DateTime<chrono::Utc> = sqlx::query_scalar(
        "SELECT edited_at FROM record_stamps WHERE entity_type = 'party' AND entity_id = $1",
    )
    .bind(&customer_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(before, after);

    // The history lists every change newest first, with who made it.
    let history = get_json(
        router.clone(),
        &format!("/api/records/customer/{customer_id}/activity"),
        &owner,
    )
    .await;
    let entries = history.as_array().unwrap();
    let actions: Vec<&str> = entries
        .iter()
        .map(|entry| entry["action"].as_str().unwrap())
        .collect();
    assert_eq!(
        &actions[..3],
        &[
            "invoice_share_link.create",
            "custom_property.set_value",
            "party.update"
        ]
    );
    assert_eq!(*actions.last().unwrap(), "party.create");
    let value = &entries[1];
    assert_eq!(value["property"], "Tier");
    assert_eq!(value["property_id"], tier_id.as_str());
    assert_eq!(value["changes"][0]["after"], "Gold");
    assert_eq!(value["actor"]["name"], "stamp_owner");
    let update = &entries[2];
    assert_eq!(update["actor"]["name"], "stamp_till");
    let fields: Vec<&str> = update["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| change["field"].as_str().unwrap())
        .collect();
    assert!(fields.contains(&"phone"), "{fields:?}");

    // A cashier reads the same history without credit figures.
    let history = get_json(
        router.clone(),
        &format!("/api/records/customer/{customer_id}/activity"),
        &cashier,
    )
    .await;
    let text = history.to_string();
    assert!(text.contains("party.update"));
    assert!(!text.contains("customer_credit_limit"), "{text}");

    // Nor does a cashier's history show a link to a purchase bill.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({"record_kind": "customer", "name": "Last bill", "property_type": "relation",
                           "target_kind": "purchase", "idempotency_key": "stamp-bill-1"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let bill_link_id = json_body(response).await["id"].as_str().unwrap().to_owned();
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload, occurred_at)
         VALUES ('stamp-bill-link', $1, 'custom_property.set_value', 'custom_property', $2,
                 jsonb_build_object('record_kind', 'customer', 'record_id', $3::text,
                                    'before', NULL, 'after', jsonb_build_array('bill-secret')),
                 now() + interval '2 hours')",
    )
    .bind(&owner_id)
    .bind(&bill_link_id)
    .bind(&customer_id)
    .execute(&pool)
    .await
    .unwrap();
    let path = format!("/api/records/customer/{customer_id}/activity");
    let owner_text = get_json(router.clone(), &path, &owner).await.to_string();
    assert!(owner_text.contains("bill-secret"), "{owner_text}");
    let cashier_text = get_json(router.clone(), &path, &cashier).await.to_string();
    assert!(!cashier_text.contains("bill-secret"), "{cashier_text}");
    assert!(!cashier_text.contains("Last bill"), "{cashier_text}");

    // A record that is not one of the kind is not found.
    let response = get_authed(
        router.clone(),
        &format!("/api/records/supplier/{customer_id}/activity"),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let response = get_authed(
        router.clone(),
        "/api/records/invoice/anything/activity",
        &owner,
    )
    .await;
    assert!(response.status().is_client_error());

    // Catalog records made through Kawave are stamped by their maker.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/catalog/categories",
        serde_json::json!({"name": "Cases"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let category_id = json_body(response).await["id"].as_str().unwrap().to_owned();
    let set = get_json(
        router.clone(),
        "/api/custom-properties?record_kind=catalog_category",
        &owner,
    )
    .await;
    assert_eq!(set["stamps"][&category_id]["created_by"], owner_id.as_str());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn built_in_column_names_are_the_shops_and_only_setup_may_change_them() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "label_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "label_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "label_till", "password": "label-till-12", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "label_till", "label-till-12").await;

    let rename =
        serde_json::json!({"record_kind": "customer", "field": "name", "label": " Client "});
    let response = write(
        router.clone(),
        Method::PUT,
        "/api/custom-properties/labels",
        rename.clone(),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let response = write(
        router.clone(),
        Method::PUT,
        "/api/custom-properties/labels",
        rename,
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json_body(response).await["name"], "Client");
    // Everyone reads the shop's name, and suppliers keep theirs.
    let seen = get_json(
        router.clone(),
        "/api/custom-properties?record_kind=customer",
        &cashier,
    )
    .await;
    assert_eq!(seen["labels"]["name"], "Client");
    let suppliers = get_json(
        router.clone(),
        "/api/custom-properties?record_kind=supplier",
        &owner,
    )
    .await;
    assert!(suppliers["labels"].as_object().unwrap().is_empty());

    for bad in [
        serde_json::json!({"record_kind": "customer", "field": "Name!", "label": "X"}),
        serde_json::json!({"record_kind": "customer", "field": "name", "label": "x".repeat(61)}),
    ] {
        let response = write(
            router.clone(),
            Method::PUT,
            "/api/custom-properties/labels",
            bad,
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    // No name goes back to Kawave's, and the change is in the history log.
    let response = write(
        router.clone(),
        Method::PUT,
        "/api/custom-properties/labels",
        serde_json::json!({"record_kind": "customer", "field": "name", "label": null}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(json_body(response).await.as_object().unwrap().is_empty());
    let logged: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action = 'custom_property.label'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(logged, 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; run focused test only"]
async fn migration_108_stamps_records_from_their_existing_history() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    // Migration 48 reads the control schema, as on a real upgrade.
    crate::ensure_control_schema(&postgres.url).await.unwrap();
    let DatabaseState::Configured(pool) = connect_database(Some(&postgres.url)) else {
        panic!("owned database URL must parse");
    };
    let migrator = sqlx::migrate!("./migrations");
    migrator.run_to(107, &pool).await.unwrap();
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, created_at)
             VALUES ('old-customer', 'Old', TRUE, FALSE, '2026-01-01T08:00:00Z'),
                    ('quiet-customer', 'Quiet', TRUE, FALSE, '2026-01-02T08:00:00Z');
         INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload, occurred_at) VALUES
             ('h1', 'maker', 'party.create', 'party', 'old-customer', '{}', '2026-01-01T08:00:00Z'),
             ('h2', 'editor', 'party.update', 'party', 'old-customer', '{}', '2026-02-01T08:00:00Z'),
             ('h3', 'valuer', 'custom_property.set_value', 'custom_property', 'old-tier',
              '{\"record_kind\":\"customer\",\"record_id\":\"old-customer\",\"before\":null,\"after\":\"Gold\"}',
              '2026-03-01T08:00:00Z'),
             ('h4', 'sharer', 'invoice_share_link.create', 'party', 'old-customer', '{}', '2026-04-01T08:00:00Z');",
    )
    .execute(&pool)
    .await
    .unwrap();
    migrator.run(&pool).await.unwrap();
    let stamp: (String, Option<String>, String, Option<String>) = sqlx::query_as(
        "SELECT created_at::text, created_by_user_id, edited_at::text, edited_by_user_id
         FROM record_stamps WHERE entity_type = 'party' AND entity_id = 'old-customer'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(stamp.0.starts_with("2026-01-01"), "{stamp:?}");
    assert_eq!(stamp.1.as_deref(), Some("maker"));
    assert!(stamp.2.starts_with("2026-03-01"), "{stamp:?}");
    assert_eq!(stamp.3.as_deref(), Some("valuer"));
    // No history, no stamp and no invented person.
    let quiet: i64 =
        sqlx::query_scalar("SELECT count(*) FROM record_stamps WHERE entity_id = 'quiet-customer'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(quiet, 0);
}

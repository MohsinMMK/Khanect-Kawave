//! Settings › Data reads: activity log, import history, trash, custom field
//! usage and hidden options.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::auth::extract::Role;
use crate::bootstrap_owner;
use crate::domain::custom_properties::{option_usage, property_usage};
use crate::domain::settings_data::trash as settings_trash;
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
            json!({"username": username, "password": password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn call(
    router: axum::Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router,
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn read(router: axum::Router, path: &str, cookies: &SessionCookies) -> (StatusCode, Value) {
    let response = get_authed(router, path, cookies).await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn hide_from_accountants(pool: &sqlx::PgPool, property: &str) {
    sqlx::query(
        "INSERT INTO custom_property_access (property_id, role, access, updated_by_user_id)
         SELECT $1, 'accountant', 'hidden', id FROM users WHERE username = 'data_owner'",
    )
    .bind(property)
    .execute(pool)
    .await
    .unwrap();
}

async fn show_to_accountants(pool: &sqlx::PgPool, property: &str) {
    sqlx::query("DELETE FROM custom_property_access WHERE property_id = $1")
        .bind(property)
        .execute(pool)
        .await
        .unwrap();
}

async fn owner_and_cashier(
    router: &axum::Router,
    pool: &sqlx::PgPool,
) -> (SessionCookies, SessionCookies) {
    bootstrap_owner(pool, "data_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "data_owner", "correct-horse-battery").await;
    let (status, _) = call(
        router.clone(),
        Method::POST,
        "/api/users",
        json!({"username": "data_till", "password": "data-till-12", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let cashier = login(router.clone(), "data_till", "data-till-12").await;
    (owner, cashier)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn trash_lists_archived_records_and_a_custom_field_comes_back_with_its_values() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) = owner_and_cashier(&router, &pool).await;
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier)
         VALUES ('trash-customer', 'Walk-in test', TRUE, FALSE),
                ('trash-supplier', 'Old wholesaler', FALSE, TRUE),
                ('kept-customer', 'Aisha', TRUE, FALSE);",
    )
    .execute(&pool)
    .await
    .unwrap();

    assert_eq!(
        read(router.clone(), "/api/trash", &owner).await.1,
        json!({"items": []})
    );
    assert_eq!(
        read(router.clone(), "/api/trash", &cashier).await.0,
        StatusCode::FORBIDDEN
    );

    for (id, name) in [
        ("trash-customer", "Walk-in test"),
        ("trash-supplier", "Old wholesaler"),
    ] {
        let (status, body) = call(
            router.clone(),
            Method::POST,
            &format!("/api/parties/{id}/archive"),
            json!({"expected_name": name, "reason": "No longer trading with us"}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    // A choice field with a value on two customers.
    let (status, created) = call(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        json!({
            "record_kind": "customer", "name": "Tier", "property_type": "select",
            "options": [{"label": "Gold"}, {"label": "Silver"}],
            "idempotency_key": "data-tier-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let tier = created["id"].as_str().unwrap().to_owned();
    let gold = created["options"][0]["id"].as_str().unwrap().to_owned();
    let silver = created["options"][1]["id"].as_str().unwrap().to_owned();
    for (record, option) in [("kept-customer", &gold), ("trash-customer", &silver)] {
        let (status, body) = call(
            router.clone(),
            Method::PUT,
            &format!("/api/custom-properties/{tier}/values/{record}"),
            json!({"value": option}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    // Usage: two records fill it in, one each per option.
    let (status, usage) = read(router.clone(), "/api/custom-properties/usage", &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(usage[&tier], json!(2));
    assert_eq!(
        read(router.clone(), "/api/custom-properties/usage", &cashier)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let option_path = format!("/api/custom-properties/{tier}/option-usage");
    let counts = read(router.clone(), &option_path, &owner).await.1;
    assert_eq!((&counts[&gold], &counts[&silver]), (&json!(1), &json!(1)));
    assert_eq!(counts.as_object().unwrap().len(), 2);

    // A field hidden from accountants leaves their usage counts, and its
    // option counts are not found for them; the owner still sees both.
    hide_from_accountants(&pool, &tier).await;
    let accountant_usage = property_usage(&pool, Role::Accountant, false)
        .await
        .unwrap();
    assert!(!accountant_usage.contains_key(&tier));
    assert!(
        property_usage(&pool, Role::Owner, false)
            .await
            .unwrap()
            .contains_key(&tier)
    );
    let hidden = option_usage(&pool, Role::Accountant, &tier)
        .await
        .unwrap_err();
    assert_eq!(hidden.status, StatusCode::NOT_FOUND);
    assert!(option_usage(&pool, Role::Owner, &tier).await.is_ok());
    show_to_accountants(&pool, &tier).await;

    // Hiding Silver keeps it on the record that has it, but nobody picks it
    // anew.
    let version = created["version"].as_i64().unwrap();
    let (status, changed) = call(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{tier}"),
        json!({
            "expected_version": version, "name": "Tier",
            "options": [{"id": gold, "label": "Gold"}, {"id": silver, "label": "Silver", "hidden": true}]
        }),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    let (_, listed) = read(
        router.clone(),
        "/api/custom-properties?record_kind=customer",
        &owner,
    )
    .await;
    assert_eq!(listed["properties"][0]["options"][1]["hidden"], json!(true));
    assert!(
        listed["properties"][0]["options"][0]
            .get("hidden")
            .is_none()
    );
    let (status, refused) = call(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{tier}/values/kept-customer"),
        json!({"value": silver}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    let (status, _) = call(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{tier}/values/trash-customer"),
        json!({"value": silver}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Removing the field moves it to the trash with the two customers.
    let version = listed["properties"][0]["version"].as_i64().unwrap();
    let (status, removed) = call(
        router.clone(),
        Method::DELETE,
        &format!("/api/custom-properties/{tier}"),
        json!({"expected_version": version}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{removed}");
    let (_, trash) = read(router.clone(), "/api/trash", &owner).await;
    let kinds: Vec<(&str, &str)> = trash["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| {
            (
                item["kind"].as_str().unwrap(),
                item["name"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        kinds,
        vec![
            ("custom_field", "Tier"),
            ("supplier", "Old wholesaler"),
            ("customer", "Walk-in test"),
        ]
    );
    assert_eq!(trash["items"][0]["archived_by_name"], json!("data_owner"));
    assert!(trash["items"][2]["archived_at"].is_string());
    // A hidden field stays out of an accountant's trash.
    hide_from_accountants(&pool, &tier).await;
    let accountant_trash = settings_trash(&pool, Role::Accountant).await.unwrap();
    assert!(
        accountant_trash
            .items
            .iter()
            .all(|item| item.kind != "custom_field"),
    );
    assert_eq!(accountant_trash.items.len(), 2);
    assert_eq!(
        settings_trash(&pool, Role::Owner)
            .await
            .unwrap()
            .items
            .len(),
        3
    );
    show_to_accountants(&pool, &tier).await;
    // The field carries the version its restore needs; parties carry none.
    assert_eq!(trash["items"][0]["version"], json!(version + 1));
    assert_eq!(trash["items"][1]["version"], Value::Null);
    assert_eq!(trash["items"][2]["version"], Value::Null);

    // Restoring it brings both values back; a stale version is refused.
    let restore = format!("/api/custom-properties/{tier}/restore");
    let (status, _) = call(
        router.clone(),
        Method::POST,
        &restore,
        json!({"expected_version": version}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, restored) = call(
        router.clone(),
        Method::POST,
        &restore,
        json!({"expected_version": trash["items"][0]["version"]}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert_eq!(restored, json!({"restored": true, "values_restored": 2}));
    let counts = read(router.clone(), &option_path, &owner).await.1;
    assert_eq!((&counts[&gold], &counts[&silver]), (&json!(1), &json!(1)));

    // A customer comes back through its own restore route.
    let (status, _) = call(
        router.clone(),
        Method::POST,
        "/api/parties/trash-customer/restore",
        json!({}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, trash) = read(router.clone(), "/api/trash", &owner).await;
    assert_eq!(trash["items"].as_array().unwrap().len(), 1);
    assert_eq!(trash["items"][0]["kind"], json!("supplier"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn activity_log_filters_pages_and_counts_days_and_lists_imports() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) = owner_and_cashier(&router, &pool).await;
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'data_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();

    assert_eq!(
        read(router.clone(), "/api/activity-log", &cashier).await.0,
        StatusCode::FORBIDDEN
    );

    // Sixty sales events by the owner and one settings change, all today.
    sqlx::query(
        "INSERT INTO audit_events (id, occurred_at, actor_user_id, action, entity_type, entity_id)
         SELECT 'evt-' || lpad(n::text, 3, '0'), now() - make_interval(secs => n), $1,
                'sale.post', 'document', 'doc-' || n
         FROM generate_series(1, 60) AS n",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO audit_events (id, occurred_at, actor_user_id, action, entity_type, entity_id)
         VALUES ('evt-settings', now() - interval '2 hours', $1, 'settings.patch', 'settings', 'shop')",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();

    let (status, first) = read(router.clone(), "/api/activity-log?category=sales", &owner).await;
    assert_eq!(status, StatusCode::OK, "{first}");
    let events = first["events"].as_array().unwrap();
    assert_eq!(events.len(), 50);
    assert_eq!(events[0]["id"], json!("evt-001"));
    assert_eq!(events[0]["category"], json!("sales"));
    assert_eq!(events[0]["summary"], json!("Posted a document"));
    assert_eq!(events[0]["actor_name"], json!("data_owner"));
    assert_eq!(events[0]["entity_kind"], json!("document"));
    let cursor = first["next_cursor"].as_str().unwrap().to_owned();
    let (_, second) = read(
        router.clone(),
        &format!("/api/activity-log?category=sales&cursor={cursor}"),
        &owner,
    )
    .await;
    let rest: Vec<&str> = second["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|event| event["id"].as_str().unwrap())
        .collect();
    assert!(rest.len() >= 10, "{second}");
    assert!(rest.contains(&"evt-060"));
    assert!(second["next_cursor"].is_null());
    // The day counts cover the same filter.
    let today_count: i64 = first["day_counts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|day| day["count"].as_i64().unwrap())
        .sum();
    assert_eq!(today_count as usize, 50 + rest.len());
    assert!(
        first["people"]
            .as_array()
            .unwrap()
            .iter()
            .any(|person| person["name"] == json!("data_owner"))
    );

    let (_, settings) = read(
        router.clone(),
        "/api/activity-log?category=settings&q=patch",
        &owner,
    )
    .await;
    assert_eq!(settings["events"][0]["id"], json!("evt-settings"));
    assert_eq!(
        read(router.clone(), "/api/activity-log?category=gossip", &owner)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        read(
            router.clone(),
            "/api/activity-log?from=2026-12-10&to=2026-12-01",
            &owner
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (_, nobody) = read(
        router.clone(),
        "/api/activity-log?person=someone-else",
        &owner,
    )
    .await;
    assert_eq!(nobody["events"], json!([]));
    assert_eq!(nobody["day_counts"], json!([]));

    // Imports: one item import and one supplier-only import.
    sqlx::query(
        "INSERT INTO catalog_import_commits (actor_user_id, idempotency_key, payload_hash, result, created_at)
         VALUES ($1, 'items-1', 'h', '{\"imported_rows\": 12, \"products_created\": 4, \"variants_created\": 12, \"replayed\": false}', now() - interval '1 day')",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, source_context)
         VALUES ('imported-supplier', 'Gulf parts', FALSE, TRUE, 'import');
         ",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ('evt-import', $1, 'party.import', 'party', 'imported-supplier',
                 '{\"import_key\": \"parties-1\", \"row_number\": 2}')",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO party_import_commits (actor_user_id, idempotency_key, payload_hash, result)
         VALUES ($1, 'parties-1', 'h', '{\"parties_created\": 1, \"replayed\": false}')",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    let (status, history) = read(router.clone(), "/api/imports/history", &owner).await;
    assert_eq!(status, StatusCode::OK, "{history}");
    let imports = history["imports"].as_array().unwrap();
    assert_eq!(imports.len(), 2);
    assert_eq!(imports[0]["kind"], json!("suppliers"));
    assert_eq!(imports[0]["rows"], json!(1));
    assert_eq!(imports[1]["kind"], json!("items"));
    assert_eq!(imports[1]["rows"], json!(12));
    assert_eq!(imports[1]["by_name"], json!("data_owner"));
    assert_eq!(imports[1]["status"], json!("done"));
    assert_eq!(
        read(router.clone(), "/api/imports/history", &cashier)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
}

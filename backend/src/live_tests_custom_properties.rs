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

async fn properties(
    router: axum::Router,
    kind: &str,
    cookies: &SessionCookies,
) -> serde_json::Value {
    let path = format!("/api/custom-properties?record_kind={kind}");
    let response = get_authed(router, &path, cookies).await;
    assert_eq!(response.status(), StatusCode::OK);
    json_body(response).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn custom_properties_are_typed_versioned_and_gated_by_record_kind() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "prop_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "prop_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "prop_till", "password": "prop-till-12", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "prop_till", "prop-till-12").await;

    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier)
         VALUES ('prop-customer', 'Aisha', TRUE, FALSE),
                ('prop-supplier', 'Wholesaler', FALSE, TRUE);
         INSERT INTO catalog_base_units (id, name, symbol) VALUES ('prop-unit', 'Each', 'ea');
         INSERT INTO products (id, name) VALUES ('prop-product', 'Charger');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, base_unit_id
         ) VALUES (
             'prop-item', 'prop-product', 'PROP-1', 'Charger 20 W', 'quantity', 'new', 'prop-unit'
         );",
    )
    .execute(&pool)
    .await
    .expect("record fixture");

    let empty = properties(router.clone(), "customer", &owner).await;
    assert_eq!(
        empty,
        serde_json::json!({
            "properties": [], "values": {}, "records": {}, "back_links": [], "labels": {},
            "stamps": {"prop-customer": empty["stamps"]["prop-customer"].clone()},
            "system_links": [
                {"key": "invoices", "label": "Invoices", "target_kind": "sale", "links": {}},
                {"key": "sale_returns", "label": "Returns", "target_kind": "sale", "links": {}},
                {"key": "quotes", "label": "Quotes", "target_kind": "quote", "links": {}},
            ],
        })
    );
    // A record with no history yet reads its own creation time, by nobody.
    assert!(empty["stamps"]["prop-customer"]["created_by"].is_null());

    // Defining a property changes the shop's setup: the owner does it, with
    // a request key.
    let tier_body = serde_json::json!({
        "record_kind": "customer",
        "name": " Tier ",
        "property_type": "select",
        "options": [{"label": "Gold"}, {"label": "Silver"}],
        "idempotency_key": "prop-tier-1"
    });
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        tier_body.clone(),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let tier = json_body(response).await;
    let tier_id = tier["id"].as_str().unwrap().to_owned();
    let gold = tier["options"][0]["id"].as_str().unwrap().to_owned();
    let silver = tier["options"][1]["id"].as_str().unwrap().to_owned();
    assert_eq!(tier["name"], "Tier");
    assert_eq!(tier["version"], 1);
    assert_eq!(tier["position"], 0);

    // A retry with the same key returns the same property; the same key
    // with other details is refused; no key is refused.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        tier_body,
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_eq!(json_body(response).await["id"], tier_id.as_str());
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "customer", "name": "Rank", "property_type": "text",
            "idempotency_key": "prop-tier-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    assert_eq!(
        json_body(response).await["error"]["code"],
        "idempotency_mismatch"
    );
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({"record_kind": "customer", "name": "Rank", "property_type": "text"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        properties(router.clone(), "customer", &owner).await["properties"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // A cashier defines no property, for customers or the catalog.
    let item_property = serde_json::json!({
        "record_kind": "catalog_item", "name": "Shelf", "property_type": "number",
        "idempotency_key": "prop-shelf-1"
    });
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        item_property.clone(),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        item_property,
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let shelf_id = json_body(response).await["id"].as_str().unwrap().to_owned();

    // Validation errors: a blank or repeated name, options on a number, a
    // repeated option.
    for bad in [
        serde_json::json!({"record_kind": "customer", "name": " ", "property_type": "text", "idempotency_key": "prop-bad-1"}),
        serde_json::json!({"record_kind": "customer", "name": "tier", "property_type": "text", "idempotency_key": "prop-bad-2"}),
        serde_json::json!({"record_kind": "customer", "name": "Age", "property_type": "number", "options": [{"label": "x"}], "idempotency_key": "prop-bad-3"}),
        serde_json::json!({"record_kind": "customer", "name": "Tags", "property_type": "multi_select", "options": [{"label": "A"}, {"label": "a"}], "idempotency_key": "prop-bad-4"}),
    ] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties",
            bad.clone(),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{bad}");
        assert_eq!(
            json_body(response).await["error"]["code"],
            "validation_failed"
        );
    }

    // Values follow the type and the record kind.
    let tier_value = format!("/api/custom-properties/{tier_id}/values/prop-customer");
    let response = write(
        router.clone(),
        Method::PUT,
        &tier_value,
        serde_json::json!({"value": gold}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json_body(response).await["value"], gold);
    let response = write(
        router.clone(),
        Method::PUT,
        &tier_value,
        serde_json::json!({"value": "platinum"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    // A supplier is not a customer, and an item is not one either.
    for record in ["prop-supplier", "prop-item", "missing"] {
        let response = write(
            router.clone(),
            Method::PUT,
            &format!("/api/custom-properties/{tier_id}/values/{record}"),
            serde_json::json!({"value": gold}),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{record}");
    }

    let shelf_value = format!("/api/custom-properties/{shelf_id}/values/prop-item");
    let response = write(
        router.clone(),
        Method::PUT,
        &shelf_value,
        serde_json::json!({"value": "twelve"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let response = write(
        router.clone(),
        Method::PUT,
        &shelf_value,
        serde_json::json!({"value": "12"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let response = write(
        router.clone(),
        Method::PUT,
        &shelf_value,
        serde_json::json!({"value": "12"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);

    // Everyone who reads the records reads the properties and values.
    let seen = properties(router.clone(), "customer", &cashier).await;
    assert_eq!(seen["properties"].as_array().unwrap().len(), 1);
    assert_eq!(seen["values"]["prop-customer"][&tier_id], gold);
    let seen = properties(router.clone(), "catalog_item", &cashier).await;
    assert_eq!(seen["values"]["prop-item"][&shelf_id], "12");

    // Renaming keeps the choices by id; a removed choice is cleared from
    // its records, and the audit row keeps each record's old value.
    let tier_path = format!("/api/custom-properties/{tier_id}");
    let response = write(
        router.clone(),
        Method::PUT,
        &tier_path,
        serde_json::json!({
            "expected_version": 1,
            "name": "Level",
            "options": [{"id": silver, "label": "Silver"}, {"label": "Bronze"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let changed = json_body(response).await;
    assert_eq!(changed["version"], 2);
    assert_eq!(changed["name"], "Level");
    assert_eq!(changed["options"][0]["id"], silver);
    assert_eq!(changed["values_cleared"], 1);
    let seen = properties(router.clone(), "customer", &owner).await;
    assert_eq!(seen["values"], serde_json::json!({}));
    let cleared: serde_json::Value = sqlx::query_scalar(
        "SELECT payload->'cleared_values' FROM audit_events
         WHERE action = 'custom_property.update' AND entity_id = $1",
    )
    .bind(&tier_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        cleared,
        serde_json::json!([{"record_id": "prop-customer", "value": gold, "after": null}])
    );

    // A stale version is a conflict, for change and removal alike.
    let response = write(
        router.clone(),
        Method::PUT,
        &tier_path,
        serde_json::json!({"expected_version": 1, "name": "Tier"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let response = write(
        router.clone(),
        Method::DELETE,
        &tier_path,
        serde_json::json!({"expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);

    // Clearing a value removes it; removing a property archives it and
    // clears its values.
    let response = write(
        router.clone(),
        Method::PUT,
        &shelf_value,
        serde_json::json!({"value": ""}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json_body(response).await["value"], serde_json::Value::Null);
    let response = write(
        router.clone(),
        Method::PUT,
        &shelf_value,
        serde_json::json!({"value": "3"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = write(
        router.clone(),
        Method::DELETE,
        &format!("/api/custom-properties/{shelf_id}"),
        serde_json::json!({"expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await,
        serde_json::json!({"archived": true, "values_cleared": 1})
    );
    let seen = properties(router.clone(), "catalog_item", &owner).await;
    assert_eq!(
        seen,
        serde_json::json!({
            "properties": [], "values": {}, "back_links": [], "labels": {},
            // Who made and changed the records, by name.
            "records": seen["records"].clone(),
            "stamps": seen["stamps"].clone(),
            // An item's devices, of which it has none.
            "system_links": [
                {"key": "devices", "label": "Devices", "target_kind": "device", "links": {}},
            ],
        })
    );
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM custom_property_values")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
    // The definition stays, archived, and its values no longer take writes.
    let archived: bool = sqlx::query_scalar(
        "SELECT archived_at IS NOT NULL AND archived_by_user_id IS NOT NULL
         FROM custom_properties WHERE id = $1",
    )
    .bind(&shelf_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(archived);
    let response = write(
        router.clone(),
        Method::PUT,
        &shelf_value,
        serde_json::json!({"value": "4"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let response = write(
        router.clone(),
        Method::DELETE,
        &format!("/api/custom-properties/{shelf_id}"),
        serde_json::json!({"expected_version": 2}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);

    // Create, three value changes and the archive; the archive row keeps
    // the cleared value.
    let audited: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE entity_type = 'custom_property' AND entity_id = $1",
    )
    .bind(&shelf_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audited, 5);
    let cleared: serde_json::Value = sqlx::query_scalar(
        "SELECT payload->'cleared_values' FROM audit_events
         WHERE action = 'custom_property.archive' AND entity_id = $1",
    )
    .bind(&shelf_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        cleared,
        serde_json::json!([{"record_id": "prop-item", "value": "3"}])
    );

    // An archived property's name is free for a new one.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "catalog_item", "name": "Shelf", "property_type": "text",
            "idempotency_key": "prop-shelf-2"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    assert_ne!(json_body(response).await["id"], shelf_id.as_str());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_cashier_cannot_define_custom_properties_but_still_sets_values() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "gate_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "gate_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "gate_till", "password": "gate-till-12", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "gate_till", "gate-till-12").await;
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier)
         VALUES ('gate-customer', 'Aisha', TRUE, FALSE);",
    )
    .execute(&pool)
    .await
    .expect("record fixture");

    // A cashier may change customers, but defining a property is setup.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "customer", "name": "Tier", "property_type": "text",
            "idempotency_key": "gate-tier-1"
        }),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let none: i64 = sqlx::query_scalar("SELECT count(*) FROM custom_properties")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(none, 0);

    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "customer", "name": "Tier", "property_type": "text",
            "idempotency_key": "gate-tier-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let tier_id = json_body(response).await["id"].as_str().unwrap().to_owned();
    let tier_path = format!("/api/custom-properties/{tier_id}");

    // Nor may the cashier rename or remove it, even naming a missing one.
    for (method, path, body) in [
        (
            Method::PUT,
            tier_path.clone(),
            serde_json::json!({"expected_version": 1, "name": "Level"}),
        ),
        (
            Method::DELETE,
            tier_path.clone(),
            serde_json::json!({"expected_version": 1}),
        ),
        (
            Method::DELETE,
            "/api/custom-properties/missing".to_owned(),
            serde_json::json!({"expected_version": 1}),
        ),
    ] {
        let response = write(router.clone(), method, &path, body, &cashier).await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path}");
    }

    // Setting a customer's value stays with whoever may change customers.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{tier_path}/values/gate-customer"),
        serde_json::json!({"value": "Gold"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let seen = properties(router.clone(), "customer", &cashier).await;
    assert_eq!(seen["properties"][0]["version"], 1);
    assert_eq!(seen["values"]["gate-customer"][&tier_id], "Gold");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn linked_record_properties_link_records_and_show_the_link_back() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "link_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "link_owner", "correct-horse-battery").await;

    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('link-aisha', 'Aisha', TRUE, FALSE, TRUE),
                ('link-bilal', 'Bilal', TRUE, FALSE, TRUE),
                ('link-gone', 'Archived Ali', TRUE, FALSE, FALSE),
                ('link-supplier', 'Wholesaler', FALSE, TRUE, TRUE);
         INSERT INTO catalog_base_units (id, name, symbol) VALUES ('link-unit', 'Each', 'ea');
         INSERT INTO products (id, name) VALUES ('link-product', 'Charger');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, base_unit_id
         ) VALUES
             ('link-item', 'link-product', 'LINK-1', '20 W', 'quantity', 'new', 'link-unit'),
             ('link-cable', 'link-product', 'LINK-2', 'With cable', 'quantity', 'new', 'link-unit');",
    )
    .execute(&pool)
    .await
    .expect("record fixture");

    // A linked record property says what it links to, one of the kinds that
    // carry properties; no other type does.
    for bad in [
        serde_json::json!({"record_kind": "customer", "name": "Favourites", "property_type": "relation", "idempotency_key": "link-bad-1"}),
        serde_json::json!({"record_kind": "customer", "name": "Favourites", "property_type": "relation", "target_kind": "warehouse", "idempotency_key": "link-bad-2"}),
        serde_json::json!({"record_kind": "customer", "name": "Note", "property_type": "text", "target_kind": "customer", "idempotency_key": "link-bad-3"}),
    ] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties",
            bad.clone(),
            &owner,
        )
        .await;
        assert!(response.status().is_client_error(), "{bad}");
    }
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "customer", "name": "Favourites",
            "property_type": "relation", "target_kind": "catalog_item",
            "idempotency_key": "link-favourites-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let favourites = json_body(response).await;
    assert_eq!(favourites["target_kind"], "catalog_item");
    let favourites_id = favourites["id"].as_str().unwrap().to_owned();
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "customer", "name": "Referred by",
            "property_type": "relation", "target_kind": "customer",
            "idempotency_key": "link-referred-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let referred_id = json_body(response).await["id"].as_str().unwrap().to_owned();

    // The picker finds records in use by name, and items by code too.
    let found = json_body(
        get_authed(
            router.clone(),
            "/api/custom-properties/records?record_kind=catalog_item&q=link-2",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(
        found,
        serde_json::json!([{"id": "link-cable", "label": "Charger · With cable"}])
    );
    let found = json_body(
        get_authed(
            router.clone(),
            "/api/custom-properties/records?record_kind=customer",
            &owner,
        )
        .await,
    )
    .await;
    let names: Vec<&str> = found
        .as_array()
        .unwrap()
        .iter()
        .map(|record| record["label"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Aisha", "Bilal"]);

    // Links keep their order, each once, and only to the linked kind.
    let aisha_favourites = format!("/api/custom-properties/{favourites_id}/values/link-aisha");
    let response = write(
        router.clone(),
        Method::PUT,
        &aisha_favourites,
        serde_json::json!({"value": ["link-cable", "link-item", "link-cable"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await["value"],
        serde_json::json!(["link-cable", "link-item"])
    );
    for bad in [
        serde_json::json!({"value": ["link-bilal"]}),
        serde_json::json!({"value": ["missing"]}),
        serde_json::json!({"value": "link-item"}),
    ] {
        let response = write(
            router.clone(),
            Method::PUT,
            &aisha_favourites,
            bad.clone(),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{bad}");
    }
    // An archived record can still be linked to and keeps its name.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{referred_id}/values/link-bilal"),
        serde_json::json!({"value": ["link-gone", "link-aisha"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);

    // The customer side has the links and every name they need.
    let seen = properties(router.clone(), "customer", &owner).await;
    assert_eq!(
        seen["values"]["link-aisha"][&favourites_id],
        serde_json::json!(["link-cable", "link-item"])
    );
    assert_eq!(seen["records"]["link-cable"], "Charger · With cable");
    assert_eq!(seen["records"]["link-gone"], "Archived Ali");
    // Customers that link to customers show on the linked customer.
    assert_eq!(seen["back_links"].as_array().unwrap().len(), 1);
    assert_eq!(seen["back_links"][0]["property"]["id"], referred_id);
    assert_eq!(
        seen["back_links"][0]["links"],
        serde_json::json!({"link-aisha": ["link-bilal"], "link-gone": ["link-bilal"]})
    );
    assert_eq!(seen["records"]["link-bilal"], "Bilal");
    // Each link is a row of its own; no list is left among the values.
    let rows: Vec<(String, String, i32)> = sqlx::query_as(
        "SELECT record_id, target_id, position FROM custom_property_links
         WHERE property_id = $1 ORDER BY record_id, position",
    )
    .bind(&favourites_id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        rows,
        [
            ("link-aisha".to_owned(), "link-cable".to_owned(), 0),
            ("link-aisha".to_owned(), "link-item".to_owned(), 1),
        ]
    );
    let lists: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM custom_property_values WHERE property_id = ANY($1)",
    )
    .bind([&favourites_id, &referred_id])
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(lists, 0);

    // Migration 0109 moves a list kept the old way into rows, in its order
    // and each once, and drops the list.
    sqlx::query(
        "INSERT INTO custom_property_values (property_id, record_id, value, updated_by_user_id)
         SELECT $1, 'link-aisha', '[\"link-gone\", \"link-bilal\", \"link-gone\"]'::jsonb,
                created_by_user_id
         FROM custom_properties WHERE id = $1",
    )
    .bind(&referred_id)
    .execute(&pool)
    .await
    .unwrap();
    let migration = include_str!("../migrations/0109_custom_property_link_rows.sql");
    let copy = &migration[migration.find("INSERT INTO custom_property_links").unwrap()..];
    sqlx::raw_sql(copy).execute(&pool).await.unwrap();
    let seen = properties(router.clone(), "customer", &owner).await;
    assert_eq!(
        seen["values"]["link-aisha"][&referred_id],
        serde_json::json!(["link-gone", "link-bilal"])
    );
    assert_eq!(
        seen["values"]["link-bilal"][&referred_id],
        serde_json::json!(["link-gone", "link-aisha"])
    );
    let lists: i64 =
        sqlx::query_scalar("SELECT count(*) FROM custom_property_values WHERE property_id = $1")
            .bind(&referred_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(lists, 0);
    // Reordering keeps each kept link's row and drops the one left out.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{referred_id}/values/link-aisha"),
        serde_json::json!({"value": ["link-bilal"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let seen = properties(router.clone(), "customer", &owner).await;
    assert_eq!(
        seen["values"]["link-aisha"][&referred_id],
        serde_json::json!(["link-bilal"])
    );
    assert_eq!(
        seen["back_links"][0]["links"],
        serde_json::json!({
            "link-aisha": ["link-bilal"], "link-bilal": ["link-aisha"],
            "link-gone": ["link-bilal"]
        })
    );

    // The customer register filters by a link, and by having any.
    for (filter, expected) in [
        (format!("{referred_id}:has:link-aisha"), vec!["link-bilal"]),
        (format!("{referred_id}:has:link-bilal"), vec!["link-aisha"]),
        (
            format!("{referred_id}:not_empty:"),
            vec!["link-aisha", "link-bilal"],
        ),
        (format!("{favourites_id}:empty:"), vec!["link-bilal"]),
    ] {
        let path = format!("/api/parties/customers?status=active&cp_filter={filter}");
        let response = get_authed(router.clone(), &path, &owner).await;
        assert_eq!(response.status(), StatusCode::OK, "{filter}");
        let body = json_body(response).await;
        let mut ids: Vec<String> = body["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["id"].as_str().unwrap().to_owned())
            .collect();
        ids.sort();
        assert_eq!(ids, expected, "{filter}");
    }

    // The item side reads the link back, with the customer's name.
    let seen = properties(router.clone(), "catalog_item", &owner).await;
    assert_eq!(seen["properties"], serde_json::json!([]));
    assert_eq!(seen["back_links"][0]["property"]["name"], "Favourites");
    assert_eq!(
        seen["back_links"][0]["links"],
        serde_json::json!({"link-cable": ["link-aisha"], "link-item": ["link-aisha"]})
    );
    assert_eq!(seen["records"], serde_json::json!({"link-aisha": "Aisha"}));

    // Removing the property clears the links and the links back.
    let response = write(
        router.clone(),
        Method::DELETE,
        &format!("/api/custom-properties/{favourites_id}"),
        serde_json::json!({"expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await,
        serde_json::json!({"archived": true, "values_cleared": 1})
    );
    let seen = properties(router.clone(), "catalog_item", &owner).await;
    assert_eq!(
        seen,
        serde_json::json!({
            "properties": [], "values": {}, "back_links": [], "labels": {},
            // Who made and changed the records, by name.
            "records": seen["records"].clone(),
            "stamps": seen["stamps"].clone(),
            // An item's devices, of which it has none.
            "system_links": [
                {"key": "devices", "label": "Devices", "target_kind": "device", "links": {}},
            ],
        })
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn status_person_and_id_properties_and_a_type_change_that_asks_first() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "kind_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "kind_owner", "correct-horse-battery").await;
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, created_at)
         VALUES ('kind-a', 'Aisha', TRUE, FALSE, now() - interval '2 days'),
                ('kind-b', 'Bilal', TRUE, FALSE, now() - interval '1 day');",
    )
    .execute(&pool)
    .await
    .expect("customers");
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'kind_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let create = |name: &str, property_type: &str, extra: serde_json::Value| {
        let mut body = serde_json::json!({
            "record_kind": "customer", "name": name, "property_type": property_type,
            "idempotency_key": format!("kind-{name}"),
        });
        for (key, value) in extra.as_object().unwrap() {
            body[key] = value.clone();
        }
        body
    };

    // A status starts with three grouped options.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        create("Stage", "status", serde_json::json!({})),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let stage = json_body(response).await;
    let groups: Vec<&str> = stage["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|option| option["group"].as_str().unwrap())
        .collect();
    assert_eq!(groups, ["todo", "in_progress", "done"]);

    // An ID numbers every customer in the order they were added, and a
    // customer added later gets the next number when the list is read.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        create("Card", "unique_id", serde_json::json!({"id_prefix": "CUS"})),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let card = json_body(response).await;
    let card_id = card["id"].as_str().unwrap().to_owned();
    assert_eq!(card["id_prefix"], "CUS");
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier)
         VALUES ('kind-c', 'Chen', TRUE, FALSE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let set = properties(router.clone(), "customer", &owner).await;
    assert_eq!(set["values"]["kind-a"][&card_id], "1");
    assert_eq!(set["values"]["kind-b"][&card_id], "2");
    assert_eq!(set["values"]["kind-c"][&card_id], "3");
    // The list stored Chen's number before showing it, so the number shown
    // never moves when a record added earlier joins the kind later.
    let stored: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT value FROM custom_property_values
         WHERE property_id = $1 AND record_id = 'kind-c'",
    )
    .bind(&card_id)
    .fetch_optional(&pool)
    .await
    .unwrap();
    assert_eq!(
        stored,
        Some(serde_json::json!("3")),
        "a list read stores new numbers"
    );
    // A page's read names its rows and gets their values only, the same.
    let response = get_authed(
        router.clone(),
        "/api/custom-properties?record_kind=customer&record_ids=kind-c,kind-b",
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let page = json_body(response).await;
    assert_eq!(page["values"]["kind-c"][&card_id], "3");
    assert_eq!(page["values"]["kind-b"][&card_id], "2");
    assert!(page["values"].get("kind-a").is_none());
    assert!(page["stamps"].get("kind-a").is_none());
    assert!(page["stamps"].get("kind-c").is_some());
    // A sort by the ID stores the numbers it reads, unchanged.
    let response = get_authed(
        router.clone(),
        &format!("/api/parties/customers?cp_sort={card_id}:asc"),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let stored: Option<serde_json::Value> = sqlx::query_scalar(
        "SELECT value FROM custom_property_values
         WHERE property_id = $1 AND record_id = 'kind-c'",
    )
    .bind(&card_id)
    .fetch_optional(&pool)
    .await
    .unwrap();
    assert_eq!(stored, Some(serde_json::json!("3")));
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{card_id}/values/kind-a"),
        serde_json::json!({"value": "9"}),
        &owner,
    )
    .await;
    assert_eq!(
        response.status(),
        StatusCode::BAD_REQUEST,
        "an ID is never typed"
    );

    // A person names staff; the list carries their names.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        create("Handled by", "person", serde_json::json!({})),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let person_id = json_body(response).await["id"].as_str().unwrap().to_owned();
    let response = get_authed(
        router.clone(),
        "/api/custom-properties/people?q=kind",
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json_body(response).await[0]["id"], owner_id.as_str());
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{person_id}/values/kind-a"),
        serde_json::json!({"value": ["nobody"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{person_id}/values/kind-a"),
        serde_json::json!({"value": [owner_id]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let set = properties(router.clone(), "customer", &owner).await;
    assert!(set["records"][&owner_id].is_string());

    // A text property with one number and one word becomes a number: the
    // check says one value will be cleared, and the change clears it.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        create("Visits", "text", serde_json::json!({})),
        &owner,
    )
    .await;
    let visits = json_body(response).await;
    let visits_id = visits["id"].as_str().unwrap().to_owned();
    for (record, value) in [("kind-a", "12"), ("kind-b", "lots")] {
        let response = write(
            router.clone(),
            Method::PUT,
            &format!("/api/custom-properties/{visits_id}/values/{record}"),
            serde_json::json!({ "value": value }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
    }
    let response = write(
        router.clone(),
        Method::POST,
        &format!("/api/custom-properties/{visits_id}/type-check"),
        serde_json::json!({"property_type": "number"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await,
        serde_json::json!({"values": 2, "unfit": 1, "examples": ["lots"]})
    );
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{visits_id}"),
        serde_json::json!({"expected_version": 1, "name": "Visits", "property_type": "number"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let changed = json_body(response).await;
    assert_eq!(changed["values_cleared"], 1);
    assert_eq!(changed["property_type"], "number");
    assert_eq!(changed["version"], 2);
    let set = properties(router.clone(), "customer", &owner).await;
    assert_eq!(set["values"]["kind-a"][&visits_id], "12");
    assert!(set["values"]["kind-b"].get(&visits_id).is_none());
    let cleared: i32 = sqlx::query_scalar(
        "SELECT jsonb_array_length(payload->'cleared_values') FROM audit_events
         WHERE action = 'custom_property.update' AND entity_id = $1",
    )
    .bind(&visits_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(cleared, 1, "the audit keeps the cleared value");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn catalog_built_in_columns_turn_into_the_shops_own_properties() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "field_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "field_owner", "correct-horse-battery").await;
    sqlx::raw_sql(
        "INSERT INTO catalog_base_units (id, name, symbol) VALUES ('field-unit', 'Each', 'ea');
         INSERT INTO brands (id, name) VALUES ('field-apple', 'Apple');
         INSERT INTO catalog_categories (id, name) VALUES ('field-phones', 'Phones');
         INSERT INTO products (id, name, brand_id, category_id, notes)
         VALUES ('field-iphone', 'iPhone 15', 'field-apple', 'field-phones', 'Flagship'),
                ('field-cable', 'Cable', NULL, NULL, '');
         INSERT INTO product_trims (id, product_id, name)
         VALUES ('field-pro', 'field-iphone', 'Pro');
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, base_unit_id,
             trim_id, base_selling_price
         ) VALUES
             ('field-item', 'field-iphone', 'FIELD-1', 'Pro 256 GB', 'quantity', 'new',
              'field-unit', 'field-pro', 3999.00),
             ('field-loose', 'field-cable', 'FIELD-2', 'Cable 1 m', 'quantity', 'new',
              'field-unit', NULL, NULL);
         INSERT INTO services (id, name, notes, base_selling_price)
         VALUES ('field-repair', 'Screen repair', 'Same day', 250.00);",
    )
    .execute(&pool)
    .await
    .expect("catalog fixture");

    async fn copy(
        router: &axum::Router,
        owner: &SessionCookies,
        kind: &str,
        field: &str,
        property_type: &str,
    ) -> String {
        let check = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties/from-field/check",
            serde_json::json!({
                "record_kind": kind, "field": field, "property_type": property_type,
            }),
            owner,
        )
        .await;
        assert_eq!(check.status(), StatusCode::OK, "{kind} {field} check");
        let check = json_body(check).await;
        assert_eq!(check["unfit"], 0, "{kind} {field}: {check}");
        let response = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties/from-field",
            serde_json::json!({
                "record_kind": kind, "field": field,
                "name": format!("Own {field}"), "property_type": property_type,
                "idempotency_key": format!("field-{kind}-{field}"),
            }),
            owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED, "{kind} {field}");
        json_body(response).await["id"].as_str().unwrap().to_owned()
    }

    let item_brand = copy(&router, &owner, "catalog_item", "brand", "text").await;
    let item_category = copy(&router, &owner, "catalog_item", "category", "text").await;
    let item_edition = copy(&router, &owner, "catalog_item", "edition", "text").await;
    let item_product = copy(&router, &owner, "catalog_item", "product", "text").await;
    let items = properties(router.clone(), "catalog_item", &owner).await;
    let item = &items["values"]["field-item"];
    assert_eq!(item[&item_brand], "Apple");
    assert_eq!(item[&item_category], "Phones");
    assert_eq!(item[&item_edition], "Pro");
    assert_eq!(item[&item_product], "iPhone 15");
    // A blank built-in value stays blank on the new property.
    let loose = &items["values"]["field-loose"];
    assert!(loose.get(&item_brand).is_none(), "{loose}");
    assert_eq!(loose[&item_product], "Cable");

    let product_brand = copy(&router, &owner, "catalog_product", "brand", "select").await;
    let product_category = copy(&router, &owner, "catalog_product", "category", "text").await;
    let product_notes = copy(&router, &owner, "catalog_product", "notes", "text").await;
    let products = properties(router.clone(), "catalog_product", &owner).await;
    let iphone = &products["values"]["field-iphone"];
    assert!(iphone[&product_brand].is_string(), "{iphone}");
    assert_eq!(iphone[&product_category], "Phones");
    assert_eq!(iphone[&product_notes], "Flagship");

    let service_notes = copy(&router, &owner, "catalog_service", "notes", "text").await;
    let services = properties(router.clone(), "catalog_service", &owner).await;
    let repair = &services["values"]["field-repair"];
    assert_eq!(repair[&service_notes], "Same day");

    // The built-in records are untouched, and a field the server does not
    // know is refused.
    let (price,): (Option<String>,) =
        sqlx::query_as("SELECT base_selling_price::text FROM variants WHERE id = 'field-item'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(price.as_deref(), Some("3999.00"));
    // Codes and prices identify an item and feed its documents, so they
    // keep their type, like a field the server does not know.
    for (kind, field) in [
        ("catalog_item", "stock"),
        ("catalog_item", "code"),
        ("catalog_item", "price"),
        ("catalog_service", "price"),
        ("device", "sku"),
    ] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties/from-field/check",
            serde_json::json!({
                "record_kind": kind, "field": field, "property_type": "text",
            }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{kind} {field}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn catalog_categories_carry_the_shops_own_properties_and_links() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "cat_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "cat_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "cat_till", "password": "cat-till-1234", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "cat_till", "cat-till-1234").await;

    sqlx::raw_sql(
        "INSERT INTO catalog_categories (id, name, is_active)
         VALUES ('cat-phones', 'Phones', TRUE),
                ('cat-cases', 'Cases', TRUE),
                ('cat-old', 'Pagers', FALSE);
         INSERT INTO brands (id, name) VALUES ('cat-brand', 'Anker');
         INSERT INTO products (id, name, category_id) VALUES ('cat-model', 'Charger', 'cat-cases');",
    )
    .execute(&pool)
    .await
    .expect("record fixture");

    // A category property, and a model property linking to categories.
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "catalog_category", "name": "Aisle",
            "property_type": "text", "idempotency_key": "cat-aisle-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let aisle = json_body(response).await;
    assert_eq!(aisle["record_kind"], "catalog_category");
    let aisle_id = aisle["id"].as_str().unwrap().to_owned();
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "catalog_product", "name": "Also in",
            "property_type": "relation", "target_kind": "catalog_category",
            "idempotency_key": "cat-also-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let also_id = json_body(response).await["id"].as_str().unwrap().to_owned();

    // A category's value saves; a brand's id is not a category.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{aisle_id}/values/cat-phones"),
        serde_json::json!({"value": "A3"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    for record in ["cat-brand", "missing"] {
        let response = write(
            router.clone(),
            Method::PUT,
            &format!("/api/custom-properties/{aisle_id}/values/{record}"),
            serde_json::json!({"value": "B1"}),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{record}");
    }
    // Setting a category's value changes the catalog: a cashier may not.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{aisle_id}/values/cat-cases"),
        serde_json::json!({"value": "B1"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    // The picker finds categories in use by name.
    let found = json_body(
        get_authed(
            router.clone(),
            "/api/custom-properties/records?record_kind=catalog_category",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(
        found,
        serde_json::json!([
            {"id": "cat-cases", "label": "Cases"},
            {"id": "cat-phones", "label": "Phones"}
        ])
    );
    // A model links to categories, an archived one included, and only them.
    let also = format!("/api/custom-properties/{also_id}/values/cat-model");
    let response = write(
        router.clone(),
        Method::PUT,
        &also,
        serde_json::json!({"value": ["cat-phones", "cat-old"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = write(
        router.clone(),
        Method::PUT,
        &also,
        serde_json::json!({"value": ["cat-brand"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);

    let listed = properties(router.clone(), "catalog_category", &owner).await;
    assert_eq!(listed["properties"][0]["name"], "Aisle");
    assert_eq!(listed["values"]["cat-phones"][&aisle_id], "A3");
    let models = properties(router.clone(), "catalog_product", &owner).await;
    assert_eq!(models["records"]["cat-old"], "Pagers");
    assert_eq!(models["records"]["cat-phones"], "Phones");
}

/// The posted row and its journals, as text, to show a value never writes them.
async fn posted_snapshot(pool: &sqlx::PgPool, document_id: &str) -> (String, String) {
    let document: String =
        sqlx::query_scalar("SELECT to_jsonb(d)::text FROM documents d WHERE id = $1")
            .bind(document_id)
            .fetch_one(pool)
            .await
            .unwrap();
    let journals: String = sqlx::query_scalar(
        "SELECT COALESCE(string_agg(to_jsonb(j)::text || to_jsonb(l)::text, '|'
                                    ORDER BY j.id, l.id), '')
         FROM journals j JOIN journal_lines l ON l.journal_id = j.id",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    (document, journals)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn documents_carry_the_shops_own_properties_without_touching_the_books() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "doc_owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
             VALUES('dp-period','Docs','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
             VALUES('dp-customer','Mariam',TRUE,FALSE,TRUE);
         INSERT INTO services(id,name,is_active,base_selling_price)
             VALUES('dp-service','Screen fit',TRUE,100.00);",
    )
    .execute(&pool)
    .await
    .expect("document fixture");
    let owner = login(router.clone(), "doc_owner", "correct-horse-battery").await;
    for (name, role) in [("dp_books", "accountant"), ("dp_till", "cashier")] {
        let created = write(
            router.clone(),
            Method::POST,
            "/api/users",
            serde_json::json!({"username": name, "password": format!("{name}-pass-1"), "role": role}),
            &owner,
        )
        .await;
        assert_eq!(created.status(), StatusCode::CREATED);
    }
    let accountant = login(router.clone(), "dp_books", "dp_books-pass-1").await;
    let cashier = login(router.clone(), "dp_till", "dp_till-pass-1").await;

    let mut sale_ids = Vec::new();
    for key in ["dp-sale-1", "dp-sale-2"] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": key, "period_id": "dp-period", "party_id": "dp-customer",
                "lines": [{"kind": "service", "service_id": "dp-service", "unit_price": "100.00"}],
                "settlements": [{"method": "cash", "amount": "100.00"}],
            }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED);
        sale_ids.push(json_body(response).await["id"].as_str().unwrap().to_owned());
    }
    let response = write(
        router.clone(),
        Method::POST,
        "/api/sales-work",
        serde_json::json!({
            "idempotency_key": "dp-quote-1", "kind": "quotation", "party_id": "dp-customer",
            "lines": [{"kind": "service", "service_id": "dp-service", "quantity": "1",
                       "unit_price": "100.00"}]
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let quote_id = json_body(response).await["id"].as_str().unwrap().to_owned();

    // The customer shows its invoices (newest first) and quotes, read from
    // the documents' own customer, with their names.
    let customer = properties(router.clone(), "customer", &cashier).await;
    let links = |key: &str| {
        customer["system_links"]
            .as_array()
            .unwrap()
            .iter()
            .find(|system| system["key"] == key)
            .unwrap()["links"]["dp-customer"]
            .clone()
    };
    let newest_first: Vec<&str> = sale_ids.iter().rev().map(String::as_str).collect();
    assert_eq!(links("invoices"), serde_json::json!(newest_first));
    assert_eq!(links("quotes"), serde_json::json!([quote_id]));
    assert!(links("sale_returns").is_null());
    assert!(
        customer["records"][&sale_ids[0]]
            .as_str()
            .unwrap()
            .ends_with("Mariam")
    );
    // An invoice reads no quote it was not made from.
    let sale = properties(router.clone(), "sale", &owner).await;
    assert!(
        sale["system_links"][0]["links"]
            .as_object()
            .unwrap()
            .is_empty()
    );

    let mut ids = std::collections::HashMap::new();
    for (kind, name, key) in [
        ("sale", "Channel", "dp-p-sale"),
        ("quote", "Follow-up", "dp-p-quote"),
        ("purchase", "Courier", "dp-p-purchase"),
        ("purchase_order", "Bay", "dp-p-order"),
    ] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties",
            serde_json::json!({
                "record_kind": kind, "name": name, "property_type": "text",
                "idempotency_key": key
            }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED, "{kind}");
        ids.insert(
            kind,
            json_body(response).await["id"].as_str().unwrap().to_owned(),
        );
    }

    // A value on a posted invoice is kept by its id: the posted row and every
    // journal stay exactly as they were.
    let before = posted_snapshot(&pool, &sale_ids[0]).await;
    let response = write(
        router.clone(),
        Method::PUT,
        &format!(
            "/api/custom-properties/{}/values/{}",
            ids["sale"], sale_ids[0]
        ),
        serde_json::json!({"value": "Instagram"}),
        &accountant,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(posted_snapshot(&pool, &sale_ids[0]).await, before);
    let seen = properties(router.clone(), "sale", &owner).await;
    assert_eq!(seen["values"][&sale_ids[0]][&ids["sale"]], "Instagram");

    // The invoice register filters by it.
    let response = get_authed(
        router.clone(),
        &format!(
            "/api/documents/page?scope=sale&cp_filter={}:is:Instagram",
            ids["sale"]
        ),
        &owner,
    )
    .await;
    let status = response.status();
    let page = json_body(response).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    let listed: Vec<&str> = page["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["id"].as_str().unwrap())
        .collect();
    assert_eq!(listed, [sale_ids[0].as_str()]);

    // A cashier reads sale and quote properties and keeps quotes, but a posted
    // invoice's values need corrections, which a cashier has not by default.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!(
            "/api/custom-properties/{}/values/{}",
            ids["sale"], sale_ids[1]
        ),
        serde_json::json!({"value": "Walk-in"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        properties(router.clone(), "sale", &cashier).await["values"][&sale_ids[0]][&ids["sale"]],
        "Instagram"
    );
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{}/values/{quote_id}", ids["quote"]),
        serde_json::json!({"value": "Call Sunday"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = get_authed(
        router.clone(),
        &format!(
            "/api/sales-work/page?kind=quotation&cp_filter={}:contains:Sunday",
            ids["quote"]
        ),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let page = json_body(response).await;
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["items"][0]["id"], quote_id.as_str());

    // Purchasing stays with the books: a cashier neither reads nor sets it.
    for kind in ["purchase", "purchase_order"] {
        let response = get_authed(
            router.clone(),
            &format!("/api/custom-properties?record_kind={kind}"),
            &cashier,
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{kind}");
        let response = write(
            router.clone(),
            Method::PUT,
            &format!("/api/custom-properties/{}/values/anything", ids[kind]),
            serde_json::json!({"value": "x"}),
            &cashier,
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{kind}");
        properties(router.clone(), kind, &accountant).await;
    }
    let response = get_authed(
        router.clone(),
        &format!(
            "/api/purchase-orders/page?cp_filter={}:not_empty:",
            ids["purchase_order"]
        ),
        &accountant,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await["rows"].as_array().unwrap().len(),
        0
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn built_in_links_read_the_foreign_keys_and_hide_purchasing_from_a_cashier() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "sys_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "sys_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "sys_till", "password": "sys-till-123", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "sys_till", "sys-till-123").await;

    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier)
             VALUES ('sys-supplier', 'Wholesaler', FALSE, TRUE);
         INSERT INTO catalog_base_units (id, name, symbol) VALUES ('sys-unit', 'Each', 'ea');
         INSERT INTO brands (id, name) VALUES ('sys-brand', 'Anker'), ('sys-empty', 'Unused');
         INSERT INTO products (id, name, brand_id, created_at)
             VALUES ('sys-old', 'Cable', 'sys-brand', now() - interval '1 day'),
                    ('sys-new', 'Charger', 'sys-brand', now());
         INSERT INTO variants (
             id, product_id, sku, name, tracking_mode, condition_default, base_unit_id
         ) VALUES
             ('sys-item-a', 'sys-new', 'SYS-A', '20 W', 'quantity', 'new', 'sys-unit'),
             ('sys-item-b', 'sys-new', 'SYS-B', '30 W', 'quantity', 'new', 'sys-unit');
         INSERT INTO variant_reorder_policies (
             variant_id, reorder_point, target_quantity, preferred_supplier_id,
             updated_by_user_id
         ) SELECT 'sys-item-a', 1, 5, 'sys-supplier', id FROM users WHERE username = 'sys_owner';
         INSERT INTO purchase_orders (
             id, order_number, supplier_id, status, created_by_user_id, idempotency_key,
             payload_hash
         ) SELECT 'sys-order', 'PO-1', 'sys-supplier', 'draft', id, 'sys-po', 'hash'
           FROM users WHERE username = 'sys_owner';",
    )
    .execute(&pool)
    .await
    .expect("link fixture");

    let system = |set: &serde_json::Value, key: &str| {
        set["system_links"]
            .as_array()
            .unwrap()
            .iter()
            .find(|system| system["key"] == key)
            .cloned()
    };

    // A brand's models and a model's items, newest first, named.
    let brands = properties(router.clone(), "catalog_brand", &owner).await;
    let models = system(&brands, "models").unwrap();
    assert_eq!(models["target_kind"], "catalog_product");
    assert_eq!(
        models["links"],
        serde_json::json!({"sys-brand": ["sys-new", "sys-old"]})
    );
    assert_eq!(brands["records"]["sys-old"], "Cable");
    let products = properties(router.clone(), "catalog_product", &owner).await;
    let items = &system(&products, "items").unwrap()["links"]["sys-new"];
    let mut items: Vec<&str> = items
        .as_array()
        .unwrap()
        .iter()
        .map(|id| id.as_str().unwrap())
        .collect();
    items.sort_unstable();
    assert_eq!(items, ["sys-item-a", "sys-item-b"]);
    assert_eq!(products["records"]["sys-item-a"], "Charger · 20 W");

    // A supplier's orders and the items it supplies; a cashier sees the items
    // but no purchasing column and no purchasing names.
    let supplier = properties(router.clone(), "supplier", &owner).await;
    assert_eq!(
        system(&supplier, "purchase_orders").unwrap()["links"],
        serde_json::json!({"sys-supplier": ["sys-order"]})
    );
    assert_eq!(supplier["records"]["sys-order"], "PO-1 · Wholesaler");
    assert_eq!(
        system(&supplier, "items_supplied").unwrap()["links"],
        serde_json::json!({"sys-supplier": ["sys-item-a"]})
    );
    let seen = properties(router.clone(), "supplier", &cashier).await;
    assert!(system(&seen, "purchase_orders").is_none());
    assert!(system(&seen, "bills").is_none());
    assert!(system(&seen, "items_supplied").is_some());
    assert!(seen["records"].get("sys-order").is_none());

    // The links are read, never written: the cell is not a property.
    let response = write(
        router.clone(),
        Method::PUT,
        "/api/custom-properties/items_supplied/values/sys-supplier",
        serde_json::json!({"value": ["sys-item-b"]}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_owner_hides_a_property_from_a_role_or_makes_it_read_only() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "fa_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "fa_owner", "correct-horse-battery").await;
    for (name, role) in [("fa_books", "accountant"), ("fa_till", "cashier")] {
        let created = write(
            router.clone(),
            Method::POST,
            "/api/users",
            serde_json::json!({"username": name, "password": format!("{name}-pass-1"), "role": role}),
            &owner,
        )
        .await;
        assert_eq!(created.status(), StatusCode::CREATED);
    }
    let accountant = login(router.clone(), "fa_books", "fa_books-pass-1").await;
    let cashier = login(router.clone(), "fa_till", "fa_till-pass-1").await;
    sqlx::raw_sql(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier)
         VALUES ('fa-customer', 'Aisha', TRUE, FALSE);",
    )
    .execute(&pool)
    .await
    .expect("record fixture");

    let mut ids = Vec::new();
    for (name, key) in [("Margin note", "fa-1"), ("Tier", "fa-2")] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/custom-properties",
            serde_json::json!({
                "record_kind": "customer", "name": name, "property_type": "text",
                "idempotency_key": key
            }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED);
        let property = json_body(response).await;
        assert_eq!(
            property["access"],
            serde_json::json!({"accountant": "edit", "cashier": "edit"})
        );
        ids.push(property["id"].as_str().unwrap().to_owned());
    }
    let (note, tier) = (ids[0].clone(), ids[1].clone());
    let note_path = format!("/api/custom-properties/{note}");
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{note_path}/values/fa-customer"),
        serde_json::json!({"value": "Buys at cost"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);

    // Only the owner sets who may see and change a property.
    let rule = serde_json::json!({
        "access": {"accountant": "read", "cashier": "hidden"},
        "expected_version": 1
    });
    for cookies in [&accountant, &cashier] {
        let response = write(
            router.clone(),
            Method::PUT,
            &format!("{note_path}/access"),
            rule.clone(),
            cookies,
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{note_path}/access"),
        rule.clone(),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let changed = json_body(response).await;
    assert_eq!(
        changed["access"],
        serde_json::json!({"accountant": "read", "cashier": "hidden"})
    );
    assert_eq!(changed["version"], 2);
    // A stale version is refused; the same rule again changes nothing.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{note_path}/access"),
        rule,
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_events WHERE action = 'custom_property.access'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audits, 1);

    // The cashier never receives the hidden property, its values or its name.
    let seen = properties(router.clone(), "customer", &cashier).await;
    let text = seen.to_string();
    assert_eq!(seen["properties"].as_array().unwrap().len(), 1);
    assert_eq!(seen["properties"][0]["id"], tier.as_str());
    assert!(
        !text.contains("Margin note") && !text.contains("Buys at cost"),
        "{text}"
    );
    // Filtering, setting or changing it is as if it were not there.
    let response = get_authed(
        router.clone(),
        &format!("/api/parties/customers?status=active&cp_filter={note}:contains:cost"),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{note_path}/values/fa-customer"),
        serde_json::json!({"value": "x"}),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let history = get_authed(
        router.clone(),
        "/api/records/customer/fa-customer/activity",
        &cashier,
    )
    .await;
    assert_eq!(history.status(), StatusCode::OK);
    let text = json_body(history).await.to_string();
    assert!(
        !text.contains("Buys at cost") && !text.contains(&note),
        "{text}"
    );

    // The accountant reads it but may not change its value.
    let seen = properties(router.clone(), "customer", &accountant).await;
    assert_eq!(seen["values"]["fa-customer"][&note], "Buys at cost");
    assert_eq!(seen["properties"][0]["access"]["accountant"], "read");
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{note_path}/values/fa-customer"),
        serde_json::json!({"value": "Changed"}),
        &accountant,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let body = json_body(response).await;
    assert_eq!(body["error"]["code"], "field_locked");
    assert_eq!(body["error"]["details"]["field"], note.as_str());
    // Nor rename it, though the accountant manages the shop's fields.
    let response = write(
        router.clone(),
        Method::PUT,
        &note_path,
        serde_json::json!({"expected_version": 2, "name": "Note"}),
        &accountant,
    )
    .await;
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    // Back to everyone: no rule is left behind.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("{note_path}/access"),
        serde_json::json!({
            "access": {"accountant": "edit", "cashier": "edit"},
            "expected_version": 2
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let rules: i64 = sqlx::query_scalar("SELECT count(*) FROM custom_property_access")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rules, 0);
    let seen = properties(router.clone(), "customer", &cashier).await;
    assert_eq!(seen["properties"].as_array().unwrap().len(), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn lookups_and_rollups_read_linked_records_and_posted_totals() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "lr_owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
             VALUES('lr-period','Rollups','1900-01-01','2200-12-31','open');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
             VALUES('lr-customer','Mariam',TRUE,FALSE,TRUE),
                   ('lr-quiet','Hamad',TRUE,FALSE,TRUE);
         INSERT INTO services(id,name,is_active,base_selling_price)
             VALUES('lr-fit','Screen fit',TRUE,100.00),
                   ('lr-battery','Battery swap',TRUE,60.00);",
    )
    .execute(&pool)
    .await
    .expect("rollup fixture");
    let owner = login(router.clone(), "lr_owner", "correct-horse-battery").await;
    for (name, role) in [("lr_books", "accountant"), ("lr_till", "cashier")] {
        let created = write(
            router.clone(),
            Method::POST,
            "/api/users",
            serde_json::json!({"username": name, "password": format!("{name}-pass-1"), "role": role}),
            &owner,
        )
        .await;
        assert_eq!(created.status(), StatusCode::CREATED);
    }
    let accountant = login(router.clone(), "lr_books", "lr_books-pass-1").await;
    let cashier = login(router.clone(), "lr_till", "lr_till-pass-1").await;

    for (key, service, price) in [
        ("lr-sale-1", "lr-fit", "100.00"),
        ("lr-sale-2", "lr-battery", "60.00"),
    ] {
        let response = write(
            router.clone(),
            Method::POST,
            "/api/sales",
            serde_json::json!({
                "idempotency_key": key, "period_id": "lr-period", "party_id": "lr-customer",
                "lines": [{"kind": "service", "service_id": service, "unit_price": price}],
                "settlements": [{"method": "cash", "amount": price}],
            }),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::CREATED);
    }

    let owner_ref = &owner;
    let create = |body: serde_json::Value| {
        write(
            router.clone(),
            Method::POST,
            "/api/custom-properties",
            body,
            owner_ref,
        )
    };
    let response = create(serde_json::json!({
        "record_kind": "catalog_service", "name": "Hours", "property_type": "number",
        "idempotency_key": "lr-hours"
    }))
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let hours = json_body(response).await["id"].as_str().unwrap().to_owned();
    let response = create(serde_json::json!({
        "record_kind": "customer", "name": "Services used", "property_type": "relation",
        "target_kind": "catalog_service", "idempotency_key": "lr-used"
    }))
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let used = json_body(response).await["id"].as_str().unwrap().to_owned();
    for (path, value) in [
        (format!("{hours}/values/lr-fit"), serde_json::json!("2")),
        (
            format!("{hours}/values/lr-battery"),
            serde_json::json!("3.5"),
        ),
        (
            format!("{used}/values/lr-customer"),
            serde_json::json!(["lr-battery", "lr-fit"]),
        ),
    ] {
        let response = write(
            router.clone(),
            Method::PUT,
            &format!("/api/custom-properties/{path}"),
            serde_json::json!({"value": value}),
            &owner,
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    // A source that does not hold together is refused.
    for (key, body) in [
        (
            "lr-bad-1",
            serde_json::json!({"property_type": "rollup", "source": {"via": {"property": used}, "aggregate": "sum"}}),
        ),
        (
            "lr-bad-2",
            serde_json::json!({"property_type": "lookup", "source": {"via": {"property": used}, "field": {"built_in": "name"}, "aggregate": "count"}}),
        ),
        (
            "lr-bad-3",
            serde_json::json!({"property_type": "rollup", "source": {"via": {"property": used}, "field": {"built_in": "total"}, "aggregate": "sum"}}),
        ),
        (
            "lr-bad-4",
            serde_json::json!({"property_type": "lookup", "source": {"via": {"system": "bills"}, "field": {"built_in": "name"}}}),
        ),
        ("lr-bad-5", serde_json::json!({"property_type": "lookup"})),
        (
            "lr-bad-6",
            serde_json::json!({"property_type": "text", "source": {"via": {"property": used}}}),
        ),
        (
            "lr-bad-7",
            serde_json::json!({"property_type": "lookup", "source": {"via": {"property": hours}, "field": {"built_in": "name"}}}),
        ),
    ] {
        let mut body = body;
        body["record_kind"] = serde_json::json!("customer");
        body["name"] = serde_json::json!(key);
        body["idempotency_key"] = serde_json::json!(key);
        let response = create(body).await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{key}");
    }

    let mut ids = std::collections::HashMap::new();
    for (name, property_type, source) in [
        (
            "Service names",
            "lookup",
            serde_json::json!({"via": {"property": used}, "field": {"built_in": "name"}}),
        ),
        (
            "Service hours",
            "lookup",
            serde_json::json!({"via": {"property": used}, "field": {"property": hours}}),
        ),
        (
            "Total hours",
            "rollup",
            serde_json::json!({"via": {"property": used}, "field": {"property": hours}, "aggregate": "sum"}),
        ),
        (
            "Services",
            "rollup",
            serde_json::json!({"via": {"property": used}, "aggregate": "count"}),
        ),
        (
            "Spent",
            "rollup",
            serde_json::json!({"via": {"system": "invoices"}, "field": {"built_in": "total"}, "aggregate": "sum", "money": false}),
        ),
    ] {
        let response = create(serde_json::json!({
            "record_kind": "customer", "name": name, "property_type": property_type,
            "source": source, "idempotency_key": format!("lr-{name}")
        }))
        .await;
        assert_eq!(response.status(), StatusCode::CREATED, "{name}");
        let property = json_body(response).await;
        ids.insert(name, property["id"].as_str().unwrap().to_owned());
        if name == "Spent" {
            // The server works out where the links lead and that it is money.
            assert_eq!(property["source"]["target_kind"], "sale");
            assert_eq!(property["source"]["money"], true);
        }
        if name == "Total hours" {
            assert_eq!(property["source"]["target_kind"], "catalog_service");
            assert_eq!(property["source"]["money"], false);
        }
    }

    // Values are worked out on read, in link order, and never stored.
    let set = properties(router.clone(), "customer", &owner).await;
    let value =
        |set: &serde_json::Value, name: &str| set["values"]["lr-customer"][&ids[name]].clone();
    assert_eq!(
        value(&set, "Service names"),
        serde_json::json!(["Battery swap", "Screen fit"])
    );
    assert_eq!(
        value(&set, "Service hours"),
        serde_json::json!(["3.5", "2"])
    );
    assert_eq!(value(&set, "Total hours"), "5.5");
    assert_eq!(value(&set, "Services"), "2");
    assert_eq!(value(&set, "Spent"), "160");
    assert!(set["values"]["lr-quiet"].get(&ids["Spent"]).is_none());
    let stored: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM custom_property_values v JOIN custom_properties p
           ON p.id = v.property_id WHERE p.property_type IN ('lookup', 'rollup')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stored, 0);

    // A cashier sees what it links to, but no posted totals.
    let seen = properties(router.clone(), "customer", &cashier).await;
    let names: Vec<&str> = seen["properties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|property| property["name"].as_str().unwrap())
        .collect();
    assert!(
        names.contains(&"Total hours") && !names.contains(&"Spent"),
        "{names:?}"
    );
    assert!(seen["values"]["lr-customer"].get(&ids["Spent"]).is_none());
    assert_eq!(value(&seen, "Total hours"), "5.5");

    // Hiding the field it reads from hides the rollup too.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{hours}/access"),
        serde_json::json!({"access": {"accountant": "hidden", "cashier": "edit"}, "expected_version": 1}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let seen = properties(router.clone(), "customer", &accountant).await;
    let text = seen.to_string();
    assert!(
        !text.contains("Total hours") && !text.contains("Service hours"),
        "{text}"
    );
    assert_eq!(value(&seen, "Spent"), "160");
    assert_eq!(value(&seen, "Services"), "2");

    // Nobody types into it, and it keeps its type.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!(
            "/api/custom-properties/{}/values/lr-customer",
            ids["Services"]
        ),
        serde_json::json!({"value": "9"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{}", ids["Services"]),
        serde_json::json!({"expected_version": 1, "name": "Services", "property_type": "number"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    // What it reads through or from can't change type or go while it reads.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{used}"),
        serde_json::json!({"expected_version": 1, "name": "Services used", "property_type": "text"}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let response = write(
        router.clone(),
        Method::DELETE,
        &format!("/api/custom-properties/{hours}"),
        serde_json::json!({"expected_version": 2}),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    assert!(
        json_body(response).await["error"]["message"]
            .as_str()
            .unwrap()
            .contains("Total hours")
    );
    // A list can't be filtered or sorted by it.
    let response = get_authed(
        router.clone(),
        &format!(
            "/api/parties/customers?status=active&cp_sort={}:desc",
            ids["Spent"]
        ),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    // Changing where it reads from is checked again.
    let response = write(
        router.clone(),
        Method::PUT,
        &format!("/api/custom-properties/{}", ids["Total hours"]),
        serde_json::json!({
            "expected_version": 1, "name": "Total hours",
            "source": {"via": {"property": used}, "field": {"property": hours}, "aggregate": "max"}
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let set = properties(router.clone(), "customer", &owner).await;
    assert_eq!(value(&set, "Total hours"), "3.5");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_cashier_cannot_filter_by_a_link_to_purchasing_records() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "pf_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "pf_owner", "correct-horse-battery").await;
    let created = write(
        router.clone(),
        Method::POST,
        "/api/users",
        serde_json::json!({"username": "pf_till", "password": "pf-till-1234", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "pf_till", "pf-till-1234").await;
    let response = write(
        router.clone(),
        Method::POST,
        "/api/custom-properties",
        serde_json::json!({
            "record_kind": "customer", "name": "Bills", "property_type": "relation",
            "target_kind": "purchase", "idempotency_key": "pf-bills-1"
        }),
        &owner,
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let bills_id = json_body(response).await["id"].as_str().unwrap().to_owned();

    // The owner filters customers by it; a cashier, who never sees
    // purchases, is told the property is not there, as for any it can't see.
    let path = format!("/api/parties/customers?status=active&cp_filter={bills_id}:not_empty:");
    let response = get_authed(router.clone(), &path, &owner).await;
    assert_eq!(response.status(), StatusCode::OK);
    let response = get_authed(router.clone(), &path, &cashier).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    let path = format!("/api/parties/customers?status=active&cp_sort={bills_id}:asc");
    let response = get_authed(router.clone(), &path, &cashier).await;
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
}

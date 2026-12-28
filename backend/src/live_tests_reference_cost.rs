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

async fn call(
    router: axum::Router,
    method: Method,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> (StatusCode, serde_json::Value) {
    let response = send(
        router,
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn add_staff(router: axum::Router, owner: &SessionCookies, username: &str, role: &str) {
    let (status, _) = call(
        router,
        Method::POST,
        "/api/users",
        serde_json::json!({"username": username, "password": "staff-pass-1", "role": role}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}

/// The reference cost is the owner's to set and change; the accountant may
/// still add and edit items without it, and every role that sells sees it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn reference_cost_is_owner_set_and_shown_to_sellers() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "cost_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "cost_owner", "correct-horse-battery").await;
    add_staff(router.clone(), &owner, "cost_books", "accountant").await;
    add_staff(router.clone(), &owner, "cost_till", "cashier").await;
    let accountant = login(router.clone(), "cost_books", "staff-pass-1").await;
    let cashier = login(router.clone(), "cost_till", "staff-pass-1").await;

    let (status, product) = call(
        router.clone(),
        Method::POST,
        "/api/products",
        serde_json::json!({"name": "Galaxy A55 5G", "brand": "Samsung"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let variants_path = format!("/api/products/{}/variants", product["id"].as_str().unwrap());
    let item = |sku: &str, cost: Option<&str>| {
        let mut body = serde_json::json!({
            "sku": sku, "name": "Black · 12/256 GB", "tracking_mode": "serialized",
            "condition_default": "new", "required_identifier_kind": "imei"
        });
        if let Some(cost) = cost {
            body["reference_cost"] = serde_json::json!(cost);
        }
        body
    };

    // The accountant adds items, but not with a cost.
    let (status, error) = call(
        router.clone(),
        Method::POST,
        &variants_path,
        item("A55-ACC", Some("900")),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{error}");
    let (status, plain) = call(
        router.clone(),
        Method::POST,
        &variants_path,
        item("A55-ACC", None),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{plain}");
    assert_eq!(plain["reference_cost"], serde_json::Value::Null);

    // The owner's amount is checked and kept at the shop's minor units.
    for bad in ["0", "-5", "nine"] {
        let (status, _) = call(
            router.clone(),
            Method::POST,
            &variants_path,
            item("A55-BAD", Some(bad)),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (status, costed) = call(
        router.clone(),
        Method::POST,
        &variants_path,
        item("A55-OWN", Some("950.5")),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{costed}");
    assert_eq!(costed["reference_cost"], "950.50");
    let costed_path = format!("/api/variants/{}", costed["id"].as_str().unwrap());

    // An accountant's edit without the cost keeps it; with it, it is refused.
    let (status, renamed) = call(
        router.clone(),
        Method::PATCH,
        &costed_path,
        serde_json::json!({"name": "Black · 12/512 GB"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["reference_cost"], "950.50");
    let (status, _) = call(
        router.clone(),
        Method::PATCH,
        &costed_path,
        serde_json::json!({"reference_cost": "10"}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The owner changes and clears it.
    let (status, changed) = call(
        router.clone(),
        Method::PATCH,
        &costed_path,
        serde_json::json!({"reference_cost": "1000"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["reference_cost"], "1000.00");

    // The till sees it, and can find a customer by phone or email.
    sqlx::query(
        "INSERT INTO parties (id, display_name, phone, email, is_customer, is_supplier, is_active)
         VALUES ('till-customer', 'Till Customer', '+974 5555 0100', 'till@example.com',
                 TRUE, FALSE, TRUE)",
    )
    .execute(&pool)
    .await
    .unwrap();
    let response = get_authed(router.clone(), "/api/pos/sell-bootstrap", &cashier).await;
    assert_eq!(response.status(), StatusCode::OK);
    let sell = json_body(response).await;
    let till_item = sell["variants"]
        .as_array()
        .unwrap()
        .iter()
        .find(|variant| variant["sku"] == "A55-OWN")
        .expect("costed item on the till");
    assert_eq!(till_item["reference_cost"], "1000.00");
    let customer = sell["customers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|customer| customer["id"] == "till-customer")
        .expect("customer on the till");
    assert_eq!(customer["phone"], "+974 5555 0100");
    assert_eq!(customer["email"], "till@example.com");
    assert!(customer["avatar_version"].is_null());
    // The till's customers alone are the same list.
    let customers = get_authed(router.clone(), "/api/pos/sell-customers", &cashier).await;
    assert_eq!(customers.status(), StatusCode::OK);
    assert_eq!(json_body(customers).await, sell["customers"]);

    let (status, cleared) = call(
        router.clone(),
        Method::PATCH,
        &costed_path,
        serde_json::json!({"reference_cost": null}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert_eq!(cleared["reference_cost"], serde_json::Value::Null);

    // Nothing posts from it.
    let journal_lines: i64 = sqlx::query_scalar("SELECT count(*) FROM journal_lines")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(journal_lines, 0);
}

use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

const CHANGED_ELSEWHERE: &str = "The quick keys changed on another device. Reload to see them.";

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

async fn save(
    router: axum::Router,
    pages: Value,
    expected_version: Option<i64>,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router,
        json_request(
            Method::PUT,
            "/api/pos-quick-keys",
            json!({"pages": pages, "expected_version": expected_version}),
            Some(cookies),
            true,
        ),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn layout(router: axum::Router, cookies: &SessionCookies) -> Value {
    let response = get_authed(router, "/api/pos-quick-keys", cookies).await;
    assert_eq!(response.status(), StatusCode::OK);
    json_body(response).await
}

/// A shop with an owner, a cashier, two items sold by quantity, a device
/// item and a service.
async fn shop(router: &axum::Router, pool: &sqlx::PgPool) -> (SessionCookies, SessionCookies) {
    bootstrap_owner(pool, "keys_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "keys_owner", "correct-horse-battery").await;
    let created = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            json!({"username": "keys_till", "password": "quick-till-12", "role": "cashier"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(created.status(), StatusCode::CREATED);
    let cashier = login(router.clone(), "keys_till", "quick-till-12").await;
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'keys_owner'")
        .fetch_one(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO products (id, name, is_active) VALUES ('keys-product', 'Cafe', TRUE)")
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default,
                               required_identifier_kind, is_active, base_selling_price)
         VALUES ('keys-latte', 'keys-product', 'KEYS-LATTE', 'Latte', 'quantity', 'new', NULL, TRUE, 14.00),
                ('keys-cake', 'keys-product', 'KEYS-CAKE', 'Cake', 'quantity', 'new', NULL, TRUE, 18.00),
                ('keys-phone', 'keys-product', 'KEYS-PHONE', 'Phone', 'serialized', 'new', 'imei', TRUE, 900.00)",
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO services (id, name, is_active, created_by_user_id)
         VALUES ('keys-delivery', 'Delivery', TRUE, $1)",
    )
    .bind(&owner_id)
    .execute(pool)
    .await
    .unwrap();
    (owner, cashier)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_shop_keeps_one_quick_key_layout_every_till_reads() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier) = shop(&router, &pool).await;

    // Nothing is kept until someone saves; only catalog writers may edit.
    assert_eq!(
        layout(router.clone(), &cashier).await,
        json!({"pages": [], "version": 0, "can_edit": false})
    );
    assert_eq!(
        layout(router.clone(), &owner).await["can_edit"],
        json!(true)
    );

    let pages = json!([
        {"name": " Drinks ", "keys": [
            {"kind": "variant", "id": "keys-latte"},
            {"kind": "service", "id": "keys-delivery"}
        ]},
        {"name": "Food", "keys": [{"kind": "variant", "id": "keys-cake"}]}
    ]);
    assert_eq!(
        save(router.clone(), pages.clone(), None, &cashier).await.0,
        StatusCode::FORBIDDEN
    );
    let first = save(router.clone(), pages.clone(), None, &owner).await;
    assert_eq!(first.0, StatusCode::OK, "{}", first.1);
    assert_eq!(first.1["version"], json!(1));

    // Every till reads the layout with each key's current name, an item
    // with its product.
    let seen = layout(router.clone(), &cashier).await;
    assert_eq!(
        seen,
        json!({
            "pages": [
                {"name": "Drinks", "keys": [
                    {"kind": "variant", "id": "keys-latte", "name": "Cafe · Latte", "available": true,
                     "price": "14.00", "image_id": null, "sold_out": false},
                    {"kind": "service", "id": "keys-delivery", "name": "Delivery", "available": true,
                     "price": null, "image_id": null, "sold_out": false}
                ]},
                {"name": "Food", "keys": [
                    {"kind": "variant", "id": "keys-cake", "name": "Cafe · Cake", "available": true,
                     "price": "18.00", "image_id": null, "sold_out": false}
                ]}
            ],
            "version": 1,
            "can_edit": false
        })
    );

    // A second first save, or a save over an old version, is refused.
    for expected in [None, Some(7)] {
        let stale = save(router.clone(), json!([]), expected, &owner).await;
        assert_eq!(stale.0, StatusCode::CONFLICT, "{}", stale.1);
        assert_eq!(stale.1["error"]["message"], json!(CHANGED_ELSEWHERE));
    }

    // Devices sell by IMEI, unknown ids and bad pages are refused; nothing
    // changes.
    for bad in [
        json!([{"name": "Phones", "keys": [{"kind": "variant", "id": "keys-phone"}]}]),
        json!([{"name": "Gone", "keys": [{"kind": "variant", "id": "keys-missing"}]}]),
        json!([{"name": "Gone", "keys": [{"kind": "service", "id": "keys-missing"}]}]),
        json!([{"name": "Twice", "keys": [
            {"kind": "variant", "id": "keys-latte"},
            {"kind": "variant", "id": "keys-latte"}
        ]}]),
        json!([{"name": "Same", "keys": []}, {"name": "same", "keys": []}]),
        json!([{"name": "", "keys": []}]),
        json!([{"name": "Hot\ndrinks", "keys": []}]),
        json!([{"name": "Odd", "keys": [{"kind": "device", "id": "keys-phone"}]}]),
    ] {
        let refused = save(router.clone(), bad.clone(), Some(1), &owner).await;
        assert!(
            refused.0 == StatusCode::BAD_REQUEST || refused.0 == StatusCode::UNPROCESSABLE_ENTITY,
            "{bad}: {} {}",
            refused.0,
            refused.1
        );
    }
    assert_eq!(layout(router.clone(), &owner).await["version"], json!(1));

    // An archived item stays on its key as not selling; a save may keep it.
    sqlx::query("UPDATE variants SET is_active = FALSE WHERE id = 'keys-cake'")
        .execute(&pool)
        .await
        .unwrap();
    let archived = layout(router.clone(), &cashier).await;
    assert_eq!(archived["pages"][1]["keys"][0]["available"], json!(false));
    let kept = save(router.clone(), pages.clone(), Some(1), &owner).await;
    assert_eq!(kept.0, StatusCode::OK, "{}", kept.1);
    assert_eq!(kept.1["version"], json!(2));

    // Saving no pages clears the layout and moves the version on.
    let cleared = save(router.clone(), json!([]), Some(2), &owner).await;
    assert_eq!(cleared.0, StatusCode::OK, "{}", cleared.1);
    assert_eq!(
        layout(router.clone(), &cashier).await,
        json!({"pages": [], "version": 3, "can_edit": false})
    );

    // Each save leaves one audit row naming who saved which version.
    let audited: Vec<(String, i64)> = sqlx::query_as(
        "SELECT actor_user_id, (payload ->> 'version')::BIGINT FROM audit_events
         WHERE action = 'pos_quick_keys.save' ORDER BY 2",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'keys_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        audited,
        vec![(owner_id.clone(), 1), (owner_id.clone(), 2), (owner_id, 3)]
    );

    // Quick keys never touch the books or stock.
    let journals: i64 = sqlx::query_scalar("SELECT count(*) FROM journals")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(journals, 0);
}

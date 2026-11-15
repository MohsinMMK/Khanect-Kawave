//! The Catalog tree's brand and model registers on owned disposable
//! PostgreSQL only:
//! `cargo test live_tests_catalog_registers -- --ignored --test-threads=1`.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send,
};

const OWNER_PASSWORD: &str = "correct-horse-battery";
const STAFF_PASSWORD: &str = "catalog-registers-1";

async fn login(router: &axum::Router, username: &str, password: &str) -> SessionCookies {
    let response = send(
        router.clone(),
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

async fn get(router: &axum::Router, path: &str, cookies: &SessionCookies) -> (StatusCode, Value) {
    let response = get_authed(router.clone(), path, cookies).await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn page(router: &axum::Router, path: &str, cookies: &SessionCookies) -> Value {
    let (status, body) = get(router, path, cookies).await;
    assert_eq!(status, StatusCode::OK, "{path}: {body}");
    body
}

/// `(name, model_count, item_count)` for each brand row.
fn brand_counts(body: &Value) -> Vec<(String, i64, i64)> {
    body["rows"]
        .as_array()
        .expect("brand rows")
        .iter()
        .map(|row| {
            (
                row["name"].as_str().unwrap().to_owned(),
                row["model_count"].as_i64().unwrap(),
                row["item_count"].as_i64().unwrap(),
            )
        })
        .collect()
}

/// `(name, item_count, trim_count)` for each model row.
fn model_counts(body: &Value) -> Vec<(String, i64, i64)> {
    body["rows"]
        .as_array()
        .expect("model rows")
        .iter()
        .map(|row| {
            (
                row["name"].as_str().unwrap().to_owned(),
                row["item_count"].as_i64().unwrap(),
                row["trim_count"].as_i64().unwrap(),
            )
        })
        .collect()
}

fn names(body: &Value) -> Vec<String> {
    body["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| row["name"].as_str().unwrap().to_owned())
        .collect()
}

fn owned(rows: &[(&str, i64, i64)]) -> Vec<(String, i64, i64)> {
    rows.iter()
        .map(|(name, a, b)| ((*name).to_owned(), *a, *b))
        .collect()
}

fn money(value: &Value) -> f64 {
    value.as_str().expect("money text").parse().expect("money")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn catalog_registers_page_brands_and_models_and_search_down_the_tree() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", OWNER_PASSWORD)
        .await
        .expect("bootstrap test owner");
    sqlx::raw_sql(
        "INSERT INTO brands (id, name) VALUES
            ('reg-apple', 'Apple'), ('reg-samsung', 'Samsung'), ('reg-zeta', 'Zeta');
         INSERT INTO products (id, name, brand, brand_id) VALUES
            ('reg-iphone', 'iPhone 16', 'Apple', 'reg-apple'),
            ('reg-ipad', 'iPad Air', 'Apple', 'reg-apple'),
            ('reg-galaxy', 'Galaxy S25', 'Samsung', 'reg-samsung'),
            ('reg-cable', 'USB cable', '', NULL);
         INSERT INTO product_trims (id, product_id, name) VALUES ('reg-iphone-pro', 'reg-iphone', 'Pro');
         INSERT INTO variants (id, product_id, trim_id, sku, name, tracking_mode, condition_default,
                               required_identifier_kind, barcode, base_selling_price) VALUES
            ('reg-ip-128', 'reg-iphone', 'reg-iphone-pro', 'IP16-128', 'iPhone 16 Pro 128 GB',
             'serialized', 'new', 'imei', '0194253000017', 3000),
            ('reg-ip-256', 'reg-iphone', NULL, 'IP16-256', 'iPhone 16 256 GB',
             'serialized', 'new', 'imei', NULL, 3500),
            ('reg-ipad-64', 'reg-ipad', NULL, 'IPADAIR-64', 'iPad Air 64 GB',
             'serialized', 'new', 'imei', NULL, NULL),
            ('reg-gs-128', 'reg-galaxy', NULL, 'S25-128', 'Galaxy S25 128 GB',
             'serialized', 'new', 'imei', NULL, 2800),
            ('reg-cable-1', 'reg-cable', NULL, 'CABLE-1', 'USB cable 1 m',
             'serialized', 'new', 'imei', NULL, 20);",
    )
    .execute(&pool)
    .await
    .expect("insert catalog fixture");
    let owner = login(&router, "owner", OWNER_PASSWORD).await;

    // Every brand in name order, counted, with the models without a brand
    // beside them; a brand with no models still shows.
    let brands = page(&router, "/api/catalog/brands/register", &owner).await;
    assert_eq!(
        brand_counts(&brands),
        owned(&[("Apple", 2, 3), ("Samsung", 1, 1), ("Zeta", 0, 0)])
    );
    assert_eq!(brands["total"], 3);
    assert_eq!(brands["has_more"], false);
    assert_eq!(brands["unbranded_model_count"], 1);
    assert_eq!(brands["rows"][0]["id"], "reg-apple");
    assert_eq!(brands["rows"][0]["has_logo"], false);
    assert_eq!(brands["rows"][0]["is_active"], true);

    // Paging.
    let first = page(&router, "/api/catalog/brands/register?limit=2", &owner).await;
    assert_eq!(names(&first), ["Apple", "Samsung"]);
    assert_eq!(
        (first["has_more"].clone(), first["total"].clone()),
        (json!(true), json!(3))
    );
    let rest = page(
        &router,
        "/api/catalog/brands/register?offset=2&limit=2",
        &owner,
    )
    .await;
    assert_eq!(names(&rest), ["Zeta"]);
    assert_eq!(rest["has_more"], false);

    // An item's SKU reaches its brand and its model, and narrows the counts.
    let found = page(
        &router,
        "/api/catalog/brands/register?search=ip16-256",
        &owner,
    )
    .await;
    assert_eq!(brand_counts(&found), owned(&[("Apple", 1, 1)]));
    assert_eq!(found["unbranded_model_count"], 0);
    let models = page(
        &router,
        "/api/catalog/models/register?brand_id=reg-apple&search=ip16-256",
        &owner,
    )
    .await;
    assert_eq!(model_counts(&models), owned(&[("iPhone 16", 1, 0)]));

    // A barcode reaches the edition too.
    let models = page(
        &router,
        "/api/catalog/models/register?brand_id=reg-apple&search=0194253000017",
        &owner,
    )
    .await;
    assert_eq!(model_counts(&models), owned(&[("iPhone 16", 1, 1)]));
    let found = page(
        &router,
        "/api/catalog/brands/register?search=0194253000017",
        &owner,
    )
    .await;
    assert_eq!(brand_counts(&found), owned(&[("Apple", 1, 1)]));

    // An edition's name reaches its model and the items under it.
    let models = page(&router, "/api/catalog/models/register?search=pro", &owner).await;
    assert_eq!(model_counts(&models), owned(&[("iPhone 16", 1, 1)]));

    // A brand's own name keeps everything under it; an empty brand matches
    // on its name alone.
    let found = page(&router, "/api/catalog/brands/register?search=apple", &owner).await;
    assert_eq!(brand_counts(&found), owned(&[("Apple", 2, 3)]));
    let found = page(&router, "/api/catalog/brands/register?search=zeta", &owner).await;
    assert_eq!(brand_counts(&found), owned(&[("Zeta", 0, 0)]));
    let found = page(&router, "/api/catalog/brands/register?search=cable", &owner).await;
    assert_eq!(brand_counts(&found), Vec::<(String, i64, i64)>::new());
    assert_eq!(found["unbranded_model_count"], 1);

    // Models of one brand, with the product fields, counts and price range.
    let models = page(
        &router,
        "/api/catalog/models/register?brand_id=reg-apple",
        &owner,
    )
    .await;
    assert_eq!(
        model_counts(&models),
        owned(&[("iPad Air", 1, 0), ("iPhone 16", 2, 1)])
    );
    assert_eq!(models["total"], 2);
    let iphone = &models["rows"][1];
    assert_eq!(iphone["id"], "reg-iphone");
    assert_eq!(iphone["brand_id"], "reg-apple");
    assert_eq!(iphone["brand_name"], "Apple");
    assert_eq!(iphone["is_active"], true);
    assert!(iphone["created_at"].is_string());
    assert_eq!(money(&iphone["price_min"]), 3000.0);
    assert_eq!(money(&iphone["price_max"]), 3500.0);
    assert!(models["rows"][0]["price_min"].is_null());

    // Sorts: a model without a price stays last either way.
    for (sort, expected) in [
        ("price_asc", ["iPhone 16", "iPad Air"]),
        ("price_desc", ["iPhone 16", "iPad Air"]),
        ("items_desc", ["iPhone 16", "iPad Air"]),
        ("items_asc", ["iPad Air", "iPhone 16"]),
        ("name_desc", ["iPhone 16", "iPad Air"]),
    ] {
        let sorted = page(
            &router,
            &format!("/api/catalog/models/register?brand_id=reg-apple&sort={sort}"),
            &owner,
        )
        .await;
        assert_eq!(names(&sorted), expected, "{sort}");
    }

    // Models without a brand, every model, and paging.
    let unbranded = page(
        &router,
        "/api/catalog/models/register?unbranded=true",
        &owner,
    )
    .await;
    assert_eq!(names(&unbranded), ["USB cable"]);
    let all = page(&router, "/api/catalog/models/register?limit=3", &owner).await;
    assert_eq!(names(&all), ["Galaxy S25", "iPad Air", "iPhone 16"]);
    assert_eq!(
        (all["has_more"].clone(), all["total"].clone()),
        (json!(true), json!(4))
    );

    // Brands sort by model or item count; a status narrows brands and models.
    let by_items = page(
        &router,
        "/api/catalog/brands/register?sort=items_desc",
        &owner,
    )
    .await;
    assert_eq!(names(&by_items), ["Apple", "Samsung", "Zeta"]);
    let by_models = page(
        &router,
        "/api/catalog/brands/register?sort=models_asc",
        &owner,
    )
    .await;
    assert_eq!(names(&by_models), ["Zeta", "Samsung", "Apple"]);
    let by_name = page(
        &router,
        "/api/catalog/brands/register?sort=name_desc",
        &owner,
    )
    .await;
    assert_eq!(names(&by_name), ["Zeta", "Samsung", "Apple"]);
    sqlx::raw_sql(
        "UPDATE brands SET is_active = false WHERE id = 'reg-zeta';
         UPDATE products SET is_active = false WHERE id = 'reg-ipad';",
    )
    .execute(&pool)
    .await
    .expect("archive a brand and a model");
    let active = page(
        &router,
        "/api/catalog/brands/register?status=active",
        &owner,
    )
    .await;
    assert_eq!(names(&active), ["Apple", "Samsung"]);
    assert_eq!(active["unbranded_model_count"], 1);
    let archived = page(
        &router,
        "/api/catalog/brands/register?status=archived",
        &owner,
    )
    .await;
    assert_eq!(names(&archived), ["Zeta"]);
    let archived = page(
        &router,
        "/api/catalog/models/register?brand_id=reg-apple&status=archived",
        &owner,
    )
    .await;
    assert_eq!(names(&archived), ["iPad Air"]);
    let active = page(
        &router,
        "/api/catalog/models/register?brand_id=reg-apple&status=active",
        &owner,
    )
    .await;
    assert_eq!(names(&active), ["iPhone 16"]);
    sqlx::raw_sql(
        "UPDATE brands SET is_active = true WHERE id = 'reg-zeta';
         UPDATE products SET is_active = true WHERE id = 'reg-ipad';",
    )
    .execute(&pool)
    .await
    .expect("restore the brand and model");

    // Bad requests.
    for path in [
        "/api/catalog/brands/register?sort=price_asc",
        "/api/catalog/brands/register?status=gone",
        "/api/catalog/models/register?status=gone",
        "/api/catalog/models/register?brand_id=reg-apple&unbranded=true",
        "/api/catalog/models/register?sort=brand_asc",
        "/api/catalog/models/register?limit=0",
        "/api/catalog/brands/register?limit=101",
    ] {
        let (status, body) = get(&router, path, &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}: {body}");
    }

    // A cashier reads both, as with the product list.
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/users",
            json!({"username": "till", "password": STAFF_PASSWORD, "role": "cashier"}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED);
    let cashier = login(&router, "till", STAFF_PASSWORD).await;
    let brands = page(&router, "/api/catalog/brands/register", &cashier).await;
    assert_eq!(brands["total"], 3);
    let models = page(
        &router,
        "/api/catalog/models/register?brand_id=reg-samsung",
        &cashier,
    )
    .await;
    assert_eq!(names(&models), ["Galaxy S25"]);
}

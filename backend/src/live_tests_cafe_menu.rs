//! Café menu (owner decision D5) on owned disposable databases only. Never
//! execute these against a developer or production database.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::sale::{SaleCommand, post_sale_authorized_command};
use crate::domain::transaction_date::DateInput;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
    wait_until_ready,
};

async fn call(
    router: &axum::Router,
    method: Method,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> (StatusCode, Value) {
    let response = send(
        router.clone(),
        json_request(method, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    (status, json_body(response).await)
}

async fn owner(router: &axum::Router, pool: &PgPool) -> (SessionCookies, String) {
    bootstrap_owner(pool, "menu_owner", "correct-horse-battery")
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "menu_owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let id = sqlx::query_scalar("SELECT id FROM users WHERE username = 'menu_owner'")
        .fetch_one(pool)
        .await
        .unwrap();
    (cookies_from(&response), id)
}

fn names(categories: &Value) -> Vec<String> {
    categories
        .as_array()
        .unwrap()
        .iter()
        .map(|category| category["name"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn menu_sections_keep_the_shops_order_colour_and_icon() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (cookies, _) = owner(&router, &pool).await;

    // New sections go last, whatever their name.
    let mut ids = Vec::new();
    for (name, colour, icon) in [
        ("Hot drinks", json!("warning"), json!("coffee")),
        ("Cakes", Value::Null, Value::Null),
        ("Breakfast", json!("info"), json!("egg-fried")),
    ] {
        let (status, created) = call(
            &router,
            Method::POST,
            "/api/catalog/categories",
            json!({"name": name, "colour": colour, "icon": icon}),
            &cookies,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        assert_eq!(created["colour"], colour);
        assert_eq!(created["icon"], icon);
        ids.push(created["id"].as_str().unwrap().to_owned());
    }
    let (_, listed) = call(
        &router,
        Method::GET,
        "/api/catalog/categories",
        Value::Null,
        &cookies,
    )
    .await;
    assert_eq!(names(&listed), ["Hot drinks", "Cakes", "Breakfast"]);
    assert_eq!(listed[2]["sort_order"], json!(2));

    // The owner sets the order; every section must be named once.
    let (status, ordered) = call(
        &router,
        Method::PUT,
        "/api/catalog/categories/order",
        json!({"ids": [ids[2], ids[0], ids[1]]}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{ordered}");
    assert_eq!(names(&ordered), ["Breakfast", "Hot drinks", "Cakes"]);
    for (bad, expected) in [
        (json!({"ids": [ids[0], ids[1]]}), StatusCode::CONFLICT),
        (
            json!({"ids": [ids[0], ids[0], ids[1]]}),
            StatusCode::BAD_REQUEST,
        ),
        (
            json!({"ids": [ids[0], ids[1], "missing"]}),
            StatusCode::CONFLICT,
        ),
    ] {
        let (status, error) = call(
            &router,
            Method::PUT,
            "/api/catalog/categories/order",
            bad,
            &cookies,
        )
        .await;
        assert_eq!(status, expected, "{error}");
    }

    // A patch may change only the colour or icon, clear them, and refuses
    // names outside the lists.
    let path = format!("/api/catalog/categories/{}", ids[1]);
    let (status, patched) = call(
        &router,
        Method::PATCH,
        &path,
        json!({"colour": "success", "icon": "cake-slice"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert_eq!(patched["name"], "Cakes");
    assert_eq!(patched["sort_order"], json!(2));
    let (_, cleared) = call(
        &router,
        Method::PATCH,
        &path,
        json!({"colour": null}),
        &cookies,
    )
    .await;
    assert_eq!(cleared["colour"], Value::Null);
    assert_eq!(cleared["icon"], "cake-slice");
    for bad in [
        json!({"colour": "pink"}),
        json!({"icon": "Coffee Cup"}),
        json!({"name": ""}),
    ] {
        let (status, error) = call(&router, Method::PATCH, &path, bad, &cookies).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_cafe_menu_item_needs_no_brand_and_sold_out_stops_the_sale() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (cookies, actor_id) = owner(&router, &pool).await;

    // A shop that sells goods still needs a brand.
    let (status, error) = call(
        &router,
        Method::POST,
        "/api/products",
        json!({"name": "Latte"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");

    sqlx::query(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1",
    )
    .execute(&pool)
    .await
    .unwrap();

    let (status, latte) = call(
        &router,
        Method::POST,
        "/api/products",
        json!({"name": "Latte", "local_name": " لاتيه ", "station": "bar"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{latte}");
    assert_eq!(latte["brand"], "");
    assert_eq!(latte["brand_id"], Value::Null);
    assert_eq!(latte["local_name"], "لاتيه");
    assert_eq!(latte["station"], "bar");
    assert_eq!(latte["sold_out"], json!(false));
    let product_id = latte["id"].as_str().unwrap().to_owned();
    let path = format!("/api/products/{product_id}");

    for bad in [
        json!({"station": "grill"}),
        json!({"local_name": "x".repeat(201)}),
    ] {
        let (status, error) = call(&router, Method::PATCH, &path, bad, &cookies).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    }

    // A branded product may drop its brand in a restaurant.
    let (status, branded) = call(
        &router,
        Method::PATCH,
        &path,
        json!({"brand": "Cravings", "local_name": ""}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{branded}");
    assert_eq!(branded["brand"], "Cravings");
    assert_eq!(branded["local_name"], Value::Null);
    let (status, unbranded) = call(
        &router,
        Method::PATCH,
        &path,
        json!({"brand_id": null, "sold_out": true}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{unbranded}");
    assert_eq!(unbranded["brand"], "");
    assert_eq!(unbranded["sold_out"], json!(true));
    assert_eq!(unbranded["station"], "bar");

    sqlx::query(
        "INSERT INTO variants (id, product_id, sku, name, tracking_mode, condition_default,
                               required_identifier_kind, is_active, base_selling_price)
         VALUES ('menu-latte', $1, 'MENU-LATTE', 'Regular', 'quantity', 'new',
                 NULL, TRUE, 14.00)",
    )
    .bind(&product_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('menu-period', 'Menu', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('menu-customer', 'Menu Customer', TRUE, FALSE, TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();

    // Sell shows the menu facts and the server refuses a sold-out item.
    let (_, sell) = call(
        &router,
        Method::GET,
        "/api/pos/sell-variants",
        Value::Null,
        &cookies,
    )
    .await;
    let item = sell
        .as_array()
        .or_else(|| sell["variants"].as_array())
        .expect("sell items")
        .iter()
        .find(|item| item["id"] == "menu-latte")
        .expect("the latte sells")
        .clone();
    assert_eq!(item["sold_out"], json!(true));
    assert_eq!(item["station"], "bar");
    assert_eq!(item["image_id"], Value::Null);
    // Nothing was bought in yet, so a counted item shows none on hand.
    assert_eq!(item["on_hand"], "0.0000");

    let sale = |key: &str| SaleCommand {
        request: serde_json::from_value(json!({
            "idempotency_key": key,
            "period_id": "menu-period",
            "party_id": "menu-customer",
            "lines": [{"kind": "accessory", "variant_id": "menu-latte",
                       "quantity": "1", "unit_price": "14.00"}],
            "settlements": [{"method": "bank_transfer", "amount": "14.00"}],
        }))
        .unwrap(),
        date_input: DateInput::default(),
        draft: None,
        held_cart: None,
    };
    let refused = post_sale_authorized_command(&pool, &actor_id, true, true, sale("menu-1"))
        .await
        .expect_err("a sold-out item does not sell");
    assert_eq!(refused.message, "This item is sold out.");

    // Cleared, the item reaches the normal checks again.
    let (status, _) = call(
        &router,
        Method::PATCH,
        &path,
        json!({"sold_out": false}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let next = post_sale_authorized_command(&pool, &actor_id, true, true, sale("menu-2"))
        .await
        .expect_err("no stock was received");
    assert_ne!(next.message, "This item is sold out.");
}

async fn count(pool: &PgPool, sql: &'static str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(pool).await.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_made_to_order_item_sells_and_returns_without_stock() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (cookies, actor_id) = owner(&router, &pool).await;
    sqlx::query(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('mto-period', 'Menu', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('mto-customer', 'Menu Customer', TRUE, FALSE, TRUE),
                ('mto-supplier', 'Menu Supplier', FALSE, TRUE, TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let (status, product) = call(
        &router,
        Method::POST,
        "/api/products",
        json!({"name": "Latte"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{product}");
    let product_id = product["id"].as_str().unwrap().to_owned();
    let variants = format!("/api/products/{product_id}/variants");

    // A device can never be made to order; an unknown mode is refused.
    for (bad, tracking) in [("made_to_order", "serialized"), ("brewed", "quantity")] {
        let (status, error) = call(
            &router,
            Method::POST,
            &variants,
            json!({"sku": format!("BAD-{bad}"), "name": "Bad", "tracking_mode": tracking,
                   "condition_default": "new", "stock_mode": bad}),
            &cookies,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    }
    let (status, latte) = call(
        &router,
        Method::POST,
        &variants,
        json!({"sku": "MTO-LATTE", "name": "Regular", "tracking_mode": "quantity",
               "condition_default": "new", "reference_cost": "3.50",
               "stock_mode": "made_to_order"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{latte}");
    assert_eq!(latte["stock_mode"], "made_to_order");
    let latte_id = latte["id"].as_str().unwrap().to_owned();
    let (_, sell) = call(
        &router,
        Method::GET,
        "/api/pos/sell-variants",
        Value::Null,
        &cookies,
    )
    .await;
    let sell_item = sell
        .as_array()
        .or_else(|| sell["variants"].as_array())
        .expect("sell items")
        .iter()
        .find(|item| item["id"] == latte_id.as_str())
        .expect("the latte sells")
        .clone();
    assert_eq!(sell_item["stock_mode"], "made_to_order");
    // A made-to-order item has no stock count to show.
    assert_eq!(sell_item["on_hand"], Value::Null);

    // Nothing can put stock on it.
    let (status, error) = call(
        &router,
        Method::POST,
        "/api/purchases",
        json!({"idempotency_key": "mto-purchase", "period_id": "mto-period",
               "party_id": "mto-supplier", "source": "supplier", "devices": [],
               "accessories": [{"variant_id": latte_id, "quantity": "2", "unit_cost": "3.00"}],
               "settlements": [{"method": "on_account", "amount": "6.00"}]}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    assert_eq!(
        error["error"]["message"]
            .as_str()
            .or(error["message"].as_str()),
        Some(crate::error::MADE_TO_ORDER_NO_STOCK),
        "{error}"
    );

    // It sells with no stock received: revenue only.
    let sale = SaleCommand {
        request: serde_json::from_value(json!({
            "idempotency_key": "mto-sale",
            "period_id": "mto-period",
            "party_id": "mto-customer",
            "lines": [{"kind": "accessory", "variant_id": latte_id,
                       "quantity": "2", "unit_price": "14.00"}],
            "settlements": [{"method": "bank_transfer", "amount": "28.00"}],
        }))
        .unwrap(),
        date_input: DateInput::default(),
        draft: None,
        held_cart: None,
    };
    let posted = post_sale_authorized_command(&pool, &actor_id, true, true, sale)
        .await
        .expect("a made-to-order item sells without stock");
    let stock_and_cost = "SELECT (SELECT COUNT(*) FROM stock_cost_events)
                               + (SELECT COUNT(*) FROM journal_lines jl
                                    JOIN accounts a ON a.id = jl.account_id
                                   WHERE a.account_purpose IN ('cogs_accessory', 'inventory_accessory'))";
    assert_eq!(count(&pool, stock_and_cost).await, 0);
    let line = sqlx::query_as::<_, (rust_decimal::Decimal, Value)>(
        "SELECT unit_cost, identity_snapshot FROM document_lines
          WHERE document_id = $1 AND variant_id = $2",
    )
    .bind(&posted.id)
    .bind(&latte_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(line.0, rust_decimal::Decimal::new(350, 2), "standard cost");
    assert_eq!(line.1["made_to_order"], json!(true));

    // Voiding a made-to-order sale puts nothing back either.
    let voided = SaleCommand {
        request: serde_json::from_value(json!({
            "idempotency_key": "mto-sale-void",
            "period_id": "mto-period",
            "party_id": "mto-customer",
            "lines": [{"kind": "accessory", "variant_id": latte_id,
                       "quantity": "1", "unit_price": "14.00"}],
            "settlements": [{"method": "bank_transfer", "amount": "14.00"}],
        }))
        .unwrap(),
        date_input: DateInput::default(),
        draft: None,
        held_cart: None,
    };
    let voided = post_sale_authorized_command(&pool, &actor_id, true, true, voided)
        .await
        .expect("a second made-to-order sale");
    crate::domain::reversal::reverse_document(
        &pool,
        &actor_id,
        &voided.id,
        crate::domain::reversal::ReverseRequest {
            idempotency_key: "mto-void".into(),
            period_id: "mto-period".into(),
            memo: None,
        },
    )
    .await
    .expect("a made-to-order sale voids");
    assert_eq!(count(&pool, stock_and_cost).await, 0);

    // Switching back to counted does not change what the frozen line returns.
    let variant_path = format!("/api/variants/{latte_id}");
    let (status, counted) = call(
        &router,
        Method::PATCH,
        &variant_path,
        json!({"stock_mode": "counted"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{counted}");
    let returned = crate::domain::returns::post_sale_return(
        &pool,
        &actor_id,
        serde_json::from_value(json!({
            "idempotency_key": "mto-return",
            "period_id": "mto-period",
            "original_sale_id": posted.id,
            "accessories": [{"variant_id": latte_id, "quantity": "1"}],
            "settlements": [{"method": "bank_transfer", "amount": "14.00"}],
        }))
        .unwrap(),
    )
    .await;
    assert!(returned.is_ok(), "{returned:?}");
    assert_eq!(count(&pool, stock_and_cost).await, 0);

    // Counted again, it takes stock; with stock it cannot go back.
    let (status, purchase) = call(
        &router,
        Method::POST,
        "/api/purchases",
        json!({"idempotency_key": "mto-purchase-2", "period_id": "mto-period",
               "party_id": "mto-supplier", "source": "supplier", "devices": [],
               "accessories": [{"variant_id": latte_id, "quantity": "2", "unit_cost": "3.00"}],
               "settlements": [{"method": "on_account", "amount": "6.00"}]}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{purchase}");
    let (status, error) = call(
        &router,
        Method::PATCH,
        &variant_path,
        json!({"stock_mode": "made_to_order"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
}

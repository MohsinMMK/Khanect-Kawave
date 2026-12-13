//! Recipes and waste (build step P5) on owned disposable databases only.
//! Never execute these against a developer or production database.
use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::adjustments::{StandaloneAdjustmentRequest, post_standalone_adjustment};
use crate::domain::sale::{SaleCommand, post_sale_authorized_command};
use crate::domain::transaction_date::DateInput;
use crate::error::AppError;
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

struct Kitchen {
    router: axum::Router,
    pool: PgPool,
    cookies: SessionCookies,
    actor: String,
    latte: String,
    toast: String,
    milk: String,
    beans: String,
    juice: String,
}

fn dec(value: &str) -> Decimal {
    value.parse().unwrap()
}

async fn variant(
    router: &axum::Router,
    cookies: &SessionCookies,
    name: &str,
    sku: &str,
    stock_mode: &str,
) -> String {
    let (status, product) = call(
        router,
        Method::POST,
        "/api/products",
        json!({"name": name}),
        cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{product}");
    let product = product["id"].as_str().unwrap().to_owned();
    let (status, created) = call(
        router,
        Method::POST,
        &format!("/api/products/{product}/variants"),
        json!({"sku": sku, "name": "Standard", "tracking_mode": "quantity",
               "condition_default": "new", "stock_mode": stock_mode,
               "reference_cost": "1.00"}),
        cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    created["id"].as_str().unwrap().to_owned()
}

async fn kitchen(postgres: &OwnedTestPostgres) -> Kitchen {
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "recipe_owner", "correct-horse-battery")
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "recipe_owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let cookies = cookies_from(&response);
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'recipe_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1;
         INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('rcp-period', 'Kitchen', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('rcp-customer', 'Kitchen Customer', TRUE, FALSE, TRUE),
                ('rcp-supplier', 'Dairy Supplier', FALSE, TRUE, TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let latte = variant(&router, &cookies, "Latte", "RCP-LATTE", "made_to_order").await;
    let toast = variant(&router, &cookies, "Toast", "RCP-TOAST", "made_to_order").await;
    let milk = variant(&router, &cookies, "Milk", "RCP-MILK", "counted").await;
    let beans = variant(&router, &cookies, "Coffee beans", "RCP-BEANS", "counted").await;
    let juice = variant(&router, &cookies, "Orange juice", "RCP-JUICE", "counted").await;
    for (id, price) in [(&latte, "14.00"), (&toast, "9.00"), (&juice, "6.00")] {
        sqlx::query("UPDATE variants SET base_selling_price = $2::numeric WHERE id = $1")
            .bind(id)
            .bind(price)
            .execute(&pool)
            .await
            .unwrap();
    }
    Kitchen {
        router,
        pool,
        cookies,
        actor,
        latte,
        toast,
        milk,
        beans,
        juice,
    }
}

async fn adjust(
    kitchen: &Kitchen,
    key: &str,
    reason: &str,
    lines: Value,
) -> Result<crate::domain::adjustments::AdjustmentView, AppError> {
    let request: StandaloneAdjustmentRequest = serde_json::from_value(json!({
        "idempotency_key": key,
        "period_id": "rcp-period",
        "location_id": null,
        "reason_code": reason,
        "note": null,
        "lines": lines,
    }))
    .unwrap();
    post_standalone_adjustment(&kitchen.pool, &kitchen.actor, request).await
}

async fn stock_in(kitchen: &Kitchen, key: &str, variant: &str, quantity: &str, cost: &str) {
    adjust(
        kitchen,
        key,
        "found_stock",
        json!([{"variant_id": variant, "device_id": null,
                "quantity_change": quantity, "unit_cost": cost}]),
    )
    .await
    .expect("stock comes in");
}

async fn sell(kitchen: &Kitchen, key: &str, lines: Value, total: &str) -> Result<String, AppError> {
    let command = SaleCommand {
        request: serde_json::from_value(json!({
            "idempotency_key": key,
            "period_id": "rcp-period",
            "party_id": "rcp-customer",
            "lines": lines,
            "settlements": [{"method": "bank_transfer", "amount": total}],
        }))
        .unwrap(),
        date_input: DateInput::default(),
        draft: None,
        held_cart: None,
    };
    post_sale_authorized_command(&kitchen.pool, &kitchen.actor, true, true, command)
        .await
        .map(|posted| posted.id)
}

fn line(variant: &str, quantity: &str, price: &str) -> Value {
    json!({"kind": "accessory", "variant_id": variant, "quantity": quantity,
           "unit_price": price})
}

/// On hand and its value across every stock event of a variant.
async fn on_hand(pool: &PgPool, variant: &str) -> (Decimal, Decimal) {
    sqlx::query_as(
        "SELECT COALESCE(SUM(quantity), 0), COALESCE(SUM(value_amount), 0)
           FROM stock_cost_events WHERE variant_id = $1",
    )
    .bind(variant)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// Ingredient use of one document: (variant, quantity, value) by kind.
async fn events(pool: &PgPool, document: &str, kind: &str) -> Vec<(String, Decimal, Decimal)> {
    sqlx::query_as(
        "SELECT variant_id, quantity, value_amount FROM stock_cost_events
          WHERE document_id = $1 AND event_kind = $2 ORDER BY variant_id",
    )
    .bind(document)
    .bind(kind)
    .fetch_all(pool)
    .await
    .unwrap()
}

/// What the ledger moved from stock to cost of sales for one document.
async fn cogs(pool: &PgPool, document: &str) -> Decimal {
    sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0)
           FROM journal_lines jl
           JOIN journals j ON j.id = jl.journal_id
           JOIN accounts a ON a.id = jl.account_id
          WHERE j.document_id = $1 AND a.account_purpose = 'cogs_accessory'",
    )
    .bind(document)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn snapshot(pool: &PgPool, document: &str, variant: &str) -> (Decimal, Value) {
    sqlx::query_as(
        "SELECT unit_cost, identity_snapshot FROM document_lines
          WHERE document_id = $1 AND variant_id = $2 ORDER BY line_no LIMIT 1",
    )
    .bind(document)
    .bind(variant)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn save_recipe(kitchen: &Kitchen, variant: &str, lines: Value) -> (StatusCode, Value) {
    call(
        &kitchen.router,
        Method::PUT,
        &format!("/api/variants/{variant}/recipe"),
        json!({"lines": lines}),
        &kitchen.cookies,
    )
    .await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn recipes_are_kept_on_made_to_order_items_only() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let kitchen = kitchen(&postgres).await;

    let (status, saved) = save_recipe(
        &kitchen,
        &kitchen.latte,
        json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0.2"},
               {"ingredient_variant_id": kitchen.beans, "quantity": "0.018"}]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    let (status, read) = call(
        &kitchen.router,
        Method::GET,
        &format!("/api/variants/{}/recipe", kitchen.latte),
        Value::Null,
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{read}");
    assert_eq!(read["lines"].as_array().unwrap().len(), 2, "{read}");
    assert_eq!(read["lines"][0]["quantity"], "0.2000");

    // Refusals: a counted item has no recipe; an ingredient is counted, not
    // itself, listed once and above zero.
    for (variant, lines) in [
        (
            &kitchen.juice,
            json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0.2"}]),
        ),
        (
            &kitchen.latte,
            json!([{"ingredient_variant_id": kitchen.latte, "quantity": "1"}]),
        ),
        (
            &kitchen.latte,
            json!([{"ingredient_variant_id": kitchen.toast, "quantity": "1"}]),
        ),
        (
            &kitchen.latte,
            json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0.1"},
                   {"ingredient_variant_id": kitchen.milk, "quantity": "0.1"}]),
        ),
        (
            &kitchen.latte,
            json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0"}]),
        ),
        (
            &kitchen.latte,
            json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0.00001"}]),
        ),
        (
            &kitchen.latte,
            json!([{"ingredient_variant_id": "missing", "quantity": "1"}]),
        ),
    ] {
        let (status, error) = save_recipe(&kitchen, variant, lines.clone()).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{lines} {error}");
    }
    let (status, _) = save_recipe(&kitchen, &kitchen.juice, json!([])).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "clearing a counted item's recipe is a no-op"
    );

    // An item counted in whole units is used in whole units.
    sqlx::raw_sql(
        "INSERT INTO catalog_base_units (id, name, symbol) VALUES ('rcp-piece', 'Piece', 'pc')",
    )
    .execute(&kitchen.pool)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE variants SET base_unit_id = 'rcp-piece', stock_precision_class = 'whole'
          WHERE id = $1",
    )
    .bind(&kitchen.juice)
    .execute(&kitchen.pool)
    .await
    .unwrap();
    let (status, error) = save_recipe(
        &kitchen,
        &kitchen.toast,
        json!([{"ingredient_variant_id": kitchen.juice, "quantity": "0.5"}]),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    // A recipe lists several items, so the message names the one to fix.
    assert_eq!(
        error["error"]["message"],
        "Orange juice · Standard is counted in whole units. Enter a whole number for it.",
        "{error}"
    );
    let (status, saved) = save_recipe(
        &kitchen,
        &kitchen.toast,
        json!([{"ingredient_variant_id": kitchen.juice, "quantity": "1"}]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");

    // While used, an ingredient stays counted and the item stays made to order.
    let (status, error) = call(
        &kitchen.router,
        Method::PATCH,
        &format!("/api/variants/{}", kitchen.milk),
        json!({"stock_mode": "made_to_order"}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    let (status, error) = call(
        &kitchen.router,
        Method::PATCH,
        &format!("/api/variants/{}", kitchen.latte),
        json!({"stock_mode": "counted"}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    assert!(
        error.to_string().contains("recipe"),
        "the message names the recipe: {error}"
    );

    // An option choice may use one ingredient, given with its quantity.
    let (status, error) = call(
        &kitchen.router,
        Method::POST,
        "/api/option-groups",
        json!({"name": "Extras", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Extra shot", "price": "2.00",
                            "ingredient_variant_id": kitchen.beans}],
               "product_ids": []}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    let (status, error) = call(
        &kitchen.router,
        Method::POST,
        "/api/option-groups",
        json!({"name": "Extras", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Extra shot", "price": "2.00",
                            "ingredient_variant_id": kitchen.toast,
                            "ingredient_quantity": "1"}],
               "product_ids": []}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    let (status, group) = call(
        &kitchen.router,
        Method::POST,
        "/api/option-groups",
        json!({"name": "Extras", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Extra shot", "price": "2.00",
                            "ingredient_variant_id": kitchen.beans,
                            "ingredient_quantity": "0.018"}],
               "product_ids": []}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{group}");
    assert_eq!(group["choices"][0]["ingredient_variant_id"], kitchen.beans);
    assert_eq!(group["choices"][0]["ingredient_quantity"], "0.0180");

    // Clearing the recipe frees the item to become counted.
    let (status, cleared) = save_recipe(&kitchen, &kitchen.latte, json!([])).await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert_eq!(cleared["lines"], json!([]));
    let (status, counted) = call(
        &kitchen.router,
        Method::PATCH,
        &format!("/api/variants/{}", kitchen.latte),
        json!({"stock_mode": "counted"}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{counted}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_sale_uses_its_recipe_at_average_cost_and_never_below_zero() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let kitchen = kitchen(&postgres).await;
    stock_in(&kitchen, "in-milk", &kitchen.milk, "10", "4.00").await;
    stock_in(&kitchen, "in-beans", &kitchen.beans, "1", "80.00").await;
    stock_in(&kitchen, "in-juice", &kitchen.juice, "5", "2.00").await;
    let (status, saved) = save_recipe(
        &kitchen,
        &kitchen.latte,
        json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0.2"},
               {"ingredient_variant_id": kitchen.beans, "quantity": "0.018"}]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    let product: String = sqlx::query_scalar("SELECT product_id FROM variants WHERE id = $1")
        .bind(&kitchen.latte)
        .fetch_one(&kitchen.pool)
        .await
        .unwrap();
    let toast_product: String = sqlx::query_scalar("SELECT product_id FROM variants WHERE id = $1")
        .bind(&kitchen.toast)
        .fetch_one(&kitchen.pool)
        .await
        .unwrap();
    let (status, extras) = call(
        &kitchen.router,
        Method::POST,
        "/api/option-groups",
        json!({"name": "Extras", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Extra shot", "price": "2.00",
                            "ingredient_variant_id": kitchen.beans,
                            "ingredient_quantity": "0.018"},
                           {"name": "Milk on the side", "price": "1.00",
                            "ingredient_variant_id": kitchen.milk,
                            "ingredient_quantity": "0.05"}],
               "product_ids": [product, toast_product]}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{extras}");
    let shot = extras["choices"][0]["id"].as_str().unwrap().to_owned();
    let side_milk = extras["choices"][1]["id"].as_str().unwrap().to_owned();

    // One bill: two lattes with an extra shot and a counted juice.
    let mut latte_line = line(&kitchen.latte, "2", "16.00");
    latte_line["options"] = json!([shot]);
    let sale = sell(
        &kitchen,
        "bill-1",
        json!([latte_line, line(&kitchen.juice, "1", "6.00")]),
        "38.00",
    )
    .await
    .expect("a latte with a recipe sells");
    let used = events(&kitchen.pool, &sale, "recipe_use").await;
    let mut expected = vec![
        (kitchen.milk.clone(), dec("-0.4"), dec("-1.60")),
        (kitchen.beans.clone(), dec("-0.072"), dec("-5.76")),
    ];
    expected.sort();
    assert_eq!(used, expected, "milk 2 × 0.2; beans 2 × (0.018 + 0.018)");
    assert_eq!(
        events(&kitchen.pool, &sale, "sale").await,
        vec![(kitchen.juice.clone(), dec("-1"), dec("-2.00"))]
    );
    assert_eq!(cogs(&kitchen.pool, &sale).await, dec("9.36"));
    // Sell's update after its own sale names every item the bill moved, the
    // ingredients off the bill included, with the units the full list shows.
    // A made-to-order dish moves no stock, so it is not there.
    let (status, sell_list) = call(
        &kitchen.router,
        Method::GET,
        "/api/pos/sell-variants",
        Value::Null,
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sell_list}");
    let listed = |id: &str| {
        sell_list
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == id)
            .unwrap()["on_hand"]
            .clone()
    };
    let (status, moved) = call(
        &kitchen.router,
        Method::GET,
        &format!("/api/pos/sell-stock?document_id={sale}"),
        Value::Null,
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    let mut touched = [
        kitchen.milk.clone(),
        kitchen.beans.clone(),
        kitchen.juice.clone(),
    ];
    touched.sort();
    let expected_stock: Vec<Value> = touched
        .iter()
        .map(|id| json!({"variant_id": id, "on_hand": listed(id)}))
        .collect();
    assert_eq!(moved, Value::Array(expected_stock));
    assert_eq!(listed(&kitchen.juice), "4.0000");
    let (status, nothing) = call(
        &kitchen.router,
        Method::GET,
        "/api/pos/sell-stock?document_id=no-such-document",
        Value::Null,
        &kitchen.cookies,
    )
    .await;
    assert_eq!((status, nothing), (StatusCode::OK, json!([])));
    let (status, _) = call(
        &kitchen.router,
        Method::GET,
        "/api/pos/sell-stock?document_id=%20",
        Value::Null,
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (unit_cost, frozen) = snapshot(&kitchen.pool, &sale, &kitchen.latte).await;
    assert_eq!(unit_cost, dec("3.68"), "7.36 over two lattes");
    let recipe = frozen["recipe"].as_array().expect("use is frozen");
    assert_eq!(recipe.len(), 2, "{frozen}");
    assert!(
        recipe
            .iter()
            .all(|row| row["needed"] == row["used"] && row["value"].is_string()),
        "{frozen}"
    );

    // A dish without a recipe still uses its option's ingredient.
    let mut toast_line = line(&kitchen.toast, "1", "10.00");
    toast_line["options"] = json!([side_milk]);
    let toast_sale = sell(&kitchen, "bill-toast", json!([toast_line]), "10.00")
        .await
        .expect("toast with milk on the side");
    assert_eq!(
        events(&kitchen.pool, &toast_sale, "recipe_use").await,
        vec![(kitchen.milk.clone(), dec("-0.05"), dec("-0.20"))]
    );
    assert_eq!(
        snapshot(&kitchen.pool, &toast_sale, &kitchen.toast).await.0,
        dec("0.20")
    );

    // A dish without a recipe or ingredient options keeps its standard cost.
    let plain_toast = sell(
        &kitchen,
        "bill-plain",
        json!([line(&kitchen.toast, "1", "9.00")]),
        "9.00",
    )
    .await
    .unwrap();
    assert!(
        events(&kitchen.pool, &plain_toast, "recipe_use")
            .await
            .is_empty()
    );
    assert_eq!(cogs(&kitchen.pool, &plain_toast).await, Decimal::ZERO);
    let (standard, plain) = snapshot(&kitchen.pool, &plain_toast, &kitchen.toast).await;
    assert_eq!(standard, dec("1.00"));
    assert!(plain.get("recipe").is_none(), "{plain}");

    // Two lines on one bill share the milk: 9.55 left, 50 lattes need 10.
    // The sale takes what there is and records the rest; stock never goes
    // below zero.
    let (milk_left, _) = on_hand(&kitchen.pool, &kitchen.milk).await;
    assert_eq!(milk_left, dec("9.55"));
    let mut busy_shot = line(&kitchen.latte, "10", "16.00");
    busy_shot["options"] = json!([shot]);
    let busy = sell(
        &kitchen,
        "bill-busy",
        json!([line(&kitchen.latte, "40", "14.00"), busy_shot]),
        "720.00",
    )
    .await
    .expect("a shortfall never refuses the bill");
    let (milk_left, milk_value) = on_hand(&kitchen.pool, &kitchen.milk).await;
    assert_eq!(milk_left, Decimal::ZERO, "no milk below zero");
    assert_eq!(
        milk_value,
        Decimal::ZERO,
        "the last of the milk takes its value"
    );
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT identity_snapshot -> 'recipe' FROM document_lines
          WHERE document_id = $1 ORDER BY line_no",
    )
    .bind(&busy)
    .fetch_all(&kitchen.pool)
    .await
    .unwrap();
    let milk_row = |rows: &Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .find(|row| row["variant_id"] == kitchen.milk.as_str())
            .cloned()
            .unwrap()
    };
    assert_eq!(milk_row(&rows[0])["needed"], "8.0000");
    assert_eq!(milk_row(&rows[0])["used"], "8.0000");
    assert_eq!(milk_row(&rows[1])["needed"], "2.0000");
    assert_eq!(
        milk_row(&rows[1])["used"],
        "1.5500",
        "the second line is short"
    );

    // With no milk at all the next latte still sells.
    let dry = sell(
        &kitchen,
        "bill-dry",
        json!([line(&kitchen.latte, "1", "14.00")]),
        "14.00",
    )
    .await
    .expect("no milk left, the latte still sells");
    let dry_use = events(&kitchen.pool, &dry, "recipe_use").await;
    assert!(
        dry_use
            .iter()
            .all(|(variant, _, _)| variant != &kitchen.milk),
        "{dry_use:?}"
    );
    assert_eq!(on_hand(&kitchen.pool, &kitchen.milk).await.0, Decimal::ZERO);

    // Movements list ingredient use as its own kind.
    let page = crate::domain::stock_movements::list_stock_movements(
        &kitchen.pool,
        crate::domain::stock_movements::StockMovementFilter {
            from_date: None,
            to_date: None,
            location_id: None,
            variant_id: Some(kitchen.milk.clone()),
            device_id: None,
            event_kind: Some("recipe_use".into()),
            search: None,
            cursor: None,
            limit: None,
        },
    )
    .await
    .expect("recipe use is a movement kind");
    assert_eq!(page.rows.len(), 4, "bill-1, toast and both busy lines");

    // A return of a made-to-order line refunds money only.
    let before = on_hand(&kitchen.pool, &kitchen.beans).await;
    crate::domain::returns::post_sale_return(
        &kitchen.pool,
        &kitchen.actor,
        serde_json::from_value(json!({
            "idempotency_key": "ret-latte",
            "period_id": "rcp-period",
            "original_sale_id": dry,
            "accessories": [{"variant_id": kitchen.latte, "quantity": "1"}],
            "settlements": [{"method": "bank_transfer", "amount": "14.00"}],
        }))
        .unwrap(),
    )
    .await
    .expect("a latte returns");
    assert_eq!(on_hand(&kitchen.pool, &kitchen.beans).await, before);

    // Cancelling a bill puts its ingredients back at the value they left.
    let (beans_before, beans_value_before) = on_hand(&kitchen.pool, &kitchen.beans).await;
    let reversal = crate::domain::reversal::reverse_document(
        &kitchen.pool,
        &kitchen.actor,
        &toast_sale,
        crate::domain::reversal::ReverseRequest {
            idempotency_key: "cancel-toast".into(),
            period_id: "rcp-period".into(),
            memo: None,
        },
    )
    .await
    .expect("the toast bill cancels");
    assert_eq!(
        on_hand(&kitchen.pool, &kitchen.milk).await,
        (dec("0.05"), dec("0.20"))
    );
    assert_eq!(
        on_hand(&kitchen.pool, &kitchen.beans).await,
        (beans_before, beans_value_before)
    );
    assert_eq!(cogs(&kitchen.pool, &reversal.id).await, dec("-0.20"));

    // Stock value always matches the inventory account.
    let ledger: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0) FROM journal_lines jl
           JOIN accounts a ON a.id = jl.account_id
          WHERE a.account_purpose = 'inventory_accessory'",
    )
    .fetch_one(&kitchen.pool)
    .await
    .unwrap();
    let stock: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(value_amount), 0) FROM stock_cost_events WHERE device_id IS NULL",
    )
    .fetch_one(&kitchen.pool)
    .await
    .unwrap();
    assert_eq!(ledger, stock);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn batch_ingredients_and_waste_staff_meals_and_comps() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let kitchen = kitchen(&postgres).await;

    // Milk kept in batches: a latte takes from the batch that expires first.
    let (status, settings) = call(
        &kitchen.router,
        Method::PUT,
        &format!("/api/variants/{}/lot-settings", kitchen.milk),
        json!({"lot_tracking": true, "expiry_tracking": true, "alert_window_days": 3}),
        &kitchen.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{settings}");
    for (key, code, expiry) in [
        ("lot-late", "LATE", "2031-01-01"),
        ("lot-soon", "SOON", "2030-01-01"),
    ] {
        adjust(
            &kitchen,
            key,
            "found_stock",
            json!([{"variant_id": kitchen.milk, "device_id": null, "quantity_change": "1",
                    "unit_cost": "4.00", "supplier_lot_code": code,
                    "supplier_id": "rcp-supplier",
                    "expiry_date": expiry}]),
        )
        .await
        .expect("a batch comes in");
    }
    let (status, saved) = save_recipe(
        &kitchen,
        &kitchen.latte,
        json!([{"ingredient_variant_id": kitchen.milk, "quantity": "0.25"}]),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    sell(
        &kitchen,
        "lot-bill",
        json!([line(&kitchen.latte, "2", "14.00")]),
        "28.00",
    )
    .await
    .expect("a latte uses batch milk");
    let by_lot: Vec<(String, Decimal)> = sqlx::query_as(
        "SELECT l.supplier_lot_code, SUM(e.quantity)
           FROM inventory_lot_events e JOIN inventory_lots l ON l.id = e.lot_id
          WHERE e.variant_id = $1 GROUP BY l.supplier_lot_code ORDER BY 1",
    )
    .bind(&kitchen.milk)
    .fetch_all(&kitchen.pool)
    .await
    .unwrap();
    assert_eq!(
        by_lot,
        vec![("LATE".into(), dec("1")), ("SOON".into(), dec("0.5"))]
    );

    // Waste, staff meals and comps only take stock out.
    stock_in(&kitchen, "in-juice", &kitchen.juice, "6", "2.00").await;
    for (index, reason) in ["waste", "staff_meal", "comp"].iter().enumerate() {
        let out = adjust(
            &kitchen,
            &format!("out-{reason}"),
            reason,
            json!([{"variant_id": kitchen.juice, "device_id": null,
                    "quantity_change": "-1", "unit_cost": null}]),
        )
        .await
        .expect("the reason takes stock out");
        assert_eq!(out.reason_code, *reason);
        assert_eq!(
            on_hand(&kitchen.pool, &kitchen.juice).await.0,
            Decimal::from(5 - index as i64)
        );
        let error = adjust(
            &kitchen,
            &format!("in-{reason}"),
            reason,
            json!([{"variant_id": kitchen.juice, "device_id": null,
                    "quantity_change": "1", "unit_cost": "2.00"}]),
        )
        .await
        .expect_err("the reason never adds stock");
        assert!(
            format!("{error:?}").contains("only take stock out"),
            "{error:?}"
        );
    }
    assert!(crate::domain::adjustments::normalize_reason("waste", None).is_err());
}

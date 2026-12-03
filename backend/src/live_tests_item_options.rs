//! Item options (owner decision D3) on owned disposable databases only. Never
//! execute these against a developer or production database.
use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::auth::extract::Role;
use crate::bootstrap_owner;
use crate::domain::payments::credits::{
    CreditDisposition, CreditDraftRequest, CreditLineInput, create_credit_draft,
};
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

struct Menu {
    router: axum::Router,
    pool: PgPool,
    cookies: SessionCookies,
    actor: String,
    latte: String,
    product: String,
}

async fn menu(postgres: &OwnedTestPostgres) -> Menu {
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "options_owner", "correct-horse-battery")
        .await
        .unwrap();
    let response = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({"username": "options_owner", "password": "correct-horse-battery"}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    let cookies = cookies_from(&response);
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'options_owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1;
         INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('opt-period', 'Menu', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('opt-customer', 'Options Customer', TRUE, FALSE, TRUE);",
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
    let product = product["id"].as_str().unwrap().to_owned();
    let (status, latte) = call(
        &router,
        Method::POST,
        &format!("/api/products/{product}/variants"),
        json!({"sku": "OPT-LATTE", "name": "Regular", "tracking_mode": "quantity",
               "condition_default": "new", "stock_mode": "made_to_order"}),
        &cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{latte}");
    let latte = latte["id"].as_str().unwrap().to_owned();
    sqlx::query("UPDATE variants SET base_selling_price = 14.00 WHERE id = $1")
        .bind(&latte)
        .execute(&pool)
        .await
        .unwrap();
    Menu {
        router,
        pool,
        cookies,
        actor,
        latte,
        product,
    }
}

/// Saves a group and returns it; the choice ids come back in order.
async fn group(menu: &Menu, body: Value) -> Value {
    let (status, group) = call(
        &menu.router,
        Method::POST,
        "/api/option-groups",
        body,
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{group}");
    group
}

/// Whether Sell marks the menu's latte as asking for options.
async fn sells_with_options(menu: &Menu) -> bool {
    let (status, sell) = call(
        &menu.router,
        Method::GET,
        "/api/pos/sell-variants",
        Value::Null,
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sell}");
    let item = sell
        .as_array()
        .or_else(|| sell["variants"].as_array())
        .expect("sell items")
        .iter()
        .find(|item| item["id"] == menu.latte.as_str())
        .expect("the latte sells")
        .clone();
    item["has_options"].as_bool().expect("has_options")
}

fn choice(group: &Value, index: usize) -> String {
    group["choices"][index]["id"].as_str().unwrap().to_owned()
}

/// A cashier sale: no price override, so the price must match the menu.
async fn sell(menu: &Menu, key: &str, lines: Value, total: &str) -> Result<String, AppError> {
    let command = SaleCommand {
        request: serde_json::from_value(json!({
            "idempotency_key": key,
            "period_id": "opt-period",
            "party_id": "opt-customer",
            "lines": lines,
            "settlements": [{"method": "bank_transfer", "amount": total}],
        }))
        .unwrap(),
        date_input: DateInput::default(),
        draft: None,
        held_cart: None,
    };
    post_sale_authorized_command(&menu.pool, &menu.actor, false, false, command)
        .await
        .map(|posted| posted.id)
}

fn message(error: &AppError) -> String {
    format!("{error:?}")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn option_groups_save_link_and_archive() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let menu = menu(&postgres).await;
    let milk = group(
        &menu,
        json!({"name": "Milk", "min_choices": 1, "max_choices": 1,
               "choices": [{"name": "Full fat", "price": "0.00"},
                           {"name": "Oat", "price": "3.00"}],
               "product_ids": [menu.product]}),
    )
    .await;
    assert_eq!(milk["product_ids"], json!([menu.product]));
    assert!(sells_with_options(&menu).await);

    // Names are unique among live groups, and limits must make sense.
    let (status, error) = call(
        &menu.router,
        Method::POST,
        "/api/option-groups",
        json!({"name": "milk", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Soy", "price": "1.00"}], "product_ids": []}),
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    for bad in [
        json!({"name": "Size", "min_choices": 2, "max_choices": 1,
               "choices": [{"name": "A", "price": "0.00"}, {"name": "B", "price": "0.00"}],
               "product_ids": []}),
        json!({"name": "Size", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "A", "price": "-1.00"}], "product_ids": []}),
        json!({"name": "Size", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "A", "price": "0.00"}, {"name": "a", "price": "0.00"}],
               "product_ids": []}),
        json!({"name": "Size", "min_choices": 0, "max_choices": 1,
               "choices": [], "product_ids": []}),
    ] {
        let (status, error) = call(
            &menu.router,
            Method::POST,
            "/api/option-groups",
            bad,
            &menu.cookies,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    }

    // An update keeps choice ids, renames, adds and drops choices.
    let path = format!("/api/option-groups/{}", milk["id"].as_str().unwrap());
    let (status, saved) = call(
        &menu.router,
        Method::PUT,
        &path,
        json!({"name": "Milk", "min_choices": 1, "max_choices": 1,
               "choices": [{"id": choice(&milk, 1), "name": "Oat milk", "price": "3.50"},
                           {"name": "Almond", "price": "3.00"}],
               "product_ids": [menu.product]}),
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(choice(&saved, 0), choice(&milk, 1));
    assert_eq!(saved["choices"][0]["price"], "3.50");
    assert_eq!(saved["choices"].as_array().unwrap().len(), 2);

    let (status, list) = call(
        &menu.router,
        Method::GET,
        "/api/option-groups",
        Value::Null,
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list["can_edit"], true);
    assert_eq!(list["groups"].as_array().unwrap().len(), 1);

    let (status, _) = call(
        &menu.router,
        Method::DELETE,
        &path,
        Value::Null,
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = call(
        &menu.router,
        Method::GET,
        "/api/option-groups",
        Value::Null,
        &menu.cookies,
    )
    .await;
    assert_eq!(list["groups"], json!([]));
    assert!(!sells_with_options(&menu).await);
    // A dropped name is free again.
    group(
        &menu,
        json!({"name": "Milk", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Soy", "price": "1.00"}], "product_ids": []}),
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn options_are_priced_frozen_and_returned_per_option_set() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let menu = menu(&postgres).await;
    let milk = group(
        &menu,
        json!({"name": "Milk", "min_choices": 1, "max_choices": 1,
               "choices": [{"name": "Full fat", "price": "0.00"},
                           {"name": "Oat", "price": "3.00"}],
               "product_ids": [menu.product]}),
    )
    .await;
    let extras = group(
        &menu,
        json!({"name": "Extras", "min_choices": 0, "max_choices": 2,
               "choices": [{"name": "Extra shot", "price": "2.00"},
                           {"name": "Syrup", "price": "1.50"},
                           {"name": "Cream", "price": "1.00"}],
               "product_ids": [menu.product]}),
    )
    .await;
    let unlinked = group(
        &menu,
        json!({"name": "Sauce", "min_choices": 0, "max_choices": 1,
               "choices": [{"name": "Chilli", "price": "0.00"}], "product_ids": []}),
    )
    .await;
    let (full, oat) = (choice(&milk, 0), choice(&milk, 1));
    let (shot, syrup, cream) = (choice(&extras, 0), choice(&extras, 1), choice(&extras, 2));
    let line = |options: Value, price: &str, quantity: &str| {
        json!({"kind": "accessory", "variant_id": menu.latte, "quantity": quantity,
               "unit_price": price, "options": options})
    };

    // Refusals: missing required choice, too many, foreign choice, wrong total.
    for (key, options, price, expect) in [
        ("missing", json!([shot]), "16.00", "Choose Milk"),
        (
            "too-many",
            json!([full, shot, syrup, cream]),
            "18.50",
            "at most 2",
        ),
        (
            "foreign",
            json!([full, choice(&unlinked, 0)]),
            "14.00",
            "does not belong",
        ),
        ("twice", json!([full, full]), "14.00", ""),
    ] {
        let error = sell(&menu, key, json!([line(options, price, "1")]), price)
            .await
            .expect_err(key);
        assert!(message(&error).contains(expect), "{key}: {error:?}");
    }
    let tampered = sell(
        &menu,
        "tampered",
        json!([line(json!([oat]), "14.00", "1")]),
        "14.00",
    )
    .await
    .expect_err("a total without the option price is an override");
    assert_eq!(tampered.status, StatusCode::FORBIDDEN, "{tampered:?}");

    // A cashier sells the same latte twice with different options.
    let sale = sell(
        &menu,
        "two-lattes",
        json!([
            line(json!([oat, shot]), "19.00", "2"),
            line(json!([full]), "14.00", "1"),
        ]),
        "52.00",
    )
    .await
    .expect("options sell at the menu price");
    let lines = sqlx::query_as::<_, (i32, Decimal, Value)>(
        "SELECT line_no, unit_price, identity_snapshot FROM document_lines
          WHERE document_id = $1 ORDER BY line_no",
    )
    .bind(&sale)
    .fetch_all(&menu.pool)
    .await
    .unwrap();
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].1, Decimal::new(1900, 2));
    assert_eq!(
        lines[0].2["options"],
        json!([{"group": "Milk", "name": "Oat", "price": "3.00"},
               {"group": "Extras", "name": "Extra shot", "price": "2.00"}])
    );
    let mut oat_key = [oat.clone(), shot.clone()];
    oat_key.sort();
    assert_eq!(lines[0].2["options_key"], oat_key.join(","));
    assert_eq!(lines[1].2["options_key"], full);

    // The render document carries the frozen options; later menu edits do not.
    let path = format!("/api/option-groups/{}", milk["id"].as_str().unwrap());
    let (status, _) = call(
        &menu.router,
        Method::PUT,
        &path,
        json!({"name": "Milk", "min_choices": 1, "max_choices": 1,
               "choices": [{"id": full, "name": "Full fat", "price": "0.00"},
                           {"id": oat, "name": "Oat milk", "price": "4.00"}],
               "product_ids": [menu.product]}),
        &menu.cookies,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let render: Value = sqlx::query_scalar("SELECT build_document_render_snapshot($1)")
        .bind(&sale)
        .fetch_one(&menu.pool)
        .await
        .unwrap();
    assert_eq!(render["lines"][0]["options"][0]["name"], "Oat");
    assert_eq!(render["lines"][0]["options"][0]["price"], "3.00");
    assert!(render["lines"][1]["options"].is_array());
    let typed: crate::domain::ledger::document_snapshot::RenderDocument =
        serde_json::from_value(render).expect("the render document reads back");
    assert_eq!(typed.lines[0].options.as_ref().unwrap().len(), 2);

    // A sale without options keeps its render lines free of the part.
    let plain = sell(
        &menu,
        "plain",
        json!([{"kind": "accessory", "variant_id": menu.latte,
                "quantity": "1", "unit_price": "14.00"}]),
        "14.00",
    )
    .await
    .expect("older clients still sell plain");
    let render: Value = sqlx::query_scalar("SELECT build_document_render_snapshot($1)")
        .bind(&plain)
        .fetch_one(&menu.pool)
        .await
        .unwrap();
    assert!(render["lines"][0].get("options").is_none(), "{render}");

    // Each option set returns from its own line.
    let return_line = |key: Option<&str>, quantity: &str| {
        let mut value = json!({"variant_id": menu.latte, "quantity": quantity});
        if let Some(key) = key {
            value["options_key"] = json!(key);
        }
        value
    };
    let ret = |key: &str, accessories: Value, amount: &str| {
        serde_json::from_value::<crate::domain::returns::SaleReturnRequest>(json!({
            "idempotency_key": key,
            "period_id": "opt-period",
            "original_sale_id": sale,
            "accessories": accessories,
            "settlements": [{"method": "bank_transfer", "amount": amount}],
        }))
        .unwrap()
    };
    let oat_key = oat_key.join(",");
    // Without a key it names no line of this sale.
    let error = crate::domain::returns::post_sale_return(
        &menu.pool,
        &menu.actor,
        ret("ret-none", json!([return_line(None, "1")]), "19.00"),
    )
    .await
    .expect_err("no plain latte was sold");
    assert!(message(&error).contains("not on the original"), "{error:?}");
    crate::domain::returns::post_sale_return(
        &menu.pool,
        &menu.actor,
        ret(
            "ret-both",
            json!([
                return_line(Some(&oat_key), "2"),
                return_line(Some(&full), "1")
            ]),
            "52.00",
        ),
    )
    .await
    .expect("both option sets return in one go");
    let error = crate::domain::returns::post_sale_return(
        &menu.pool,
        &menu.actor,
        ret("ret-again", json!([return_line(Some(&full), "1")]), "14.00"),
    )
    .await
    .expect_err("each line returns only what it sold");
    assert!(message(&error).contains("more than"), "{error:?}");

    // A credit note can name one of two lines of the same item.
    let sale_two = sell(
        &menu,
        "two-more",
        json!([
            line(json!([full, syrup]), "15.50", "1"),
            line(json!([full]), "14.00", "1"),
        ]),
        "29.50",
    )
    .await
    .unwrap();
    create_credit_draft(
        &menu.pool,
        &menu.actor,
        Role::Owner,
        CreditDraftRequest {
            idempotency_key: "opt-credit".into(),
            period_id: "opt-period".into(),
            original_sale_id: sale_two,
            disposition: CreditDisposition::CustomerCredit,
            reason: "Cold drink".into(),
            lines: vec![CreditLineInput {
                original_line_no: 1,
                amount: "5.00".into(),
            }],
        },
    )
    .await
    .expect("each option set is its own invoice line");

    // A counted item takes no options.
    sqlx::query("UPDATE variants SET stock_mode = 'counted' WHERE id = $1")
        .bind(&menu.latte)
        .execute(&menu.pool)
        .await
        .unwrap();
    let error = sell(
        &menu,
        "counted",
        json!([line(json!([full]), "14.00", "1")]),
        "14.00",
    )
    .await
    .expect_err("options are for made-to-order items");
    assert!(message(&error).contains("made-to-order"), "{error:?}");
}

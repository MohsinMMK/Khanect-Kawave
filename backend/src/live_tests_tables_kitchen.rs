//! Tables and kitchen tickets (café step P3, 0121) on owned disposable
//! databases only. Never execute these against a developer or production
//! database.
use axum::http::{Method, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::pos_held_carts::{HeldCartLink, HeldCartPostingLink};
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

/// An owner and a cashier in a restaurant with table service on.
async fn restaurant(
    router: &axum::Router,
    pool: &PgPool,
) -> (SessionCookies, SessionCookies, String) {
    bootstrap_owner(pool, "kitchen_owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::query(
        "UPDATE shop_settings SET business_profile = 'restaurant',
                capability_device_identity = FALSE, capability_trade_ins = FALSE,
                capability_warranties = FALSE, capability_table_service = TRUE
          WHERE id = 1",
    )
    .execute(pool)
    .await
    .unwrap();
    let owner = login(router, "kitchen_owner", "correct-horse-battery").await;
    let (status, created) = call(
        router,
        Method::POST,
        "/api/users",
        json!({"username": "kitchen_cashier", "password": "kitchen-password-1", "role": "cashier"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let cashier = login(router, "kitchen_cashier", "kitchen-password-1").await;
    let id = sqlx::query_scalar("SELECT id FROM users WHERE username = 'kitchen_owner'")
        .fetch_one(pool)
        .await
        .unwrap();
    (owner, cashier, id)
}

fn labels(tables: &Value) -> Vec<String> {
    tables
        .as_array()
        .unwrap()
        .iter()
        .map(|table| table["label"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_table_plan_is_kept_by_the_owner_and_read_by_staff() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier, _) = restaurant(&router, &pool).await;

    let mut ids = Vec::new();
    for (label, area, seats) in [
        (" T1 ", json!("Terrace"), json!(4)),
        ("T2", json!("  "), Value::Null),
        ("Bar 1", json!("Inside"), json!(2)),
    ] {
        let (status, created) = call(
            &router,
            Method::POST,
            "/api/dining-tables",
            json!({"label": label, "area": area, "seats": seats}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        ids.push(created["id"].as_str().unwrap().to_owned());
    }
    let (status, listed) = call(
        &router,
        Method::GET,
        "/api/dining-tables",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    assert_eq!(labels(&listed), ["T1", "T2", "Bar 1"]);
    assert_eq!(listed[0]["area"], "Terrace");
    assert_eq!(listed[1]["area"], Value::Null, "a blank area is no area");
    assert_eq!(listed[2]["sort_order"], json!(2));

    // Names are unique whatever their case; seats are 1 to 99.
    for (body, expected) in [
        (json!({"label": "t1"}), StatusCode::CONFLICT),
        (json!({"label": "T9", "seats": 0}), StatusCode::BAD_REQUEST),
        (
            json!({"label": "T9", "seats": 100}),
            StatusCode::BAD_REQUEST,
        ),
        (json!({"label": "   "}), StatusCode::BAD_REQUEST),
        (json!({"label": "x".repeat(41)}), StatusCode::BAD_REQUEST),
    ] {
        let (status, error) = call(&router, Method::POST, "/api/dining-tables", body, &owner).await;
        assert_eq!(status, expected, "{error}");
    }

    // Staff who sell read the plan but do not change it.
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/dining-tables",
        json!({"label": "T5"}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let path = format!("/api/dining-tables/{}", ids[1]);
    let (status, _) = call(&router, Method::DELETE, &path, Value::Null, &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The owner renames, moves and removes tables.
    let (status, changed) = call(
        &router,
        Method::PUT,
        &path,
        json!({"label": "T2", "area": "Terrace", "seats": 6, "sort_order": 0}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    assert_eq!(changed["seats"], json!(6));
    let (status, _) = call(
        &router,
        Method::PUT,
        &path,
        json!({"label": "BAR 1"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, listed) = call(
        &router,
        Method::GET,
        "/api/dining-tables",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(
        labels(&listed),
        ["T1", "T2", "Bar 1"],
        "ties keep their names in order"
    );
    let first = format!("/api/dining-tables/{}", ids[0]);
    let (status, _) = call(&router, Method::DELETE, &first, Value::Null, &owner).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = call(&router, Method::DELETE, &first, Value::Null, &owner).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, listed) = call(
        &router,
        Method::GET,
        "/api/dining-tables",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(labels(&listed), ["T2", "Bar 1"]);
    let audits: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_events WHERE entity_type = 'dining_table'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(audits, 5, "three adds, one change and one removal");

    day_lists_are_set_by_the_books_and_ticked_by_staff(&router, &owner, &cashier).await;
}

async fn day_lists_are_set_by_the_books_and_ticked_by_staff(
    router: &axum::Router,
    owner: &SessionCookies,
    cashier: &SessionCookies,
) {
    let save = |tasks: Value| json!({ "tasks": tasks });
    let opening = "/api/day-lists/opening";
    let body = save(json!(["Turn on the ovens", " ", "Count the till"]));
    let (status, _) = call(router, Method::PUT, opening, body.clone(), cashier).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "cashiers do not set the list"
    );
    let (status, lists) = call(router, Method::PUT, opening, body, owner).await;
    assert_eq!(status, StatusCode::OK, "{lists}");
    assert_eq!(
        labels(&lists["tasks"]),
        ["Turn on the ovens", "Count the till"]
    );
    let (status, _) = call(
        router,
        Method::PUT,
        opening,
        save(json!(["Lights", "lights"])),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "a task is listed once");

    let day = lists["business_date"].clone();
    let id = lists["tasks"][1]["id"].as_str().unwrap().to_owned();
    let path = format!("/api/day-lists/tasks/{id}/tick");
    let (status, _) = call(
        router,
        Method::POST,
        &path,
        json!({"ticked": true, "business_date": "2020-01-01"}),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "yesterday's screen");
    for who in [cashier, owner] {
        let (status, lists) = call(
            router,
            Method::POST,
            &path,
            json!({"ticked": true, "business_date": day}),
            who,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{lists}");
        assert_eq!(
            lists["tasks"][1]["ticked_by_name"], "kitchen_cashier",
            "the first tick stands"
        );
    }
    // A task that stays keeps its tick when the list is changed.
    let (_, lists) = call(
        router,
        Method::PUT,
        opening,
        save(json!(["Count the till", "Open the doors"])),
        owner,
    )
    .await;
    assert_eq!(
        labels(&lists["tasks"]),
        ["Count the till", "Open the doors"]
    );
    assert_eq!(lists["tasks"][0]["id"], json!(id));
    assert!(lists["tasks"][0]["ticked_at"].is_string());
    let (_, lists) = call(
        router,
        Method::POST,
        &path,
        json!({"ticked": false, "business_date": day}),
        cashier,
    )
    .await;
    assert_eq!(lists["tasks"][0]["ticked_at"], Value::Null);

    // A repeated save of one note keeps one.
    for _ in 0..2 {
        let (status, lists) = call(
            router,
            Method::POST,
            "/api/handover-notes",
            json!({"id": "note-1", "note": " Milk is low "}),
            cashier,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{lists}");
        assert_eq!(lists["notes"].as_array().unwrap().len(), 1);
        assert_eq!(lists["notes"][0]["note"], "Milk is low");
        assert_eq!(lists["notes"][0]["written_by_name"], "kitchen_cashier");
    }
}

async fn menu_item(
    router: &axum::Router,
    owner: &SessionCookies,
    name: &str,
    station: &str,
) -> String {
    let (status, product) = call(
        router,
        Method::POST,
        "/api/products",
        json!({"name": name, "station": station}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{product}");
    let path = format!("/api/products/{}/variants", product["id"].as_str().unwrap());
    let (status, variant) = call(
        router,
        Method::POST,
        &path,
        json!({"sku": format!("MTO-{name}"), "name": "Regular", "tracking_mode": "quantity",
               "condition_default": "new", "reference_cost": "2.00",
               "stock_mode": "made_to_order"}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{variant}");
    variant["id"].as_str().unwrap().to_owned()
}

fn line(id: &str, variant: &str, quantity: &str, note: Option<&str>) -> Value {
    let mut line = json!({"client_line_id": id, "kind": "accessory", "variant_id": variant,
                          "quantity": quantity, "unit_price": "10.00"});
    if let Some(note) = note {
        line["note"] = json!(note);
    }
    line
}

fn order(lines: Vec<Value>) -> Value {
    json!({"schema_version": 1, "party_id": "kitchen-customer", "order_type": "dine_in",
           "table_label": "T4", "guests": 2, "lines": lines})
}

fn by_station<'a>(tickets: &'a Value, station: &str) -> &'a Value {
    tickets
        .as_array()
        .unwrap()
        .iter()
        .find(|ticket| ticket["station"] == station)
        .unwrap_or_else(|| panic!("no {station} ticket in {tickets}"))
}

async fn move_ticket(
    router: &axum::Router,
    cookies: &SessionCookies,
    id: &Value,
    from: &str,
    to: &str,
) -> (StatusCode, Value) {
    call(
        router,
        Method::POST,
        &format!("/api/kitchen/tickets/{}/move", id.as_str().unwrap()),
        json!({"from": from, "to": to}),
        cookies,
    )
    .await
}

async fn live_orders(router: &axum::Router, cookies: &SessionCookies) -> axum::body::Body {
    let response = send(
        router.clone(),
        json_request(
            Method::GET,
            "/api/live/orders",
            Value::Null,
            Some(cookies),
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    response.into_body()
}

/// The stream's next message, or `None` once it has ended.
async fn next_event(body: &mut axum::body::Body) -> Option<String> {
    let frame = tokio::time::timeout(std::time::Duration::from_secs(5), body.frame())
        .await
        .expect("no message arrived")?;
    Some(String::from_utf8(frame.unwrap().into_data().unwrap().to_vec()).unwrap())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn kitchen_tickets_follow_a_held_order_to_its_sale() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier, owner_id) = restaurant(&router, &pool).await;
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('kitchen-period', 'Kitchen', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('kitchen-customer', 'Kitchen Customer', TRUE, FALSE, TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let burger = menu_item(&router, &owner, "Burger", "kitchen").await;
    let latte = menu_item(&router, &owner, "Latte", "bar").await;

    // Holding without sending tells the kitchen nothing and takes no number.
    let (status, held) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key": "kitchen-order",
               "content": order(vec![line("l1", &burger, "1", Some("No onions"))])}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{held}");
    assert_eq!(held["order_number"], Value::Null);
    assert_eq!(held["kitchen_tickets"], json!([]));
    let held_path = format!("/api/pos-held-carts/{}", held["id"].as_str().unwrap());

    // The first send takes order number 1 and makes one ticket per station.
    let (status, sent) = call(
        &router,
        Method::PUT,
        &held_path,
        json!({"expected_version": 1, "send_to_kitchen": true,
               "content": order(vec![line("l1", &burger, "1", Some("No onions")),
                                     line("l2", &latte, "2", None)])}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sent}");
    assert_eq!(sent["order_number"], json!(1));
    let tickets = &sent["kitchen_tickets"];
    assert_eq!(tickets.as_array().unwrap().len(), 2, "{tickets}");
    let kitchen = by_station(tickets, "kitchen").clone();
    let bar = by_station(tickets, "bar").clone();
    assert_eq!(kitchen["order_number"], json!(1));
    assert_eq!(kitchen["table_label"], "T4");
    assert_eq!(kitchen["guests"], json!(2));
    assert_eq!(kitchen["customer_name"], "Kitchen Customer");
    assert_eq!(kitchen["lines"][0]["label"], "Burger · Regular");
    assert_eq!(kitchen["lines"][0]["quantity"], "1");
    assert_eq!(kitchen["lines"][0]["note"], "No onions");
    assert_eq!(kitchen["lines"][0]["added"], json!(true));
    assert_eq!(bar["lines"][0]["quantity"], "2");

    // A second send carries only what changed: one more burger, the lattes stopped.
    let (status, resent) = call(
        &router,
        Method::PUT,
        &held_path,
        json!({"expected_version": 2, "send_to_kitchen": true,
               "content": order(vec![line("l1", &burger, "2", Some("No onions"))])}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{resent}");
    assert_eq!(
        resent["order_number"],
        json!(1),
        "the order keeps its number"
    );
    let more = by_station(&resent["kitchen_tickets"], "kitchen").clone();
    let stop = by_station(&resent["kitchen_tickets"], "bar").clone();
    assert_eq!(more["lines"][0]["quantity"], "1");
    assert_eq!(more["lines"][0]["added"], json!(false));
    assert_eq!(stop["lines"][0]["quantity"], "-2");
    // Sending again with nothing changed makes no ticket.
    let (status, quiet) = call(
        &router,
        Method::PUT,
        &held_path,
        json!({"expected_version": 3, "send_to_kitchen": true,
               "content": order(vec![line("l1", &burger, "2", Some("No onions"))])}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{quiet}");
    assert_eq!(quiet["kitchen_tickets"], json!([]));

    // The board shows open tickets oldest first, per station on request.
    let (status, board) = call(
        &router,
        Method::GET,
        "/api/kitchen/board",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{board}");
    assert_eq!(board["open"].as_array().unwrap().len(), 4);
    assert_eq!(board["done"], json!([]));
    let (_, bar_board) = call(
        &router,
        Method::GET,
        "/api/kitchen/board?station=bar",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(bar_board["open"].as_array().unwrap().len(), 2);
    let (status, _) = call(
        &router,
        Method::GET,
        "/api/kitchen/board?station=grill",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // A cook ticks items while the ticket is made; a stop cannot be ticked.
    let tick = |id: &Value, position: i32, ticked: bool| {
        (
            format!("/api/kitchen/tickets/{}/tick", id.as_str().unwrap()),
            json!({"position": position, "ticked": ticked}),
        )
    };
    for (position, ticked, expected) in [
        (0, true, StatusCode::OK),
        (0, true, StatusCode::OK),
        (99, true, StatusCode::NOT_FOUND),
        (0, false, StatusCode::OK),
        (0, true, StatusCode::OK),
    ] {
        let (path, body) = tick(&kitchen["id"], position, ticked);
        let (status, view) = call(&router, Method::POST, &path, body, &cashier).await;
        assert_eq!(status, expected, "{view}");
        if status == StatusCode::OK {
            assert_eq!(view["lines"][0]["ticked"], json!(ticked));
            assert_eq!(view["order_open"], json!(true));
        }
    }
    let (path, body) = tick(&stop["id"], 0, true);
    let (status, _) = call(&router, Method::POST, &path, body, &cashier).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Tickets move new -> ready -> done and step back; a stale screen is refused.
    let (status, ready) = move_ticket(&router, &cashier, &kitchen["id"], "new", "ready").await;
    assert_eq!(status, StatusCode::OK, "{ready}");
    assert_eq!(ready["status"], "ready");
    let (path, body) = tick(&kitchen["id"], 0, false);
    let (status, _) = call(&router, Method::POST, &path, body, &cashier).await;
    assert_eq!(status, StatusCode::CONFLICT, "only while it is being made");
    let (status, stale) = move_ticket(&router, &owner, &kitchen["id"], "new", "ready").await;
    assert_eq!(status, StatusCode::CONFLICT, "{stale}");
    let (status, _) = move_ticket(&router, &cashier, &kitchen["id"], "ready", "ready").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, served) = move_ticket(&router, &cashier, &kitchen["id"], "ready", "done").await;
    assert_eq!(served["status"], "done");
    let (_, back) = move_ticket(&router, &cashier, &kitchen["id"], "done", "back").await;
    assert_eq!(
        back["status"], "ready",
        "a served ticket steps back to ready"
    );
    let (_, back) = move_ticket(&router, &cashier, &kitchen["id"], "ready", "back").await;
    assert_eq!(back["status"], "new");
    assert_eq!(back["ready_at"], Value::Null);
    // The lattes' stop is acknowledged straight to done; back goes to new.
    let (_, got) = move_ticket(&router, &cashier, &stop["id"], "new", "done").await;
    assert_eq!(got["status"], "done");
    let (_, back) = move_ticket(&router, &cashier, &stop["id"], "done", "back").await;
    assert_eq!(back["status"], "new");
    let (_, _) = move_ticket(&router, &cashier, &stop["id"], "new", "done").await;
    let (_, board) = call(
        &router,
        Method::GET,
        "/api/kitchen/board",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(board["open"].as_array().unwrap().len(), 3);
    assert_eq!(board["done"][0]["id"], stop["id"]);
    // Open orders show how far the kitchen is.
    let (_, page) = call(
        &router,
        Method::GET,
        "/api/pos-held-carts/page",
        Value::Null,
        &owner,
    )
    .await;
    assert_eq!(page["items"][0]["order_number"], json!(1), "{page}");
    assert_eq!(page["items"][0]["kitchen_status"], "sent", "{page}");

    // The sale keeps the order number and tells the kitchen only what it lacks:
    // a third burger.
    let posted = post_sale_authorized_command(
        &pool,
        &owner_id,
        true,
        true,
        SaleCommand {
            request: serde_json::from_value(json!({
                "idempotency_key": "kitchen-sale",
                "period_id": "kitchen-period",
                "party_id": "kitchen-customer",
                "service": {"order_type": "dine_in", "table_label": "T4", "guests": 2},
                "lines": [{"kind": "accessory", "variant_id": burger,
                           "quantity": "3", "unit_price": "10.00"}],
                "settlements": [{"method": "bank_transfer", "amount": "30.00"}],
            }))
            .unwrap(),
            date_input: DateInput::default(),
            draft: None,
            held_cart: Some(HeldCartPostingLink {
                link: HeldCartLink {
                    held_cart_id: held["id"].as_str().unwrap().into(),
                    held_cart_version: 4,
                },
                sees_all: true,
            }),
        },
    )
    .await
    .expect("the held order posts");
    let path = format!("/api/kitchen/tickets?document_id={}", posted.id);
    let (status, sale_tickets) = call(&router, Method::GET, &path, Value::Null, &cashier).await;
    assert_eq!(status, StatusCode::OK, "{sale_tickets}");
    let sale_ticket = by_station(&sale_tickets, "kitchen");
    assert_eq!(sale_tickets.as_array().unwrap().len(), 1, "{sale_tickets}");
    assert_eq!(sale_ticket["order_number"], json!(1));
    assert_eq!(sale_ticket["lines"][0]["quantity"], "1");
    let number: Option<i32> = sqlx::query_scalar(
        "SELECT order_number FROM document_issue_service_facts WHERE document_id = $1",
    )
    .bind(&posted.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(number, Some(1));

    // A Waiter holds orders and sends them to the kitchen, but takes no
    // money and runs no till. Kitchen moves tickets and nothing else.
    for (name, job) in [("a_waiter", "waiter"), ("a_cook", "kitchen")] {
        let (status, created) = call(
            &router,
            Method::POST,
            "/api/users",
            json!({"username": name, "password": "kitchen-password-1",
                   "role": "cashier", "job": job}),
            &owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        assert_eq!(created["job"], job);
    }
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/users",
        json!({"username": "a_mix", "password": "kitchen-password-1",
               "role": "accountant", "job": "waiter"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let waiter = login(&router, "a_waiter", "kitchen-password-1").await;
    let cook = login(&router, "a_cook", "kitchen-password-1").await;
    let (_, me) = call(&router, Method::GET, "/api/auth/me", Value::Null, &waiter).await;
    assert_eq!(
        (&me["role"], &me["job"]),
        (&json!("cashier"), &json!("waiter"))
    );
    let mut screen = live_orders(&router, &cook).await;
    assert!(next_event(&mut screen).await.unwrap().contains("ready"));
    let (status, waited) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key": "waiter-order", "send_to_kitchen": true,
               "content": order(vec![line("l1", &burger, "1", None)])}),
        &waiter,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{waited}");
    let ticket = by_station(&waited["kitchen_tickets"], "kitchen").clone();
    // The cook's screen hears of it, and nothing of what it says.
    let heard = next_event(&mut screen).await.unwrap();
    assert_eq!(heard.trim(), "event: changed\ndata: 1", "{heard}");
    let left = login(&router, "a_cook", "kitchen-password-1").await;
    let mut closing = live_orders(&router, &left).await;
    assert!(next_event(&mut closing).await.is_some());
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/auth/logout",
        Value::Null,
        &left,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(next_event(&mut closing).await.is_none(), "signed out");
    // With tables, whoever sells sees every open order; without, only theirs.
    let order_path = format!("/api/pos-held-carts/{}", waited["id"].as_str().unwrap());
    for (tables, expected) in [(false, StatusCode::NOT_FOUND), (true, StatusCode::OK)] {
        sqlx::query("UPDATE shop_settings SET capability_table_service = $1 WHERE id = 1")
            .bind(tables)
            .execute(&pool)
            .await
            .unwrap();
        let (status, seen) = call(&router, Method::GET, &order_path, Value::Null, &cashier).await;
        assert_eq!(status, expected, "tables {tables}: {seen}");
        let (_, page) = call(
            &router,
            Method::GET,
            "/api/pos-held-carts/page",
            Value::Null,
            &cashier,
        )
        .await;
        let listed = page["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|order| order["id"] == waited["id"]);
        assert_eq!(listed, tables, "{page}");
    }
    let counter_sale = |key: &str| {
        json!({"idempotency_key": key, "period_id": "kitchen-period",
               "party_id": "kitchen-customer",
               "lines": [{"kind": "accessory", "variant_id": burger,
                          "quantity": "1", "unit_price": "10.00"}],
               "settlements": [{"method": "bank_transfer", "amount": "10.00"}]})
    };
    let documents = "SELECT count(*) FROM documents";
    let before: i64 = sqlx::query_scalar(documents)
        .fetch_one(&pool)
        .await
        .unwrap();
    for (who, cookies) in [("waiter", &waiter), ("cook", &cook)] {
        for (path, body) in [
            ("/api/sales", counter_sale(who)),
            ("/api/cash-sessions", json!({"opening_cash": "0.00"})),
            (
                "/api/receipts",
                json!({"idempotency_key": who, "period_id": "kitchen-period",
                       "party_id": "kitchen-customer",
                       "settlements": [{"method": "bank_transfer", "amount": "1.00"}]}),
            ),
        ] {
            let (status, refused) = call(&router, Method::POST, path, body, cookies).await;
            // A body that cannot be read never reaches the permission.
            assert_eq!(status, StatusCode::FORBIDDEN, "{who} {path} {refused}");
        }
    }
    let waited_path = format!("/api/pos-held-carts/{}", waited["id"].as_str().unwrap());
    let edit =
        json!({"expected_version": 1, "content": order(vec![line("l1", &burger, "9", None)])});
    let (status, _) = call(&router, Method::PUT, &waited_path, edit, &cook).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    for path in [
        waited_path.as_str(),
        "/api/pos-held-carts/page",
        "/api/products",
        "/api/parties",
        "/api/home-summary",
        "/api/cash-sessions",
        "/api/users",
    ] {
        let (status, _) = call(&router, Method::GET, path, Value::Null, &cook).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "cook reads {path}");
    }
    let (status, _) = call(
        &router,
        Method::GET,
        "/api/kitchen/board",
        Value::Null,
        &cook,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, moved) = move_ticket(&router, &cook, &ticket["id"], "new", "ready").await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    let after: i64 = sqlx::query_scalar(documents)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(before, after, "nothing refused was posted");
    // The owner lets this waiter take payments.
    let waiter_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username = 'a_waiter'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let (status, granted) = call(
        &router,
        Method::PUT,
        &format!("/api/business/staff/{waiter_id}/permissions"),
        json!({"overrides": {"sales_document_issue": true}, "expected_permissions_version": 1,
               "current_password": "correct-horse-battery"}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{granted}");
    let (status, sold) = call(
        &router,
        Method::POST,
        "/api/sales",
        counter_sale("waiter-sale"),
        &waiter,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sold}");

    items_move_between_orders(
        &router,
        &pool,
        &owner_id,
        [&cashier, &cook],
        [&burger, &latte],
    )
    .await;

    a_guest_stays_from_booking_to_check_out(&router, &pool, &owner, &cashier, &cook).await;
    leaving_waits_for_the_bill_being_paid(&router, &pool, &owner, &cashier).await;

    // Tickets keep what they say and are never removed.
    for statement in [
        "UPDATE kitchen_tickets SET table_label = 'T9'",
        "DELETE FROM kitchen_tickets",
        "UPDATE kitchen_ticket_lines SET quantity = 5",
        "UPDATE held_order_moved_items SET sent_quantity = 0",
        "DELETE FROM held_order_moved_items",
    ] {
        assert!(
            sqlx::query(statement).execute(&pool).await.is_err(),
            "{statement}"
        );
    }
    let held_number = sqlx::query("UPDATE pos_held_carts SET order_number = 7 WHERE id = $1")
        .bind(held["id"].as_str().unwrap())
        .execute(&pool)
        .await;
    assert!(held_number.is_err(), "a held order keeps its number");
}

/// A room is booked once, its nights are billed once, and whoever cleans it
/// sees rooms and nothing else (0135).
async fn a_guest_stays_from_booking_to_check_out(
    router: &axum::Router,
    pool: &PgPool,
    owner: &SessionCookies,
    cashier: &SessionCookies,
    cook: &SessionCookies,
) {
    let room = |label: &str| json!({"label": label, "new_type": {"name": "Deluxe room", "nightly_price": "100.00"}});
    let (status, off) = call(router, Method::POST, "/api/rooms", room("101"), owner).await;
    assert_eq!(status, StatusCode::CONFLICT, "rooms are off: {off}");
    sqlx::query("UPDATE shop_settings SET capability_rooms = TRUE WHERE id = 1")
        .execute(pool)
        .await
        .unwrap();
    let (status, _) = call(router, Method::POST, "/api/rooms", room("101"), cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, rooms) = call(router, Method::POST, "/api/rooms", room("101"), owner).await;
    assert_eq!(status, StatusCode::CREATED, "{rooms}");
    let room_id = rooms["rooms"][0]["id"].as_str().unwrap().to_owned();
    let nights = rooms["rooms"][0]["variant_id"].clone();
    let (status, _) = call(
        router,
        Method::POST,
        "/api/rooms",
        json!({"label": "101", "variant_id": nights}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "one room 101");

    let today: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(pool)
            .await
            .unwrap();
    let day = |days: u64| (today + chrono::Days::new(days)).to_string();
    let booking = |id: &str, from: u64, to: u64| {
        json!({"id": id, "room_id": room_id, "party_id": "kitchen-customer",
               "arrives_on": day(from), "departs_on": day(to),
               "nightly_rate": "100.00", "guests": 2})
    };
    for (id, from, to, expected) in [
        ("stay-1", 0, 3, StatusCode::NO_CONTENT),
        ("stay-1", 0, 3, StatusCode::NO_CONTENT),
        ("stay-2", 2, 4, StatusCode::CONFLICT),
        ("stay-2", 3, 3, StatusCode::BAD_REQUEST),
        ("stay-2", 3, 4, StatusCode::NO_CONTENT),
    ] {
        let response = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/stays",
                booking(id, from, to),
                Some(cashier),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), expected, "{id} {from} {to}");
    }
    let move_to = |version: i32, to: &str| json!({"expected_version": version, "to": to});
    let move_path = "/api/stays/stay-1/move";
    let (status, _) = call(
        router,
        Method::POST,
        move_path,
        move_to(2, "check_in"),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "another version");
    let (status, bill) = call(
        router,
        Method::POST,
        move_path,
        move_to(1, "check_in"),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{bill}");
    let cart_path = format!(
        "/api/pos-held-carts/{}",
        bill["held_cart_id"].as_str().unwrap()
    );
    let (_, cart) = call(router, Method::GET, &cart_path, Value::Null, cashier).await;
    assert_eq!(cart["content"]["lines"][0]["quantity"], "3", "{cart}");
    let (status, kept) = call(
        router,
        Method::DELETE,
        &format!("{cart_path}?expected_version=1"),
        Value::Null,
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "a guest's bill stays: {kept}");

    // The bill follows the stay to another guest, and back.
    sqlx::query(
        "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('other-guest', 'Other Guest', TRUE, FALSE, TRUE)",
    )
    .execute(pool)
    .await
    .unwrap();
    for (version, guest) in [(2, "other-guest"), (3, "kitchen-customer")] {
        let mut stay = booking("stay-1", 0, 3);
        stay["party_id"] = json!(guest);
        stay["expected_version"] = json!(version);
        let response = send(
            router.clone(),
            json_request(Method::PUT, "/api/stays/stay-1", stay, Some(cashier), true),
        )
        .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let (_, cart) = call(router, Method::GET, &cart_path, Value::Null, cashier).await;
        assert_eq!(cart["content"]["party_id"], guest, "{cart}");
    }

    // One night is paid on the way; the rest is billed later.
    let bill_path = "/api/stays/stay-1/bill";
    let through = |through: &str| json!({ "through": through });
    let (status, so_far) = call(router, Method::POST, bill_path, through("today"), cashier).await;
    assert_eq!(status, StatusCode::OK, "{so_far}");
    let (_, cart) = call(router, Method::GET, &cart_path, Value::Null, cashier).await;
    assert_eq!(cart["content"]["lines"][0]["quantity"], "1", "{cart}");
    let (status, sold) = call(
        router,
        Method::POST,
        "/api/sales",
        json!({"idempotency_key": "stay-sale", "period_id": "kitchen-period",
               "party_id": "kitchen-customer",
               "held_cart_id": cart["id"], "held_cart_version": cart["version"],
               "lines": [{"kind": "accessory", "variant_id": nights,
                          "quantity": "1", "unit_price": "100.00"}],
               "settlements": [{"method": "bank_transfer", "amount": "100.00"}]}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{sold}");
    let (status, again) = call(router, Method::POST, bill_path, through("today"), cashier).await;
    assert_eq!(status, StatusCode::CONFLICT, "{again}");
    let (status, rest) = call(
        router,
        Method::POST,
        bill_path,
        through("departure"),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rest}");
    let rest_path = format!(
        "/api/pos-held-carts/{}",
        rest["held_cart_id"].as_str().unwrap()
    );
    let (_, cart) = call(router, Method::GET, &rest_path, Value::Null, cashier).await;
    assert_eq!(cart["content"]["lines"][0]["quantity"], "2", "{cart}");
    let range = format!("/api/stays?from={}&to={}", day(0), day(14));
    let (status, listed) = call(router, Method::GET, &range, Value::Null, cashier).await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    assert_eq!(listed["stays"].as_array().unwrap().len(), 2, "{listed}");
    assert_eq!(listed["stays"][0]["nights_billed"], json!(1));
    assert_eq!(listed["stays"][0]["open_bill_id"], rest["held_cart_id"]);

    // Leaving after the night already paid leaves nothing to bill.
    let leave = json!({"expected_version": 4, "to": "check_out", "charge": "stayed"});
    let (status, left) = call(router, Method::POST, move_path, leave, cashier).await;
    assert_eq!(status, StatusCode::OK, "{left}");
    assert_eq!(left["held_cart_id"], Value::Null);
    let (status, _) = call(
        router,
        Method::DELETE,
        &format!("/api/rooms/{room_id}"),
        Value::Null,
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "a room with stays is kept");

    let (status, created) = call(
        router,
        Method::POST,
        "/api/users",
        json!({"username": "a_cleaner", "password": "kitchen-password-1",
               "role": "cashier", "job": "housekeeping"}),
        owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let cleaner = login(router, "a_cleaner", "kitchen-password-1").await;
    for path in [
        range.as_str(),
        "/api/rooms",
        "/api/kitchen/board",
        "/api/parties",
    ] {
        let (status, _) = call(router, Method::GET, path, Value::Null, &cleaner).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}");
    }
    let (status, _) = call(router, Method::GET, "/api/housekeeping", Value::Null, cook).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (_, to_clean) = call(
        router,
        Method::GET,
        "/api/housekeeping",
        Value::Null,
        &cleaner,
    )
    .await;
    assert_eq!(to_clean[0]["housekeeping"], "dirty", "{to_clean}");
    let (status, clean) = call(
        router,
        Method::PUT,
        &format!("/api/housekeeping/{room_id}"),
        json!({"status": "clean"}),
        &cleaner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{clean}");
    assert_eq!(clean[0]["housekeeping"], "clean");
}

/// A sale taking the payment for a stay's bill finishes before the guest is
/// checked out or the stay cancelled, so paid nights are never billed again
/// nor their stay cancelled.
async fn leaving_waits_for_the_bill_being_paid(
    router: &axum::Router,
    pool: &PgPool,
    owner: &SessionCookies,
    cashier: &SessionCookies,
) {
    let (_, listed) = call(router, Method::GET, "/api/rooms", Value::Null, owner).await;
    let nights = listed["rooms"][0]["variant_id"].clone();
    let today: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(pool)
            .await
            .unwrap();
    for (label, leave, expected) in [
        (
            "201",
            json!({"to": "check_out", "charge": "stayed"}),
            StatusCode::OK,
        ),
        ("202", json!({"to": "cancel"}), StatusCode::CONFLICT),
    ] {
        let (status, rooms) = call(
            router,
            Method::POST,
            "/api/rooms",
            json!({"label": label, "variant_id": nights}),
            owner,
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{rooms}");
        let room_id = rooms["rooms"]
            .as_array()
            .unwrap()
            .iter()
            .find(|room| room["label"] == label)
            .unwrap()["id"]
            .clone();
        let stay = format!("stay-{label}");
        let response = send(
            router.clone(),
            json_request(
                Method::POST,
                "/api/stays",
                json!({"id": stay, "room_id": room_id, "party_id": "kitchen-customer",
                       "arrives_on": today.to_string(),
                       "departs_on": (today + chrono::Days::new(2)).to_string(),
                       "nightly_rate": "100.00", "guests": 1}),
                Some(cashier),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let move_path = format!("/api/stays/{stay}/move");
        let (status, bill) = call(
            router,
            Method::POST,
            &move_path,
            json!({"expected_version": 1, "to": "check_in"}),
            cashier,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{bill}");

        // The sale holds the bill and waits for the period; the guest leaves
        // meanwhile and waits for the bill.
        let mut period = pool.begin().await.unwrap();
        sqlx::query("SELECT 1 FROM accounting_periods WHERE id = 'kitchen-period' FOR UPDATE")
            .execute(&mut *period)
            .await
            .unwrap();
        let sale = json!({"idempotency_key": format!("{stay}-sale"),
            "period_id": "kitchen-period", "party_id": "kitchen-customer",
            "held_cart_id": bill["held_cart_id"], "held_cart_version": 1,
            "lines": [{"kind": "accessory", "variant_id": nights,
                       "quantity": "2", "unit_price": "100.00"}],
            "settlements": [{"method": "bank_transfer", "amount": "200.00"}]});
        let mut leave = leave;
        leave["expected_version"] = json!(2);
        let ((status, sold), (left_status, left), ()) = tokio::join!(
            call(router, Method::POST, "/api/sales", sale, owner),
            async {
                wait_for_lock_waiters(pool, 1).await;
                call(router, Method::POST, &move_path, leave, cashier).await
            },
            async {
                wait_for_lock_waiters(pool, 2).await;
                period.rollback().await.unwrap();
            }
        );
        assert_eq!(status, StatusCode::CREATED, "{sold}");
        assert_eq!(left_status, expected, "{left}");
        let open_bills: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM stay_bills sb JOIN pos_held_carts h ON h.id = sb.held_cart_id
              WHERE sb.stay_id = $1 AND h.status = 'open'",
        )
        .bind(&stay)
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(open_bills, 0, "every night of {stay} is paid");
    }
}

async fn wait_for_lock_waiters(pool: &PgPool, expected: i64) {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        let waiting: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        if waiting >= expected {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "expected {expected} lock waiters, observed {waiting}"
        );
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
}

/// Splitting an order and joining it again never makes the kitchen cook an
/// item twice or stop one that is still wanted.
async fn items_move_between_orders(
    router: &axum::Router,
    pool: &sqlx::PgPool,
    owner_id: &str,
    [cashier, cook]: [&SessionCookies; 2],
    [burger, latte]: [&str; 2],
) {
    let path = |order: &Value| format!("/api/pos-held-carts/{}", order["id"].as_str().unwrap());
    let (_, first) = call(
        router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key": "move-order", "send_to_kitchen": true,
               "content": order(vec![line("b", burger, "3", None), line("l", latte, "1", None)])}),
        cashier,
    )
    .await;
    // Two more burgers the kitchen has not heard of yet.
    let (status, first) = call(
        router,
        Method::PUT,
        &path(&first),
        json!({"expected_version": 1,
               "content": order(vec![line("b", burger, "5", None), line("l", latte, "1", None)])}),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    let moves = format!("{}/move-items", path(&first));
    let split = json!({"expected_version": 2,
                       "lines": [{"client_line_id": "b", "quantity": "3"}],
                       "to": {"kind": "new", "idempotency_key": "split", "table_label": "T9"}});
    let (status, _) = call(router, Method::POST, &moves, split.clone(), cook).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, parted) = call(router, Method::POST, &moves, split.clone(), cashier).await;
    assert_eq!(status, StatusCode::OK, "{parted}");
    let second = &parted["to"];
    assert_eq!(parted["from"]["content"]["lines"][0]["quantity"], "2");
    assert_eq!(second["content"]["lines"][0]["quantity"], "3");
    assert_eq!(second["content"]["table_label"], "T9");
    assert_eq!(second["kitchen_status"], "sent", "{second}");
    assert!(second["order_number"].as_i64() > first["order_number"].as_i64());
    let (status, again) = call(router, Method::POST, &moves, split, cashier).await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(again["to"]["id"], second["id"], "a retry splits once");
    let (status, stale) = call(
        router,
        Method::POST,
        &moves,
        json!({"expected_version": 2, "lines": [{"client_line_id": "b"}],
               "to": {"kind": "new", "idempotency_key": "split-stale"}}),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{stale}");

    // The two the kitchen lacked left first, with one of its three.
    let send = |order: &Value| {
        json!({"expected_version": order["version"], "send_to_kitchen": true,
               "content": order["content"]})
    };
    let kept = &parted["from"];
    let (status, kept) = call(router, Method::PUT, &path(kept), send(kept), cashier).await;
    assert_eq!(status, StatusCode::OK, "{kept}");
    assert_eq!(kept["kitchen_tickets"], json!([]), "nothing stopped");
    let (_, second) = call(router, Method::PUT, &path(second), send(second), cashier).await;
    let made = by_station(&second["kitchen_tickets"], "kitchen");
    assert_eq!(made["lines"][0]["quantity"], "2", "{made}");

    // Joined again, the second order closes and the kitchen hears nothing.
    let (status, joined) = call(
        router,
        Method::POST,
        &format!("{}/move-items", path(&second)),
        json!({"expected_version": second["version"], "lines": [{"client_line_id": "b"}],
               "to": {"kind": "order", "held_cart_id": kept["id"],
                      "expected_version": kept["version"]}}),
        cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{joined}");
    assert_eq!(joined["from"]["status"], "discarded");
    let whole = &joined["to"];
    assert_eq!(whole["content"]["lines"].as_array().unwrap().len(), 3);
    let (_, board) = call(
        router,
        Method::GET,
        "/api/kitchen/board",
        Value::Null,
        cashier,
    )
    .await;
    let moved = board["open"]
        .as_array()
        .unwrap()
        .iter()
        .find(|ticket| ticket["id"] == made["id"])
        .unwrap();
    assert_eq!(
        moved["moved_order_number"], whole["order_number"],
        "{moved}"
    );
    assert_eq!(moved["moved_table"], "T4");
    let (_, whole) = call(router, Method::PUT, &path(whole), send(whole), cashier).await;
    assert_eq!(whole["kitchen_tickets"], json!([]), "{whole}");
    let posted = post_sale_authorized_command(
        pool,
        owner_id,
        true,
        true,
        SaleCommand {
            request: serde_json::from_value(json!({
                "idempotency_key": "moved-sale",
                "period_id": "kitchen-period",
                "party_id": "kitchen-customer",
                "service": {"order_type": "dine_in", "table_label": "T4", "guests": 2},
                "lines": [{"kind": "accessory", "variant_id": burger,
                           "quantity": "5", "unit_price": "10.00"},
                          {"kind": "accessory", "variant_id": latte,
                           "quantity": "1", "unit_price": "10.00"}],
                "settlements": [{"method": "bank_transfer", "amount": "60.00"}],
            }))
            .unwrap(),
            date_input: DateInput::default(),
            draft: None,
            held_cart: Some(HeldCartPostingLink {
                link: HeldCartLink {
                    held_cart_id: whole["id"].as_str().unwrap().into(),
                    held_cart_version: i32::try_from(whole["version"].as_i64().unwrap()).unwrap(),
                },
                sees_all: true,
            }),
        },
    )
    .await
    .expect("the joined order posts");
    let path = format!("/api/kitchen/tickets?document_id={}", posted.id);
    let (_, tickets) = call(router, Method::GET, &path, Value::Null, cashier).await;
    assert_eq!(tickets, json!([]), "the kitchen had all of it");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_sent_order_keeps_its_facts_after_tables_are_turned_off() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    let (owner, cashier, owner_id) = restaurant(&router, &pool).await;
    sqlx::raw_sql(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
         VALUES ('kitchen-period', 'Kitchen', '1900-01-01', '2200-12-31', 'open');
         INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
         VALUES ('kitchen-customer', 'Kitchen Customer', TRUE, FALSE, TRUE);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let burger = menu_item(&router, &owner, "Burger", "kitchen").await;

    // A dine-in order is sent to the kitchen and takes order number 1.
    let (status, held) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key": "late-order",
               "content": order(vec![line("l1", &burger, "1", Some("No onions"))])}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{held}");
    let held_id = held["id"].as_str().unwrap().to_owned();
    let (status, sent) = call(
        &router,
        Method::PUT,
        &format!("/api/pos-held-carts/{held_id}"),
        json!({"expected_version": 1, "send_to_kitchen": true,
               "content": order(vec![line("l1", &burger, "1", Some("No onions"))])}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sent}");
    assert_eq!(sent["order_number"], json!(1));
    // The open ticket shows in the alerts the sidebar and Home read.
    let kitchen_alert = |alerts: &Value| {
        alerts
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == "kitchen")
            .cloned()
    };
    let (status, alerts) = call(
        &router,
        Method::GET,
        "/api/operational-alerts",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{alerts}");
    let alert = kitchen_alert(&alerts).expect("kitchen alert");
    assert_eq!(alert["count"], json!(1), "{alerts}");
    assert_eq!(alert["action_href"], "/kitchen");

    // The owner turns tables off before the order is paid.
    sqlx::query("UPDATE shop_settings SET capability_table_service = FALSE WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    let (_, alerts) = call(
        &router,
        Method::GET,
        "/api/operational-alerts",
        Value::Null,
        &cashier,
    )
    .await;
    assert!(kitchen_alert(&alerts).is_none(), "{alerts}");
    let sale = |key: &str, service: Option<Value>, version: i32| SaleCommand {
        request: serde_json::from_value({
            let mut body = json!({
                "idempotency_key": key,
                "period_id": "kitchen-period",
                "party_id": "kitchen-customer",
                "lines": [{"kind": "accessory", "variant_id": burger, "quantity": "2",
                           "unit_price": "10.00", "note": "No onions"}],
                "charges": {"tip_amount": "5.00"},
                "settlements": [{"method": "bank_transfer", "amount": "25.00"}],
            });
            if let Some(service) = service {
                body["service"] = service;
            }
            body
        })
        .unwrap(),
        date_input: DateInput::default(),
        draft: None,
        held_cart: Some(HeldCartPostingLink {
            link: HeldCartLink {
                held_cart_id: held_id.clone(),
                held_cart_version: version,
            },
            sees_all: true,
        }),
    };
    // New order facts are refused while tables are off...
    let refused = post_sale_authorized_command(
        &pool,
        &owner_id,
        true,
        true,
        sale(
            "late-sale-typed",
            Some(json!({"order_type": "dine_in", "table_label": "T4", "guests": 2})),
            2,
        ),
    )
    .await;
    assert!(refused.is_err(), "tables are off");
    // ...but Sell, which sends none, pays the sent order with a second burger,
    // its note and a tip, and the sale keeps the number, type and table the
    // kitchen saw.
    let posted =
        post_sale_authorized_command(&pool, &owner_id, true, true, sale("late-sale", None, 2))
            .await
            .expect("the sent order posts after tables are turned off");
    let facts: (i32, String, Option<String>, Option<i32>) = sqlx::query_as(
        "SELECT order_number, order_type, table_label, guests
           FROM document_issue_service_facts WHERE document_id = $1",
    )
    .bind(&posted.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(facts, (1, "dine_in".into(), Some("T4".into()), Some(2)));
    let charges: Vec<(String, rust_decimal::Decimal)> = sqlx::query_as(
        "SELECT memo, line_amount FROM document_lines
         WHERE document_id = $1 AND line_kind = 'charge' ORDER BY line_no",
    )
    .bind(&posted.id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        charges,
        [("tip".to_owned(), rust_decimal::Decimal::new(500, 2))]
    );
    // The kitchen gets only the burger added at the till, with its note.
    let (status, tickets) = call(
        &router,
        Method::GET,
        &format!("/api/kitchen/tickets?document_id={}", posted.id),
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{tickets}");
    assert_eq!(tickets.as_array().unwrap().len(), 1, "{tickets}");
    let ticket = by_station(&tickets, "kitchen");
    assert_eq!(ticket["order_number"], json!(1));
    assert_eq!(ticket["table_label"], "T4");
    assert_eq!(ticket["lines"][0]["quantity"], "1");
    assert_eq!(ticket["lines"][0]["note"], "No onions");
}

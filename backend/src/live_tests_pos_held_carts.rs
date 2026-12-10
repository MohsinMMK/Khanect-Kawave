//! Held carts on owned disposable databases only. Never execute these against
//! a developer or production database; Docker execution belongs to orchestration.
use axum::http::{Method, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::domain::pos_held_carts::{
    HeldCartActor, HeldCartLink, HeldCartPostingLink, PosHeldCartCreate, PosHeldCartUpdate,
    create_pos_held_cart, discard_pos_held_cart, get_pos_held_cart, update_pos_held_cart,
};
use crate::domain::sale::{SaleCommand, post_sale_authorized_command};
use crate::domain::transaction_date::DateInput;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, json_body, json_request, send,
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
            json!({"username":username,"password":password}),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    cookies_from(&response)
}

async fn fixture(pool: &PgPool) -> String {
    bootstrap_owner(pool, "owner", "correct-horse-battery")
        .await
        .unwrap();
    sqlx::raw_sql("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('held-period','Held','1900-01-01','2200-12-31','open');
        INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('held-customer','Held Customer',TRUE,FALSE,TRUE);
        UPDATE parties SET customer_credit_limit=50.00 WHERE id='held-customer';
        INSERT INTO services(id,name,is_active,base_selling_price) VALUES('held-service','Held service',TRUE,100.00);")
        .execute(pool).await.unwrap();
    sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(pool)
        .await
        .unwrap()
}

fn content(memo: &str) -> Value {
    json!({"schema_version":1,"party_id":"held-customer","memo":memo,
        "lines":[{"client_line_id":"line-1","kind":"service","service_id":"held-service","unit_price":"100.00","quantity":"1"}],
        "tender_intent":[{"method":"cash","amount":"10.00","cash_session_id":"unavailable-till"},
            {"method":"card_terminal","amount":null,"terminal_reference":"REF-1"}]})
}

fn sale_body(key: &str, price: &str, method: &str, cart: Option<(&str, i32)>) -> Value {
    let mut body = json!({"idempotency_key":key,"period_id":"held-period","party_id":"held-customer",
        "lines":[{"kind":"service","service_id":"held-service","unit_price":price}],
        "settlements":[{"method":method,"amount":price}]});
    if let Some((id, version)) = cart {
        body["held_cart_id"] = json!(id);
        body["held_cart_version"] = json!(version);
    }
    body
}

async fn create(pool: &PgPool, actor: &str, key: &str) -> String {
    create_pos_held_cart(
        pool,
        HeldCartActor {
            user_id: actor,
            sees_all: true,
        },
        PosHeldCartCreate {
            idempotency_key: key.into(),
            content: serde_json::from_value(content(key)).unwrap(),
            send_to_kitchen: false,
        },
    )
    .await
    .unwrap()
    .id
}

async fn post(
    pool: &PgPool,
    actor: &str,
    key: &str,
    cart: &str,
) -> Result<crate::domain::ledger::DocumentView, crate::error::AppError> {
    post_sale_authorized_command(
        pool,
        actor,
        true,
        true,
        SaleCommand {
            request: serde_json::from_value(sale_body(key, "100.00", "bank_transfer", None))
                .unwrap(),
            date_input: DateInput::default(),
            draft: None,
            held_cart: Some(HeldCartPostingLink {
                link: HeldCartLink {
                    held_cart_id: cart.into(),
                    held_cart_version: 1,
                },
                sees_all: true,
            }),
        },
    )
    .await
}

async fn business_snapshot(pool: &PgPool) -> Value {
    // Entire economic rows, not just counts, so balance/stock changes are detected.
    let mut result = serde_json::Map::new();
    for table in [
        "documents",
        "journals",
        "journal_lines",
        "stock_cost_events",
        "subledger_entries",
        "allocations",
        "recorded_settlements",
        "cash_sessions",
        "cash_session_movements",
        "card_settlements",
        "sales_order_reservations",
        "devices",
    ] {
        let query = format!(
            "SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id), '[]'::jsonb) FROM {table} t"
        );
        // Identifiers come only from the fixed table list above, never input.
        let rows: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
            .fetch_one(pool)
            .await
            .unwrap();
        result.insert(table.into(), rows);
    }
    Value::Object(result)
}

fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable held-cart integrations"]
async fn live_tests_pos_held_carts_scope_cas_discard() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    fixture(&pool).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;
    for (name, role) in [
        ("cashier_a", "cashier"),
        ("cashier_b", "cashier"),
        ("accountant", "accountant"),
    ] {
        assert_eq!(
            call(
                &router,
                Method::POST,
                "/api/users",
                json!({"username":name,"password":"held-password-1","role":role}),
                &owner
            )
            .await
            .0,
            StatusCode::CREATED
        );
    }
    let cashier = login(&router, "cashier_a", "held-password-1").await;
    let other = login(&router, "cashier_b", "held-password-1").await;
    let accountant = login(&router, "accountant", "held-password-1").await;
    let original = json!({"idempotency_key":"same-key","content":content("original")});
    let (status, cart) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        original.clone(),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{cart}");
    let id = cart["id"].as_str().unwrap();
    let path = format!("/api/pos-held-carts/{id}");
    // Both write paths refuse PAN in discount reasons and lossy service
    // quantities before persistence; the original cart remains unchanged.
    for (field, value, code) in [
        (
            "manual_discount_reason",
            "4111 1111 1111 1111",
            "validation_failed",
        ),
        (
            "manual_discount_reason",
            "4111-1111 1111-1111",
            "validation_failed",
        ),
        ("quantity", "2", "pos_held_cart_service_quantity_invalid"),
        ("order_type", "drive_through", "validation_failed"),
        ("table_label", " 4", "validation_failed"),
        ("note", "4111 1111 1111 1111", "validation_failed"),
    ] {
        let mut invalid = content("rejected");
        if field == "quantity" || field == "note" {
            invalid["lines"][0][field] = json!(value);
        } else {
            invalid[field] = json!(value);
        }
        for (method, url, body) in [
            (
                Method::POST,
                "/api/pos-held-carts",
                json!({"idempotency_key":"invalid-content","content":invalid.clone()}),
            ),
            (
                Method::PUT,
                path.as_str(),
                json!({"expected_version":1,"content":invalid.clone()}),
            ),
        ] {
            let (status, error) = call(&router, method, url, body, &cashier).await;
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert_eq!(error["error"]["code"], code);
        }
    }
    let (_, unchanged) = call(&router, Method::GET, &path, Value::Null, &cashier).await;
    assert_eq!(unchanged["version"], 1);
    assert_eq!(unchanged["content"], cart["content"]);
    assert_eq!(cart["estimated_gross"], "100.00");
    let (status, distinct) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        original.clone(),
        &other,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_ne!(distinct["id"], cart["id"]);
    for (method, url, body) in [
        (Method::GET, path.clone(), Value::Null),
        (
            Method::PUT,
            path.clone(),
            json!({"expected_version":1,"content":content("secret")}),
        ),
        (
            Method::DELETE,
            format!("{path}?expected_version=1"),
            Value::Null,
        ),
        (
            Method::POST,
            "/api/sales".into(),
            sale_body("invisible", "100.00", "bank_transfer", Some((id, 1))),
        ),
    ] {
        assert_eq!(
            call(&router, method, &url, body, &other).await.0,
            StatusCode::NOT_FOUND
        );
    }
    assert_eq!(
        call(&router, Method::GET, &path, Value::Null, &accountant)
            .await
            .0,
        StatusCode::OK
    );
    let (status, edited) = call(
        &router,
        Method::PUT,
        &path,
        json!({"expected_version":1,"content":content("edited")}),
        &accountant,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(edited["version"], 2);
    let (_, replay) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        original.clone(),
        &cashier,
    )
    .await;
    assert_eq!(replay["content"]["memo"], "edited");
    assert_eq!(replay["version"], 2);
    let (status, error) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key":"same-key","content":content("different")}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "idempotency_mismatch");
    let (status, error) = call(
        &router,
        Method::PUT,
        &path,
        json!({"expected_version":1,"content":content("stale")}),
        &cashier,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(error["error"]["code"], "pos_held_cart_changed");
    let mut invalid = content("invalid");
    invalid["cash_received"] = json!("200.00");
    assert_eq!(
        call(
            &router,
            Method::POST,
            "/api/pos-held-carts",
            json!({"idempotency_key":"invalid","content":invalid}),
            &cashier
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    for query in ["limit=0", "limit=101", "cursor=bad", "mine=invalid"] {
        assert_eq!(
            call(
                &router,
                Method::GET,
                &format!("/api/pos-held-carts/page?{query}"),
                Value::Null,
                &cashier
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }
    // Filtering before paging, stable continuation and per-actor scope.
    for index in 0..5 {
        assert_eq!(
            call(
                &router,
                Method::POST,
                "/api/pos-held-carts",
                json!({"idempotency_key":format!("page-{index}"),"content":content("page")}),
                &owner
            )
            .await
            .0,
            StatusCode::CREATED
        );
    }
    let mut cursor = None::<String>;
    let mut ids = std::collections::HashSet::new();
    loop {
        let query = cursor
            .as_deref()
            .map(|value| format!("&cursor={}", encode(value)))
            .unwrap_or_default();
        let (status, page) = call(
            &router,
            Method::GET,
            &format!("/api/pos-held-carts/page?search=owner&limit=2{query}"),
            Value::Null,
            &accountant,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        for row in page["items"].as_array().unwrap() {
            assert_eq!(row["created_by_name"], "owner");
            assert!(ids.insert(row["id"].as_str().unwrap().to_owned()));
        }
        cursor = page["next_cursor"].as_str().map(str::to_owned);
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(ids.len(), 5);
    let (_, page) = call(
        &router,
        Method::GET,
        "/api/pos-held-carts/page?search=Held%20Customer",
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    let (_, page) = call(
        &router,
        Method::GET,
        "/api/pos-held-carts/page?mine=true",
        Value::Null,
        &accountant,
    )
    .await;
    assert!(page["items"].as_array().unwrap().is_empty());
    // A restaurant order keeps its table, order type and kitchen note, and
    // the open orders list finds it by table.
    let mut table_order = content("table");
    table_order["order_type"] = json!("dine_in");
    table_order["table_label"] = json!("Terrace 4");
    table_order["lines"][0]["note"] = json!("No onions");
    // Tables are refused while the shop has table service off.
    let (status, refused) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key":"table-order-off","content":table_order.clone()}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    assert_eq!(refused["error"]["code"], "validation_failed", "{refused}");
    sqlx::query("UPDATE shop_settings SET capability_table_service = TRUE WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    let (status, held_table) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key":"table-order","content":table_order}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{held_table}");
    assert_eq!(held_table["content"]["lines"][0]["note"], "No onions");
    let (_, page) = call(
        &router,
        Method::GET,
        "/api/pos-held-carts/page?search=terrace",
        Value::Null,
        &owner,
    )
    .await;
    let rows = page["items"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "{page}");
    assert_eq!(rows[0]["id"], held_table["id"]);
    assert_eq!(rows[0]["order_type"], "dine_in");
    assert_eq!(rows[0]["table_label"], "Terrace 4");
    let stored: (Option<String>, Option<String>) =
        sqlx::query_as("SELECT order_type, table_label FROM pos_held_carts WHERE id = $1")
            .bind(held_table["id"].as_str().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(stored, (Some("dine_in".into()), Some("Terrace 4".into())));
    // Once table service is off again, the order keeps its table on save but
    // cannot move to a new one.
    sqlx::query("UPDATE shop_settings SET capability_table_service = FALSE WHERE id = 1")
        .execute(&pool)
        .await
        .unwrap();
    let table_path = format!("/api/pos-held-carts/{}", held_table["id"].as_str().unwrap());
    let (status, kept) = call(
        &router,
        Method::PUT,
        &table_path,
        json!({"expected_version":1,"content":table_order.clone()}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{kept}");
    let mut moved = table_order.clone();
    moved["table_label"] = json!("Terrace 5");
    let (status, refused) = call(
        &router,
        Method::PUT,
        &table_path,
        json!({"expected_version":2,"content":moved}),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    // Concurrent discards serialize, both succeed, audit/version happen once.
    let discard_path = format!("{path}?expected_version=2");
    let (first, second) = tokio::join!(
        call(
            &router,
            Method::DELETE,
            &discard_path,
            Value::Null,
            &cashier
        ),
        call(
            &router,
            Method::DELETE,
            &discard_path,
            Value::Null,
            &accountant
        )
    );
    assert_eq!(first.0, StatusCode::NO_CONTENT);
    assert_eq!(second.0, StatusCode::NO_CONTENT);
    let (_, closed) = call(&router, Method::GET, &path, Value::Null, &cashier).await;
    assert_eq!(closed["status"], "discarded");
    assert_eq!(closed["version"], 3);
    assert_eq!(
        call(
            &router,
            Method::DELETE,
            &format!("{path}?expected_version=1"),
            Value::Null,
            &cashier
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (_, error) = call(
        &router,
        Method::PUT,
        &path,
        json!({"expected_version":3,"content":content("closed")}),
        &cashier,
    )
    .await;
    assert_eq!(error["error"]["code"], "pos_held_cart_closed");
    let audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE entity_id=$1 AND action='pos_held_cart.discard'",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audits, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable held-cart integrations"]
async fn live_tests_pos_held_carts_no_business_effects() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor_id = fixture(&pool).await;
    let actor = HeldCartActor {
        user_id: &actor_id,
        sees_all: true,
    };
    // Nonempty books prevent a vacuous zero-count assertion.
    post_sale_authorized_command(
        &pool,
        &actor_id,
        true,
        true,
        SaleCommand {
            request: serde_json::from_value(sale_body("baseline", "100.00", "bank_transfer", None))
                .unwrap(),
            date_input: DateInput::default(),
            draft: None,
            held_cart: None,
        },
    )
    .await
    .unwrap();
    let before = business_snapshot(&pool).await;
    let id = create(&pool, &actor_id, "nonposting").await;
    assert_eq!(business_snapshot(&pool).await, before);
    let view = get_pos_held_cart(&pool, actor, &id).await.unwrap();
    assert!(view.content.tender_intent.is_some());
    assert_eq!(business_snapshot(&pool).await, before);
    update_pos_held_cart(
        &pool,
        actor,
        &id,
        PosHeldCartUpdate {
            expected_version: 1,
            content: serde_json::from_value(content("edit")).unwrap(),
            send_to_kitchen: false,
        },
    )
    .await
    .unwrap();
    assert_eq!(business_snapshot(&pool).await, before);
    discard_pos_held_cart(&pool, actor, &id, 2).await.unwrap();
    assert_eq!(business_snapshot(&pool).await, before);
    let payloads: Vec<Value> =
        sqlx::query_scalar("SELECT payload FROM audit_events WHERE entity_type='pos_held_cart'")
            .fetch_all(&pool)
            .await
            .unwrap();
    for payload in payloads {
        assert!(!payload.to_string().contains("REF-1"));
        assert!(payload.get("tender_intent").is_none());
    }
    // Same database, separately provisioned/pinned business schema: guessed IDs
    // cannot expose, mutate or consume public-business carts.
    let control = crate::tenancy::connect_control_pool(&postgres.url).unwrap();
    let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().unwrap();
    let registry = crate::tenancy::TenantRegistry::new();
    let business_id = uuid::Uuid::new_v4().to_string();
    crate::tenancy::provision_business_with_id(
        &control,
        &base,
        &business_id,
        "Other held shop",
        &registry,
    )
    .await
    .unwrap();
    let lease = registry
        .acquire(&control, &base, &business_id)
        .await
        .unwrap();
    let other_pool = lease.pool();
    let other_actor = fixture(other_pool).await;
    let other = HeldCartActor {
        user_id: &other_actor,
        sees_all: true,
    };
    assert_eq!(
        get_pos_held_cart(other_pool, other, &id)
            .await
            .unwrap_err()
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        discard_pos_held_cart(other_pool, other, &id, 1)
            .await
            .unwrap_err()
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        post(other_pool, &other_actor, "cross-business", &id)
            .await
            .unwrap_err()
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(business_snapshot(&pool).await, before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable held-cart integrations"]
async fn live_tests_pos_held_carts_atomic_failure_and_replay() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    fixture(&pool).await;
    let owner = login(&router, "owner", "correct-horse-battery").await;
    assert_eq!(
        call(
            &router,
            Method::POST,
            "/api/users",
            json!({"username":"cashier","password":"held-password-1","role":"cashier"}),
            &owner
        )
        .await
        .0,
        StatusCode::CREATED
    );
    let cashier = login(&router, "cashier", "held-password-1").await;
    let (_, cart) = call(
        &router,
        Method::POST,
        "/api/pos-held-carts",
        json!({"idempotency_key":"posting","content":content("posting")}),
        &cashier,
    )
    .await;
    let id = cart["id"].as_str().unwrap();
    let before = business_snapshot(&pool).await;
    for body in [
        sale_body("bad-price", "90.00", "bank_transfer", Some((id, 1))),
        sale_body("bad-credit", "100.00", "on_account", Some((id, 1))),
        {
            let mut value = sale_body("bad-stock", "100.00", "bank_transfer", Some((id, 1)));
            value["lines"] =
                json!([{"kind":"device","device_id":"missing-device","unit_price":"100.00"}]);
            value
        },
        {
            let mut value = sale_body("bad-period", "100.00", "bank_transfer", Some((id, 1)));
            value["period_id"] = json!("missing-period");
            value
        },
        {
            let mut value = sale_body("bad-tender", "100.00", "card_terminal", Some((id, 1)));
            value["settlements"][0]["terminal_reference"] = Value::Null;
            value
        },
        {
            let mut value = sale_body("bad-date", "100.00", "bank_transfer", Some((id, 1)));
            value["transaction_date"] = json!("2200-01-01");
            value
        },
    ] {
        let (status, error) = call(&router, Method::POST, "/api/sales", body, &cashier).await;
        assert!(status.is_client_error(), "{status} {error}");
        assert_eq!(business_snapshot(&pool).await, before);
        let (_, view) = call(
            &router,
            Method::GET,
            &format!("/api/pos-held-carts/{id}"),
            Value::Null,
            &cashier,
        )
        .await;
        assert_eq!(view["status"], "open");
        assert_eq!(view["version"], 1);
    }
    let (_, error) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("stale", "100.00", "bank_transfer", Some((id, 2))),
        &cashier,
    )
    .await;
    assert_eq!(error["error"]["code"], "pos_held_cart_changed");
    let mut mixed = sale_body("mixed", "100.00", "bank_transfer", Some((id, 1)));
    mixed["draft_id"] = json!("draft");
    mixed["draft_version"] = json!(1);
    let (status, error) = call(&router, Method::POST, "/api/sales", mixed, &cashier).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error["error"]["code"], "pos_held_cart_link_invalid");
    // A consume audit failure happens after all posting writes. It must roll
    // back the document, economic rows, receipt and held-cart transition.
    sqlx::raw_sql("CREATE FUNCTION reject_held_consume_audit() RETURNS TRIGGER AS $$
        BEGIN IF NEW.action='pos_held_cart.consume' THEN RAISE EXCEPTION 'fixture rejects consume audit'; END IF; RETURN NEW; END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER reject_held_consume_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_held_consume_audit();")
        .execute(&pool).await.unwrap();
    let (status, _) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("audit-failure", "100.00", "bank_transfer", Some((id, 1))),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(business_snapshot(&pool).await, before);
    let receipts: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM idempotency_keys WHERE request_key='audit-failure'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(receipts, 0);
    let (_, still_open) = call(
        &router,
        Method::GET,
        &format!("/api/pos-held-carts/{id}"),
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(still_open["status"], "open");
    assert_eq!(still_open["version"], 1);
    sqlx::raw_sql("DROP TRIGGER reject_held_consume_audit ON audit_events; DROP FUNCTION reject_held_consume_audit();").execute(&pool).await.unwrap();
    let frozen = sale_body("complete", "100.00", "bank_transfer", Some((id, 1)));
    let (status, document) =
        call(&router, Method::POST, "/api/sales", frozen.clone(), &owner).await;
    assert_eq!(status, StatusCode::CREATED, "{document}");
    let after = business_snapshot(&pool).await;
    let (status, replay) = call(&router, Method::POST, "/api/sales", frozen, &owner).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(replay["id"], document["id"]);
    assert_eq!(business_snapshot(&pool).await, after);
    let (_, closed) = call(
        &router,
        Method::GET,
        &format!("/api/pos-held-carts/{id}"),
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(closed["consumed_document_id"], document["id"]);
    assert_eq!(closed["version"], 2);
    let (_, error) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("different-key", "100.00", "bank_transfer", Some((id, 1))),
        &owner,
    )
    .await;
    assert_eq!(error["error"]["code"], "pos_held_cart_closed");
    let (_, error) = call(
        &router,
        Method::POST,
        "/api/sales",
        sale_body("complete", "100.00", "bank_transfer", None),
        &owner,
    )
    .await;
    assert_eq!(error["error"]["code"], "idempotency_mismatch");
    let (_, error) = call(
        &router,
        Method::DELETE,
        &format!("/api/pos-held-carts/{id}?expected_version=2"),
        Value::Null,
        &cashier,
    )
    .await;
    assert_eq!(error["error"]["code"], "pos_held_cart_closed");
    let audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_events WHERE entity_id=$1 AND action='pos_held_cart.consume'",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audits, 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; orchestrator runs disposable held-cart integrations"]
async fn live_tests_pos_held_carts_concurrent_consume_and_sql_guards() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let actor = fixture(&pool).await;
    let cart = create(&pool, &actor, "race").await;
    // Different actors and keys must still serialize on the held-cart row.
    let other = crate::domain::users::create_user(
        &pool,
        &actor,
        crate::domain::users::CreateUserRequest {
            username: "accountant".into(),
            password: "held-password-1".into(),
            role: "accountant".into(),
            job: None,
        },
    )
    .await
    .unwrap();
    let (first, second) = tokio::time::timeout(std::time::Duration::from_secs(20), async {
        tokio::join!(
            post(&pool, &actor, "race-a", &cart),
            post(&pool, &other.id, "race-b", &cart)
        )
    })
    .await
    .unwrap();
    assert_eq!(usize::from(first.is_ok()) + usize::from(second.is_ok()), 1);
    let document_id = first
        .as_ref()
        .ok()
        .or(second.as_ref().ok())
        .unwrap()
        .id
        .clone();
    assert_eq!(
        first.err().or(second.err()).unwrap().code,
        "pos_held_cart_closed"
    );
    let documents: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(documents, 1);
    let open = create(&pool, &actor, "guard").await;
    assert!(
        sqlx::raw_sql("TRUNCATE pos_held_carts")
            .execute(&pool)
            .await
            .is_err()
    );
    for (query, id) in [
        ("DELETE FROM pos_held_carts WHERE id=$1", &open),
        (
            "UPDATE pos_held_carts SET content='{}'::jsonb WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+2 WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,id='other' WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,created_by_user_id='other' WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,idempotency_key='other' WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,payload_hash=repeat('a',64) WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,created_at=created_at-interval '1 day' WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,status='consumed' WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,line_count=0 WHERE id=$1",
            &open,
        ),
        (
            "UPDATE pos_held_carts SET version=version+1,content='{}'::jsonb WHERE id=$1",
            &cart,
        ),
    ] {
        assert!(
            sqlx::query(query).bind(id).execute(&pool).await.is_err(),
            "{query}"
        );
    }
    assert!(sqlx::query("UPDATE pos_held_carts SET version=version+1,status='consumed',consumed_document_id=$2,consumed_by_user_id=$3,consumed_at=clock_timestamp() WHERE id=$1")
        .bind(&open).bind(&document_id).bind(&actor).execute(&pool).await.is_err(),"one document cannot consume two carts");
    sqlx::query("UPDATE pos_held_carts SET version=version+1 WHERE id=$1")
        .bind(&open)
        .execute(&pool)
        .await
        .unwrap();
    let discard = create(&pool, &actor, "discard-race").await;
    let held_actor = HeldCartActor {
        user_id: &actor,
        sees_all: true,
    };
    let (sale, discarded) = tokio::time::timeout(std::time::Duration::from_secs(20), async {
        tokio::join!(
            post(&pool, &actor, "discard-sale", &discard),
            discard_pos_held_cart(&pool, held_actor, &discard, 1)
        )
    })
    .await
    .unwrap();
    assert_eq!(
        usize::from(sale.is_ok()) + usize::from(discarded.is_ok()),
        1
    );
}

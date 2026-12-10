use axum::http::{Method, StatusCode};
use chrono::NaiveDate;
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::domain::money_registers::{
    ExpenseRegisterFilter, PAYMENT_KINDS, PaymentRegisterFilter, RegisterSort,
    list_expense_register_page, list_payment_register_page,
};
use crate::domain::trade_in_register::{TradeInRegisterFilter, list_trade_in_register_page};
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

fn numbers(page: &Value) -> Vec<String> {
    page["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| row["doc_number"].as_str().expect("number").to_string())
        .collect()
}

fn amounts(page: &Value) -> Vec<&str> {
    page["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| {
            row.get("amount")
                .or_else(|| row.get("value"))
                .and_then(Value::as_str)
                .expect("amount")
        })
        .collect()
}

fn trade_in(key: &str, variant_id: &str, imei: &str, offset: &str, paid: &str) -> Value {
    json!({
        "idempotency_key": key,
        "period_id": "mr-period",
        "party_id": "mr-tina",
        "offset_amount": offset,
        "purchase": {
            "idempotency_key": format!("{key}-p"),
            "period_id": "mr-period",
            "party_id": "mr-tina",
            "source": "individual",
            "devices": [{
                "variant_id": variant_id,
                "condition": "used",
                "unit_cost": offset,
                "identifiers": [{"identifier_type": "imei", "value": imei}]
            }],
            "settlements": [{"method": "on_account", "amount": offset}]
        },
        "sale": {
            "idempotency_key": format!("{key}-s"),
            "period_id": "mr-period",
            "party_id": "mr-tina",
            "lines": [{"kind": "service", "service_id": "mr-service", "quantity": "1", "unit_price": "100.00"}],
            "settlements": [
                {"method": "bank_transfer", "amount": paid},
                {"method": "on_account", "amount": offset}
            ]
        }
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn payment_expense_and_trade_in_registers_filter_sort_and_page_on_the_server() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap test owner");
    let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .expect("owner id");
    create_user(
        &pool,
        &actor,
        CreateUserRequest {
            username: "mr_cashier".into(),
            password: "mr-cashier-test-password".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .expect("cashier");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('mr-period','MR','1900-01-01','2200-12-31','open');
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('mr-service','Screen fitting',TRUE,100.00);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('mr-amal','Amal Trading',TRUE,FALSE,TRUE);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('mr-zain','Zain Supplies',FALSE,TRUE,TRUE);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active) VALUES('mr-tina','Tina Swap',TRUE,TRUE,TRUE);
         INSERT INTO expense_categories(id,name,account_id)
           SELECT 'mr-rent','Shop rent',id FROM accounts WHERE account_purpose='opex';",
    )
    .execute(&pool)
    .await
    .expect("money register fixture");
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&pool)
            .await
            .unwrap();

    let login = |username: &'static str, password: &'static str| {
        let router = router.clone();
        async move {
            cookies_from(
                &send(
                    router,
                    json_request(
                        Method::POST,
                        "/api/auth/login",
                        json!({"username": username, "password": password}),
                        None,
                        true,
                    ),
                )
                .await,
            )
        }
    };
    let owner = login("owner", "correct-horse-battery").await;
    let cashier = login("mr_cashier", "mr-cashier-test-password").await;
    let owner_cookies = &owner;
    let post = |path: String, body: Value| {
        let router = router.clone();
        async move {
            let response = send(
                router,
                json_request(Method::POST, &path, body, Some(owner_cookies), true),
            )
            .await;
            let status = response.status();
            let body = json_body(response).await;
            assert_eq!(status, StatusCode::CREATED, "{path}: {body}");
            body
        }
    };
    let page = |path: String, cookies| {
        let router = router.clone();
        async move {
            let response = get_authed(router, &path, cookies).await;
            let status = response.status();
            (status, json_body(response).await)
        }
    };

    // Catalog for the bought-in phones.
    let product = post(
        "/api/products".into(),
        json!({"name": "Phone Z", "brand": "Acme"}),
    )
    .await;
    let product_id = product["id"].as_str().unwrap().to_string();
    let variant = post(
        format!("/api/products/{product_id}/variants"),
        json!({
            "sku": "PZ-USED",
            "name": "Used 128GB",
            "tracking_mode": "serialized",
            "condition_default": "used",
            "required_identifier_kind": "imei"
        }),
    )
    .await;
    let variant_id = variant["id"].as_str().unwrap().to_string();

    // Payments: an on-account sale settled by a receipt, a card deposit and
    // a supplier advance.
    let sale = post(
        "/api/sales".into(),
        json!({
            "idempotency_key": "mr-sale", "period_id": "mr-period", "party_id": "mr-amal",
            "lines": [{"kind": "service", "service_id": "mr-service", "quantity": "1", "unit_price": "100.00"}],
            "settlements": [{"method": "on_account", "amount": "100.00"}],
        }),
    )
    .await;
    let sale_id = sale["id"].as_str().unwrap().to_string();
    let receipt = post(
        "/api/receipts".into(),
        json!({
            "idempotency_key": "mr-receipt", "period_id": "mr-period", "party_id": "mr-amal",
            "memo": "Invoice settled",
            "settlements": [{"method": "bank_transfer", "amount": "100.00"}],
            "allocations": [{"document_id": sale_id, "amount": "100.00"}],
        }),
    )
    .await;
    let receipt_id = receipt["id"].as_str().unwrap().to_string();
    let deposit = post(
        "/api/deposits".into(),
        json!({
            "idempotency_key": "mr-deposit", "period_id": "mr-period", "party_id": "mr-amal",
            "settlements": [{"method": "card_terminal", "amount": "40.00", "terminal_reference": "TERM-77"}],
        }),
    )
    .await;
    let deposit_id = deposit["id"].as_str().unwrap().to_string();
    let advance = post(
        "/api/advances".into(),
        json!({
            "idempotency_key": "mr-advance", "period_id": "mr-period", "party_id": "mr-zain",
            "settlements": [{"method": "bank_transfer", "amount": "60.00"}],
        }),
    )
    .await;
    let advance_id = advance["id"].as_str().unwrap().to_string();

    // Expenses: one with a category, one without, one cancelled.
    let rent = post(
        "/api/expenses".into(),
        json!({
            "idempotency_key": "mr-rent", "period_id": "mr-period", "amount": "300.00",
            "category_id": "mr-rent", "memo": "October",
            "settlements": [{"method": "bank_transfer", "amount": "300.00"}],
        }),
    )
    .await;
    let rent_id = rent["id"].as_str().unwrap().to_string();
    let cleaning = post(
        "/api/expenses".into(),
        json!({
            "idempotency_key": "mr-cleaning", "period_id": "mr-period", "amount": "25.00",
            "memo": "Cleaning",
            "settlements": [{"method": "card_terminal", "amount": "25.00", "terminal_reference": "TERM-88"}],
        }),
    )
    .await;
    let cleaning_id = cleaning["id"].as_str().unwrap().to_string();
    let wrong = post(
        "/api/expenses".into(),
        json!({
            "idempotency_key": "mr-wrong", "period_id": "mr-period", "amount": "10.00",
            "memo": "Wrong entry",
            "settlements": [{"method": "bank_transfer", "amount": "10.00"}],
        }),
    )
    .await;
    let wrong_id = wrong["id"].as_str().unwrap().to_string();
    post(
        format!("/api/documents/{wrong_id}/reverse"),
        json!({"idempotency_key": "mr-wrong-reverse", "period_id": "mr-period"}),
    )
    .await;

    // Two trade-ins for Tina.
    let first_trade = post(
        "/api/trade-ins".into(),
        trade_in("mr-ti-1", &variant_id, "490154203237518", "80.00", "20.00"),
    )
    .await;
    let second_trade = post(
        "/api/trade-ins".into(),
        trade_in("mr-ti-2", &variant_id, "356938035643809", "50.00", "50.00"),
    )
    .await;

    // ----- Payments -----
    let (status, body) = page("/api/payments".into(), &owner).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["total"], 3, "{body}");
    assert_eq!(body["has_more"], false);
    // Newest first.
    let rows = body["rows"].as_array().unwrap();
    assert_eq!(rows[0]["id"], advance_id.as_str());
    assert_eq!(rows[0]["doc_type"], "supplier_advance");
    assert_eq!(rows[0]["direction"], "out");
    assert_eq!(rows[0]["party_name"], "Zain Supplies");
    assert_eq!(rows[0]["amount"], "60.00");
    assert_eq!(rows[1]["id"], deposit_id.as_str());
    assert_eq!(rows[1]["direction"], "in");
    assert_eq!(rows[1]["methods"], json!(["card_terminal"]));
    assert_eq!(rows[1]["settlements"][0]["terminal_reference"], "TERM-77");
    assert_eq!(rows[2]["id"], receipt_id.as_str());
    assert_eq!(rows[2]["memo"], "Invoice settled");
    assert_eq!(rows[2]["staff_name"], "owner");
    assert_eq!(rows[2]["status"], "posted");
    assert_eq!(rows[2]["transaction_date"], today.to_string());
    assert_eq!(rows[2]["applied_to"][0]["document_id"], sale_id.as_str());
    assert_eq!(rows[2]["applied_to"][0]["doc_type"], "sale");
    assert_eq!(rows[2]["applied_to"][0]["amount"], "100.00");

    // Paging.
    let (_, body) = page("/api/payments?limit=2".into(), &owner).await;
    assert_eq!(body["rows"].as_array().unwrap().len(), 2);
    assert_eq!(body["has_more"], true);
    assert_eq!(body["total"], 3);
    let (_, body) = page("/api/payments?limit=2&offset=2".into(), &owner).await;
    assert_eq!(body["rows"][0]["id"], receipt_id.as_str());
    assert_eq!(body["has_more"], false);

    // Search, filters and sort.
    let (_, body) = page("/api/payments?search=term-77".into(), &owner).await;
    assert_eq!(body["rows"][0]["id"], deposit_id.as_str());
    assert_eq!(body["total"], 1);
    let (_, body) = page("/api/payments?search=AMAL%20settled".into(), &owner).await;
    assert_eq!(body["rows"][0]["id"], receipt_id.as_str());
    assert_eq!(body["total"], 1);
    let (_, body) = page("/api/payments?search=amal%20zain".into(), &owner).await;
    assert_eq!(body["total"], 0);
    let (_, body) = page("/api/payments?direction=out".into(), &owner).await;
    assert_eq!(amounts(&body), ["60.00"]);
    let (_, body) = page("/api/payments?kind=customer_deposit".into(), &owner).await;
    assert_eq!(amounts(&body), ["40.00"]);
    let (_, body) = page("/api/payments?method=bank_transfer".into(), &owner).await;
    assert_eq!(amounts(&body), ["60.00", "100.00"]);
    let (_, body) = page("/api/payments?party_id=mr-amal".into(), &owner).await;
    assert_eq!(body["total"], 2);
    let (_, body) = page("/api/payments?sort=amount_asc".into(), &owner).await;
    assert_eq!(amounts(&body), ["40.00", "60.00", "100.00"]);
    let (_, body) = page("/api/payments?sort=party_asc".into(), &owner).await;
    assert_eq!(body["rows"][2]["party_name"], "Zain Supplies");
    let (_, body) = page("/api/payments?status=cancelled".into(), &owner).await;
    assert_eq!(body["total"], 0);
    let tomorrow = today + chrono::Duration::days(1);
    let (_, body) = page(format!("/api/payments?date_from={tomorrow}"), &owner).await;
    assert_eq!(body["total"], 0);
    assert_eq!(body["has_more"], false);
    let (_, body) = page(
        format!("/api/payments?date_from={today}&date_to={today}"),
        &owner,
    )
    .await;
    assert_eq!(body["total"], 3);
    for bad in [
        "limit=0",
        "limit=101",
        "offset=-1",
        "sort=size_desc",
        "kind=sale",
        "direction=sideways",
        "method=cheque",
        "status=void",
        "date_from=2026-02-01&date_to=2026-01-01",
    ] {
        let (status, _) = page(format!("/api/payments?{bad}"), &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }

    // Detail.
    let (status, body) = page(format!("/api/payments/{receipt_id}"), &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["id"], receipt_id.as_str());
    assert_eq!(body["applied_to"][0]["document_id"], sale_id.as_str());
    let (status, _) = page("/api/payments/missing".into(), &owner).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = page(format!("/api/payments/{rent_id}"), &owner).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Cashiers see customer money only.
    let (status, body) = page("/api/payments".into(), &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["total"], 2);
    assert!(
        body["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["direction"] == "in")
    );
    let (status, _) = page("/api/payments?kind=supplier_advance".into(), &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = page(format!("/api/payments/{advance_id}"), &cashier).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = page(format!("/api/payments/{receipt_id}"), &cashier).await;
    assert_eq!(status, StatusCode::OK);

    // ----- Expenses -----
    let (status, body) = page("/api/expenses".into(), &owner).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["total"], 3);
    let rows = body["rows"].as_array().unwrap();
    assert_eq!(rows[0]["id"], wrong_id.as_str());
    assert_eq!(rows[0]["status"], "cancelled");
    assert_eq!(rows[1]["id"], cleaning_id.as_str());
    assert_eq!(rows[1]["category_id"], Value::Null);
    assert_eq!(rows[1]["account_code"], "6000");
    assert_eq!(rows[1]["settlements"][0]["terminal_reference"], "TERM-88");
    assert_eq!(rows[2]["id"], rent_id.as_str());
    assert_eq!(rows[2]["category_id"], "mr-rent");
    assert_eq!(rows[2]["category_name"], "Shop rent");
    assert_eq!(rows[2]["account_name"], "Operating expenses");
    assert_eq!(rows[2]["amount"], "300.00");
    assert_eq!(rows[2]["methods"], json!(["bank_transfer"]));
    assert_eq!(rows[2]["status"], "posted");

    let (_, body) = page("/api/expenses?limit=1&offset=1".into(), &owner).await;
    assert_eq!(body["rows"][0]["id"], cleaning_id.as_str());
    assert_eq!(body["has_more"], true);
    assert_eq!(body["total"], 3);
    let (_, body) = page("/api/expenses?limit=2&offset=2".into(), &owner).await;
    assert_eq!(body["rows"].as_array().unwrap().len(), 1);
    assert_eq!(body["has_more"], false);
    let (_, body) = page("/api/expenses?search=RENT%20october".into(), &owner).await;
    assert_eq!(body["rows"][0]["id"], rent_id.as_str());
    assert_eq!(body["total"], 1);
    let (_, body) = page("/api/expenses?search=term-88".into(), &owner).await;
    assert_eq!(body["rows"][0]["id"], cleaning_id.as_str());
    let (_, body) = page("/api/expenses?status=posted".into(), &owner).await;
    assert_eq!(body["total"], 2);
    let (_, body) = page("/api/expenses?status=cancelled".into(), &owner).await;
    assert_eq!(amounts(&body), ["10.00"]);
    let (_, body) = page("/api/expenses?category_id=mr-rent".into(), &owner).await;
    assert_eq!(amounts(&body), ["300.00"]);
    let (_, body) = page("/api/expenses?method=card_terminal".into(), &owner).await;
    assert_eq!(amounts(&body), ["25.00"]);
    let (_, body) = page("/api/expenses?sort=amount_desc".into(), &owner).await;
    assert_eq!(amounts(&body), ["300.00", "25.00", "10.00"]);
    let (_, body) = page("/api/expenses?sort=category_asc".into(), &owner).await;
    assert_eq!(body["rows"][0]["category_name"], "Shop rent");
    let (_, body) = page(
        format!("/api/expenses?date_to={}", today.pred_opt().unwrap()),
        &owner,
    )
    .await;
    assert_eq!(body["total"], 0);
    for bad in [
        "sort=party_asc",
        "limit=500",
        "status=void",
        "method=on_account",
    ] {
        let (status, _) = page(format!("/api/expenses?{bad}"), &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let (status, body) = page(format!("/api/expenses/{rent_id}"), &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["category_name"], "Shop rent");
    let (status, _) = page(format!("/api/expenses/{receipt_id}"), &owner).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = page("/api/expenses".into(), &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = page(format!("/api/expenses/{rent_id}"), &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // ----- Trade-ins -----
    let first_sale = first_trade["sale"]["id"].as_str().unwrap().to_string();
    let first_purchase = first_trade["purchase"]["id"].as_str().unwrap().to_string();
    let (status, body) = page("/api/trade-ins".into(), &owner).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["total"], 2);
    assert_eq!(amounts(&body), ["50.00", "80.00"]);
    let first = &body["rows"][1];
    let first_id = first["id"].as_str().unwrap().to_string();
    assert_eq!(first["party_id"], "mr-tina");
    assert_eq!(first["party_name"], "Tina Swap");
    assert_eq!(first["status"], "posted");
    assert_eq!(first["sale"]["id"], first_sale.as_str());
    assert_eq!(first["sale"]["doc_type"], "sale");
    assert_eq!(first["sale"]["total"], "100.00");
    assert_eq!(first["sale"]["items"], json!(["Screen fitting"]));
    assert_eq!(first["purchase"]["id"], first_purchase.as_str());
    assert_eq!(first["purchase"]["total"], "80.00");
    assert_eq!(first["purchase"]["items"], json!(["Phone Z Used 128GB"]));

    let (_, body) = page("/api/trade-ins?limit=1".into(), &owner).await;
    assert_eq!(amounts(&body), ["50.00"]);
    assert_eq!(body["has_more"], true);
    assert_eq!(body["total"], 2);
    let (_, body) = page("/api/trade-ins?limit=1&offset=1".into(), &owner).await;
    assert_eq!(amounts(&body), ["80.00"]);
    assert_eq!(body["has_more"], false);
    let (_, body) = page("/api/trade-ins?search=490154203237518".into(), &owner).await;
    assert_eq!(amounts(&body), ["80.00"]);
    let sale_number = first["sale"]["doc_number"].as_str().unwrap().to_lowercase();
    let (_, body) = page(
        format!("/api/trade-ins?search={sale_number}%20tina"),
        &owner,
    )
    .await;
    assert_eq!(body["rows"][0]["id"], first_id.as_str());
    assert_eq!(body["total"], 1);
    let (_, body) = page("/api/trade-ins?search=amal".into(), &owner).await;
    assert_eq!(body["total"], 0);
    let (_, body) = page("/api/trade-ins?sort=value_asc".into(), &owner).await;
    assert_eq!(amounts(&body), ["50.00", "80.00"]);
    let (_, body) = page("/api/trade-ins?party_id=mr-amal".into(), &owner).await;
    assert_eq!(body["total"], 0);
    let (_, body) = page("/api/trade-ins?status=cancelled".into(), &owner).await;
    assert_eq!(body["total"], 0);
    for bad in ["sort=amount_asc", "offset=100001", "status=void"] {
        let (status, _) = page(format!("/api/trade-ins?{bad}"), &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
    }
    for id in [&first_id, &first_sale, &first_purchase] {
        let (status, body) = page(format!("/api/trade-ins/{id}"), &owner).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["id"], first_id.as_str());
    }
    let (status, _) = page(
        format!(
            "/api/trade-ins/{}",
            second_trade["sale"]["id"].as_str().unwrap()
        ),
        &owner,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = page(format!("/api/trade-ins/{receipt_id}"), &owner).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = page("/api/trade-ins".into(), &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = page(format!("/api/trade-ins/{first_id}"), &cashier).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Numbers stay stable across pages.
    let (_, all) = page("/api/payments?limit=100".into(), &owner).await;
    let (_, one) = page("/api/payments?limit=1&offset=1".into(), &owner).await;
    assert_eq!(numbers(&one)[0], numbers(&all)[1]);

    // ----- Business isolation -----
    // A separately provisioned business sees none of these records, even by id.
    let control = crate::tenancy::connect_control_pool(&postgres.url).unwrap();
    let base: sqlx::postgres::PgConnectOptions = postgres.url.parse().unwrap();
    let registry = crate::tenancy::TenantRegistry::new();
    let business_id = uuid::Uuid::new_v4().to_string();
    crate::tenancy::provision_business_with_id(
        &control,
        &base,
        &business_id,
        "Other money shop",
        &registry,
    )
    .await
    .unwrap();
    let lease = registry
        .acquire(&control, &base, &business_id)
        .await
        .unwrap();
    let other_pool = lease.pool();
    for id in [None, Some(receipt_id.as_str()), Some(advance_id.as_str())] {
        let payments = list_payment_register_page(
            other_pool,
            &PaymentRegisterFilter {
                kinds: PAYMENT_KINDS.to_vec(),
                methods: Vec::new(),
                party_id: None,
                status: None,
                date_from: None,
                date_to: None,
                search: None,
                id,
                sort: RegisterSort::newest(),
                offset: 0,
                limit: 50,
            },
        )
        .await
        .expect("other business payments");
        assert!(payments.rows.is_empty());
        assert_eq!(payments.total, 0);
    }
    for id in [None, Some(rent_id.as_str())] {
        let expenses = list_expense_register_page(
            other_pool,
            &ExpenseRegisterFilter {
                category_id: None,
                methods: Vec::new(),
                status: None,
                date_from: None,
                date_to: None,
                search: None,
                id,
                sort: RegisterSort::newest(),
                offset: 0,
                limit: 50,
            },
        )
        .await
        .expect("other business expenses");
        assert!(expenses.rows.is_empty());
        assert_eq!(expenses.total, 0);
    }
    for id in [None, Some(first_id.as_str()), Some(first_sale.as_str())] {
        let trade_ins = list_trade_in_register_page(
            other_pool,
            &TradeInRegisterFilter {
                party_id: None,
                status: None,
                date_from: None,
                date_to: None,
                search: None,
                id,
                sort: RegisterSort::newest(),
                offset: 0,
                limit: 50,
            },
        )
        .await
        .expect("other business trade-ins");
        assert!(trade_ins.rows.is_empty());
        assert_eq!(trade_ins.total, 0);
    }
    // The public business still sees its own records through the same code.
    let own = list_trade_in_register_page(
        &pool,
        &TradeInRegisterFilter {
            party_id: None,
            status: None,
            date_from: None,
            date_to: None,
            search: None,
            id: Some(&first_id),
            sort: RegisterSort::newest(),
            offset: 0,
            limit: 50,
        },
    )
    .await
    .expect("own trade-ins");
    assert_eq!(own.total, 1);
}

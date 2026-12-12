use axum::http::{Method, StatusCode};

use crate::bootstrap_owner;
use crate::domain::readiness::local_readiness;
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

async fn post(
    router: axum::Router,
    path: &str,
    body: serde_json::Value,
    cookies: &SessionCookies,
) -> serde_json::Value {
    let response = send(
        router,
        json_request(Method::POST, path, body, Some(cookies), true),
    )
    .await;
    assert_eq!(response.status(), StatusCode::CREATED, "{path}");
    json_body(response).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn electronics_and_general_retail_reach_reconciled_local_pilot_readiness() {
    let _guard = LIVE_DB.lock().await;
    for profile in ["electronics", "general_retail"] {
        run_profile(profile).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn readiness_distinguishes_observed_facts_from_owner_review() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "readiness_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "readiness_owner", "correct-horse-battery").await;

    let fresh = local_readiness(&pool).await.unwrap();
    assert_eq!(fresh.overall_status, "setup_required");
    assert_eq!(step_status(&fresh, "profile"), "observed");
    assert_eq!(step_status(&fresh, "period"), "missing");
    assert_eq!(step_status(&fresh, "opening_stock"), "missing");
    assert_eq!(step_status(&fresh, "audit"), "review_required");
    assert_eq!(step_status(&fresh, "return"), "optional_not_recorded");

    let old_period = post(
        router.clone(),
        "/api/periods",
        serde_json::json!({
            "name":"Historical open period", "starts_on":"2025-01-01", "ends_on":"2025-12-31"
        }),
        &owner,
    )
    .await;
    let actor_id: String =
        sqlx::query_scalar("SELECT id FROM users WHERE username='readiness_owner'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let mut fixture = pool.begin().await.unwrap();
    crate::domain::transaction_date::admit(
        &mut fixture,
        &actor_id,
        &crate::domain::transaction_date::DateInput {
            transaction_date: Some(chrono::NaiveDate::from_ymd_opt(2025, 1, 1).unwrap()),
            backdate_reason: Some("Unrelated historical readiness fixture".into()),
        },
        true,
    )
    .await
    .unwrap();
    // Reversal posting never sets `reversed_by_document_id`; it adds a posted
    // `reversal` document whose `originating_document_id` names the original.
    sqlx::query(
        "INSERT INTO documents (
           id, doc_type, status, doc_number, period_id,
           posted_at, posted_by_user_id, created_by_user_id
         ) VALUES
           ('readiness-purchase','supplier_purchase','posted','PB-READINESS',$1,now(),$2,$2),
           ('readiness-sale','sale','posted','SI-READINESS',$1,now(),$2,$2),
           ('readiness-receipt','customer_receipt','posted','RC-READINESS',$1,now(),$2,$2),
           ('readiness-return','sale_return','posted','SR-READINESS',$1,now(),$2,$2)",
    )
    .bind(old_period["id"].as_str().unwrap())
    .bind(&actor_id)
    .execute(&mut *fixture)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO documents (
           id, doc_type, status, doc_number, period_id, originating_document_id,
           posted_at, posted_by_user_id, created_by_user_id
         ) VALUES
           ('readiness-reversal-1','reversal','posted','RV-READINESS-1',$1,'readiness-purchase',now(),$2,$2),
           ('readiness-reversal-2','reversal','posted','RV-READINESS-2',$1,'readiness-sale',now(),$2,$2),
           ('readiness-reversal-3','reversal','posted','RV-READINESS-3',$1,'readiness-receipt',now(),$2,$2),
           ('readiness-reversal-4','reversal','posted','RV-READINESS-4',$1,'readiness-return',now(),$2,$2)",
    )
    .bind(old_period["id"].as_str().unwrap())
    .bind(&actor_id)
    .execute(&mut *fixture)
    .await
    .unwrap();

    fixture.commit().await.unwrap();

    let with_unrelated_history = local_readiness(&pool).await.unwrap();
    assert_eq!(step_status(&with_unrelated_history, "period"), "missing");
    assert_eq!(step_status(&with_unrelated_history, "purchase"), "missing");
    assert_eq!(step_status(&with_unrelated_history, "sale"), "missing");
    assert_eq!(step_status(&with_unrelated_history, "receipt"), "missing");
    assert_eq!(
        step_status(&with_unrelated_history, "return"),
        "optional_not_recorded"
    );
    assert_eq!(
        step_status(&with_unrelated_history, "audit"),
        "review_required"
    );
    assert!(
        with_unrelated_history
            .steps
            .iter()
            .find(|step| step.id == "audit")
            .unwrap()
            .description
            .contains("to look through")
    );

    let today: chrono::NaiveDate = sqlx::query_scalar("SELECT CURRENT_DATE")
        .fetch_one(&pool)
        .await
        .unwrap();
    let period = post(
        router.clone(),
        "/api/periods",
        serde_json::json!({
            "name":"Stock fact purchase period",
            "starts_on":(today - chrono::Duration::days(1)).to_string(),
            "ends_on":(today + chrono::Duration::days(1)).to_string()
        }),
        &owner,
    )
    .await;
    let product = post(
        router.clone(),
        "/api/products",
        serde_json::json!({"name":"Stock fact purchase item","brand":"Acme"}),
        &owner,
    )
    .await;
    let variant = post(
        router.clone(),
        &format!("/api/products/{}/variants", product["id"].as_str().unwrap()),
        serde_json::json!({
            "sku":"STOCK-FACT-PURCHASE", "name":"Stock fact quantity variant",
            "tracking_mode":"quantity", "condition_default":"new"
        }),
        &owner,
    )
    .await;
    let supplier = post(
        router.clone(),
        "/api/parties",
        serde_json::json!({
            "display_name":"Stock fact supplier", "is_supplier":true, "is_customer":false
        }),
        &owner,
    )
    .await;
    post(
        router,
        "/api/purchases",
        serde_json::json!({
            "idempotency_key":"readiness-stock-fact-purchase", "period_id":period["id"],
            "party_id":supplier["id"], "source":"supplier", "devices":[],
            "accessories":[{"variant_id":variant["id"], "quantity":"1", "unit_cost":"10.00"}],
            "settlements":[{"method":"on_account", "amount":"10.00"}]
        }),
        &owner,
    )
    .await;
    let opening_documents: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM documents WHERE doc_type='opening_balance'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(opening_documents, 0);
    let counts_before_readiness = posting_counts(&pool).await;
    let with_real_purchase = local_readiness(&pool).await.unwrap();
    assert_eq!(posting_counts(&pool).await, counts_before_readiness);
    let stock_step = with_real_purchase
        .steps
        .iter()
        .find(|step| step.id == "opening_stock")
        .unwrap();
    assert_eq!(stock_step.status, "observed");
    assert_eq!(stock_step.label, "Add your starting stock");
    assert_eq!(stock_step.action_label, "Review accounting");
    assert_eq!(stock_step.action_href, "/accounting");
    assert!(stock_step.description.contains("real purchase"));
    assert!(
        stock_step
            .description
            .contains("does not check that your starting numbers are right")
    );
    assert_eq!(step_status(&with_real_purchase, "purchase"), "observed");
    assert_eq!(step_status(&with_real_purchase, "audit"), "review_required");
    assert_eq!(with_real_purchase.overall_status, "setup_required");
}

fn step_status<'a>(readiness: &'a crate::domain::readiness::LocalReadiness, id: &str) -> &'a str {
    readiness
        .steps
        .iter()
        .find(|step| step.id == id)
        .map(|step| step.status)
        .unwrap()
}

async fn posting_counts(pool: &sqlx::PgPool) -> (i64, i64, i64, i64, i64, i64) {
    sqlx::query_as(
        "SELECT
           (SELECT COUNT(*) FROM documents),
           (SELECT COUNT(*) FROM journals),
           (SELECT COUNT(*) FROM subledger_entries),
           (SELECT COUNT(*) FROM allocations),
           (SELECT COUNT(*) FROM idempotency_keys),
           (SELECT COUNT(*) FROM audit_events)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn run_profile(profile: &str) {
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "pilot_owner", "correct-horse-battery")
        .await
        .unwrap();
    let owner = login(router.clone(), "pilot_owner", "correct-horse-battery").await;
    let cashier_record = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username":format!("{profile}_cashier"),
            "password":"cashier-password-2026",
            "role":"cashier"
        }),
        &owner,
    )
    .await;
    let cashier = login(
        router.clone(),
        cashier_record["username"].as_str().unwrap(),
        "cashier-password-2026",
    )
    .await;
    if profile == "general_retail" {
        let response = send(
            router.clone(),
            json_request(
                Method::PATCH,
                "/api/settings",
                serde_json::json!({
                    "business_profile":"general_retail",
                    "capabilities":{
                        "device_identity":false,"trade_ins":false,"warranties":false,
                        "immediate_services":true,"delivery":false
                    }
                }),
                Some(&owner),
                true,
            ),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
    }
    let product = post(
        router.clone(),
        "/api/products",
        serde_json::json!({"name":format!("{profile} pilot item"),"brand":"Acme"}),
        &owner,
    )
    .await;
    let tracking = if profile == "electronics" {
        "serialized"
    } else {
        "quantity"
    };
    let variant = post(
        router.clone(),
        &format!("/api/products/{}/variants", product["id"].as_str().unwrap()),
        serde_json::json!({
            "sku":format!("{}-PILOT",profile.to_uppercase()),
            "name":"Pilot variant","tracking_mode":tracking,"condition_default":"new"
        }),
        &owner,
    )
    .await;
    let period = post(
        router.clone(),
        "/api/periods",
        serde_json::json!({
            "name":format!("{profile} pilot 2026"),
            "starts_on":"2026-01-01","ends_on":"2026-12-31"
        }),
        &owner,
    )
    .await;
    let supplier = post(
        router.clone(),
        "/api/parties",
        serde_json::json!({"display_name":"Pilot supplier","is_supplier":true,"is_customer":false}),
        &owner,
    )
    .await;
    let customer = post(
        router.clone(),
        "/api/parties",
        serde_json::json!({"display_name":"Pilot customer","is_supplier":false,"is_customer":true}),
        &owner,
    )
    .await;
    let equity_id: String =
        sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose='capital'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let variant_id = variant["id"].as_str().unwrap();
    let opening_body = if profile == "electronics" {
        serde_json::json!({
            "idempotency_key":"pilot-opening","period_id":period["id"],
            "devices":[{"variant_id":variant_id,"condition":"new","unit_cost":"10.00",
              "identifiers":[{"identifier_type":"imei","value":"111111111111111"}]}],
            "accessories":[],
            "lines":[{"account_id":equity_id,"debit":"0.00","credit":"10.00","memo":"verified cutover"}]
        })
    } else {
        serde_json::json!({
            "idempotency_key":"pilot-opening","period_id":period["id"],"devices":[],
            "accessories":[{"variant_id":variant_id,"quantity":"1","unit_cost":"10.00"}],
            "lines":[{"account_id":equity_id,"debit":"0.00","credit":"10.00","memo":"verified cutover"}]
        })
    };
    let opening = post(
        router.clone(),
        "/api/opening-balances",
        opening_body,
        &owner,
    )
    .await;
    let opening_device = opening["lines"]
        .as_array()
        .and_then(|lines| lines.iter().find(|line| line["line_kind"] == "device"))
        .and_then(|line| line["device_id"].as_str())
        .map(str::to_owned);
    let purchase_body = if profile == "electronics" {
        serde_json::json!({
            "idempotency_key":"pilot-purchase","period_id":period["id"],"party_id":supplier["id"],
            "source":"supplier","devices":[{"variant_id":variant_id,"condition":"new","unit_cost":"10.00",
              "identifiers":[{"identifier_type":"imei","value":"222222222222222"}]}],
            "accessories":[],"settlements":[{"method":"on_account","amount":"10.00"}]
        })
    } else {
        serde_json::json!({
            "idempotency_key":"pilot-purchase","period_id":period["id"],"party_id":supplier["id"],
            "source":"supplier","devices":[],
            "accessories":[{"variant_id":variant_id,"quantity":"2","unit_cost":"10.00"}],
            "settlements":[{"method":"on_account","amount":"20.00"}]
        })
    };
    post(router.clone(), "/api/purchases", purchase_body, &owner).await;
    let sale_lines = if let Some(device_id) = opening_device.as_deref() {
        serde_json::json!([{"kind":"device","device_id":device_id,"unit_price":"20.00"}])
    } else {
        serde_json::json!([{"kind":"accessory","variant_id":variant_id,"quantity":"2","unit_price":"20.00"}])
    };
    let sale_total = if profile == "electronics" {
        "20.00"
    } else {
        "40.00"
    };
    let sale_on_account = if profile == "electronics" {
        "15.00"
    } else {
        "35.00"
    };
    let return_on_account = if profile == "electronics" {
        "10.00"
    } else {
        "30.00"
    };
    let session = post(
        router.clone(),
        "/api/cash-sessions",
        serde_json::json!({"opening_cash":"100.00"}),
        &cashier,
    )
    .await;
    let sale = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key":"pilot-sale","period_id":period["id"],"party_id":customer["id"],
            "lines":sale_lines,
            "settlements":[
                {"method":"cash","amount":"5.00","cash_session_id":session["id"]},
                {"method":"on_account","amount":sale_on_account}
            ]
        }),
        &cashier,
    )
    .await;
    let counts_before_rejection = posting_counts(&pool).await;
    let excessive_receipt = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/receipts",
            serde_json::json!({
                "idempotency_key":"pilot-receipt-too-large","period_id":period["id"],
                "party_id":customer["id"],
                "settlements":[{"method":"bank_transfer","amount":"999.00"}],
                "allocations":[{"document_id":sale["id"],"amount":"999.00"}]
            }),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(excessive_receipt.status(), StatusCode::CONFLICT);
    assert_eq!(posting_counts(&pool).await, counts_before_rejection);
    let receipt = post(
        router.clone(),
        "/api/receipts",
        serde_json::json!({
            "idempotency_key":"pilot-receipt","period_id":period["id"],"party_id":customer["id"],
            "settlements":[{"method":"bank_transfer","amount":"5.00"}],
            "allocations":[{"document_id":sale["id"],"amount":"5.00"}]
        }),
        &owner,
    )
    .await;
    let return_body = if let Some(device_id) = opening_device.as_deref() {
        serde_json::json!({
            "idempotency_key":"pilot-return","period_id":period["id"],"original_sale_id":sale["id"],
            "devices":[{"device_id":device_id}],
            "settlements":[
                {"method":"cash","amount":"10.00","cash_session_id":session["id"]},
                {"method":"on_account","amount":return_on_account}
            ]
        })
    } else {
        serde_json::json!({
            "idempotency_key":"pilot-return","period_id":period["id"],"original_sale_id":sale["id"],
            "accessories":[{"variant_id":variant_id,"quantity":"2"}],
            "settlements":[
                {"method":"cash","amount":"10.00","cash_session_id":session["id"]},
                {"method":"on_account","amount":return_on_account}
            ]
        })
    };
    let sale_return = post(router.clone(), "/api/sales/returns", return_body, &owner).await;
    let close = send(
        router.clone(),
        json_request(
            Method::POST,
            &format!(
                "/api/cash-sessions/{}/close",
                session["id"].as_str().unwrap()
            ),
            serde_json::json!({
                "idempotency_key":"pilot-close","period_id":period["id"],"counted_cash":"95.00"
            }),
            Some(&cashier),
            true,
        ),
    )
    .await;
    assert_eq!(close.status(), StatusCode::OK);
    let close = json_body(close).await;
    assert_eq!(close["expected_cash"], "95.00");
    assert_eq!(close["variance_amount"], "0.00");

    assert_eq!(
        get_authed(router.clone(), "/api/readiness", &cashier)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    let readiness = json_body(get_authed(router.clone(), "/api/readiness", &owner).await).await;
    assert_eq!(readiness["business_profile"], profile);
    assert_eq!(readiness["overall_status"], "recorded_facts_require_review");
    assert_eq!(
        readiness["observed_required_steps"],
        readiness["required_steps"]
    );
    assert!(readiness["manual_review_steps"].as_u64().unwrap() > 0);
    assert_eq!(
        readiness["steps"]
            .as_array()
            .unwrap()
            .iter()
            .find(|step| step["id"] == "audit")
            .unwrap()["status"],
        "review_required"
    );
    assert!(
        readiness["deferred_scope"]
            .as_array()
            .unwrap()
            .iter()
            .any(|value| value.as_str().unwrap().contains("reservations"))
    );

    let trial_debits: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount),0) FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let trial_credits: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.credit_amount),0) FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(trial_debits, trial_credits);

    let customer_open: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(open_amount),0) FROM subledger_entries
         WHERE party_id=$1 AND entry_kind='receivable'",
    )
    .bind(customer["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(customer_open, rust_decimal::Decimal::ZERO);
    let supplier_open: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(open_amount),0) FROM subledger_entries
         WHERE party_id=$1 AND entry_kind='payable'",
    )
    .bind(supplier["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        supplier_open,
        if profile == "electronics" {
            "10.00".parse().unwrap()
        } else {
            "20.00".parse().unwrap()
        }
    );

    let unbalanced_documents: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM (
           SELECT j.document_id
           FROM journals j JOIN journal_lines jl ON jl.journal_id=j.id
           GROUP BY j.document_id
           HAVING SUM(jl.debit_amount)<>SUM(jl.credit_amount)
         ) unbalanced",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(unbalanced_documents, 0);
    let receipt_revenue_lines: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM journal_lines jl
         JOIN journals j ON j.id=jl.journal_id
         JOIN accounts a ON a.id=jl.account_id
         WHERE j.document_id=$1 AND a.nature='revenue'",
    )
    .bind(receipt["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap_or(0);
    assert_eq!(receipt_revenue_lines, 0);
    let sale_revenue: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.credit_amount-jl.debit_amount),0)
         FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
         JOIN accounts a ON a.id=jl.account_id
         WHERE j.document_id=$1 AND a.nature='revenue'",
    )
    .bind(sale["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    let return_contra: rust_decimal::Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount-jl.credit_amount),0)
         FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
         JOIN accounts a ON a.id=jl.account_id
         WHERE j.document_id=$1 AND a.account_purpose='contra_revenue_returns'",
    )
    .bind(sale_return["id"].as_str().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(sale_revenue, sale_total.parse().unwrap());
    assert_eq!(return_contra, sale_total.parse().unwrap());

    if profile == "electronics" {
        let available_devices: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM devices WHERE variant_id=$1 AND status='available'",
        )
        .bind(variant_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        let returned_devices: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM devices WHERE variant_id=$1 AND status='return_hold'",
        )
        .bind(variant_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        let warranty_count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM device_warranties WHERE sale_document_id=$1")
                .bind(sale["id"].as_str().unwrap())
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            (available_devices, returned_devices, warranty_count),
            (1, 1, 1)
        );
    } else {
        let on_hand: rust_decimal::Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(e.quantity),0) FROM stock_cost_events e
             JOIN documents d ON d.id=e.document_id
             WHERE e.variant_id=$1 AND d.status='posted'",
        )
        .bind(variant_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        let warranty_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM device_warranties")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(on_hand, "3.0000".parse().unwrap());
        assert_eq!(warranty_count, 0);
    }

    // Sell shows what the cashier can sell now: the returned device on hold
    // is not counted, the counted stock is.
    let response = get_authed(router.clone(), "/api/pos/sell-variants", &cashier).await;
    assert_eq!(response.status(), StatusCode::OK);
    let sell = json_body(response).await;
    let item = sell
        .as_array()
        .or_else(|| sell["variants"].as_array())
        .expect("sell items")
        .iter()
        .find(|item| item["id"] == variant_id)
        .expect("the pilot item sells")
        .clone();
    let expected = if profile == "electronics" {
        "1.0000"
    } else {
        "3.0000"
    };
    assert_eq!(item["on_hand"], expected);
    assert_eq!(item["has_options"], false);

    // Sell's update after that sale gives the same units, phones included,
    // and a document that is not a sale gives nothing.
    let response = get_authed(
        router.clone(),
        &format!(
            "/api/pos/sell-stock?document_id={}",
            sale["id"].as_str().unwrap()
        ),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        json_body(response).await,
        serde_json::json!([{"variant_id": variant_id, "on_hand": expected}])
    );
    let other_document: String = sqlx::query_scalar(
        "SELECT e.document_id FROM stock_cost_events e
         JOIN documents d ON d.id = e.document_id
         WHERE d.doc_type <> 'sale' LIMIT 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let response = get_authed(
        router.clone(),
        &format!("/api/pos/sell-stock?document_id={other_document}"),
        &cashier,
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(json_body(response).await, serde_json::json!([]));
}

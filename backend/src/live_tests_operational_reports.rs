use axum::http::{Method, StatusCode};
use http_body_util::BodyExt;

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
            serde_json::json!({"username": username, "password": password}),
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
async fn operational_reports_reconcile_filter_paginate_export_and_redact() {
    let _guard = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    wait_until_ready(&router).await;
    bootstrap_owner(&pool, "owner", "correct-horse-battery")
        .await
        .expect("bootstrap owner");
    let owner = login(router.clone(), "owner", "correct-horse-battery").await;
    let owner_id: String = sqlx::query_scalar("SELECT id FROM users WHERE username='owner'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let cashier_body = post(
        router.clone(),
        "/api/users",
        serde_json::json!({
            "username": "report_cashier",
            "password": "cashier-pass-1",
            "role": "cashier"
        }),
        &owner,
    )
    .await;
    assert_eq!(cashier_body["role"], "cashier");
    let cashier = login(router.clone(), "report_cashier", "cashier-pass-1").await;

    let category = post(
        router.clone(),
        "/api/catalog/categories",
        serde_json::json!({"name": "=Captured category"}),
        &owner,
    )
    .await;
    let later_category = post(
        router.clone(),
        "/api/catalog/categories",
        serde_json::json!({"name": "Later category"}),
        &owner,
    )
    .await;
    let supplier = post(
        router.clone(),
        "/api/parties",
        serde_json::json!({"display_name":"Report supplier","is_supplier":true,"is_customer":false}),
        &owner,
    )
    .await;
    let customer = post(
        router.clone(),
        "/api/parties",
        serde_json::json!({"display_name":"Report customer","is_supplier":false,"is_customer":true}),
        &owner,
    )
    .await;
    let service_one = post(
        router.clone(),
        "/api/services",
        serde_json::json!({"name":"Report setup one"}),
        &owner,
    )
    .await;
    let service_two = post(
        router.clone(),
        "/api/services",
        serde_json::json!({"name":"Report setup two"}),
        &owner,
    )
    .await;
    let service_three = post(
        router.clone(),
        "/api/services",
        serde_json::json!({"name":"Report setup three"}),
        &owner,
    )
    .await;
    let product = post(
        router.clone(),
        "/api/products",
        serde_json::json!({"name":"Report item","brand":"Acme","category_id":category["id"]}),
        &owner,
    )
    .await;
    let variant = post(
        router.clone(),
        &format!("/api/products/{}/variants", product["id"].as_str().unwrap()),
        serde_json::json!({
            "sku":"REPORT-ITEM","name":"Each","tracking_mode":"quantity",
            "condition_default":"new"
        }),
        &owner,
    )
    .await;
    let serialized_product = post(
        router.clone(),
        "/api/products",
        serde_json::json!({"name":"Report serialized item","brand":"Acme","category_id":category["id"]}),
        &owner,
    )
    .await;
    let serialized_variant = post(
        router.clone(),
        &format!(
            "/api/products/{}/variants",
            serialized_product["id"].as_str().unwrap()
        ),
        serde_json::json!({
            "sku":"REPORT-DEVICE","name":"Serialized","tracking_mode":"serialized",
            "condition_default":"new"
        }),
        &owner,
    )
    .await;
    let period = post(
        router.clone(),
        "/api/periods",
        serde_json::json!({"name":"Phase 9","starts_on":"2026-01-01","ends_on":"2026-12-31"}),
        &owner,
    )
    .await;
    let period_id = period["id"].as_str().unwrap();
    let variant_id = variant["id"].as_str().unwrap();
    let location_id: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id=1")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query(
        "INSERT INTO devices
          (id,variant_id,condition_at_acquisition,status,acquisition_cost,current_cost,
           location_id,location_provenance)
         VALUES
          ('phase9-device-missing',$1,'new','available',10,10,$2,'legacy_current_shop_backfill'),
          ('phase9-device-reversed-inbound',$1,'new','available',10,10,$2,'captured_current_shop')",
    )
    .bind(serialized_variant["id"].as_str().unwrap())
    .bind(&location_id)
    .execute(&pool)
    .await
    .unwrap();
    // Admit each historical inbound before today's financial commands. The
    // report uses immutable effective dates, not the observed insertion time.
    for (document_id, document_type, number, days_ago, event_id) in [
        (
            "phase9-stock-old",
            "opening_balance",
            "OB-P9-OLD",
            10_i32,
            "phase9-stock-old-event",
        ),
        (
            "phase9-stock-recent",
            "sale_return",
            "SR-P9-RECENT",
            1_i32,
            "phase9-stock-recent-event",
        ),
    ] {
        let mut fixture = pool.begin().await.unwrap();
        let transaction_date: chrono::NaiveDate = sqlx::query_scalar(
            "SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date - $1::integer",
        )
        .bind(days_ago)
        .fetch_one(&mut *fixture)
        .await
        .unwrap();
        crate::domain::transaction_date::admit(
            &mut fixture,
            &owner_id,
            &crate::domain::transaction_date::DateInput {
                transaction_date: Some(transaction_date),
                backdate_reason: Some("Historical inbound stock-age fixture".into()),
            },
            true,
        )
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO documents
              (id,doc_type,status,doc_number,period_id,posted_at,posted_by_user_id,created_by_user_id)
             VALUES ($1,$2,'posted',$3,$4,now(),$5,$5)",
        ).bind(document_id).bind(document_type).bind(number).bind(period_id)
            .bind(&owner_id).execute(&mut *fixture).await.unwrap();
        sqlx::query(
            "INSERT INTO stock_cost_events
              (id,occurred_at,variant_id,device_id,quantity,unit_cost,value_amount,event_kind,
               document_id,created_by_user_id,location_id,location_provenance)
             VALUES ($1,now()-make_interval(days => $2),$3,'phase9-device-reversed-inbound',
                     1,10,10,'return_in',$4,$5,$6,'captured_current_shop')",
        )
        .bind(event_id)
        .bind(days_ago)
        .bind(serialized_variant["id"].as_str().unwrap())
        .bind(document_id)
        .bind(&owner_id)
        .bind(&location_id)
        .execute(&mut *fixture)
        .await
        .unwrap();
        if days_ago == 1 {
            sqlx::query(
                "INSERT INTO documents
                  (id,doc_type,status,doc_number,period_id,originating_document_id,posted_at,
                   posted_by_user_id,created_by_user_id)
                 VALUES ('phase9-stock-recent-reversal','reversal','posted','RV-P9-RECENT',
                         $1,'phase9-stock-recent',now(),$2,$2)",
            )
            .bind(period_id)
            .bind(&owner_id)
            .execute(&mut *fixture)
            .await
            .unwrap();
        }
        fixture.commit().await.unwrap();
    }
    let purchase = post(
        router.clone(),
        "/api/purchases",
        serde_json::json!({
            "idempotency_key":"p9-purchase","period_id":period_id,
            "party_id":supplier["id"],"source":"supplier",
            "devices":[],"accessories":[{"variant_id":variant_id,"quantity":"5","unit_cost":"40.00"}],
            "settlements":[{"method":"on_account","amount":"200.00"}]
        }),
        &owner,
    )
    .await;
    let sale = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key":"p9-sale-one","period_id":period_id,"party_id":customer["id"],
            "discount_amount":"20.00",
            "lines":[{"kind":"accessory","variant_id":variant_id,"quantity":"2","unit_price":"100.00"}],
            "settlements":[{"method":"on_account","amount":"180.00"}]
        }),
        &owner,
    )
    .await;
    post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key":"p9-sale-two","period_id":period_id,"party_id":customer["id"],
            "discount_amount":"0.00",
            "lines":[{"kind":"accessory","variant_id":variant_id,"quantity":"1","unit_price":"50.00"}],
            "settlements":[{"method":"on_account","amount":"50.00"}]
        }),
        &owner,
    )
    .await;
    post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key":"p9-return","period_id":period_id,
            "original_sale_id":sale["id"],
            "accessories":[{"variant_id":variant_id,"quantity":"1"}],
            "settlements":[{"method":"on_account","amount":"90.00"}]
        }),
        &owner,
    )
    .await;
    let residual_sale = post(
        router.clone(),
        "/api/sales",
        serde_json::json!({
            "idempotency_key":"p9-residual-sale","period_id":period_id,"party_id":customer["id"],
            "discount_amount":"0.02",
            "lines":[
                {"kind":"accessory","variant_id":variant_id,"quantity":"1","unit_price":"0.01"},
                {"kind":"service","service_id":service_one["id"],"unit_price":"0.01"},
                {"kind":"service","service_id":service_two["id"],"unit_price":"0.01"},
                {"kind":"service","service_id":service_three["id"],"unit_price":"0.01"}
            ],
            "settlements":[{"method":"on_account","amount":"0.02"}]
        }),
        &owner,
    )
    .await;
    let residual_return = post(
        router.clone(),
        "/api/sales/returns",
        serde_json::json!({
            "idempotency_key":"p9-residual-return","period_id":period_id,
            "original_sale_id":residual_sale["id"],
            "accessories":[{"variant_id":variant_id,"quantity":"1"}],
            "services":[
                {"service_id":service_one["id"],"quantity":"1"},
                {"service_id":service_two["id"],"quantity":"1"},
                {"service_id":service_three["id"],"quantity":"1"}
            ],
            "settlements":[{"method":"on_account","amount":"0.02"}]
        }),
        &owner,
    )
    .await;
    let purchase_return = post(
        router.clone(),
        "/api/purchases/returns",
        serde_json::json!({
            "idempotency_key":"p9-purchase-return","period_id":period_id,
            "original_purchase_id":purchase["id"],
            "accessories":[{"variant_id":variant_id,"quantity":"1"}],
            "settlements":[{"method":"on_account","amount":"40.00"}]
        }),
        &owner,
    )
    .await;
    let patch_product = send(
        router.clone(),
        json_request(
            Method::PATCH,
            &format!("/api/products/{}", product["id"].as_str().unwrap()),
            serde_json::json!({"category_id":later_category["id"]}),
            Some(&owner),
            true,
        ),
    )
    .await;
    assert_eq!(patch_product.status(), StatusCode::OK);

    let stock_age = json_body(
        get_authed(
            router.clone(),
            "/api/reports/operational/stock_age?limit=50",
            &owner,
        )
        .await,
    )
    .await;
    let definition = stock_age["definition"].as_str().unwrap();
    assert!(definition.contains("not included in this report"));
    assert!(definition.contains("Lot expiry is tracked separately"));
    assert!(!definition.contains("not persisted"));
    assert!(
        stock_age["unavailable_fields"]
            .as_array()
            .unwrap()
            .contains(&serde_json::json!("expiry"))
    );
    let stock_rows = stock_age["rows"].as_array().unwrap();
    assert!(
        stock_rows
            .iter()
            .all(|row| row["expiry_status"] == "unavailable")
    );
    let missing_inbound = stock_rows
        .iter()
        .find(|row| row["device_id"] == "phase9-device-missing")
        .unwrap();
    assert!(missing_inbound["stocked_at"].is_null());
    assert!(missing_inbound["age_days"].is_null());
    let reversed_inbound = stock_rows
        .iter()
        .find(|row| row["device_id"] == "phase9-device-reversed-inbound")
        .unwrap();
    assert_eq!(reversed_inbound["age_days"], 10);
    let sales = json_body(
        get_authed(
            router.clone(),
            &format!("/api/reports/operational/sales?location_id={location_id}&limit=1"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(sales["availability"], "available", "{sales}");
    assert_eq!(sales["rows"].as_array().unwrap().len(), 1);
    assert!(sales["next_cursor"].as_str().is_some());
    let cursor = sales["next_cursor"].as_str().unwrap();
    let second_page = json_body(
        get_authed(
            router.clone(),
            &format!(
                "/api/reports/operational/sales?location_id={location_id}&limit=1&cursor={cursor}"
            ),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(second_page["rows"].as_array().unwrap().len(), 1);
    let future = json_body(
        get_authed(
            router.clone(),
            "/api/reports/operational/sales?from_date=2099-01-01",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(future["availability"], "empty");
    let all_sales = json_body(
        get_authed(
            router.clone(),
            "/api/reports/operational/sales?limit=50",
            &owner,
        )
        .await,
    )
    .await;
    let rows = all_sales["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 6);
    let discounted = rows
        .iter()
        .find(|row| row["net_sales"] == "180.00")
        .unwrap();
    assert_eq!(discounted["gross_sales"], "200.00");
    assert_eq!(discounted["cost"], "80.00");
    assert_eq!(discounted["margin"], "100.00");
    assert_eq!(discounted["category_name"], "=Captured category");
    assert_eq!(
        discounted["category_snapshot_source"],
        "captured_at_posting"
    );
    let residual_rows = rows
        .iter()
        .filter(|row| row["document_id"] == residual_sale["id"])
        .collect::<Vec<_>>();
    assert_eq!(residual_rows.len(), 4);
    let residual_sum: rust_decimal::Decimal = residual_rows
        .iter()
        .map(|row| {
            row["net_sales"]
                .as_str()
                .unwrap()
                .parse::<rust_decimal::Decimal>()
                .unwrap()
        })
        .sum();
    assert_eq!(residual_sum, rust_decimal::Decimal::new(2, 2));
    assert!(residual_rows.iter().all(|row| {
        row["net_sales"]
            .as_str()
            .unwrap()
            .parse::<rust_decimal::Decimal>()
            .unwrap()
            >= rust_decimal::Decimal::ZERO
    }));
    let residual_item = residual_rows
        .iter()
        .find(|row| row["line_kind"] == "accessory")
        .unwrap();
    assert_eq!(residual_item["net_sales"], "0.01");
    assert_eq!(residual_item["margin"], "-39.99");

    let location_sales = json_body(
        get_authed(
            router.clone(),
            &format!("/api/reports/operational/sales?location_id={location_id}&limit=50"),
            &owner,
        )
        .await,
    )
    .await;
    let filtered_residual_item = location_sales["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["document_id"] == residual_sale["id"])
        .unwrap();
    assert_eq!(filtered_residual_item["net_sales"], "0.01");
    assert_eq!(filtered_residual_item["margin"], "-39.99");

    let returns =
        json_body(get_authed(router.clone(), "/api/reports/operational/returns", &owner).await)
            .await;
    let return_rows = returns["rows"].as_array().unwrap();
    let original_return = return_rows
        .iter()
        .find(|row| row["source_document_id"] == sale["id"])
        .unwrap();
    assert_eq!(original_return["gross_return"], "100.00");
    assert_eq!(original_return["net_return"], "90.00");
    assert_eq!(original_return["cost_effect"], "40.00");
    let residual_return_rows = return_rows
        .iter()
        .filter(|row| row["document_id"] == residual_return["id"])
        .collect::<Vec<_>>();
    assert_eq!(residual_return_rows.len(), 4);
    let residual_return_sum: rust_decimal::Decimal = residual_return_rows
        .iter()
        .map(|row| {
            row["net_return"]
                .as_str()
                .unwrap()
                .parse::<rust_decimal::Decimal>()
                .unwrap()
        })
        .sum();
    assert_eq!(residual_return_sum, rust_decimal::Decimal::new(2, 2));
    assert!(residual_return_rows.iter().all(|row| {
        row["net_return"]
            .as_str()
            .unwrap()
            .parse::<rust_decimal::Decimal>()
            .unwrap()
            >= rust_decimal::Decimal::ZERO
    }));
    let purchase_return_row = return_rows
        .iter()
        .find(|row| row["document_id"] == purchase_return["id"])
        .unwrap();
    assert_eq!(purchase_return_row["doc_type"], "purchase_return");
    assert_eq!(purchase_return_row["gross_return"], "40.00");
    assert_eq!(purchase_return_row["net_return"], "40.00");
    assert_eq!(purchase_return_row["cost_effect"], "40.00");
    let filtered_returns = json_body(
        get_authed(
            router.clone(),
            &format!("/api/reports/operational/returns?location_id={location_id}&limit=50"),
            &owner,
        )
        .await,
    )
    .await;
    let filtered_residual_return = filtered_returns["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["document_id"] == residual_return["id"])
        .unwrap();
    assert_eq!(filtered_residual_return["net_return"], "0.01");

    let dues = json_body(
        get_authed(
            router.clone(),
            "/api/reports/operational/dues?entry_kind=receivable",
            &owner,
        )
        .await,
    )
    .await;
    let total_open: rust_decimal::Decimal = dues["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            row["open_amount"]
                .as_str()
                .unwrap()
                .parse::<rust_decimal::Decimal>()
                .unwrap()
        })
        .sum();
    assert_eq!(total_open, rust_decimal::Decimal::new(140, 0));

    let cashier_sales =
        json_body(get_authed(router.clone(), "/api/reports/operational/sales", &cashier).await)
            .await;
    assert!(
        cashier_sales["rows"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| { row.get("cost").is_none() && row.get("margin").is_none() })
    );
    assert_eq!(
        get_authed(
            router.clone(),
            "/api/reports/operational/purchases",
            &cashier,
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get_authed(
            router.clone(),
            "/api/reports/operational/purchases?format=csv",
            &cashier,
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get_authed(router.clone(), "/api/reports/operational/audit", &cashier,)
            .await
            .status(),
        StatusCode::FORBIDDEN
    );

    let csv_response = get_authed(
        router.clone(),
        "/api/reports/operational/sales?format=csv&limit=1",
        &cashier,
    )
    .await;
    assert_eq!(csv_response.status(), StatusCode::OK);
    let csv = String::from_utf8(
        csv_response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    assert_eq!(
        csv.lines().count(),
        7,
        "CSV exports the full filtered result"
    );
    assert!(!csv.lines().next().unwrap().contains("margin"));
    assert!(!csv.lines().next().unwrap().contains("cost"));
    assert!(csv.contains("'=Captured category"));
    let header = csv.lines().next().unwrap().split(',').collect::<Vec<_>>();
    let document_index = header
        .iter()
        .position(|value| *value == "document_id")
        .unwrap();
    let net_index = header
        .iter()
        .position(|value| *value == "net_sales")
        .unwrap();
    let csv_residual_sum: rust_decimal::Decimal = csv
        .lines()
        .skip(1)
        .map(|line| line.split(',').collect::<Vec<_>>())
        .filter(|cells| cells[document_index] == residual_sale["id"].as_str().unwrap())
        .map(|cells| cells[net_index].parse::<rust_decimal::Decimal>().unwrap())
        .sum();
    assert_eq!(csv_residual_sum, rust_decimal::Decimal::new(2, 2));

    let return_csv_response = get_authed(
        router.clone(),
        "/api/reports/operational/returns?format=csv&limit=1",
        &owner,
    )
    .await;
    assert_eq!(return_csv_response.status(), StatusCode::OK);
    let return_csv = String::from_utf8(
        return_csv_response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    let return_header = return_csv
        .lines()
        .next()
        .unwrap()
        .split(',')
        .collect::<Vec<_>>();
    let return_document_index = return_header
        .iter()
        .position(|value| *value == "document_id")
        .unwrap();
    let return_net_index = return_header
        .iter()
        .position(|value| *value == "net_return")
        .unwrap();
    let csv_return_sum: rust_decimal::Decimal = return_csv
        .lines()
        .skip(1)
        .map(|line| line.split(',').collect::<Vec<_>>())
        .filter(|cells| cells[return_document_index] == residual_return["id"].as_str().unwrap())
        .map(|cells| {
            cells[return_net_index]
                .parse::<rust_decimal::Decimal>()
                .unwrap()
        })
        .sum();
    assert_eq!(csv_return_sum, rust_decimal::Decimal::new(2, 2));
    assert!(return_csv.lines().any(|line| {
        line.contains(purchase_return["id"].as_str().unwrap()) && line.contains("40.00")
    }));

    sqlx::query(
        "INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload)
         SELECT 'phase9-volume-' || n::text,$1,'report.volume','document',
                'volume-' || n::text,'{}'::jsonb
         FROM generate_series(1,120) n",
    )
    .bind(&owner_id)
    .execute(&pool)
    .await
    .unwrap();
    let audit_page = json_body(
        get_authed(
            router.clone(),
            "/api/reports/operational/audit?limit=100",
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(audit_page["rows"].as_array().unwrap().len(), 100);
    assert!(audit_page["next_cursor"].as_str().is_some());
    let audit_csv_response = get_authed(
        router.clone(),
        "/api/reports/operational/audit?format=csv&limit=1",
        &owner,
    )
    .await;
    assert_eq!(audit_csv_response.status(), StatusCode::OK);
    let audit_csv = String::from_utf8(
        audit_csv_response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    assert!(audit_csv.lines().count() > 120);

    let unavailable = json_body(
        get_authed(
            router.clone(),
            &format!("/api/reports/operational/dues?location_id={location_id}"),
            &owner,
        )
        .await,
    )
    .await;
    assert_eq!(unavailable["availability"], "unavailable");
    let alerts = json_body(get_authed(router, "/api/operational-alerts", &owner).await).await;
    assert!(
        alerts.as_array().unwrap().iter().any(|row| {
            row["id"] == "open-till" && row["action_href"] == "/money?task=cash-shift"
        })
    );
}

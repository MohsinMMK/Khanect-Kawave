use axum::http::{Method, StatusCode};
use chrono::NaiveDate;
use serde_json::{Value, json};

use crate::bootstrap_owner;
use crate::domain::users::{CreateUserRequest, create_user};
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, cookies_from, get_authed, json_body, json_request, send,
};

fn on_account_sale(key: &str, party: &str, method: &str) -> crate::domain::sale::SaleRequest {
    serde_json::from_value(json!({
        "idempotency_key": key, "period_id": "crm-period", "party_id": party,
        "lines": [{"kind": "service", "service_id": "crm-service", "quantity": "1", "unit_price": "100.00"}],
        "settlements": [{"method": method, "amount": "100.00"}],
    }))
    .expect("customer register sale request")
}

fn names(page: &Value) -> Vec<&str> {
    page["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| row["display_name"].as_str().expect("name"))
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn customer_register_filters_sorts_and_pages_on_the_server() {
    use crate::domain::sale::{post_sale, post_sale_authorized_dated};
    use crate::domain::transaction_date::DateInput;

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
            username: "crm_cashier".into(),
            password: "crm-cashier-test-password".into(),
            role: "cashier".into(),
            job: None,
        },
    )
    .await
    .expect("cashier");
    sqlx::raw_sql(
        "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('crm-period','CRM','1900-01-01','2200-12-31','open');
         INSERT INTO services(id,name,is_active,base_selling_price) VALUES('crm-service','CRM service',TRUE,100.00);
         INSERT INTO customer_groups(id,name) VALUES('crm-trade','Trade');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,entity_type,contact_name,customer_group_id,customer_credit_limit)
           VALUES('crm-amal','Amal Trading',TRUE,FALSE,TRUE,'company','Huda Saleh','crm-trade',500.00);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,entity_type,phone)
           VALUES('crm-badr','badr Mobiles',TRUE,TRUE,TRUE,'person','+974 5555 1234');
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
           VALUES('crm-cedar','Cedar Cafe',TRUE,FALSE,TRUE);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
           VALUES('crm-dana','Dana Old',TRUE,FALSE,FALSE);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
           VALUES('crm-supplier','Only Supplier',FALSE,TRUE,TRUE);
         INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,entity_type)
           VALUES('crm-fig','Fig Wholesale',FALSE,TRUE,FALSE,'company');
         UPDATE parties SET customer_payment_terms_days=7 WHERE id='crm-amal';",
    )
    .execute(&pool)
    .await
    .expect("customer register fixture");
    sqlx::query(
        "INSERT INTO party_avatars(party_id,bytes,mime,sha256,updated_by_user_id)
         VALUES('crm-amal','\\x01'::bytea,'image/png',repeat('ab',32),$1)",
    )
    .bind(&actor)
    .execute(&pool)
    .await
    .expect("avatar fixture");
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&pool)
            .await
            .unwrap();
    // Amal: one on-account sale 30 days ago on 7-day terms, so overdue.
    post_sale_authorized_dated(
        &pool,
        &actor,
        true,
        false,
        on_account_sale("crm-amal-old", "crm-amal", "on_account"),
        DateInput {
            transaction_date: Some(today - chrono::Duration::days(30)),
            backdate_reason: Some("Customer register overdue fixture".into()),
        },
    )
    .await
    .expect("overdue sale");
    // Elm and Fern: the same old overdue sale, for the netting check at the
    // end. A back-dated sale must come before today's activity, so they are
    // posted now and kept archived (out of the active register) until then.
    sqlx::raw_sql(
        "INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
           VALUES('crm-elm','Elm Overpaid',TRUE,FALSE,TRUE),
                 ('crm-fern','Fern Part Paid',TRUE,FALSE,TRUE);
         UPDATE parties SET customer_payment_terms_days=7 WHERE id IN ('crm-elm','crm-fern');",
    )
    .execute(&pool)
    .await
    .expect("netting fixture");
    for party in ["crm-elm", "crm-fern"] {
        post_sale_authorized_dated(
            &pool,
            &actor,
            true,
            false,
            on_account_sale(&format!("{party}-old"), party, "on_account"),
            DateInput {
                transaction_date: Some(today - chrono::Duration::days(30)),
                backdate_reason: Some("Customer register netting fixture".into()),
            },
        )
        .await
        .expect("overdue sale to net");
    }
    sqlx::raw_sql("UPDATE parties SET is_active=FALSE WHERE id IN ('crm-elm','crm-fern')")
        .execute(&pool)
        .await
        .expect("netting customers hidden");
    // Badr: two on-account sales today, owed but not due yet.
    for key in ["crm-badr-1", "crm-badr-2"] {
        post_sale(
            &pool,
            &actor,
            true,
            on_account_sale(key, "crm-badr", "on_account"),
        )
        .await
        .expect("owing sale");
    }
    // Cedar: paid in full, so settled but with activity.
    post_sale(
        &pool,
        &actor,
        true,
        on_account_sale("crm-cedar-1", "crm-cedar", "bank_transfer"),
    )
    .await
    .expect("paid sale");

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
    let cashier = login("crm_cashier", "crm-cashier-test-password").await;
    let page = |path: String, cookies| {
        let router = router.clone();
        async move {
            let response = get_authed(router, &path, cookies).await;
            let status = response.status();
            (status, json_body(response).await)
        }
    };

    // Default: active customers only, by name (case-insensitive).
    let (status, body) = page("/api/parties/customers".into(), &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(names(&body), ["Amal Trading", "badr Mobiles", "Cedar Cafe"]);
    assert_eq!(body["has_more"], false);
    assert_eq!(body["total"], 3);
    let amal = &body["rows"][0];
    assert_eq!(amal["owed"], "100.00");
    assert_eq!(amal["overdue_amount"], "100.00");
    assert_eq!(amal["balance"], "overdue");
    assert_eq!(amal["has_overdue_receivables"], true);
    assert_eq!(amal["customer_group_name"], "Trade");
    assert_eq!(amal["avatar_version"], "abababababababab");
    assert!(body["rows"][1]["avatar_version"].is_null());
    assert_eq!(amal["effective_customer_credit_limit"], "500.00");
    assert_eq!(
        amal["last_activity_on"],
        (today - chrono::Duration::days(30)).to_string()
    );
    assert_eq!(body["rows"][1]["owed"], "200.00");
    assert_eq!(body["rows"][1]["balance"], "owing");
    assert_eq!(body["rows"][2]["owed"], "0.00");
    assert_eq!(body["rows"][2]["balance"], "settled");

    // Server sort keys.
    let (_, body) = page("/api/parties/customers?sort=owed_desc".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles", "Amal Trading", "Cedar Cafe"]);
    let (_, body) = page("/api/parties/customers?sort=name_desc".into(), &owner).await;
    assert_eq!(names(&body), ["Cedar Cafe", "badr Mobiles", "Amal Trading"]);
    let (_, body) = page("/api/parties/customers?sort=activity_asc".into(), &owner).await;
    assert_eq!(names(&body)[0], "Amal Trading");
    let (_, body) = page("/api/parties/customers?sort=added_desc".into(), &owner).await;
    assert_eq!(body["rows"].as_array().unwrap().len(), 3);

    // Filters: balance, type, group, every search token, archived.
    let (_, body) = page(
        "/api/parties/customers?balance=overdue,owing".into(),
        &owner,
    )
    .await;
    assert_eq!(names(&body), ["Amal Trading", "badr Mobiles"]);
    assert_eq!(body["total"], 2);
    let (_, body) = page("/api/parties/customers?balance=settled".into(), &owner).await;
    assert_eq!(names(&body), ["Cedar Cafe"]);
    // Person includes the unclassified customer the register shows as a person.
    let (_, body) = page("/api/parties/customers?entity_type=person".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles", "Cedar Cafe"]);
    let (_, body) = page("/api/parties/customers?entity_type=unknown".into(), &owner).await;
    assert_eq!(names(&body), ["Cedar Cafe"]);
    let (_, body) = page(
        "/api/parties/customers?customer_group_id=crm-trade".into(),
        &owner,
    )
    .await;
    assert_eq!(names(&body), ["Amal Trading"]);
    let (_, body) = page("/api/parties/customers?search=HUDA%20amal".into(), &owner).await;
    assert_eq!(names(&body), ["Amal Trading"]);
    let (_, body) = page("/api/parties/customers?search=huda%20badr".into(), &owner).await;
    assert!(names(&body).is_empty());
    let (_, body) = page("/api/parties/customers?search=55551234".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles"]);
    // A number typed with its local leading 0 finds it too.
    let (_, body) = page("/api/parties/customers?search=055551234".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles"]);
    let (_, body) = page("/api/parties/customers?status=archived".into(), &owner).await;
    // Elm and Fern wait archived for the netting check at the end.
    assert_eq!(names(&body), ["Dana Old", "Elm Overpaid", "Fern Part Paid"]);
    let (_, body) = page("/api/parties/customers?id=crm-badr".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles"]);
    assert_eq!(body["rows"][0]["owed"], "200.00");
    let (_, body) = page(
        "/api/parties/customers?id=crm-dana&status=archived".into(),
        &owner,
    )
    .await;
    assert_eq!(names(&body), ["Dana Old"]);
    let (_, body) = page("/api/parties/customers?id=crm-supplier".into(), &owner).await;
    assert!(names(&body).is_empty());

    // Paging asks for one more row to know whether more remain.
    let (_, body) = page("/api/parties/customers?limit=2".into(), &owner).await;
    assert_eq!(names(&body), ["Amal Trading", "badr Mobiles"]);
    assert_eq!(body["has_more"], true);
    // The total counts every matching customer, not just this page.
    assert_eq!(body["total"], 3);
    let (_, body) = page("/api/parties/customers?limit=2&offset=2".into(), &owner).await;
    assert_eq!(names(&body), ["Cedar Cafe"]);
    assert_eq!(body["has_more"], false);

    // Cashiers see what is owed, never the credit controls.
    let (status, body) = page("/api/parties/customers".into(), &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["rows"][0]["owed"], "100.00");
    assert!(body["rows"][0]["effective_customer_credit_limit"].is_null());
    assert!(body["rows"][0]["customer_credit_limit"].is_null());

    // Suppliers page the same way: active by name, type, search, archived, one id.
    let (status, body) = page("/api/parties/suppliers".into(), &owner).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(names(&body), ["badr Mobiles", "Only Supplier"]);
    assert_eq!(body["total"], 2);
    assert_eq!(body["has_more"], false);
    let (_, body) = page("/api/parties/suppliers?sort=name_desc".into(), &owner).await;
    assert_eq!(names(&body), ["Only Supplier", "badr Mobiles"]);
    let (_, body) = page("/api/parties/suppliers?entity_type=person".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles", "Only Supplier"]);
    let (_, body) = page("/api/parties/suppliers?entity_type=company".into(), &owner).await;
    assert!(names(&body).is_empty());
    let (_, body) = page("/api/parties/suppliers?search=55551234".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles"]);
    let (_, body) = page(
        "/api/parties/suppliers?status=archived&entity_type=company".into(),
        &owner,
    )
    .await;
    assert_eq!(names(&body), ["Fig Wholesale"]);
    let (_, body) = page("/api/parties/suppliers?id=crm-amal".into(), &owner).await;
    assert!(names(&body).is_empty());
    let (_, body) = page("/api/parties/suppliers?limit=1".into(), &owner).await;
    assert_eq!(names(&body), ["badr Mobiles"]);
    assert_eq!(body["has_more"], true);
    assert_eq!(body["total"], 2);
    let (status, body) = page("/api/parties/suppliers?id=crm-badr".into(), &cashier).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(names(&body), ["badr Mobiles"]);
    assert!(body["rows"][0]["effective_customer_credit_limit"].is_null());

    // Invalid input is a validation error.
    for path in [
        "/api/parties/suppliers?sort=owed_desc",
        "/api/parties/suppliers?entity_type=unknown",
        "/api/parties/suppliers?status=deleted",
        "/api/parties/suppliers?limit=101",
        "/api/parties/customers?sort=total_desc",
        "/api/parties/customers?balance=paid",
        "/api/parties/customers?status=deleted",
        "/api/parties/customers?entity_type=robot",
        "/api/parties/customers?limit=0",
        "/api/parties/customers?limit=101",
        "/api/parties/customers?offset=-1",
    ] {
        let (status, _) = page(path.into(), &owner).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
    }

    // A reversed sale is not activity, and it leaves nothing owed.
    sqlx::query("UPDATE parties SET is_customer=TRUE WHERE id='crm-supplier'")
        .execute(&pool)
        .await
        .expect("supplier becomes a customer");
    let sale = post_sale(
        &pool,
        &actor,
        true,
        on_account_sale("crm-supplier-1", "crm-supplier", "on_account"),
    )
    .await
    .expect("sale to reverse");
    crate::domain::reversal::reverse_document(
        &pool,
        &actor,
        &sale.id,
        crate::domain::reversal::ReverseRequest {
            idempotency_key: "crm-supplier-reverse".into(),
            period_id: "crm-period".into(),
            memo: None,
        },
    )
    .await
    .expect("reverse the sale");
    let (_, body) = page("/api/parties/customers?id=crm-supplier".into(), &owner).await;
    assert_eq!(names(&body), ["Only Supplier"]);
    assert!(body["rows"][0]["last_activity_on"].is_null());
    assert_eq!(body["rows"][0]["owed"], "0.00");
    assert_eq!(body["rows"][0]["balance"], "settled");

    // Overdue never exceeds the net amount owed: an unallocated receipt on
    // account offsets an overdue invoice in both figures. Elm and Fern are
    // restored now and take their receipts.
    sqlx::raw_sql("UPDATE parties SET is_active=TRUE WHERE id IN ('crm-elm','crm-fern')")
        .execute(&pool)
        .await
        .expect("netting customers back");
    for (party, receipt) in [("crm-elm", "150.00"), ("crm-fern", "40.00")] {
        crate::domain::payments::post_customer_receipt(
            &pool,
            &actor,
            serde_json::from_value(json!({
                "idempotency_key": format!("{party}-receipt"), "period_id": "crm-period",
                "party_id": party,
                "settlements": [{"method": "bank_transfer", "amount": receipt}],
            }))
            .expect("receipt request"),
        )
        .await
        .expect("unallocated receipt");
    }
    let (_, body) = page("/api/parties/customers?id=crm-elm".into(), &owner).await;
    assert_eq!(body["rows"][0]["owed"], "-50.00");
    assert_eq!(body["rows"][0]["overdue_amount"], "0.00");
    assert_eq!(body["rows"][0]["balance"], "settled");
    assert_eq!(body["rows"][0]["has_overdue_receivables"], false);
    let (_, body) = page("/api/parties/customers?id=crm-fern".into(), &owner).await;
    assert_eq!(body["rows"][0]["owed"], "60.00");
    assert_eq!(body["rows"][0]["overdue_amount"], "60.00");
    assert_eq!(body["rows"][0]["balance"], "overdue");
    assert_eq!(body["rows"][0]["has_overdue_receivables"], true);
    let (_, body) = page("/api/parties/customers?balance=overdue".into(), &owner).await;
    assert_eq!(names(&body), ["Amal Trading", "Fern Part Paid"]);
    let (_, body) = page("/api/parties/customers?balance=settled".into(), &owner).await;
    assert!(names(&body).contains(&"Elm Overpaid"));
}

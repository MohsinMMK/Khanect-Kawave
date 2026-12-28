//! Connected apps (`docs/specs/integrations.md`): who may let one in, what a
//! key opens, and what the change log announces. Ignored tests own
//! disposable databases.
use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::live_tests_ai::{call, shop_lease};
use crate::live_tests_business_access::{Fixture, PASSWORD, business, fixture};
use crate::live_tests_console::console_state;
use crate::tenancy::{CanonicalRole, RegisteredBusinessLease};
use crate::test_support::{LIVE_DB, OwnedTestPostgres, json_body, send};
use crate::{AppState, app};

const EVERYTHING: [&str; 6] = [
    "sales.read",
    "stock.read",
    "customers.write",
    "payments.read",
    "purchases.read",
    "webhooks.manage",
];

/// A shop, its owner and what an outside app may see in it.
struct Shop {
    state: AppState,
    router: Router,
    control: PgPool,
    id: String,
    owner: Fixture,
    lease: RegisteredBusinessLease,
}

struct Answer {
    status: StatusCode,
    headers: HeaderMap,
    body: Value,
}

impl Answer {
    #[track_caller]
    fn refused(&self, status: u16, code: &str) {
        assert_eq!(
            (self.status.as_u16(), self.body["error"]["code"].as_str()),
            (status, Some(code)),
            "{}",
            self.body
        );
    }

    #[track_caller]
    fn ok(self) -> Value {
        assert!(self.status.is_success(), "{} {}", self.status, self.body);
        self.body
    }
}

impl Shop {
    async fn open(state: &AppState, control: &PgPool, name: &str, email: &str) -> Self {
        let id = business(state, name).await;
        let owner = fixture(state, &id, email, CanonicalRole::Admin).await;
        Self {
            router: app(state.clone()),
            state: state.clone(),
            control: control.clone(),
            lease: shop_lease(state, &id).await,
            id,
            owner,
        }
    }

    fn pool(&self) -> &PgPool {
        self.lease.pool()
    }

    async fn staff(&self, method: Method, path: &str, body: Value) -> crate::live_tests_ai::Reply {
        call(&self.router, method, path, body, Some(&self.owner.cookies)).await
    }

    /// A key with this access: its app's ID and the key.
    async fn key(&self, scopes: &[&str]) -> (String, String) {
        let made = self
            .staff(
                Method::POST,
                "/api/integrations/apps",
                json!({"kind": "key", "name": "n8n", "scopes": scopes,
                       "proof": {"current_password": PASSWORD}}),
            )
            .await
            .ok();
        (
            made["app"]["app_id"].as_str().unwrap().into(),
            made["secret"].as_str().unwrap().into(),
        )
    }

    async fn app(&self, method: Method, path: &str, key: &str, body: Option<Value>) -> Answer {
        self.app_with(method, path, key, body, &[]).await
    }

    async fn app_with(
        &self,
        method: Method,
        path: &str,
        key: &str,
        body: Option<Value>,
        headers: &[(&str, &str)],
    ) -> Answer {
        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {key}"));
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
        let response = send(self.router.clone(), request.body(body).unwrap()).await;
        Answer {
            status: response.status(),
            headers: response.headers().clone(),
            body: json_body(response).await,
        }
    }

    async fn get(&self, path: &str, key: &str) -> Answer {
        self.app(Method::GET, path, key, None).await
    }

    /// One item with 5 in stock from a bill, one customer, and a sale of 2
    /// with a discount, part paid.
    async fn trade(&self) -> Traded {
        sqlx::raw_sql(
            "INSERT INTO accounting_periods(id,name,starts_on,ends_on,status)
                 VALUES('app-period','Apps','1900-01-01','2200-12-31','open');
             INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active,phone,email,notes,customer_credit_limit)
                 VALUES('app-buyer','Amina',TRUE,FALSE,TRUE,'+97455551234','amina@example.com','Secret note',900),
                       ('app-seller','Gulf Traders',FALSE,TRUE,TRUE,'','','',NULL);
             INSERT INTO catalog_base_units(id,name,symbol) VALUES('app-unit','App pieces','apc');
             INSERT INTO products(id,name,is_active) VALUES('app-product','Clear case',TRUE);
             INSERT INTO variants(id,product_id,sku,name,tracking_mode,condition_default,is_active,
                                  base_unit_id,base_selling_price)
                 VALUES('app-variant','app-product','CASE-1','Blue','quantity','new',TRUE,
                        'app-unit',25.00);",
        )
        .execute(self.pool())
        .await
        .unwrap();
        let bill = self
            .staff(
                Method::POST,
                "/api/purchases",
                json!({"idempotency_key": "app-bill", "period_id": "app-period",
                       "party_id": "app-seller", "source": "supplier", "devices": null,
                       "accessories": [{"variant_id": "app-variant", "quantity": "5",
                                        "unit_cost": "7.77"}],
                       "settlements": [{"method": "on_account", "amount": "38.85"}]}),
            )
            .await
            .ok();
        let sale = self
            .staff(
                Method::POST,
                "/api/sales",
                json!({"idempotency_key": "app-sale", "period_id": "app-period",
                       "party_id": "app-buyer", "discount_amount": "5.00",
                       "lines": [{"kind": "accessory", "variant_id": "app-variant",
                                  "quantity": "2", "unit_price": "25.00"}],
                       "settlements": [{"method": "cash", "amount": "20.00"},
                                       {"method": "on_account", "amount": "25.00"}]}),
            )
            .await
            .ok();
        Traded {
            bill: bill["id"].as_str().unwrap().into(),
            sale: sale["id"].as_str().unwrap().into(),
        }
    }

    async fn events(&self) -> Vec<(String, String, Option<String>)> {
        sqlx::query_as(
            "SELECT event_type, record_id, app_id FROM kawave_control.integration_events
              WHERE business_id = $1 ORDER BY created_at, event_type",
        )
        .bind(&self.id)
        .fetch_all(&self.control)
        .await
        .unwrap()
    }

    async fn listen_for(&self, events: &[&str]) {
        sqlx::query(
            "INSERT INTO kawave_control.webhook_endpoints
                 (endpoint_id, business_id, name, url, events, sealed_secret, created_by_user_id)
             VALUES ($1, $2, 'Test', 'https://hooks.example.com/x', $3, 'sealed', 'owner')",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&self.id)
        .bind(events)
        .execute(&self.control)
        .await
        .unwrap();
    }
}

struct Traded {
    bill: String,
    sale: String,
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_key_reads_its_own_shop_and_only_what_it_was_given() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, control) = console_state(&db).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let other = Shop::open(&state, &control, "Other Shop", "other@example.com").await;
    let traded = shop.trade().await;
    let (app_id, key) = shop.key(&EVERYTHING).await;

    let me = shop.get("/api/v1/me", &key).await.ok();
    assert_eq!(me["shop"], json!({"id": shop.id, "name": "Corner Shop"}));
    assert_eq!(me["app"], json!({"id": app_id, "name": "n8n"}));
    assert!(
        me["access"]
            .as_array()
            .unwrap()
            .contains(&json!("customers.read")),
        "{me}"
    );

    let sales = shop.get("/api/v1/sales", &key).await.ok();
    assert_eq!(sales["data"].as_array().unwrap().len(), 1);
    assert_eq!(sales["next_url"], Value::Null);
    let listed = &sales["data"][0];
    let sale = shop
        .get(&format!("/api/v1/sales/{}", traded.sale), &key)
        .await
        .ok();
    for field in [
        "id",
        "number",
        "status",
        "date",
        "currency",
        "customer",
        "total",
        "balance_due",
        "due_on",
        "payment_status",
        "has_returns",
    ] {
        assert_eq!(listed[field], sale[field], "{field}: {listed} {sale}");
    }
    assert_eq!(sale["total"], "45.00", "{sale}");
    assert_eq!(sale["balance_due"], "25.00");
    assert_eq!(sale["payment_status"], "partially_paid");
    assert_eq!(
        sale["customer"],
        json!({"id": "app-buyer", "name": "Amina"})
    );
    let line = &sale["lines"][0];
    assert_eq!(
        (&line["name"], &line["quantity"], &line["unit_price"]),
        (
            &json!("Clear case · Blue"),
            &json!("2.0000"),
            &json!("25.00")
        ),
        "{line}"
    );
    assert_eq!(
        sale["payments"],
        json!([{"method": "cash", "amount": "20.00"}])
    );
    // What the shop paid is not in a sale.
    assert!(!sale.to_string().contains("7.77") && !sale.to_string().contains("cost"));

    let bill = shop
        .get(&format!("/api/v1/purchases/{}", traded.bill), &key)
        .await
        .ok();
    assert_eq!(bill["lines"][0]["unit_cost"], "7.77", "{bill}");
    assert_eq!(bill["supplier"]["name"], "Gulf Traders");
    // Each kind only at its own address.
    shop.get(&format!("/api/v1/sales/{}", traded.bill), &key)
        .await
        .refused(404, "not_found");

    let items = shop.get("/api/v1/items?search=case-1", &key).await.ok();
    assert_eq!(items["data"][0]["in_stock"], "3.0000", "{items}");
    assert_eq!(items["data"][0]["price"], "25.00");
    shop.get("/api/v1/items/app-variant", &key).await.ok();
    shop.get("/api/v1/items/low-stock", &key).await.ok();
    let totals = shop.get("/api/v1/sales/summary", &key).await.ok();
    assert_eq!(totals["days"].as_array().unwrap().len(), 30);
    assert_eq!(
        (&totals["sales_count"], &totals["sales_total"]),
        (&json!(1), &json!("45.00"))
    );
    assert_eq!(totals["unpaid"]["amount"], "25.00", "{totals}");
    shop.get("/api/v1/payments", &key).await.ok();
    shop.get("/api/v1/suppliers", &key).await.ok();
    shop.get("/api/v1/purchases", &key).await.ok();

    let customers = shop.get("/api/v1/customers", &key).await.ok();
    let text = customers.to_string();
    assert_eq!(customers["data"][0]["balance_due"], "25.00", "{text}");
    for hidden in ["Secret note", "900", "Gulf"] {
        assert!(!text.contains(hidden), "{hidden} in {text}");
    }

    // Pages join up through the whole address of the next one.
    for name in ["Second", "Third"] {
        shop.app(
            Method::POST,
            "/api/v1/customers",
            &key,
            Some(json!({"name": name})),
        )
        .await
        .ok();
    }
    let mut seen = Vec::new();
    let mut next = "/api/v1/customers?limit=2".to_string();
    loop {
        let page = shop.get(&next, &key).await.ok();
        seen.extend(
            page["data"]
                .as_array()
                .unwrap()
                .iter()
                .map(|row| row["name"].as_str().unwrap().to_string()),
        );
        match page["next_url"].as_str() {
            Some(url) => next = url.to_string(),
            None => break,
        }
    }
    assert_eq!(seen, ["Third", "Second", "Amina"]);

    // Another shop's key sees none of it.
    let (_, stranger) = other.key(&EVERYTHING).await;
    for path in [
        format!("/api/v1/sales/{}", traded.sale),
        format!("/api/v1/purchases/{}", traded.bill),
        "/api/v1/customers/app-buyer".to_string(),
        "/api/v1/items/app-variant".to_string(),
    ] {
        other.get(&path, &stranger).await.refused(404, "not_found");
    }
    assert_eq!(
        other.get("/api/v1/sales", &stranger).await.ok()["data"],
        json!([])
    );

    // Each address needs its own access, and a staff cookie is not a key.
    let (_, narrow) = shop.key(&["stock.read"]).await;
    let described = shop.get("/api/v1/openapi.json", "").await.ok();
    for (path, methods) in described["paths"].as_object().unwrap() {
        let path = format!("/api/v1{}", path.replace("{id}", "x"));
        for (method, operation) in methods.as_object().unwrap() {
            let method: Method = method.to_uppercase().parse().unwrap();
            let refused = shop.app(method.clone(), &path, "", Some(json!({}))).await;
            refused.refused(401, "unauthenticated");
            assert_eq!(refused.headers["www-authenticate"], "Bearer");
            let staff = shop.staff(method.clone(), &path, json!({})).await;
            assert_eq!(staff.status, 401, "{path}");
            let about = operation["description"].as_str().unwrap();
            if !about.contains("stock.read") && !about.contains("Any key") {
                let refused = shop.app(method, &path, &narrow, Some(json!({}))).await;
                refused.refused(403, "insufficient_access");
                let needs = refused.body["error"]["details"]["needs"].as_str().unwrap();
                assert!(about.contains(needs), "{path} {about} {needs}");
            }
        }
    }
    shop.get("/api/v1/nothing", &key)
        .await
        .refused(404, "not_found");
    shop.app(Method::DELETE, "/api/v1/sales", &key, None)
        .await
        .refused(405, "method_not_allowed");
    shop.get("/api/v1/sales?sort=x", &key)
        .await
        .refused(400, "validation_failed");
    // And a key opens nothing that is for staff.
    let staff = shop.get("/api/customers", &key).await;
    assert_ne!(staff.status, 200);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn the_owner_lets_apps_in_and_stops_them_at_once() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, control) = console_state(&db).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let manager = fixture(
        &state,
        &shop.id,
        "books@example.com",
        CanonicalRole::Accountant,
    )
    .await;

    // Only the owner, and only with the password.
    let wanted = |password: &str| {
        json!({"kind": "key", "name": "n8n", "scopes": ["sales.read"],
               "proof": {"current_password": password}})
    };
    let path = "/api/integrations/apps";
    let denied = call(
        &shop.router,
        Method::POST,
        path,
        wanted(PASSWORD),
        Some(&manager.cookies),
    )
    .await;
    assert_eq!(denied.status, 403, "{}", denied.body);
    let wrong = shop.staff(Method::POST, path, wanted("wrong")).await;
    assert!(wrong.status.is_client_error(), "{}", wrong.body);
    let saved: i64 = sqlx::query_scalar("SELECT count(*) FROM kawave_control.integration_apps")
        .fetch_one(&control)
        .await
        .unwrap();
    assert_eq!(saved, 0);

    let (app_id, key) = shop.key(&["sales.read"]).await;
    shop.get("/api/v1/me", &key).await.ok();
    // No answer or row holds the key itself.
    let page = shop
        .staff(Method::GET, "/api/integrations", Value::Null)
        .await
        .ok();
    assert_eq!(page["apps"][0]["last4"], key[key.len() - 4..]);
    assert!(!page.to_string().contains(&key));
    assert!(page["apps"][0]["last_used_at"].is_string(), "{page}");
    let kept: String =
        sqlx::query_scalar("SELECT secret_hash FROM kawave_control.integration_secrets")
            .fetch_one(&control)
            .await
            .unwrap();
    assert_ne!(kept, key);

    // Taking access away or renaming is one step; giving more is not.
    let update = format!("{path}/{app_id}/update");
    let more = json!({"name": "n8n", "scopes": ["sales.read", "stock.read"]});
    let refused = shop.staff(Method::POST, &update, more.clone()).await;
    assert!(refused.status.is_client_error(), "{}", refused.body);
    shop.get("/api/v1/items", &key)
        .await
        .refused(403, "insufficient_access");
    let mut proven = more;
    proven["proof"] = json!({"current_password": PASSWORD});
    shop.staff(Method::POST, &update, proven).await.ok();
    shop.get("/api/v1/items", &key).await.ok();
    shop.staff(
        Method::POST,
        &update,
        json!({"name": "n8n stock", "scopes": ["stock.read"]}),
    )
    .await
    .ok();
    shop.get("/api/v1/sales", &key)
        .await
        .refused(403, "insufficient_access");

    // A new key with a day for the old one, then without.
    let roll = format!("{path}/{app_id}/new-secret");
    let second = shop
        .staff(
            Method::POST,
            &roll,
            json!({"keep_earlier": true, "proof": {"current_password": PASSWORD}}),
        )
        .await
        .ok();
    assert!(second["app"]["previous_ends_at"].is_string(), "{second}");
    let second = second["secret"].as_str().unwrap().to_string();
    shop.get("/api/v1/me", &key).await.ok();
    shop.get("/api/v1/me", &second).await.ok();
    let third = shop
        .staff(
            Method::POST,
            &roll,
            json!({"proof": {"current_password": PASSWORD}}),
        )
        .await
        .ok();
    let third = third["secret"].as_str().unwrap().to_string();
    for old in [&key, &second] {
        shop.get("/api/v1/me", old)
            .await
            .refused(401, "unauthenticated");
    }
    shop.get("/api/v1/me", &third).await.ok();

    // A paused shop is refused, and is let in again after.
    let pause = |on: bool| {
        let (control, id) = (control.clone(), shop.id.clone());
        async move {
            sqlx::query(
                "UPDATE kawave_control.businesses
                    SET suspended_at = CASE WHEN $2 THEN clock_timestamp() END,
                        suspended_reason = CASE WHEN $2 THEN 'test' END
                  WHERE business_id = $1",
            )
            .bind(&id)
            .bind(on)
            .execute(&control)
            .await
            .unwrap();
        }
    };
    pause(true).await;
    shop.state.integrations.known.forget_shop(&shop.id);
    let paused = shop.get("/api/v1/me", &third).await;
    assert_eq!(paused.status, 403, "{}", paused.body);
    pause(false).await;
    shop.get("/api/v1/me", &third).await.ok();

    // An ended key, though it was just used.
    sqlx::query(
        "UPDATE kawave_control.integration_apps SET expires_at = clock_timestamp() WHERE app_id = $1",
    )
    .bind(&app_id)
    .execute(&control)
    .await
    .unwrap();
    shop.state.integrations.known.forget_app(&app_id);
    shop.get("/api/v1/me", &third)
        .await
        .refused(401, "unauthenticated");

    // Removing needs no password and works at once.
    let (gone, key) = shop.key(&["sales.read"]).await;
    shop.get("/api/v1/me", &key).await.ok();
    shop.staff(Method::POST, &format!("{path}/{gone}/remove"), json!({}))
        .await
        .ok();
    shop.get("/api/v1/me", &key)
        .await
        .refused(401, "unauthenticated");
    shop.staff(Method::POST, &format!("{path}/{gone}/remove"), json!({}))
        .await
        .refused(404, "not_found");

    // The log names each step and never a key.
    let log = shop
        .staff(Method::GET, "/api/activity-log", Value::Null)
        .await
        .ok();
    let text = log.to_string();
    for action in ["create", "update", "new_secret", "remove"] {
        assert!(
            text.contains(&format!("integration_app.{action}")),
            "{text}"
        );
    }
    assert!(!text.contains("kwv_key_"), "{text}");

    // Guessing keys from one place is slowed.
    let mut slowed = None;
    for _ in 0..40 {
        let answer = shop
            .get(
                "/api/v1/me",
                crate::integrations::credentials::Fresh::new(
                    crate::integrations::credentials::Kind::Key,
                )
                .expose(),
            )
            .await;
        if answer.status == 429 {
            slowed = Some(answer);
            break;
        }
    }
    let slowed = slowed.expect("guessing was never slowed");
    assert!(slowed.headers.contains_key("retry-after"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_app_adds_a_customer_once_and_the_log_names_it() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, control) = console_state(&db).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let (app_id, key) = shop.key(&["customers.write"]).await;
    let path = "/api/v1/customers";
    let new = json!({"name": "Noor Trading", "type": "company", "email": "noor@example.com",
                     "phone": "+97466667777", "address": "Souq Street 4"});

    // Ten copies at once add one.
    let copies = (0..10).map(|_| {
        shop.app_with(
            Method::POST,
            path,
            &key,
            Some(new.clone()),
            &[("idempotency-key", "order-1")],
        )
    });
    let mut ids = std::collections::HashSet::new();
    for answer in futures_util::future::join_all(copies).await {
        assert_eq!(answer.status, 201, "{}", answer.body);
        assert_eq!(answer.body["type"], "company");
        ids.insert(answer.body["id"].as_str().unwrap().to_string());
    }
    assert_eq!(ids.len(), 1);
    let id = ids.into_iter().next().unwrap();
    let saved: i64 = sqlx::query_scalar("SELECT count(*) FROM parties")
        .fetch_one(shop.pool())
        .await
        .unwrap();
    assert_eq!(saved, 1);
    shop.app_with(
        Method::POST,
        path,
        &key,
        Some(json!({"name": "Someone else"})),
        &[("idempotency-key", "order-1")],
    )
    .await
    .refused(409, "idempotency_mismatch");

    // Only what was sent changes, and null clears.
    let changed = shop
        .app(
            Method::PATCH,
            &format!("{path}/{id}"),
            &key,
            Some(json!({"phone": null, "contact_name": "Noor"})),
        )
        .await
        .ok();
    assert_eq!(changed["name"], "Noor Trading");
    assert_eq!(changed["phone"], Value::Null);
    assert_eq!(changed["contact_name"], "Noor");
    assert_eq!(changed["address"], "Souq Street 4");

    // Nothing an owner decides, and no supplier.
    for body in [
        json!({"name": "X", "customer_credit_limit": "100"}),
        json!({"name": "X", "is_supplier": true}),
        json!({"name": "X", "notes": "hello"}),
        json!({"name": ""}),
        json!([]),
    ] {
        shop.app(Method::POST, path, &key, Some(body))
            .await
            .refused(400, "validation_failed");
    }
    sqlx::query(
        "INSERT INTO parties(id,display_name,is_customer,is_supplier,is_active)
         VALUES('only-supplier','Gulf',FALSE,TRUE,TRUE)",
    )
    .execute(shop.pool())
    .await
    .unwrap();
    shop.app(
        Method::PATCH,
        &format!("{path}/only-supplier"),
        &key,
        Some(json!({"name": "Mine"})),
    )
    .await
    .refused(404, "not_found");

    let actors: Vec<(String, Option<String>, Value)> = sqlx::query_as(
        "SELECT action, actor_user_id, actor_snapshot FROM audit_events
          WHERE entity_id = $1 ORDER BY occurred_at",
    )
    .bind(&id)
    .fetch_all(shop.pool())
    .await
    .unwrap();
    assert_eq!(actors.len(), 2, "{actors:?}");
    for (_, user, snapshot) in &actors {
        assert_eq!(user, &None);
        assert_eq!(
            snapshot,
            &json!({"provenance": "connected_app", "app_id": app_id, "username": "n8n"})
        );
    }
    let log = shop
        .staff(Method::GET, "/api/activity-log", Value::Null)
        .await
        .ok();
    assert!(
        log["events"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["actor_name"] == "n8n"),
        "{log}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn what_happens_is_announced_only_to_who_asked_and_never_stops_a_save() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, control) = console_state(&db).await;
    let quiet = Shop::open(&state, &control, "Quiet Shop", "quiet@example.com").await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    shop.listen_for(&["sale.created", "customer.created", "customer.updated"])
        .await;
    quiet.trade().await;
    assert_eq!(quiet.events().await, []);

    let traded = shop.trade().await;
    // The bill was not asked for.
    assert_eq!(
        shop.events().await,
        [("sale.created".to_string(), traded.sale.clone(), None)]
    );
    let (app_id, key) = shop.key(&["customers.write"]).await;
    let made = shop
        .app(
            Method::POST,
            "/api/v1/customers",
            &key,
            Some(json!({"name": "Noor"})),
        )
        .await
        .ok();
    let events = shop.events().await;
    assert_eq!(
        events.last().unwrap(),
        &(
            "customer.created".to_string(),
            made["id"].as_str().unwrap().to_string(),
            Some(app_id)
        )
    );

    // A save that is undone announces nothing.
    let refused = shop
        .staff(
            Method::POST,
            "/api/sales",
            json!({"idempotency_key": "too-many", "period_id": "app-period",
                   "party_id": "app-buyer",
                   "lines": [{"kind": "accessory", "variant_id": "app-variant",
                              "quantity": "500", "unit_price": "25.00"}],
                   "settlements": [{"method": "cash", "amount": "12500.00"}]}),
        )
        .await;
    assert!(refused.status.is_client_error(), "{}", refused.body);
    assert_eq!(shop.events().await.len(), events.len());

    // Broken or absent control tables cost the announcement, not the sale.
    let sell = |key: &'static str| {
        shop.staff(
            Method::POST,
            "/api/sales",
            json!({"idempotency_key": key, "period_id": "app-period", "party_id": "app-buyer",
                   "lines": [{"kind": "accessory", "variant_id": "app-variant",
                              "quantity": "1", "unit_price": "25.00"}],
                   "settlements": [{"method": "cash", "amount": "25.00"}]}),
        )
    };
    for (key, damage) in [
        (
            "broken-1",
            "ALTER TABLE kawave_control.integration_events
               ADD CONSTRAINT refuse_all CHECK (false) NOT VALID",
        ),
        (
            "broken-2",
            "ALTER TABLE kawave_control.integration_events RENAME TO moved_away",
        ),
        (
            "broken-3",
            "ALTER TABLE kawave_control.webhook_endpoints RENAME TO moved_too",
        ),
    ] {
        sqlx::raw_sql(damage).execute(&control).await.unwrap();
        sell(key).await.ok();
    }
}

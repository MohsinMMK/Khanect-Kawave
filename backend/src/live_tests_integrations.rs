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
            .header("host", "kawave.test")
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
    // A right key from the same place never pays for it, seen before or not.
    let (_, fresh) = shop.key(&["sales.read"]).await;
    shop.get("/api/v1/me", &fresh).await.ok();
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

    // A product's change is told for each of its items.
    shop.listen_for(&["item.updated"]).await;
    let renamed = shop
        .staff(
            Method::PATCH,
            "/api/products/app-product",
            json!({"name": "Clear cover"}),
        )
        .await;
    renamed.ok();
    let events = shop.events().await;
    let about_items: Vec<_> = events
        .iter()
        .filter(|one| one.0 == "item.updated")
        .collect();
    assert_eq!(
        about_items,
        [&("item.updated".to_string(), "app-variant".to_string(), None)]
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

// ---- webhooks sent ----

#[derive(Clone)]
struct Got {
    headers: HeaderMap,
    body: String,
}

/// A receiver on this computer that keeps what it gets and answers as told.
#[derive(Clone, Default)]
struct Receiver {
    got: std::sync::Arc<std::sync::Mutex<Vec<Got>>>,
    answer: std::sync::Arc<std::sync::Mutex<Option<(u16, &'static str)>>>,
}

impl Receiver {
    async fn listen(state: &mut AppState) -> (Self, String) {
        let receiver = Self::default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let kept = receiver.clone();
        let router = Router::new().fallback(move |headers: HeaderMap, body: String| {
            let kept = kept.clone();
            async move {
                kept.got.lock().unwrap().push(Got { headers, body });
                let (status, retry) = kept.answer.lock().unwrap().unwrap_or((200, ""));
                let mut answer = axum::response::Response::new(Body::from("noted"));
                *answer.status_mut() = StatusCode::from_u16(status).unwrap();
                if !retry.is_empty() {
                    let name = if status == 302 {
                        "location"
                    } else {
                        "retry-after"
                    };
                    answer.headers_mut().insert(name, retry.parse().unwrap());
                }
                answer
            }
        });
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let allowed = origin.clone();
        let key = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [7u8; 32]);
        state.integrations =
            crate::integrations::Integrations::from_lookup(move |name| match name {
                "KHANECT_INTEGRATIONS_SEAL_KEY" => Some(key.clone()),
                "KHANECT_WEBHOOK_TEST_RECEIVER" => Some(allowed.clone()),
                _ => None,
            });
        (receiver, origin)
    }

    fn answer(&self, status: u16, header: &'static str) {
        *self.answer.lock().unwrap() = Some((status, header));
    }

    fn take(&self) -> Vec<Got> {
        std::mem::take(&mut *self.got.lock().unwrap())
    }
}

impl Got {
    fn header(&self, name: &str) -> &str {
        self.headers[name].to_str().unwrap()
    }

    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }

    #[track_caller]
    fn signed_with(&self, secret: &str) {
        let expected = crate::integrations::signing::signature(
            &[secret.to_string()],
            self.header("webhook-id"),
            self.header("webhook-timestamp").parse().unwrap(),
            self.body.as_bytes(),
        )
        .unwrap();
        assert!(
            self.header("webhook-signature")
                .split(' ')
                .any(|signature| signature == expected)
        );
    }
}

/// One turn of the worker: write bodies, then send all that is due.
async fn work(state: &AppState) -> usize {
    use crate::integrations::sender::{Sender, write_bodies};
    write_bodies(state).await.unwrap();
    let sender = Sender::new(&state.integrations).unwrap();
    let mut sent = 0;
    loop {
        let claimed = sender.claim(state, 12).await.unwrap();
        if claimed.is_empty() {
            return sent;
        }
        for one in claimed {
            sent += 1;
            sender.deliver(state, one).await;
        }
    }
}

impl Shop {
    async fn webhook(&self, url: &str, events: &[&str], headers: Value) -> (String, String) {
        let made = self
            .staff(
                Method::POST,
                "/api/integrations/webhooks",
                json!({"name": "Orders", "url": url, "events": events, "headers": headers,
                       "proof": {"current_password": PASSWORD}}),
            )
            .await
            .ok();
        (
            made["webhook"]["endpoint_id"].as_str().unwrap().into(),
            made["secret"].as_str().unwrap().into(),
        )
    }

    async fn deliveries(&self, webhook: &str) -> Vec<Value> {
        self.staff(
            Method::GET,
            &format!("/api/integrations/webhooks/{webhook}/deliveries"),
            Value::Null,
        )
        .await
        .ok()
        .as_array()
        .unwrap()
        .clone()
    }

    async fn webhook_row(&self, webhook: &str) -> Value {
        let page = self
            .staff(Method::GET, "/api/integrations", Value::Null)
            .await
            .ok();
        page["webhooks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["endpoint_id"] == webhook)
            .unwrap()
            .clone()
    }

    async fn run(&self, sql: &str) {
        sqlx::raw_sql(sqlx::AssertSqlSafe(sql.to_string()))
            .execute(&self.control)
            .await
            .unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_sale_reaches_the_receiver_signed_whole_and_once() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    let (receiver, origin) = Receiver::listen(&mut state).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let url = format!("{origin}/webhook/orders?token=in-the-address");
    let (webhook, secret) = shop
        .webhook(
            &url,
            &["sale.created", "sale.cancelled", "purchase.created"],
            json!([{"name": "X-Make-ApiKey", "value": "make-secret"}]),
        )
        .await;
    let traded = shop.trade().await;

    assert_eq!(work(&state).await, 2);
    let got = receiver.take();
    let sale = got
        .iter()
        .find(|got| got.json()["type"] == "sale.created")
        .unwrap();
    sale.signed_with(&secret);
    assert_eq!(sale.header("x-make-apikey"), "make-secret");
    assert_eq!(sale.header("content-type"), "application/json");
    assert_eq!(sale.header("user-agent"), "Kawave/1.0 (events; v1)");
    let body = sale.json();
    assert_eq!(body["id"], sale.header("webhook-id"));
    assert_eq!(body["shop"], json!({"id": shop.id, "name": "Corner Shop"}));
    assert_eq!(body["test"], false);
    // The same record the API answers with.
    let (_, key) = shop.key(&EVERYTHING).await;
    let read = shop
        .get(&format!("/api/v1/sales/{}", traded.sale), &key)
        .await
        .ok();
    assert_eq!(body["data"], read);
    assert_eq!(body["data"]["total"], "45.00");
    for hidden in ["7.77", "Secret note", "900"] {
        assert!(!sale.body.contains(hidden), "{hidden}");
    }
    // Sent once, however often the worker turns.
    assert_eq!(work(&state).await, 0);

    // A cancelled sale is named itself, not by what cancelled it.
    shop.staff(
        Method::POST,
        &format!("/api/documents/{}/reverse", traded.sale),
        json!({"idempotency_key": "app-cancel", "period_id": "app-period"}),
    )
    .await
    .ok();
    assert_eq!(work(&state).await, 1);
    let cancelled = receiver.take()[0].json();
    assert_eq!(cancelled["type"], "sale.cancelled");
    assert_eq!(cancelled["data"]["id"], traded.sale);
    assert_eq!(cancelled["data"]["status"], "cancelled");

    // Nothing secret is ever shown again, and the log keeps the host alone.
    let page = shop
        .staff(Method::GET, "/api/integrations", Value::Null)
        .await
        .ok()
        .to_string();
    assert!(!page.contains("make-secret") && !page.contains("whsec_"));
    let log: String = sqlx::query_scalar(
        "SELECT string_agg(payload::text, ' ') FROM audit_events WHERE action LIKE 'webhook.%'",
    )
    .fetch_one(shop.pool())
    .await
    .unwrap();
    assert!(!log.contains("in-the-address") && !log.contains("make-secret"));

    // A test goes to the one address and is not tried again.
    receiver.answer(500, "");
    shop.staff(
        Method::POST,
        &format!("/api/integrations/webhooks/{webhook}/test"),
        json!({"event": "purchase.created"}),
    )
    .await
    .ok();
    assert_eq!(work(&state).await, 1);
    let test = receiver.take()[0].json();
    assert_eq!(
        (&test["type"], &test["test"]),
        (&json!("purchase.created"), &json!(true))
    );
    assert_eq!(shop.deliveries(&webhook).await[0]["status"], "failed");
    assert_eq!(
        shop.webhook_row(&webhook).await["failing_since"],
        Value::Null
    );

    // While a new secret replaces the old one, a request is signed by both.
    receiver.answer(200, "");
    let rolled = shop
        .staff(
            Method::POST,
            &format!("/api/integrations/webhooks/{webhook}/new-secret"),
            json!({"keep_earlier": true, "proof": {"current_password": PASSWORD}}),
        )
        .await
        .ok();
    let newest = shop.deliveries(&webhook).await[0]["delivery_id"].clone();
    shop.staff(
        Method::POST,
        &format!(
            "/api/integrations/deliveries/{}/send-again",
            newest.as_str().unwrap()
        ),
        json!({}),
    )
    .await
    .ok();
    assert_eq!(work(&state).await, 1);
    let again = receiver.take().remove(0);
    again.signed_with(&secret);
    again.signed_with(rolled["secret"].as_str().unwrap());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_failing_receiver_is_tried_again_then_stopped() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    let (receiver, origin) = Receiver::listen(&mut state).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let (webhook, _) = shop.webhook(&origin, &["sale.created"], json!([])).await;
    shop.trade().await;
    let due = "UPDATE kawave_control.webhook_deliveries SET next_try_at = clock_timestamp()";

    receiver.answer(503, "600");
    assert_eq!(work(&state).await, 1);
    let first = receiver.take().remove(0);
    let row = shop.deliveries(&webhook).await.remove(0);
    assert_eq!(row["status"], "waiting");
    assert_eq!(
        (&row["attempts"], &row["response_status"]),
        (&json!(1), &json!(503))
    );
    let wait: f64 = sqlx::query_scalar(
        "SELECT extract(epoch FROM next_try_at - clock_timestamp())::float8
           FROM kawave_control.webhook_deliveries",
    )
    .fetch_one(&control)
    .await
    .unwrap();
    assert!((590.0..=600.0).contains(&wait), "{wait}");
    assert_eq!(work(&state).await, 0);

    // The same bytes under the same id; a redirect is never followed.
    receiver.answer(302, "http://169.254.169.254/");
    shop.run(due).await;
    assert_eq!(work(&state).await, 1);
    let second = receiver.take().remove(0);
    assert_eq!(first.body, second.body);
    assert_eq!(first.header("webhook-id"), second.header("webhook-id"));
    let row = shop.deliveries(&webhook).await.remove(0);
    assert_eq!(row["problem"], "redirect");
    assert!(shop.webhook_row(&webhook).await["failing_since"].is_string());

    // A suspended shop sends nothing until it is open again.
    receiver.answer(200, "");
    shop.run(due).await;
    shop.run("UPDATE kawave_control.businesses SET suspended_at = clock_timestamp(), suspended_reason = 'Test'")
        .await;
    assert_eq!(work(&state).await, 0);
    shop.run("UPDATE kawave_control.businesses SET suspended_at = NULL, suspended_reason = NULL")
        .await;
    // A server that stopped while sending leaves a claim that ends.
    let sender = crate::integrations::sender::Sender::new(&state.integrations).unwrap();
    let mut held = sender.claim(&state, 12).await.unwrap();
    assert_eq!(held.len(), 1);
    assert_eq!(work(&state).await, 0);
    shop.run("UPDATE kawave_control.webhook_deliveries SET leased_until = clock_timestamp()")
        .await;
    assert_eq!(work(&state).await, 1);
    let row = shop.deliveries(&webhook).await.remove(0);
    assert_eq!(
        (&row["status"], &row["attempts"]),
        (&json!("sent"), &json!(3))
    );
    // The late one changes nothing.
    receiver.answer(500, "");
    sender.deliver(&state, held.remove(0)).await;
    assert_eq!(shop.deliveries(&webhook).await[0]["status"], "sent");
    assert_eq!(
        shop.webhook_row(&webhook).await["failing_since"],
        Value::Null
    );

    // Days of only failures stop it; 410 stops it at once.
    let again = |body: Value| {
        let id = body["delivery_id"].as_str().unwrap().to_string();
        format!("/api/integrations/deliveries/{id}/send-again")
    };
    let row = shop.deliveries(&webhook).await.remove(0);
    shop.staff(Method::POST, &again(row.clone()), json!({}))
        .await
        .ok();
    shop.run(
        "UPDATE kawave_control.webhook_endpoints
            SET failing_since = clock_timestamp() - interval '6 days'",
    )
    .await;
    assert_eq!(work(&state).await, 1);
    let stopped = shop.webhook_row(&webhook).await;
    assert_eq!(
        (&stopped["status"], &stopped["stopped_reason"]),
        (&json!("stopped"), &json!("failing"))
    );
    shop.staff(Method::POST, &again(row.clone()), json!({}))
        .await
        .refused(409, "conflict");
    let turn = format!("/api/integrations/webhooks/{webhook}/turn");
    shop.staff(Method::POST, &turn, json!({"on": true}))
        .await
        .ok();
    shop.staff(Method::POST, &again(row), json!({})).await.ok();
    receiver.answer(410, "");
    assert_eq!(work(&state).await, 1);
    let gone = shop.webhook_row(&webhook).await;
    assert_eq!(
        (&gone["status"], &gone["stopped_reason"]),
        (&json!("stopped"), &json!("gone"))
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_long_queue_holds_up_nobody_else() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    let (receiver, origin) = Receiver::listen(&mut state).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let other = Shop::open(&state, &control, "Other Shop", "other@example.com").await;
    let events = ["sale.created"];
    let (slow, _) = shop.webhook(&origin, &events, json!([])).await;
    let (stuck, _) = shop.webhook(&origin, &events, json!([])).await;
    let (quick, _) = shop.webhook(&origin, &events, json!([])).await;
    shop.run("UPDATE kawave_control.webhook_endpoints SET failing_since = now()")
        .await;
    let (well, _) = shop.webhook(&origin, &events, json!([])).await;
    let (far, _) = other.webhook(&origin, &events, json!([])).await;
    // How many wait for each address, and since when.
    for (of, address, many, minutes) in [
        (&shop, &slow, 50, 60),
        (&shop, &stuck, 50, 50),
        (&shop, &quick, 1, 2),
        (&shop, &well, 1, 1),
        (&other, &far, 1, 1),
    ] {
        sqlx::query(
            "WITH made AS (
                 INSERT INTO kawave_control.integration_events
                     (event_id, business_id, event_type, record_id, occurred_at, body, state)
                 SELECT $2 || '-' || n, $1, 'sale.created', 'x', now(), '{}', 'ready'
                   FROM generate_series(1, $3::int) n RETURNING event_id)
             INSERT INTO kawave_control.webhook_deliveries
                 (delivery_id, event_id, endpoint_id, business_id, next_try_at)
             SELECT 'dlv-' || event_id, event_id, $2, $1, now() - make_interval(mins => $4)
               FROM made",
        )
        .bind(&of.id)
        .bind(address)
        .bind(many)
        .bind(minutes)
        .execute(&control)
        .await
        .unwrap();
    }
    let in_state = async |address: &str, status: &str| -> i64 {
        sqlx::query_scalar(
            "SELECT count(*) FROM kawave_control.webhook_deliveries
              WHERE endpoint_id = $1 AND status = $2",
        )
        .bind(address)
        .bind(status)
        .fetch_one(&control)
        .await
        .unwrap()
    };
    let sender = crate::integrations::sender::Sender::new(&state.integrations).unwrap();

    // One place is free at a time: the shops take turns, then the addresses,
    // the one that answers before those that have been failing.
    let mut held = Vec::new();
    held.extend(sender.claim(&state, 2).await.unwrap());
    assert_eq!(in_state(&well, "sending").await, 1);
    for _ in 0..3 {
        held.extend(sender.claim(&state, 1).await.unwrap());
    }
    assert_eq!(held.len(), 5);
    assert_eq!(in_state(&far, "sending").await, 1);
    assert_eq!(in_state(&quick, "sending").await, 1);
    // A shop has four at once, however many wait.
    assert_eq!(sender.claim(&state, 12).await.unwrap().len(), 0);

    // One on its way when its address is turned off is not tried again.
    shop.staff(
        Method::POST,
        &format!("/api/integrations/webhooks/{quick}/turn"),
        json!({"on": false}),
    )
    .await
    .ok();
    receiver.answer(500, "");
    for one in held {
        sender.deliver(&state, one).await;
    }
    assert_eq!(in_state(&quick, "failed").await, 1);
    assert_eq!(in_state(&far, "waiting").await, 1);
    assert_eq!(in_state(&slow, "waiting").await, 50);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_app_subscribes_only_to_what_it_may_read() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    let (receiver, origin) = Receiver::listen(&mut state).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let (app_id, key) = shop.key(&["sales.read", "webhooks.manage"]).await;
    let (_, other_key) = shop.key(&["sales.read", "webhooks.manage"]).await;
    let ask = |events: Value| Some(json!({"url": origin, "events": events}));
    let path = "/api/v1/webhooks";

    shop.app(Method::POST, path, &key, ask(json!(["purchase.created"])))
        .await
        .refused(403, "insufficient_access");
    let made = shop
        .app(Method::POST, path, &key, ask(json!(["sale.created"])))
        .await;
    assert_eq!(made.status, StatusCode::CREATED);
    let made = made.ok();
    let id = made["id"].as_str().unwrap().to_string();
    assert!(made["secret"].as_str().unwrap().starts_with("whsec_"));
    let listed = shop.get(path, &key).await.ok();
    assert_eq!(listed["data"][0]["id"], id.as_str());
    assert!(listed["data"][0].get("secret").is_none());
    // Another app neither sees nor removes it.
    assert_eq!(shop.get(path, &other_key).await.ok()["data"], json!([]));
    let one = format!("{path}/{id}");
    shop.app(Method::DELETE, &one, &other_key, None)
        .await
        .refused(404, "not_found");
    let sample = shop
        .get("/api/v1/webhooks/samples/sale.created", &key)
        .await
        .ok();
    assert_eq!(sample[0]["data"]["lines"][0]["line"], 1);
    shop.get("/api/v1/webhooks/samples/item.created", &key)
        .await
        .refused(403, "insufficient_access");

    shop.trade().await;
    assert_eq!(work(&state).await, 1);
    let got = receiver.take().remove(0).json();
    // What the subscription sends has the shape of the sample.
    let fields = |value: &Value| -> std::collections::BTreeSet<String> {
        value.as_object().unwrap().keys().cloned().collect()
    };
    assert_eq!(fields(&got), fields(&sample[0]));
    assert!(fields(&sample[0]["data"]).is_superset(&fields(&got["data"])));

    // Taking the access away ends what it was told by it, and what still
    // waits for its address.
    shop.run(
        "UPDATE kawave_control.webhook_deliveries
            SET status = 'waiting', next_try_at = clock_timestamp()",
    )
    .await;
    shop.staff(
        Method::POST,
        &format!("/api/integrations/apps/{app_id}/update"),
        json!({"name": "n8n", "scopes": ["webhooks.manage"]}),
    )
    .await
    .ok();
    shop.staff(
        Method::POST,
        "/api/sales",
        json!({"idempotency_key": "app-sale-2", "period_id": "app-period",
               "party_id": "app-buyer",
               "lines": [{"kind": "accessory", "variant_id": "app-variant",
                          "quantity": "1", "unit_price": "25.00"}],
               "settlements": [{"method": "cash", "amount": "25.00"}]}),
    )
    .await
    .ok();
    assert_eq!(work(&state).await, 0);
    // Nor does one that comes back to the queue, by itself or by hand.
    shop.run(
        "UPDATE kawave_control.webhook_deliveries
            SET status = 'waiting', next_try_at = clock_timestamp()",
    )
    .await;
    assert_eq!(work(&state).await, 0);
    let closed: String =
        sqlx::query_scalar("SELECT delivery_id FROM kawave_control.webhook_deliveries LIMIT 1")
            .fetch_one(&control)
            .await
            .unwrap();
    shop.staff(
        Method::POST,
        &format!("/api/integrations/deliveries/{closed}/send-again"),
        json!({}),
    )
    .await
    .refused(409, "conflict");
    shop.app(Method::DELETE, &one, &key, None).await.ok();
    assert_eq!(shop.get(path, &key).await.ok()["data"], json!([]));

    // An address that leads inside is refused before anything is saved.
    for inside in [
        "https://127.0.0.1/x",
        "https://169.254.169.254/x",
        "http://example.com/x",
    ] {
        shop.staff(
            Method::POST,
            "/api/integrations/webhooks",
            json!({"name": "x", "url": inside, "events": ["sale.created"],
                   "proof": {"current_password": PASSWORD}}),
        )
        .await
        .refused(400, "validation_failed");
    }
}

/// One question to the assistant address, in the protocol of `version`.
async fn ask(shop: &Shop, key: &str, version: &str, method: &str, params: Value) -> Answer {
    let mut params = params;
    let name = params["name"].as_str().unwrap_or_default().to_string();
    let mut headers = vec![
        ("content-type", "application/json"),
        ("accept", "application/json, text/event-stream"),
        ("mcp-protocol-version", version),
    ];
    if version == "2026-07-28" {
        params["_meta"] = json!({
            "io.modelcontextprotocol/protocolVersion": version,
            "io.modelcontextprotocol/clientCapabilities": {}
        });
        headers.push(("mcp-method", method));
        if !name.is_empty() {
            headers.push(("mcp-name", &name));
        }
    }
    let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    shop.app_with(Method::POST, "/api/mcp", key, Some(body), &headers)
        .await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_assistant_reads_what_its_key_may_in_the_shops_own_currency() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (state, control) = console_state(&db).await;
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    sqlx::query(
        "UPDATE shop_settings SET country_code = 'KW', time_zone = 'Asia/Kuwait',
                base_currency = 'KWD', money_scale = 3 WHERE id = 1",
    )
    .execute(shop.pool())
    .await
    .unwrap();
    let traded = shop.trade().await;
    let (app_id, key) = shop.key(&EVERYTHING).await;
    let (_, stock_key) = shop.key(&["stock.read"]).await;

    let hello = ask(
        &shop,
        &key,
        "2025-06-18",
        "initialize",
        json!({"protocolVersion": "2025-06-18", "capabilities": {},
               "clientInfo": {"name": "test", "version": "1"}}),
    )
    .await
    .ok();
    assert_eq!(hello["result"]["protocolVersion"], "2025-06-18", "{hello}");
    assert_eq!(hello["result"]["serverInfo"]["name"], "kawave");

    let names = |list: &Value| -> Vec<String> {
        list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap().to_string())
            .collect()
    };
    for version in ["2025-06-18", "2026-07-28"] {
        let all = ask(&shop, &key, version, "tools/list", json!({}))
            .await
            .ok();
        assert_eq!(names(&all).len(), 13, "{all}");
        let few = ask(&shop, &stock_key, version, "tools/list", json!({}))
            .await
            .ok();
        assert_eq!(names(&few), ["get_shop", "list_items", "list_low_stock"]);

        let sale = ask(
            &shop,
            &key,
            version,
            "tools/call",
            json!({"name": "get_sale", "arguments": {"id": traded.sale}}),
        )
        .await
        .ok();
        let found = &sale["result"]["structuredContent"];
        assert_eq!(
            (&found["currency"], &found["total"]),
            (&json!("KWD"), &json!("45.000")),
            "{sale}"
        );
        assert_eq!(sale["result"]["isError"], false);
        let said: Value =
            serde_json::from_str(sale["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(&said, found);
    }

    // Every tool answers.
    for (name, arguments) in [
        ("get_shop", json!({})),
        ("get_sales_summary", json!({})),
        ("list_sales", json!({"search": "amina", "limit": 1})),
        ("list_items", json!({"search": "CASE-1"})),
        ("list_low_stock", json!({})),
        ("list_customers", json!({})),
        ("get_customer", json!({"id": "app-buyer"})),
        ("list_payments", json!({})),
        ("list_purchases", json!({})),
        ("get_purchase", json!({"id": traded.bill})),
        ("list_suppliers", json!({"search": "gulf"})),
    ] {
        let answer = ask(
            &shop,
            &key,
            "2025-06-18",
            "tools/call",
            json!({"name": name, "arguments": arguments}),
        )
        .await
        .ok();
        assert_eq!(answer["result"]["isError"], false, "{name} {answer}");
    }

    // A mistake is told in words; access the key lacks stays closed even when
    // the tool is named outright.
    for (key, name, arguments, words) in [
        (&key, "get_sale", json!({"id": "nothing"}), "Not found."),
        (&key, "list_sales", json!({"limit": 500}), "limit must be"),
        (&key, "get_sale", json!({}), "missing field `id`"),
        (&stock_key, "list_customers", json!({}), "not allowed"),
    ] {
        let answer = ask(
            &shop,
            key,
            "2026-07-28",
            "tools/call",
            json!({"name": name, "arguments": arguments}),
        )
        .await
        .ok();
        assert_eq!(answer["result"]["isError"], true, "{answer}");
        let text = answer["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains(words), "{text}");
    }

    let body = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}});
    let headers = [
        ("content-type", "application/json"),
        ("accept", "application/json, text/event-stream"),
    ];
    let foreign = [headers[0], headers[1], ("origin", "https://evil.example")];
    let answer = shop
        .app_with(Method::POST, "/api/mcp", &key, Some(body.clone()), &foreign)
        .await;
    assert_eq!(answer.status, StatusCode::FORBIDDEN);
    let stranger = shop
        .app_with(
            Method::POST,
            "/api/mcp",
            "kwv_x",
            Some(body.clone()),
            &headers,
        )
        .await;
    assert_eq!(stranger.headers["www-authenticate"], "Bearer");
    stranger.refused(401, "unauthenticated");
    let get = shop
        .app_with(Method::GET, "/api/mcp", &key, None, &headers[1..])
        .await;
    assert_eq!(get.status, StatusCode::METHOD_NOT_ALLOWED);

    // Removing the key ends it at once.
    shop.staff(
        Method::POST,
        &format!("/api/integrations/apps/{app_id}/remove"),
        json!({}),
    )
    .await
    .ok();
    shop.app_with(Method::POST, "/api/mcp", &key, Some(body), &headers)
        .await
        .refused(401, "unauthenticated");
}

const KAWAVE: &str = "https://kawave.test";
const RETURN_TO: &str = "https://tool.example/callback?from=kawave";
/// RFC 7636, appendix B.
const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE: &str = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

struct Client {
    id: String,
    secret: String,
}

impl Shop {
    async fn client(&self, scopes: &[&str]) -> Client {
        let made = self
            .staff(
                Method::POST,
                "/api/integrations/apps",
                json!({"kind": "client", "name": "Make", "scopes": scopes,
                       "redirect_uris": [RETURN_TO],
                       "proof": {"current_password": PASSWORD}}),
            )
            .await
            .ok();
        Client {
            id: made["app"]["app_id"].as_str().unwrap().into(),
            secret: made["secret"].as_str().unwrap().into(),
        }
    }

    /// A form to the token address, signed in by Basic header.
    async fn form(&self, path: &str, client: &Client, fields: &[(&str, &str)]) -> Answer {
        let basic = base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            format!("{}:{}", client.id, client.secret),
        );
        let body = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(fields)
            .finish();
        let request = Request::post(path)
            .header("authorization", format!("Basic {basic}"))
            .header("content-type", "application/x-www-form-urlencoded")
            .body(Body::from(body))
            .unwrap();
        let response = send(self.router.clone(), request).await;
        Answer {
            status: response.status(),
            headers: response.headers().clone(),
            body: json_body(response).await,
        }
    }

    async fn token(&self, client: &Client, fields: &[(&str, &str)]) -> Answer {
        self.form("/api/oauth/token", client, fields).await
    }

    /// The owner allows the app; the code in the address it returns to.
    async fn allow(&self, client: &Client, asked: Value) -> String {
        let onward = self.reply(client, asked, true).await;
        let url = url::Url::parse(&onward).unwrap();
        let fields: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert!(onward.starts_with(RETURN_TO), "{onward}");
        assert_eq!(fields["state"], "s&1", "{onward}");
        assert_eq!(fields["iss"], KAWAVE);
        fields["code"].clone()
    }

    async fn reply(&self, client: &Client, mut asked: Value, allow: bool) -> String {
        asked["client_id"] = json!(client.id);
        asked["response_type"] = json!("code");
        asked["state"] = json!("s&1");
        self.staff(
            Method::POST,
            "/api/integrations/connect",
            json!({"allow": allow, "asked": asked}),
        )
        .await
        .ok()["address"]
            .as_str()
            .unwrap()
            .to_string()
    }
}

#[track_caller]
fn no(answer: &Answer, status: u16, error: &str) {
    assert_eq!(
        (answer.status.as_u16(), answer.body["error"].as_str()),
        (status, Some(error)),
        "{}",
        answer.body
    );
}

fn text(body: &Value, field: &str) -> String {
    body[field].as_str().unwrap().to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn a_client_id_and_secret_open_what_the_owner_allowed_until_it_ends() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    state.integrations = crate::integrations::Integrations::from_lookup(|name| match name {
        "KHANECT_PUBLIC_APP_URL" => Some(KAWAVE.to_string()),
        "KHANECT_INTEGRATIONS_DISCOVERY" => Some("on".to_string()),
        _ => None,
    });
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let other = Shop::open(&state, &control, "Other Shop", "other@example.com").await;
    let client = shop.client(&["sales.read", "customers.write"]).await;

    // By itself, with what it was given.
    let grant = ("grant_type", "client_credentials");
    let given = shop.token(&client, &[grant]).await;
    assert_eq!(given.headers["cache-control"], "no-store");
    let given = given.ok();
    assert_eq!(
        (&given["token_type"], &given["expires_in"], &given["scope"]),
        (
            &json!("Bearer"),
            &json!(3600),
            &json!("sales.read customers.write")
        )
    );
    assert_eq!(given.get("refresh_token"), None);
    let own = text(&given, "access_token");
    let me = shop.get("/api/v1/me", &own).await.ok();
    assert_eq!(me["app"]["id"], client.id);
    shop.get("/api/v1/items", &own)
        .await
        .refused(403, "insufficient_access");
    let narrow = shop
        .token(
            &client,
            &[
                grant,
                ("scope", "customers.read stock.read"),
                ("client_id", &client.id),
            ],
        )
        .await
        .ok();
    assert_eq!(narrow["scope"], "customers.read");
    shop.get("/api/v1/sales", &text(&narrow, "access_token"))
        .await
        .refused(403, "insufficient_access");
    no(
        &shop.token(&client, &[grant, ("scope", "stock.read")]).await,
        400,
        "invalid_scope",
    );
    no(
        &shop.token(&client, &[("grant_type", "password")]).await,
        400,
        "unsupported_grant_type",
    );
    no(&shop.token(&client, &[]).await, 400, "invalid_request");
    no(
        &shop
            .token(&client, &[grant, ("resource", "https://else.example/")])
            .await,
        400,
        "invalid_target",
    );
    // A new name ends nothing.
    shop.staff(
        Method::POST,
        &format!("/api/integrations/apps/{}/update", client.id),
        json!({"name": "Make 2", "scopes": ["sales.read", "customers.write"],
               "redirect_uris": [RETURN_TO]}),
    )
    .await
    .ok();
    shop.get("/api/v1/customers", &text(&narrow, "access_token"))
        .await
        .ok();
    // A key is not a secret, and a secret is only its own app's.
    let (key_app, key) = shop.key(&["sales.read"]).await;
    for (id, secret) in [
        (key_app, key),
        (client.id.clone(), "kwv_secret_x".to_string()),
        (
            other.client(&["sales.read"]).await.id,
            client.secret.clone(),
        ),
    ] {
        let refused = shop.token(&Client { id, secret }, &[grant]).await;
        no(&refused, 401, "invalid_client");
        assert!(refused.headers.contains_key("www-authenticate"));
    }

    // Through the browser: what the owner sees, then the code.
    let question = shop
        .staff(
            Method::GET,
            &format!(
                "/api/integrations/connect?client_id={}&response_type=code&scope=sales.read+stock.read&code_challenge={CHALLENGE}&code_challenge_method=S256",
                client.id
            ),
            Value::Null,
        )
        .await
        .ok();
    let shop_name: String = sqlx::query_scalar("SELECT shop_name FROM shop_settings WHERE id = 1")
        .fetch_one(shop.pool())
        .await
        .unwrap();
    assert_eq!(
        question,
        json!({"name": "Make 2", "shop": shop_name, "scopes": ["sales.read"],
               "returns_to": "tool.example", "refused": null})
    );
    let asked = json!({"scope": "sales.read", "redirect_uri": RETURN_TO,
                       "code_challenge": CHALLENGE, "code_challenge_method": "S256",
                       "resource": format!("{KAWAVE}/api/mcp")});
    let exchange = ("grant_type", "authorization_code");
    let proof = ("code_verifier", VERIFIER);
    let code = shop.allow(&client, asked.clone()).await;
    let pair = shop
        .token(
            &client,
            &[
                exchange,
                ("code", &code),
                ("redirect_uri", RETURN_TO),
                proof,
            ],
        )
        .await
        .ok();
    let (access, refresh) = (text(&pair, "access_token"), text(&pair, "refresh_token"));
    shop.get("/api/v1/sales", &access).await.ok();
    shop.get("/api/v1/customers", &access)
        .await
        .refused(403, "insufficient_access");
    // The same refresh token works again, so two jobs at once do not end it.
    for _ in 0..2 {
        let next = shop
            .token(
                &client,
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
            )
            .await
            .ok();
        assert_eq!(text(&next, "refresh_token"), refresh);
        assert_eq!(next["scope"], "sales.read");
        shop.get("/api/v1/sales", &text(&next, "access_token"))
            .await
            .ok();
    }
    // A code used twice was copied: everything it gave ends. Tokens are
    // remembered for seconds, so the refresh token shows it.
    no(
        &shop
            .token(&client, &[exchange, ("code", &code), proof])
            .await,
        400,
        "invalid_grant",
    );
    no(
        &shop
            .token(
                &client,
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
            )
            .await,
        400,
        "invalid_grant",
    );

    // A wrong proof, no proof, another return address or another app.
    let stranger = shop.client(&["sales.read"]).await;
    let wrong = "x".repeat(43);
    for (who, fields) in [
        (&client, vec![("code_verifier", wrong.as_str())]),
        (&client, vec![]),
        (
            &client,
            vec![proof, ("redirect_uri", "https://tool.example/")],
        ),
        (&stranger, vec![proof]),
    ] {
        let code = shop.allow(&client, asked.clone()).await;
        let mut sent = vec![exchange, ("code", code.as_str())];
        sent.extend(fields);
        no(&shop.token(who, &sent).await, 400, "invalid_grant");
    }

    // Saying no, and asking wrongly, go back to the app; a return address
    // that was never saved, or another shop's app, goes nowhere.
    let declined = shop.reply(&client, asked.clone(), false).await;
    assert!(
        declined.contains("&error=access_denied&state=s%261"),
        "{declined}"
    );
    let mut plain = asked.clone();
    plain["code_challenge_method"] = json!("plain");
    let refused = shop.reply(&client, plain, true).await;
    assert!(refused.contains("&error=invalid_request&"), "{refused}");
    let connect = "/api/integrations/connect";
    shop.staff(
        Method::POST,
        connect,
        json!({"allow": true, "asked": {"client_id": client.id, "response_type": "code",
                                        "redirect_uri": "https://evil.example/"}}),
    )
    .await
    .refused(422, "integration_return_address");
    other
        .staff(
            Method::POST,
            connect,
            json!({"allow": true, "asked": {"client_id": client.id, "response_type": "code"}}),
        )
        .await
        .refused(404, "not_found");

    // The app may end its own connection.
    let code = shop.allow(&client, asked).await;
    let pair = shop
        .token(&client, &[exchange, ("code", &code), proof])
        .await
        .ok();
    let access = text(&pair, "access_token");
    shop.get("/api/v1/sales", &access).await.ok();
    let refresh = text(&pair, "refresh_token");
    let ended = shop
        .form("/api/oauth/revoke", &client, &[("token", &refresh)])
        .await;
    assert_eq!(ended.status, StatusCode::OK);
    shop.get("/api/v1/sales", &access)
        .await
        .refused(401, "unauthenticated");

    // A secret replaced while a request waits for the app opens nothing.
    let leaked = shop.client(&["sales.read"]).await;
    let mut replacing = control.begin().await.unwrap();
    for change in [
        "SELECT 1 FROM kawave_control.integration_apps WHERE app_id = $1 FOR UPDATE",
        "DELETE FROM kawave_control.integration_secrets WHERE app_id = $1",
    ] {
        sqlx::query(change)
            .bind(&leaked.id)
            .execute(&mut *replacing)
            .await
            .unwrap();
    }
    let asked = [grant];
    let late = shop.token(&leaked, &asked);
    let replaced = async {
        let waits = "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                      WHERE wait_event_type = 'Lock' AND query LIKE '%integration_apps%FOR SHARE%')";
        while !sqlx::query_scalar::<_, bool>(waits)
            .fetch_one(shop.pool())
            .await
            .unwrap()
        {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        replacing.commit().await.unwrap();
    };
    let (late, ()) = tokio::join!(late, replaced);
    no(&late, 401, "invalid_client");

    // Less access, a new secret and removal each end what was given.
    shop.get("/api/v1/sales", &own).await.ok();
    shop.staff(
        Method::POST,
        &format!("/api/integrations/apps/{}/update", client.id),
        json!({"name": "Make", "scopes": ["customers.read"], "redirect_uris": [RETURN_TO]}),
    )
    .await
    .ok();
    shop.get("/api/v1/sales", &own)
        .await
        .refused(401, "unauthenticated");
    let own = text(&shop.token(&client, &[grant]).await.ok(), "access_token");
    shop.get("/api/v1/customers", &own).await.ok();
    shop.staff(
        Method::POST,
        &format!("/api/integrations/apps/{}/remove", client.id),
        json!({}),
    )
    .await
    .ok();
    shop.get("/api/v1/customers", &own)
        .await
        .refused(401, "unauthenticated");
    no(&shop.token(&client, &[grant]).await, 401, "invalid_client");

    // A tool without a token is shown where to sign in.
    let hint = shop
        .app(Method::POST, "/api/mcp", "", Some(json!({})))
        .await;
    assert_eq!(
        hint.headers["www-authenticate"],
        "Bearer resource_metadata=\"https://kawave.test/.well-known/oauth-protected-resource/api/mcp\""
    );
    let resource = shop
        .get("/.well-known/oauth-protected-resource/api/mcp", "")
        .await
        .ok();
    assert_eq!(resource["resource"], "https://kawave.test/api/mcp");
    let server = shop
        .get("/.well-known/oauth-authorization-server", "")
        .await
        .ok();
    assert_eq!(server["issuer"], KAWAVE);
    assert_eq!(
        server["authorization_endpoint"],
        "https://kawave.test/connect"
    );
}

/// A shop with something to seal secrets with, and Resend's own secret.
const MAIL_SECRET: &str = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

fn with_secrets(state: &mut AppState) {
    let key = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [7u8; 32]);
    state.integrations = crate::integrations::Integrations::from_lookup(move |name| match name {
        "KHANECT_INTEGRATIONS_SEAL_KEY" => Some(key.clone()),
        "KHANECT_PUBLIC_APP_URL" => Some(KAWAVE.to_string()),
        "KHANECT_MAIL_WEBHOOK_SECRET" => Some(MAIL_SECRET.to_string()),
        _ => None,
    });
}

/// The headers a Standard Webhooks sender adds.
fn svix(secret: &str, id: &str, body: &str) -> Vec<(&'static str, String)> {
    let now = chrono::Utc::now().timestamp();
    let signed =
        crate::integrations::signing::signature(&[secret.to_string()], id, now, body.as_bytes());
    vec![
        ("svix-id", id.to_string()),
        ("svix-timestamp", now.to_string()),
        ("svix-signature", signed.unwrap()),
    ]
}

impl Shop {
    async fn incoming(&self, write: Value) -> (String, String) {
        let mut write = write;
        write["proof"] = json!({"current_password": PASSWORD});
        let made = self
            .staff(Method::POST, "/api/integrations/incoming", write)
            .await
            .ok();
        let address = made["address"].as_str().unwrap();
        let path = address.strip_prefix(KAWAVE).expect("the whole address");
        (
            made["incoming"]["hook_id"].as_str().unwrap().into(),
            path.to_string(),
        )
    }

    /// What an outside sender posts: no cookie and no key of ours.
    async fn send_in(&self, path: &str, headers: &[(&'static str, String)], body: &str) -> Answer {
        let mut request = Request::post(path).header("content-type", "application/json");
        for (name, value) in headers {
            request = request.header(*name, value);
        }
        let request = request.body(Body::from(body.to_string())).unwrap();
        let response = send(self.router.clone(), request).await;
        Answer {
            status: response.status(),
            headers: response.headers().clone(),
            body: if response.status() == StatusCode::NO_CONTENT {
                Value::Null
            } else {
                json_body(response).await
            },
        }
    }

    async fn incoming_row(&self, id: &str) -> Value {
        let page = self
            .staff(Method::GET, "/api/integrations", Value::Null)
            .await
            .ok();
        let rows = page["incoming"].as_array().unwrap().clone();
        rows.into_iter()
            .find(|row| row["hook_id"] == id)
            .unwrap_or(Value::Null)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn an_incoming_address_believes_only_its_sender_and_keeps_each_event_once() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    with_secrets(&mut state);
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let other = Shop::open(&state, &control, "Other Shop", "other@example.com").await;

    // The address comes first and the sender's secret later.
    shop.staff(
        Method::POST,
        "/api/integrations/incoming",
        json!({"name": "Resend", "check": {"kind": "standard"}}),
    )
    .await
    .refused(401, "unauthenticated");
    let (id, path) = shop
        .incoming(json!({"name": "Resend", "check": {"kind": "standard"}}))
        .await;
    assert_eq!(shop.incoming_row(&id).await["ready"], false);
    let secret = crate::integrations::signing::new_secret();
    let body = r#"{"type":"email.opened","data":{"n":1}}"#;
    let refused = shop
        .send_in(&path, &svix(&secret, "msg_1", body), body)
        .await;
    refused.refused(401, "integration_not_believed");
    let update = format!("/api/integrations/incoming/{id}/update");
    let with = |secret: &str, proof: Value| json!({"name": "Resend", "check": {"kind": "standard"}, "secret": secret, "proof": proof});
    let owner = json!({"current_password": PASSWORD});
    shop.staff(Method::POST, &update, with(&secret, json!({})))
        .await
        .refused(401, "unauthenticated");
    shop.staff(Method::POST, &update, with("not base64!", owner.clone()))
        .await
        .refused(400, "validation_failed");
    let row = shop
        .staff(Method::POST, &update, with(&secret, owner.clone()))
        .await
        .ok();
    assert_eq!(
        (&row["ready"], &row["refused_count"]),
        (&json!(true), &json!(0))
    );
    // Renaming alone keeps the secret and asks for nothing.
    shop.staff(
        Method::POST,
        &update,
        json!({"name": "Resend mail", "check": {"kind": "standard"}}),
    )
    .await
    .ok();

    // The same event twice is one; a changed body is nobody's.
    for _ in 0..2 {
        let answer = shop
            .send_in(&path, &svix(&secret, "msg_1", body), body)
            .await;
        assert_eq!(answer.ok(), json!({"received": true}));
    }
    shop.send_in(&path, &svix(&secret, "msg_2", body), "{}")
        .await
        .refused(401, "integration_not_believed");
    let row = shop.incoming_row(&id).await;
    assert_eq!(row["name"], "Resend mail");
    assert_eq!(row["refused_count"], 1);
    assert_eq!(row["last_refused_for"], "wrong_signature");
    assert!(row["last_received_at"].is_string());
    assert!(!row.to_string().contains(path.rsplit('/').next().unwrap()));

    // Read by the owner and by an app that may, in this shop only.
    let events = shop
        .staff(
            Method::GET,
            &format!("/api/integrations/incoming/{id}/events"),
            Value::Null,
        )
        .await
        .ok();
    assert_eq!(events.as_array().unwrap().len(), 1);
    assert_eq!(events[0]["type"], "email.opened");
    let event = events[0]["id"].as_str().unwrap().to_string();
    let detail = shop
        .staff(
            Method::GET,
            &format!("/api/integrations/incoming-events/{event}"),
            Value::Null,
        )
        .await
        .ok();
    assert_eq!(
        detail["body"],
        json!({"type": "email.opened", "data": {"n": 1}})
    );
    let (_, key) = shop.key(&["incoming.read"]).await;
    let list = shop.get("/api/v1/incoming", &key).await.ok();
    assert_eq!(list["data"][0]["id"], event);
    assert_eq!(list["data"][0]["address_name"], "Resend mail");
    let one = shop
        .get(&format!("/api/v1/incoming/{event}"), &key)
        .await
        .ok();
    assert_eq!(one["body"]["data"]["n"], 1);
    let (_, stranger) = other.key(&["incoming.read"]).await;
    other
        .get(&format!("/api/v1/incoming/{event}"), &stranger)
        .await
        .refused(404, "not_found");
    let (_, narrow) = shop.key(&["sales.read"]).await;
    shop.get("/api/v1/incoming", &narrow)
        .await
        .refused(403, "insufficient_access");

    // Meta's question and WooCommerce's, before anything is sent.
    let (_, signed) = shop
        .incoming(json!({"name": "WhatsApp", "secret": "app-secret",
            "check": {"kind": "signed_body", "header": "X-Hub-Signature-256", "encoding": "hex"}}))
        .await;
    let request = Request::get(format!(
        "{signed}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1158201444"
    ));
    let answer = send(shop.router.clone(), request.body(Body::empty()).unwrap()).await;
    assert_eq!(answer.status(), StatusCode::OK);
    let said = axum::body::to_bytes(answer.into_body(), 1_000).await;
    assert_eq!(said.unwrap(), "1158201444");
    shop.send_in(&signed, &[], "webhook_id=7").await.ok();
    shop.send_in(&signed, &[], "{}")
        .await
        .refused(401, "integration_not_believed");

    // Without a name for its events every one is kept, up to the limit.
    let (open, plain) = shop
        .incoming(json!({"name": "Door", "check": {"kind": "address"}}))
        .await;
    shop.send_in(&plain, &[], "opened=1").await.ok();
    shop.send_in(&plain, &[], "opened=1").await.ok();
    sqlx::query(
        "INSERT INTO kawave_control.incoming_events
             (incoming_id, hook_id, business_id, sender_event_id, body, received_at)
         SELECT 'old-' || n, hook_id, business_id, 'old-' || n, repeat('x', 20480),
                clock_timestamp() - n * interval '1 minute'
           FROM kawave_control.incoming_hooks, generate_series(1, 1100) n WHERE hook_id = $1",
    )
    .bind(&open)
    .execute(&control)
    .await
    .unwrap();
    shop.send_in(&plain, &[], "opened=1").await.ok();
    let kept: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.incoming_events WHERE hook_id = $1",
    )
    .bind(&open)
    .fetch_one(&control)
    .await
    .unwrap();
    assert_eq!(kept, 1_000);
    let binary = Request::post(&plain).body(Body::from(vec![0xff, 0x00]));
    let answer = send(shop.router.clone(), binary.unwrap()).await;
    assert_eq!(answer.status(), StatusCode::BAD_REQUEST);
    let large = "x".repeat(256 * 1024 + 1);
    let answer = Request::post(&plain).body(Body::from(large)).unwrap();
    let answer = send(shop.router.clone(), answer).await;
    assert_eq!(answer.status(), StatusCode::PAYLOAD_TOO_LARGE);

    // Off, a new address and removal each stop it at once.
    let turn = format!("/api/integrations/incoming/{open}/turn");
    shop.staff(Method::POST, &turn, json!({"on": false}))
        .await
        .ok();
    shop.send_in(&plain, &[], "x")
        .await
        .refused(404, "not_found");
    shop.staff(Method::POST, &turn, json!({"on": true}))
        .await
        .ok();
    let moved = shop
        .staff(
            Method::POST,
            &format!("/api/integrations/incoming/{open}/new-address"),
            json!({"proof": owner}),
        )
        .await
        .ok();
    shop.send_in(&plain, &[], "x")
        .await
        .refused(404, "not_found");
    let moved = moved["address"].as_str().unwrap().replace(KAWAVE, "");
    shop.send_in(&moved, &[], "x").await.ok();
    other
        .staff(
            Method::POST,
            &format!("/api/integrations/incoming/{open}/remove"),
            json!({}),
        )
        .await
        .refused(404, "not_found");
    shop.staff(
        Method::POST,
        &format!("/api/integrations/incoming/{open}/remove"),
        json!({}),
    )
    .await
    .ok();
    shop.send_in(&moved, &[], "x")
        .await
        .refused(404, "not_found");

    // Somebody's wrong addresses do not close a right one.
    let mut slowed = false;
    for _ in 0..40 {
        let wrong = shop.send_in("/api/hooks/in/not-an-address", &[], "x").await;
        slowed |= wrong.status == StatusCode::TOO_MANY_REQUESTS;
    }
    assert!(slowed);
    shop.send_in(&signed, &[], "webhook_id=7").await.ok();

    // One address may be written to 120 times a minute.
    let mut last = None;
    for _ in 0..121 {
        last = Some(shop.send_in(&signed, &[], "webhook_id=7").await);
    }
    let last = last.unwrap();
    last.refused(429, "rate_limited");
    assert!(last.headers.contains_key("retry-after"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn resend_tells_which_email_arrived_and_which_came_back() {
    let _guard = LIVE_DB.lock().await;
    let db = OwnedTestPostgres::spawn();
    let (mut state, control) = console_state(&db).await;
    with_secrets(&mut state);
    let shop = Shop::open(&state, &control, "Corner Shop", "owner@example.com").await;
    let business = shop.id.clone();
    for (id, status) in [("one", "provider_accepted"), ("two", "dispatching")] {
        sqlx::query(
            "INSERT INTO document_deliveries (id, business_id, document_id, actor_id,
                 idempotency_key, request_hash, snapshot_version, snapshot_checksum,
                 render_snapshot, input_checksum, template, template_version, paper,
                 recipient_email, purpose, status, provider_message_id, provider_accepted_at)
             VALUES ($1, $2, 'doc-1', 'a', $1, repeat('0', 64), 1, repeat('0', 64), '{}',
                 repeat('0', 64), 'simple', 1, 'a4', 'c@example.com', 'document', $3,
                 'mail-' || $1, now())",
        )
        .bind(id)
        .bind(&business)
        .bind(status)
        .execute(shop.lease.pool())
        .await
        .unwrap();
    }
    let news = |kind: &str, delivery: &str| {
        json!({"type": kind, "created_at": chrono::Utc::now().to_rfc3339(),
               "data": {"email_id": format!("mail-{delivery}"), "to": ["c@example.com"],
                        "tags": {"shop": business, "delivery": delivery}}})
        .to_string()
    };
    let tell = async |id: &str, body: &str| {
        shop.send_in("/api/hooks/mail", &svix(MAIL_SECRET, id, body), body)
            .await
    };
    let status = async |id: &str| -> String {
        sqlx::query_scalar("SELECT status FROM document_deliveries WHERE id = $1")
            .bind(id)
            .fetch_one(shop.lease.pool())
            .await
            .unwrap()
    };

    // Anybody else's word changes nothing.
    let delivered = news("email.delivered", "one");
    let fake = svix("whsec_AAAA", "evt_0", &delivered);
    shop.send_in("/api/hooks/mail", &fake, &delivered)
        .await
        .refused(401, "integration_not_believed");
    assert_eq!(status("one").await, "provider_accepted");

    let yes = StatusCode::NO_CONTENT;
    for _ in 0..2 {
        assert_eq!(tell("evt_1", &delivered).await.status, yes);
        assert_eq!(status("one").await, "delivered_confirmed");
    }
    assert_eq!(
        tell("evt_2", &news("email.bounced", "one")).await.status,
        yes
    );
    assert_eq!(status("one").await, "bounced");
    // Faster than our own note: sent again later.
    tell("evt_3", &news("email.delivered", "two"))
        .await
        .refused(503, "integration_not_ready");
    // Other mail and other news are taken without an effect.
    let untagged = json!({"type": "email.delivered", "created_at": "2026-12-28T00:00:00Z",
                          "data": {"email_id": "x"}});
    for body in [
        untagged.to_string(),
        news("email.opened", "two"),
        news("email.delivered", "missing"),
        news("email.delivered", "one").replace(&business, "no-such-shop"),
        "not json".to_string(),
    ] {
        assert_eq!(tell("evt_4", &body).await.status, yes, "{body}");
    }
    assert_eq!(status("two").await, "dispatching");
}

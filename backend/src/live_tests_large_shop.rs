//! Speed checks on a large fictional shop: about three years of a busy shop,
//! built in the test from `fixtures/large-shop/`. A few model documents are
//! posted through the API, then copied tens of thousands of times with the
//! database's own checks still on. See docs/development.md, "Speed checks".

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::PgPool;

use crate::bootstrap_owner;
use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};

const BASE: &str = include_str!("../fixtures/large-shop/base.sql");
const MODELS: &str = include_str!("../fixtures/large-shop/models.json");
const GROW: &str = include_str!("../fixtures/large-shop/grow.sql");
const PASSWORD: &str = "disposable-test-password";

async fn sign_in(router: &axum::Router) -> SessionCookies {
    let login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({ "username": "owner", "password": PASSWORD }),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK, "the owner signs in");
    cookies_from(&login)
}

async fn post_json(
    router: &axum::Router,
    path: &str,
    body: Value,
    cookies: &SessionCookies,
) -> Value {
    let response = send(
        router.clone(),
        json_request(Method::POST, path, body, Some(cookies), true),
    )
    .await;
    let status = response.status();
    let body = json_body(response).await;
    assert!(status.is_success(), "POST {path}: {status} {body}");
    body
}

/// Fills the `$date`, `$document:key` and `$device:key` places of a model.
fn filled(value: &Value, date: &str, posted: &BTreeMap<String, Value>) -> Value {
    match value {
        Value::String(text) if text == "$date" => json!(date),
        Value::String(text) if text.starts_with("$document:") => {
            posted[&text["$document:".len()..]]["id"].clone()
        }
        Value::String(text) if text.starts_with("$device:") => {
            posted[&text["$device:".len()..]]["lines"][0]["device_id"].clone()
        }
        Value::Array(items) => items
            .iter()
            .map(|item| filled(item, date, posted))
            .collect(),
        Value::Object(fields) => fields
            .iter()
            .map(|(key, field)| (key.clone(), filled(field, date, posted)))
            .collect(),
        other => other.clone(),
    }
}

/// Builds the shop at `scale` (1.0 is the full size) and returns how long the
/// copying took.
async fn build_large_shop(
    router: &axum::Router,
    pool: &PgPool,
    cookies: &SessionCookies,
    scale: f64,
) -> Duration {
    sqlx::raw_sql(BASE).execute(pool).await.unwrap();
    let date: String = sqlx::query_scalar(
        "SELECT ((clock_timestamp() AT TIME ZONE business_time_zone())::date - 1095)::text",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let models: Vec<Value> = serde_json::from_str(MODELS).unwrap();
    let mut posted = BTreeMap::new();
    for model in &models {
        let body = filled(&model["body"], &date, &posted);
        let document = post_json(router, model["path"].as_str().unwrap(), body, cookies).await;
        posted.insert(model["key"].as_str().unwrap().to_string(), document);
    }
    let ids: Value = posted
        .iter()
        .map(|(key, document)| (key.clone(), document["id"].clone()))
        .collect::<serde_json::Map<_, _>>()
        .into();

    // The routines are temporary, so defining and calling share a connection.
    let started = Instant::now();
    let mut connection = pool.acquire().await.unwrap();
    sqlx::raw_sql(GROW).execute(&mut *connection).await.unwrap();
    sqlx::query("CALL pg_temp.large_shop_grow($1::jsonb, $2::numeric)")
        .bind(ids.to_string())
        .bind(scale.to_string())
        .execute(&mut *connection)
        .await
        .unwrap();
    connection.close().await.unwrap();
    started.elapsed()
}

/// How many rows the shop has, by table.
async fn sizes(pool: &PgPool) -> BTreeMap<String, i64> {
    sqlx::query_as::<_, (String, i64)>(
        "SELECT 'items', count(*) FROM variants
         UNION ALL SELECT 'people', count(*) FROM parties
         UNION ALL SELECT 'phones', count(*) FROM devices
         UNION ALL SELECT 'documents', count(*) FROM documents
         UNION ALL SELECT 'sales', count(*) FROM documents WHERE doc_type = 'sale'
         UNION ALL SELECT 'ledger lines', count(*) FROM journal_lines
         UNION ALL SELECT 'stock history', count(*) FROM stock_cost_events",
    )
    .fetch_all(pool)
    .await
    .unwrap()
    .into_iter()
    .collect()
}

async fn account_balance(pool: &PgPool, role: &str) -> Decimal {
    sqlx::query_scalar(
        "SELECT coalesce(sum(l.debit_amount - l.credit_amount), 0)
           FROM journal_lines l JOIN accounts a ON a.id = l.account_id
          WHERE a.account_purpose = $1",
    )
    .bind(role)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// The copied shop must still agree with itself, the way a real one does.
async fn check_the_books(pool: &PgPool) {
    let unbalanced: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM (
             SELECT journal_id FROM journal_lines GROUP BY journal_id
             HAVING sum(debit_amount) <> sum(credit_amount)
         ) AS uneven",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(unbalanced, 0, "a journal does not balance");

    let (loose_value, phone_value): (Decimal, Decimal) = sqlx::query_as(
        "SELECT coalesce(sum(value_amount) FILTER (WHERE device_id IS NULL), 0),
                coalesce(sum(value_amount) FILTER (WHERE device_id IS NOT NULL), 0)
           FROM stock_cost_events",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(
        account_balance(pool, "inventory_accessory").await,
        loose_value
    );
    assert_eq!(account_balance(pool, "inventory_device").await, phone_value);
    let in_stock: Decimal = sqlx::query_scalar(
        "SELECT coalesce(sum(current_cost), 0) FROM devices WHERE status = 'available'",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(phone_value, in_stock, "phones in stock and their value");

    for (role, kind, sign) in [("ar", "receivable", 1), ("ap", "payable", -1)] {
        let open: Decimal = sqlx::query_scalar(
            "SELECT coalesce(sum(open_amount), 0) FROM subledger_entries WHERE entry_kind = $1",
        )
        .bind(kind)
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(
            account_balance(pool, role).await * Decimal::from(sign),
            open,
            "{kind}: the ledger and the open amounts differ"
        );
    }
    let short: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM (
             SELECT variant_id FROM stock_cost_events WHERE device_id IS NULL
              GROUP BY variant_id HAVING sum(quantity) < 0
         ) AS oversold",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    assert_eq!(short, 0, "an item was sold below zero");
}

/// One read the speed checks time.
struct Read {
    name: &'static str,
    path: String,
    /// The most the large shop may take, in milliseconds. Each limit is
    /// several times what a developer laptop measures, so only a large
    /// slow-down fails.
    limit: u64,
    /// Whether the answer should take about as long in any size of shop. Such
    /// a read is also timed on a small shop and compared.
    steady: bool,
}

/// A page or lookup that should not slow down as the shop grows.
fn steady(name: &'static str, path: impl Into<String>) -> Read {
    Read {
        name,
        path: path.into(),
        limit: 1_000,
        steady: true,
    }
}

/// A read that returns or adds up the whole shop, so it grows with it.
fn whole(name: &'static str, path: impl Into<String>) -> Read {
    Read {
        name,
        path: path.into(),
        limit: 2_000,
        steady: false,
    }
}

/// A read measured slow on the large shop and recorded in the backlog as
/// PERF-4 (docs/status.md). Its limit only stops it getting much worse; when
/// it is fixed, make it `steady`.
fn known_slow(name: &'static str, path: impl Into<String>, limit: u64) -> Read {
    Read {
        name,
        path: path.into(),
        limit,
        steady: false,
    }
}

/// A steady read or posting on the large shop may take this many times the
/// small shop's time, plus the allowance, before it fails.
const STEADY_TIMES: u32 = 20;
const STEADY_ALLOWANCE: Duration = Duration::from_millis(150);
/// The growth ratio is only asserted when `KAWAVE_PERF_STRICT=1`: parallel CI
/// lanes share a host, so a ratio of two short timings flakes there. The
/// absolute limits always apply.
fn perf_strict() -> bool {
    std::env::var("KAWAVE_PERF_STRICT").is_ok_and(|value| value == "1")
}
const POSTING_LIMIT: u64 = 2_000;

/// The reads a busy day makes, in the order the screens make them.
async fn reads(pool: &PgPool) -> Vec<Read> {
    let busiest_account: String = sqlx::query_scalar(
        "SELECT account_id FROM journal_lines GROUP BY account_id ORDER BY count(*) DESC LIMIT 1",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let busiest_customer: String = sqlx::query_scalar(
        "SELECT party_id FROM documents WHERE doc_type = 'sale' AND party_id IS NOT NULL
          GROUP BY party_id ORDER BY count(*) DESC, party_id LIMIT 1",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let (number, imei): (String, String) = sqlx::query_as(
        "SELECT (SELECT max(doc_number) FROM documents WHERE doc_type = 'sale'),
                (SELECT max(value) FROM device_identifiers)",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let deep_sales: i64 = sqlx::query_scalar(
        "SELECT LEAST(count(*) / 2, 100000) FROM documents WHERE doc_type = 'sale'",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let deep_customers: i64 =
        sqlx::query_scalar("SELECT count(*) / 2 FROM parties WHERE is_customer")
            .fetch_one(pool)
            .await
            .unwrap();
    vec![
        steady("Home summary", "/api/home-summary"),
        whole("Sell: everything the till loads", "/api/pos/sell-bootstrap"),
        steady(
            "Sales: first page",
            "/api/documents/page?scope=sale&limit=50",
        ),
        steady(
            "Sales: a deep page",
            format!("/api/documents/page?scope=sale&limit=50&offset={deep_sales}"),
        ),
        known_slow(
            "Sales: search by number",
            format!("/api/documents/page?scope=sale&limit=50&search={number}"),
            8_000,
        ),
        known_slow(
            "Sales: unpaid only",
            "/api/documents/page?scope=sale&limit=50&payment_state=open",
            8_000,
        ),
        known_slow(
            "Sales: summary cards",
            "/api/documents/sales-summary",
            8_000,
        ),
        steady(
            "Purchases: first page",
            "/api/documents/page?scope=purchases&limit=50",
        ),
        steady("Items: brands", "/api/catalog/brands/register?limit=50"),
        steady(
            "Items: models, first page",
            "/api/catalog/models/register?limit=50",
        ),
        steady(
            "Items: models, search",
            "/api/catalog/models/register?limit=50&search=charger",
        ),
        whole("Items: every item", "/api/variants"),
        steady("Phones: first page", "/api/devices/page?limit=50"),
        steady(
            "Phones: in stock",
            "/api/devices/page?limit=50&status=available",
        ),
        steady(
            "Phones: find by IMEI",
            format!("/api/devices/page?imei={imei}"),
        ),
        steady("Customers: first page", "/api/parties/customers?limit=50"),
        steady(
            "Customers: a deep page",
            format!("/api/parties/customers?limit=50&offset={deep_customers}"),
        ),
        steady(
            "Customers: search",
            "/api/parties/customers?limit=50&search=layla",
        ),
        steady(
            "Customers: who owes",
            "/api/parties/customers?limit=50&balance=owing",
        ),
        steady("Suppliers: first page", "/api/parties/suppliers?limit=50"),
        whole("People: everyone", "/api/parties"),
        whole(
            "Customer statement",
            format!("/api/parties/{busiest_customer}/statement"),
        ),
        steady(
            "Stock history: first page",
            "/api/inventory/stock-movements?limit=50",
        ),
        known_slow(
            "Stock history: search",
            format!("/api/inventory/stock-movements?limit=50&search={number}"),
            5_000,
        ),
        whole("Report: trial balance", "/api/reports/trial-balance"),
        whole(
            "Report: general ledger",
            format!("/api/reports/general-ledger?account_id={busiest_account}"),
        ),
        whole("Report: profit and loss", "/api/reports/profit-and-loss"),
        whole("Report: balance sheet", "/api/reports/balance-sheet"),
        known_slow(
            "Report: stock valuation",
            "/api/reports/stock-valuation",
            5_000,
        ),
        whole("Report: who owes", "/api/reports/ar"),
    ]
}

/// The fastest of three tries, so one slow moment on a busy laptop does not
/// decide the result.
async fn fastest(router: &axum::Router, cookies: &SessionCookies, path: &str) -> Duration {
    let mut best = Duration::MAX;
    for _ in 0..3 {
        let started = Instant::now();
        let response = get_authed(router.clone(), path, cookies).await;
        let status = response.status();
        let body = json_body(response).await;
        best = best.min(started.elapsed());
        assert_eq!(status, StatusCode::OK, "GET {path}: {body}");
    }
    best
}

/// Posts one new sale and one new purchase dated today and returns how long
/// each took.
async fn post_today(router: &axum::Router, cookies: &SessionCookies, tag: &str) -> [Duration; 2] {
    let sale = json!({
        "idempotency_key": format!("large-speed-sale-{tag}"),
        "period_id": "large-period",
        "lines": [{ "kind": "accessory", "variant_id": "large-item-1",
                    "quantity": "1", "unit_price": "9.50" }],
        "settlements": [{ "method": "bank_transfer", "amount": "9.50" }]
    });
    let purchase = json!({
        "idempotency_key": format!("large-speed-purchase-{tag}"),
        "period_id": "large-period",
        "party_id": "large-supplier-1",
        "source": "supplier",
        "accessories": [{ "variant_id": "large-item-1", "quantity": "10", "unit_cost": "4.00" }],
        "settlements": [{ "method": "bank_transfer", "amount": "40.00" }]
    });
    let started = Instant::now();
    post_json(router, "/api/sales", sale, cookies).await;
    let sold = started.elapsed();
    let started = Instant::now();
    post_json(router, "/api/purchases", purchase, cookies).await;
    [sold, started.elapsed()]
}

/// A shop at `scale`, timed: every read by name, then the two postings.
async fn timed_shop(scale: f64) -> (BTreeMap<&'static str, Duration>, Vec<Read>) {
    let postgres = OwnedTestPostgres::spawn();
    let (router, pool) = postgres.router().await;
    bootstrap_owner(&pool, "owner", PASSWORD).await.unwrap();
    wait_until_ready(&router).await;
    let cookies = sign_in(&router).await;
    let took = build_large_shop(&router, &pool, &cookies, scale).await;
    println!(
        "shop at scale {scale}: copied in {took:.1?}; {:?}",
        sizes(&pool).await
    );
    check_the_books(&pool).await;

    let reads = reads(&pool).await;
    let mut times = BTreeMap::new();
    for read in &reads {
        times.insert(read.name, fastest(&router, &cookies, &read.path).await);
    }
    // The first posting also warms the connection; the second is the measure.
    post_today(&router, &cookies, "warm").await;
    let [sold, bought] = post_today(&router, &cookies, "timed").await;
    times.insert("Post a sale", sold);
    times.insert("Post a purchase", bought);
    check_the_books(&pool).await;
    (times, reads)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
async fn large_shop_stays_fast() {
    let _guard = LIVE_DB.lock().await;
    let scale: f64 = std::env::var("KAWAVE_LARGE_SHOP_SCALE")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(1.0);
    let (small, _) = timed_shop(0.02).await;
    let (large, reads) = timed_shop(scale).await;

    let strict = perf_strict();
    let mut slow = Vec::new();
    let mut check = |name: &str, limit: u64, steady: bool| {
        let took = large[name];
        let small_took = small[name];
        println!("{name:<34} small {small_took:>8.1?}  large {took:>8.1?}");
        if took > Duration::from_millis(limit) {
            slow.push(format!("{name}: took {took:.0?}, the limit is {limit} ms"));
        }
        let ratio_exceeded = steady && took > small_took * STEADY_TIMES + STEADY_ALLOWANCE;
        if ratio_exceeded && !strict {
            eprintln!(
                "{name}: large {took:.0?} vs small {small_took:.0?} exceeds the growth ratio; \
                 not asserted without KAWAVE_PERF_STRICT=1"
            );
        }
        if ratio_exceeded && strict {
            slow.push(format!(
                "{name}: took {took:.0?} on the large shop and {small_took:.0?} on a small one; \
                 it should not grow with the shop"
            ));
        }
    };
    for read in &reads {
        check(read.name, read.limit, read.steady);
    }
    check("Post a sale", POSTING_LIMIT, true);
    check("Post a purchase", POSTING_LIMIT, true);
    assert!(
        slow.is_empty(),
        "slow on the large shop:\n  {}",
        slow.join("\n  ")
    );
}

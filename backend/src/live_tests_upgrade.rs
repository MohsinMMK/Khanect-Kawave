//! Upgrading a saved older shop. Each saved shop in `fixtures/upgrade/` is a
//! fictional shop as an earlier release left it: parties, catalog, purchases,
//! sales, a receipt, one open and one closed period. The test restores it,
//! upgrades it the way API startup does, and checks that nothing a shop keeps
//! changed, that upgrading twice changes nothing more, and that the upgraded
//! shop still signs in, reads its registers and posts a new sale.
//!
//! A release that adds a migration adds a saved shop at the release before
//! it; older saved shops stay. See docs/development.md, "Upgrade tests".

use std::collections::BTreeMap;

use axum::http::{Method, StatusCode};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::{Connection, PgPool};

use crate::test_support::{
    LIVE_DB, OwnedTestPostgres, SessionCookies, cookies_from, get_authed, json_body, json_request,
    send, wait_until_ready,
};
use crate::{AppState, DatabaseState, app, connect_database, ensure_control_schema, migrate, seed};

struct SavedShop {
    /// The last business migration the saved shop had applied.
    business_migration: i64,
    sql: &'static str,
    owner: &'static str,
    /// A test-only password, the same one every disposable test owner uses.
    password: &'static str,
}

const SAVED_SHOPS: &[SavedShop] = &[
    SavedShop {
        business_migration: 98,
        sql: include_str!("../fixtures/upgrade/shop-0098.sql"),
        owner: "sandbox_owner",
        password: "disposable-test-password",
    },
    SavedShop {
        business_migration: 113,
        sql: include_str!("../fixtures/upgrade/shop-0113.sql"),
        owner: "sandbox_owner",
        password: "disposable-test-password",
    },
    SavedShop {
        business_migration: 114,
        sql: include_str!("../fixtures/upgrade/shop-0114.sql"),
        owner: "sandbox_owner",
        password: "disposable-test-password",
    },
    SavedShop {
        business_migration: 126,
        sql: include_str!("../fixtures/upgrade/shop-0126.sql"),
        owner: "sandbox_owner",
        password: "disposable-test-password",
    },
    SavedShop {
        business_migration: 135,
        sql: include_str!("../fixtures/upgrade/shop-0135.sql"),
        owner: "sandbox_owner",
        password: "disposable-test-password",
    },
    SavedShop {
        business_migration: 137,
        sql: include_str!("../fixtures/upgrade/shop-0137.sql"),
        owner: "sandbox_owner",
        password: "disposable-test-password",
    },
];

/// Tables whose saved rows an upgrade is allowed to change, each with the
/// migration that changes them and the reason; a shop saved after that
/// migration may not change there. Anything else that changes fails the test.
const ALLOWED_CHANGES: &[(&str, i64, &str)] = &[(
    "public.accounts",
    122,
    "0122 adds the Tips owed to staff and Service charge income accounts",
)];

/// The two migration ledgers grow on every upgrade; their old rows are
/// checked on their own.
const LEDGERS: [&str; 2] = [
    "public._sqlx_migrations",
    "kawave_control.control_schema_migrations",
];

#[derive(Debug, Clone, PartialEq, Eq)]
struct TableFacts {
    columns: Vec<String>,
    rows: i64,
    content: String,
}

type Facts = BTreeMap<String, TableFacts>;

fn quoted(identifier: &str) -> String {
    format!("\"{}\"", identifier.replace('"', "\"\""))
}

async fn columns_of(pool: &PgPool, schema: &str, table: &str) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT column_name::text FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = $2 ORDER BY column_name",
    )
    .bind(schema)
    .bind(table)
    .fetch_all(pool)
    .await
    .unwrap()
}

/// Row count and a fingerprint of every row of one table, over `columns`.
async fn table_facts(pool: &PgPool, schema: &str, table: &str, columns: Vec<String>) -> TableFacts {
    let row = columns
        .iter()
        .map(|column| format!("{}::text", quoted(column)))
        .collect::<Vec<_>>()
        .join(", ");
    let (rows, content): (i64, String) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT count(*), coalesce(md5(string_agg(fingerprint, '' ORDER BY fingerprint)), '')
           FROM (SELECT md5(ROW({row})::text) AS fingerprint
                   FROM {}.{}) saved",
        quoted(schema),
        quoted(table)
    )))
    .fetch_one(pool)
    .await
    .unwrap_or_else(|error| panic!("read {schema}.{table}: {error}"));
    TableFacts {
        columns,
        rows,
        content,
    }
}

/// Everything the shop holds, table by table, in both the shop's own tables
/// and the control tables.
async fn all_facts(pool: &PgPool) -> Facts {
    let tables: Vec<(String, String)> = sqlx::query_as(
        "SELECT table_schema::text, table_name::text FROM information_schema.tables
          WHERE table_schema IN ('public', 'kawave_control') AND table_type = 'BASE TABLE'
          ORDER BY 1, 2",
    )
    .fetch_all(pool)
    .await
    .unwrap();
    let mut facts = Facts::new();
    for (schema, table) in tables {
        let name = format!("{schema}.{table}");
        if LEDGERS.contains(&name.as_str()) {
            continue;
        }
        let columns = columns_of(pool, &schema, &table).await;
        facts.insert(name, table_facts(pool, &schema, &table, columns).await);
    }
    facts
}

/// The same tables and columns as `saved`, read again after the upgrade, so
/// a new column or a new table is not mistaken for a change. A table or
/// column that is gone is reported as one.
async fn facts_like(pool: &PgPool, saved: &Facts) -> BTreeMap<String, Result<TableFacts, String>> {
    let mut facts = BTreeMap::new();
    for (name, before) in saved {
        let (schema, table) = name.split_once('.').unwrap();
        let now = columns_of(pool, schema, table).await;
        let gone: Vec<&String> = before
            .columns
            .iter()
            .filter(|column| !now.contains(column))
            .collect();
        let read = if now.is_empty() {
            Err("the table is gone".to_string())
        } else if !gone.is_empty() {
            Err(format!("columns are gone: {gone:?}"))
        } else {
            Ok(table_facts(pool, schema, table, before.columns.clone()).await)
        };
        facts.insert(name.clone(), read);
    }
    facts
}

#[derive(Debug, PartialEq, Eq)]
struct Books {
    debit: Decimal,
    credit: Decimal,
    /// Quantity and value on hand per item, from the stock cost history.
    stock: BTreeMap<String, (Decimal, Decimal)>,
    /// Number, kind and state of every document.
    documents: Vec<(String, String, String)>,
    /// What each customer and supplier owes or is owed.
    party_balances: BTreeMap<String, Decimal>,
}

async fn books(pool: &PgPool) -> Books {
    let (debit, credit): (Decimal, Decimal) = sqlx::query_as(
        "SELECT coalesce(sum(debit_amount), 0), coalesce(sum(credit_amount), 0)
           FROM public.journal_lines",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let stock: Vec<(String, Decimal, Decimal)> = sqlx::query_as(
        "SELECT v.sku, sum(e.quantity), sum(e.value_amount)
           FROM public.stock_cost_events e JOIN public.variants v ON v.id = e.variant_id
          GROUP BY v.sku",
    )
    .fetch_all(pool)
    .await
    .unwrap();
    let documents = sqlx::query_as(
        "SELECT doc_number, doc_type, status FROM public.documents ORDER BY doc_number, id",
    )
    .fetch_all(pool)
    .await
    .unwrap();
    let party_balances: Vec<(String, Decimal)> = sqlx::query_as(
        "SELECT p.display_name, sum(l.debit_amount - l.credit_amount)
           FROM public.journal_lines l JOIN public.parties p ON p.id = l.party_id
          GROUP BY p.display_name",
    )
    .fetch_all(pool)
    .await
    .unwrap();
    Books {
        debit,
        credit,
        stock: stock
            .into_iter()
            .map(|(sku, quantity, value)| (sku, (quantity, value)))
            .collect(),
        documents,
        party_balances: party_balances.into_iter().collect(),
    }
}

/// Applied migrations as the ledger records them: version and checksum.
async fn ledger(pool: &PgPool, table: &str) -> Vec<(i64, Vec<u8>)> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT version, checksum FROM {table} WHERE success ORDER BY version"
    )))
    .fetch_all(pool)
    .await
    .unwrap()
}

/// A migration a shop has already applied must never be edited: the saved
/// shop remembers the bytes it ran.
fn assert_never_edited(what: &str, applied: &[(i64, Vec<u8>)], migrator: &sqlx::migrate::Migrator) {
    for (version, checksum) in applied {
        let current = migrator
            .iter()
            .find(|migration| migration.version == *version)
            .unwrap_or_else(|| panic!("{what} migration {version} was deleted"));
        assert_eq!(
            current.checksum.as_ref(),
            checksum.as_slice(),
            "{what} migration {version} was edited after a shop applied it; \
             add a new migration instead"
        );
    }
}

fn pool_for(url: &str) -> PgPool {
    let DatabaseState::Configured(pool) = connect_database(Some(url)) else {
        panic!("test database URL must parse");
    };
    pool
}

/// What API startup and the bootstrap tool run, in the same order.
async fn upgrade(url: &str, pool: &PgPool) {
    ensure_control_schema(url).await.expect("control upgrade");
    migrate(pool).await.expect("business upgrade");
    seed(pool).await.expect("seed after upgrade");
}

async fn get_json(router: &axum::Router, path: &str, cookies: &SessionCookies) -> Value {
    let response = get_authed(router.clone(), path, cookies).await;
    let status = response.status();
    let body = json_body(response).await;
    assert_eq!(status, StatusCode::OK, "GET {path}: {body}");
    body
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

fn rows(body: &Value) -> &Vec<Value> {
    body.as_array()
        .or_else(|| body["items"].as_array())
        .or_else(|| body["rows"].as_array())
        .unwrap_or_else(|| panic!("a list: {body}"))
}

/// The open period that holds the shop's today, opened through the API when
/// the saved one has ended.
async fn period_for_today(
    router: &axum::Router,
    pool: &PgPool,
    cookies: &SessionCookies,
) -> String {
    let (today, first, last, name): (String, String, String, String) = sqlx::query_as(
        "SELECT today::text, date_trunc('month', today)::date::text,
                (date_trunc('month', today) + interval '1 month - 1 day')::date::text,
                'Upgrade ' || to_char(today, 'YYYY-MM')
           FROM (SELECT (now() AT TIME ZONE public.business_time_zone())::date AS today) clock",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let periods = get_json(router, "/api/periods", cookies).await;
    if let Some(period) = rows(&periods).iter().find(|period| {
        period["status"] == "open"
            && period["starts_on"].as_str().unwrap() <= today.as_str()
            && today.as_str() <= period["ends_on"].as_str().unwrap()
    }) {
        return period["id"].as_str().unwrap().to_string();
    }
    let created = post_json(
        router,
        "/api/periods",
        json!({ "name": name, "starts_on": first, "ends_on": last }),
        cookies,
    )
    .await;
    created["id"].as_str().unwrap().to_string()
}

async fn upgrade_saved_shop(shop: &SavedShop) {
    let postgres = OwnedTestPostgres::spawn();
    postgres.wait_until_accepting();

    // The saved shop sets its own session settings, so it gets a connection
    // of its own that is closed afterwards.
    let mut restore = sqlx::PgConnection::connect(&postgres.url)
        .await
        .expect("connect to restore the saved shop");
    sqlx::raw_sql(shop.sql)
        .execute(&mut restore)
        .await
        .expect("restore the saved shop");
    restore.close().await.ok();

    let pool = pool_for(&postgres.url);
    let business_ledger = ledger(&pool, LEDGERS[0]).await;
    let control_ledger = ledger(&pool, LEDGERS[1]).await;
    assert_eq!(
        business_ledger.last().map(|(version, _)| *version),
        Some(shop.business_migration),
        "the saved shop is at the release it is named for"
    );
    assert_never_edited(
        "business",
        &business_ledger,
        &sqlx::migrate!("./migrations"),
    );
    assert_never_edited(
        "control",
        &control_ledger,
        &sqlx::migrate!("./control_migrations"),
    );

    let saved_facts = all_facts(&pool).await;
    let saved_books = books(&pool).await;
    assert_eq!(saved_books.debit, saved_books.credit, "saved books balance");
    assert!(
        saved_books.debit > Decimal::ZERO,
        "the saved shop has postings"
    );
    assert!(!saved_books.stock.is_empty(), "the saved shop has stock");
    for table in [
        "public.documents",
        "public.document_render_snapshots",
        "public.journal_lines",
        "public.stock_cost_events",
        "public.allocations",
        "public.parties",
        "public.variants",
        "public.devices",
    ] {
        assert!(
            saved_facts[table].rows > 0,
            "the saved shop has rows in {table}"
        );
    }
    let closed_periods: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM public.accounting_periods WHERE status = 'closed'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(closed_periods > 0, "the saved shop has a closed period");

    upgrade(&postgres.url, &pool).await;

    let latest: i64 =
        sqlx::query_scalar("SELECT max(version) FROM public._sqlx_migrations WHERE success")
            .fetch_one(&pool)
            .await
            .unwrap();
    let newest = sqlx::migrate!("./migrations")
        .iter()
        .map(|migration| migration.version)
        .max()
        .unwrap();
    assert_eq!(latest, newest, "the shop reached the newest migration");
    assert_eq!(
        ledger(&pool, LEDGERS[0]).await[..business_ledger.len()],
        business_ledger[..],
        "the upgrade left the record of earlier migrations alone"
    );

    let upgraded = facts_like(&pool, &saved_facts).await;
    let mut changed = Vec::new();
    let mut allowed_and_changed = Vec::new();
    for (table, before) in &saved_facts {
        let difference = match &upgraded[table] {
            Ok(after) if after == before => continue,
            Ok(after) => format!(
                "{table}: {} rows before, {} after; saved rows {}",
                before.rows,
                after.rows,
                if after.content == before.content {
                    "the same"
                } else {
                    "differ"
                }
            ),
            Err(problem) => format!("{table}: {problem}"),
        };
        if ALLOWED_CHANGES
            .iter()
            .any(|(allowed, since, _)| allowed == table && shop.business_migration < *since)
        {
            allowed_and_changed.push(table.as_str());
        } else {
            changed.push(difference);
        }
    }
    assert!(
        changed.is_empty(),
        "upgrading from {} changed saved data:\n{}",
        shop.business_migration,
        changed.join("\n")
    );
    for (table, since, reason) in ALLOWED_CHANGES {
        if shop.business_migration >= *since {
            continue;
        }
        assert!(
            allowed_and_changed.contains(table),
            "{table} is listed as allowed to change ({reason}) but did not; remove it"
        );
    }
    assert_eq!(
        books(&pool).await,
        saved_books,
        "books and stock after upgrade"
    );

    // Upgrading an upgraded shop is every later restart: nothing may move.
    let once = all_facts(&pool).await;
    let ledger_once = ledger(&pool, LEDGERS[0]).await;
    upgrade(&postgres.url, &pool).await;
    assert_eq!(
        all_facts(&pool).await,
        once,
        "a second upgrade changes nothing"
    );
    assert_eq!(ledger(&pool, LEDGERS[0]).await, ledger_once);

    // The upgraded shop in use.
    let router = app(AppState::for_tests(DatabaseState::Configured(pool.clone())));
    wait_until_ready(&router).await;
    let login = send(
        router.clone(),
        json_request(
            Method::POST,
            "/api/auth/login",
            json!({ "username": shop.owner, "password": shop.password }),
            None,
            true,
        ),
    )
    .await;
    assert_eq!(login.status(), StatusCode::OK, "the saved owner signs in");
    let cookies = cookies_from(&login);

    let parties = get_json(&router, "/api/parties", &cookies).await;
    assert_eq!(
        rows(&parties).len() as i64,
        saved_facts["public.parties"].rows
    );
    let variants = get_json(&router, "/api/variants", &cookies).await;
    assert_eq!(
        rows(&variants).len() as i64,
        saved_facts["public.variants"].rows
    );
    let documents = get_json(&router, "/api/documents", &cookies).await;
    let listed: Vec<&str> = rows(&documents)
        .iter()
        .map(|document| document["doc_number"].as_str().unwrap())
        .collect();
    for (number, _, _) in &saved_books.documents {
        assert!(listed.contains(&number.as_str()), "{number} is listed");
    }
    let invoice = rows(&documents)
        .iter()
        .find(|document| document["doc_number"] == "KW-SI-00000001")
        .expect("the first saved invoice");
    let opened = get_json(
        &router,
        &format!("/api/documents/{}", invoice["id"].as_str().unwrap()),
        &cookies,
    )
    .await;
    assert_eq!(opened["doc_number"], "KW-SI-00000001");
    let trial = get_json(&router, "/api/reports/trial-balance", &cookies).await;
    assert_eq!(trial["total_debit"], trial["total_credit"]);
    assert_eq!(
        trial["total_debit"]
            .as_str()
            .unwrap()
            .parse::<Decimal>()
            .unwrap(),
        trial["total_credit"]
            .as_str()
            .unwrap()
            .parse::<Decimal>()
            .unwrap(),
    );

    // A new cash sale of an item the saved shop bought and never sold.
    let period = period_for_today(&router, &pool, &cookies).await;
    let item = rows(&variants)
        .iter()
        .find(|variant| variant["sku"] == "DEMO-007")
        .expect("the saved accessory");
    let sale = post_json(
        &router,
        "/api/sales",
        json!({
            "idempotency_key": format!("upgrade-sale-{}", shop.business_migration),
            "period_id": period,
            "party_id": null,
            "discount_amount": "0.00",
            "lines": [{
                "kind": "accessory",
                "variant_id": item["id"],
                "quantity": "1",
                "unit_price": "15.00",
            }],
            "settlements": [{ "method": "cash", "amount": "15.00" }],
        }),
        &cookies,
    )
    .await;
    assert!(
        !saved_books
            .documents
            .iter()
            .any(|(number, _, _)| sale["doc_number"] == number.as_str()),
        "the new sale continues the saved numbering: {}",
        sale["doc_number"]
    );
    let after_sale = books(&pool).await;
    assert_eq!(
        after_sale.debit, after_sale.credit,
        "books balance after the sale"
    );
    assert!(after_sale.debit > saved_books.debit, "the sale posted");
    assert_eq!(
        after_sale.stock["DEMO-007"].0,
        saved_books.stock["DEMO-007"].0 - Decimal::ONE,
        "one piece left the shelf"
    );
    assert_eq!(after_sale.documents.len(), saved_books.documents.len() + 1);

    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "needs Docker; run focused test only"]
async fn saved_older_shops_upgrade_without_changing_their_books() {
    let _guard = LIVE_DB.lock().await;
    for shop in SAVED_SHOPS {
        upgrade_saved_shop(shop).await;
    }
}

use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgConnection, PgPool, Row};

use crate::error::AppError;
use crate::money::{money_string, quantity_string, round_money};

#[derive(Debug, Serialize)]
pub struct HomeSummary {
    pub sales_total: String,
    pub transactions: i64,
    pub available_devices: i64,
    /// No product exists yet, so Home can offer the first item without
    /// loading the catalog.
    pub catalog_empty: bool,
    /// No customer or supplier exists yet.
    pub parties_empty: bool,
    /// Only for shops with table service: today's café figures.
    pub table_service: Option<TableServiceSummary>,
}

#[derive(Debug, Serialize)]
pub struct TableServiceSummary {
    /// Distinct tables with an open order, whoever took it.
    pub open_tables: i64,
    /// Today's sales divided by today's sales count, tips left out like the
    /// sales figure; none before the first sale.
    pub average_bill: Option<String>,
    /// Today's three items sold most by quantity.
    pub top_items: Vec<TopItem>,
}

#[derive(Debug, Serialize)]
pub struct TopItem {
    pub name: String,
    pub quantity: String,
}

pub async fn home_summary(pool: &PgPool) -> Result<HomeSummary, AppError> {
    home_summary_on(&mut *pool.acquire().await?).await
}

/// The same figures on the caller's connection.
pub async fn home_summary_on(conn: &mut PgConnection) -> Result<HomeSummary, AppError> {
    // Aggregate in PostgreSQL so the Home counts are not capped by list-page limits.
    // A sale counts on its business date (a back-dated sale posted today is not
    // today's), and today follows the shop's time zone, regardless of server time.
    // Legacy sales with no business date fall back to the shop day they were
    // posted: cast the local date to a timestamp before converting midnight back
    // to UTC. Together this is `COALESCE(transaction_date, posting day) = today`,
    // written so the date indexes can serve it.
    // A cancelled sale stays posted beside its reversal, so it is left out here.
    // Tips (0122) are owed to staff, not sales, so they are left out too.
    let row = sqlx::query(
        "WITH sales AS (
            SELECT d.id,
                   COALESCE(SUM(dl.line_amount) FILTER (
                       WHERE dl.line_kind <> 'account'
                         AND NOT (dl.line_kind = 'charge' AND dl.memo = 'tip')), 0)
                   - COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind = 'account'), 0)
                     AS total
            FROM documents d
            LEFT JOIN document_lines dl ON dl.document_id = d.id
            WHERE d.doc_type = 'sale' AND d.status = 'posted'
              AND NOT EXISTS (SELECT 1 FROM documents rev
                              WHERE rev.originating_document_id = d.id
                                AND rev.doc_type = 'reversal' AND rev.status = 'posted')
              AND (d.transaction_date = (now() AT TIME ZONE business_time_zone())::date
                   OR (d.transaction_date IS NULL
                       AND d.posted_at >= (((now() AT TIME ZONE business_time_zone())::date)::timestamp AT TIME ZONE business_time_zone())
                       AND d.posted_at < ((((now() AT TIME ZONE business_time_zone())::date + 1)::timestamp) AT TIME ZONE business_time_zone())))
            GROUP BY d.id
        )
        SELECT COALESCE(SUM(sales.total), 0) AS sales_total,
               COUNT(sales.id) AS transactions,
               (SELECT COUNT(*) FROM devices WHERE status = 'available') AS available_devices,
               NOT EXISTS (SELECT 1 FROM products) AS catalog_empty,
               NOT EXISTS (SELECT 1 FROM parties) AS parties_empty,
               (SELECT capability_table_service FROM shop_settings WHERE id = 1) AS table_service
        FROM sales",
    )
    .fetch_one(&mut *conn)
    .await?;

    let sales_total: Decimal = row.try_get("sales_total")?;
    let transactions: i64 = row.try_get("transactions")?;
    let table_service = if row.try_get::<Option<bool>, _>("table_service")? == Some(true) {
        Some(table_service_summary(conn, sales_total, transactions).await?)
    } else {
        None
    };
    Ok(HomeSummary {
        sales_total: money_string(sales_total),
        transactions,
        available_devices: row.try_get("available_devices")?,
        catalog_empty: row.try_get("catalog_empty")?,
        parties_empty: row.try_get("parties_empty")?,
        table_service,
    })
}

async fn table_service_summary(
    conn: &mut PgConnection,
    sales_total: Decimal,
    transactions: i64,
) -> Result<TableServiceSummary, AppError> {
    // An order holds its table until it is sold or discarded; the same table
    // written twice ("T1", "t1") is one table, as the order list shows it.
    let open_tables: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT lower(table_label)) FROM pos_held_carts
         WHERE status = 'open' AND table_label IS NOT NULL
           AND (order_type IS NULL OR order_type = 'dine_in')",
    )
    .fetch_one(&mut *conn)
    .await?;
    // Today's sales on the same rule as the sales figure above: business
    // date today, cancelled sales left out. Items only, by quantity.
    let top = sqlx::query(
        "SELECT MIN(COALESCE(dl.identity_snapshot->>'service_name',
                    NULLIF(concat_ws(' · ', dl.identity_snapshot->>'product_name',
                        dl.identity_snapshot->>'variant_name'), ''),
                    'Item')) AS name,
                SUM(dl.quantity) AS quantity
         FROM documents d JOIN document_lines dl ON dl.document_id = d.id
         WHERE d.doc_type = 'sale' AND d.status = 'posted'
           AND dl.line_kind IN ('device', 'accessory', 'service')
           AND NOT EXISTS (SELECT 1 FROM documents rev
                           WHERE rev.originating_document_id = d.id
                             AND rev.doc_type = 'reversal' AND rev.status = 'posted')
           AND (d.transaction_date = (now() AT TIME ZONE business_time_zone())::date
                OR (d.transaction_date IS NULL
                    AND d.posted_at >= (((now() AT TIME ZONE business_time_zone())::date)::timestamp AT TIME ZONE business_time_zone())
                    AND d.posted_at < ((((now() AT TIME ZONE business_time_zone())::date + 1)::timestamp) AT TIME ZONE business_time_zone())))
         GROUP BY COALESCE(dl.service_id, dl.variant_id, dl.identity_snapshot->>'product_name')
         ORDER BY SUM(dl.quantity) DESC, MIN(dl.identity_snapshot->>'product_name')
         LIMIT 3",
    )
    .fetch_all(conn)
    .await?;
    let top_items = top
        .into_iter()
        .map(|row| {
            Ok(TopItem {
                name: row.try_get("name")?,
                quantity: quantity_string(row.try_get("quantity")?),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(TableServiceSummary {
        open_tables,
        average_bill: (transactions > 0)
            .then(|| money_string(round_money(sales_total / Decimal::from(transactions)))),
        top_items,
    })
}

#[cfg(test)]
mod tests {
    use super::home_summary;
    use crate::test_support::{LIVE_DB, OwnedTestPostgres};

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
    async fn aggregates_more_than_one_list_page_and_only_available_devices() {
        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        crate::bootstrap_owner(&pool, "home_owner", "home-fixture-password")
            .await
            .expect("home fixture owner");
        // "Today" is read on every summary; keep it far from midnight.
        crate::test_support::pin_business_clock_near_noon(&pool).await;
        let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='home_owner'")
            .fetch_one(&pool)
            .await
            .expect("home fixture actor");
        sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('home-period','Home fixture','1900-01-01','2200-12-31','open')")
            .execute(&pool).await.expect("home fixture period");
        let fresh = home_summary(&pool).await.expect("fresh home summary");
        assert!(fresh.catalog_empty, "a new shop has no items");
        assert!(
            fresh.parties_empty,
            "a new shop has no customers or suppliers"
        );
        // A sale back-dated to yesterday but posted today is yesterday's sale.
        // Back-dated entries must come before today's, so it is posted first.
        let today: chrono::NaiveDate = sqlx::query_scalar(
            "SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date",
        )
        .fetch_one(&pool)
        .await
        .expect("business today");
        let mut backdated = pool.begin().await.expect("back-dated fixture transaction");
        crate::domain::transaction_date::admit(
            &mut backdated,
            &actor,
            &crate::domain::transaction_date::DateInput {
                transaction_date: Some(today - chrono::Duration::days(1)),
                backdate_reason: Some("Home fixture history".into()),
            },
            true,
        )
        .await
        .expect("back-dated fixture admission");
        sqlx::query(
            "INSERT INTO documents (id, doc_type, status, doc_number, posted_at, period_id, posted_by_user_id)
             VALUES ('home-old', 'sale', 'posted', 'HOME-OLD', now(), 'home-period', $1)",
        )
        .bind(&actor)
        .execute(&mut *backdated)
        .await
        .expect("back-dated sale posted today");
        sqlx::query(
            "INSERT INTO document_lines
                (id, document_id, line_no, line_kind, quantity, unit_price, line_amount)
             VALUES ('home-old-line', 'home-old', 1, 'service', 1, 10, 10)",
        )
        .execute(&mut *backdated)
        .await
        .expect("back-dated sale line");
        backdated.commit().await.expect("seal back-dated sale");

        let mut fixture = pool.begin().await.expect("home fixture transaction");
        crate::domain::transaction_date::admit_today(&mut fixture, &actor)
            .await
            .expect("home fixture date admission");

        sqlx::query(
            "INSERT INTO documents (id, doc_type, status, doc_number, posted_at, period_id, posted_by_user_id)
             SELECT 'home-sale-' || g, 'sale', 'posted', 'HOME-' || g,
                    date_trunc('day', now(), business_time_zone()), 'home-period', (SELECT id FROM users WHERE username='home_owner')
             FROM generate_series(1, 201) AS g",
        )
        .execute(&mut *fixture)
        .await
        .expect("daily posted sales");
        sqlx::query(
            "INSERT INTO document_lines
                (id, document_id, line_no, line_kind, quantity, unit_price, line_amount)
             SELECT 'home-line-' || g, 'home-sale-' || g, 1, 'service', 1, 10, 10
             FROM generate_series(1, 201) AS g",
        )
        .execute(&mut *fixture)
        .await
        .expect("posted sale lines");
        sqlx::query(
            "INSERT INTO document_lines
                (id, document_id, line_no, line_kind, quantity, unit_price, line_amount)
             VALUES ('home-discount', 'home-sale-1', 2, 'account', 0, 0, 2)",
        )
        .execute(&mut *fixture)
        .await
        .expect("discount line");
        sqlx::query(
            "INSERT INTO documents (id, doc_type, status, doc_number, posted_at, period_id, posted_by_user_id)
             VALUES
               ('home-reversed', 'sale', 'reversed', 'HOME-REVERSED', now(), 'home-period', (SELECT id FROM users WHERE username='home_owner')),
               ('home-return', 'sale_return', 'posted', 'HOME-RETURN', now(), 'home-period', (SELECT id FROM users WHERE username='home_owner'))",
        )
        .execute(&mut *fixture)
        .await
        .expect("excluded documents");
        fixture.commit().await.expect("seal home fixture documents");
        sqlx::query("INSERT INTO products (id, name) VALUES ('home-product', 'Home device')")
            .execute(&pool)
            .await
            .expect("product");
        sqlx::query(
            "INSERT INTO variants
                (id, product_id, sku, name, tracking_mode, condition_default, required_identifier_kind)
             VALUES ('home-variant', 'home-product', 'HOME-DEVICE', 'Home device',
                     'serialized', 'new', 'imei')",
        )
        .execute(&pool)
        .await
        .expect("variant");
        sqlx::query(
            "INSERT INTO devices
                (id, variant_id, condition_at_acquisition, status, location_id, location_provenance)
             VALUES
               ('home-device-1', 'home-variant', 'new', 'available', 'loc_current_shop', 'captured_current_shop'),
               ('home-device-2', 'home-variant', 'new', 'available', 'loc_current_shop', 'captured_current_shop'),
               ('home-device-3', 'home-variant', 'new', 'sold', NULL, NULL)",
        )
        .execute(&pool)
        .await
        .expect("device statuses");

        let summary = home_summary(&pool).await.expect("home summary");
        assert_eq!(summary.sales_total, "2008.00");
        assert_eq!(summary.transactions, 201);
        assert_eq!(summary.available_devices, 2);
        assert!(!summary.catalog_empty);
        assert!(summary.parties_empty);

        sqlx::query(
            "INSERT INTO parties (id, display_name, is_customer, is_supplier, is_active)
             VALUES ('home-party', 'Home customer', TRUE, FALSE, FALSE)",
        )
        .execute(&pool)
        .await
        .expect("inactive party");
        let with_party = home_summary(&pool)
            .await
            .expect("home summary with a party");
        assert!(
            !with_party.parties_empty,
            "any party, active or not, counts"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test -- --ignored --test-threads=1"]
    async fn cancelled_sale_leaves_sales_today() {
        use crate::domain::commerce::SettlementInput;
        use crate::domain::reversal::{ReverseRequest, reverse_document};
        use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};

        let _guard = LIVE_DB.lock().await;
        let postgres = OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        crate::bootstrap_owner(&pool, "home_owner", "home-fixture-password")
            .await
            .expect("home fixture owner");
        // "Today" is read on every summary; keep it far from midnight.
        crate::test_support::pin_business_clock_near_noon(&pool).await;
        let actor: String = sqlx::query_scalar("SELECT id FROM users WHERE username='home_owner'")
            .fetch_one(&pool)
            .await
            .expect("home fixture actor");
        sqlx::query("INSERT INTO accounting_periods(id,name,starts_on,ends_on,status) VALUES('home-period','Home fixture','1900-01-01','2200-12-31','open')")
            .execute(&pool).await.expect("home fixture period");
        sqlx::query(
            "INSERT INTO parties (id, display_name, is_customer, is_supplier)
             VALUES ('home-customer', 'Home customer', TRUE, FALSE)",
        )
        .execute(&pool)
        .await
        .expect("home customer");
        sqlx::query(
            "INSERT INTO services (id, name, created_by_user_id) VALUES ('home-service', 'Screen fitting', $1)",
        )
        .bind(&actor)
        .execute(&pool)
        .await
        .expect("home service");
        let sale = |key: &str, price: &str| SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: key.into(),
            period_id: "home-period".into(),
            party_id: Some("home-customer".into()),
            memo: None,
            discount_amount: None,
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "service".into(),
                device_id: None,
                variant_id: None,
                service_id: Some("home-service".into()),
                quantity: Some("1".into()),
                unit_price: price.into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: price.into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
            due_on: None,
            payment_terms_days: None,
        };
        post_sale(&pool, &actor, true, sale("home-kept-sale", "25.00"))
            .await
            .expect("kept sale");
        let cancelled = post_sale(&pool, &actor, true, sale("home-cancelled-sale", "40.00"))
            .await
            .expect("sale to cancel");
        let before = home_summary(&pool).await.expect("summary before cancel");
        assert_eq!(before.sales_total, "65.00");
        assert_eq!(before.transactions, 2);

        reverse_document(
            &pool,
            &actor,
            &cancelled.id,
            ReverseRequest {
                idempotency_key: "home-cancel".into(),
                period_id: "home-period".into(),
                memo: None,
            },
        )
        .await
        .expect("cancel the sale");
        let after = home_summary(&pool).await.expect("summary after cancel");
        assert_eq!(after.sales_total, "25.00", "a cancelled sale adds no money");
        assert_eq!(after.transactions, 1, "a cancelled sale is not counted");
    }
}

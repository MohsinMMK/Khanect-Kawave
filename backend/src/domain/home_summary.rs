use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::money::money_string;

#[derive(Debug, Serialize)]
pub struct HomeSummary {
    pub sales_total: String,
    pub transactions: i64,
    pub available_devices: i64,
}

pub async fn home_summary(pool: &PgPool) -> Result<HomeSummary, AppError> {
    // Aggregate in PostgreSQL so the Home counts are not capped by list-page limits.
    // The business day follows the shop's Qatar time zone, regardless of server time.
    // Cast the local date to a timestamp before converting midnight back to UTC.
    let row = sqlx::query(
        "WITH sales AS (
            SELECT d.id,
                   COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind <> 'account'), 0)
                   - COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind = 'account'), 0)
                     AS total
            FROM documents d
            LEFT JOIN document_lines dl ON dl.document_id = d.id
            WHERE d.doc_type = 'sale' AND d.status = 'posted'
              AND d.posted_at >= (((now() AT TIME ZONE 'Asia/Qatar')::date)::timestamp AT TIME ZONE 'Asia/Qatar')
              AND d.posted_at < ((((now() AT TIME ZONE 'Asia/Qatar')::date + 1)::timestamp) AT TIME ZONE 'Asia/Qatar')
            GROUP BY d.id
        )
        SELECT COALESCE(SUM(sales.total), 0) AS sales_total,
               COUNT(sales.id) AS transactions,
               (SELECT COUNT(*) FROM devices WHERE status = 'available') AS available_devices
        FROM sales",
    )
    .fetch_one(pool)
    .await?;

    Ok(HomeSummary {
        sales_total: money_string(row.try_get::<Decimal, _>("sales_total")?),
        transactions: row.try_get("transactions")?,
        available_devices: row.try_get("available_devices")?,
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

        sqlx::query(
            "INSERT INTO documents (id, doc_type, status, doc_number, posted_at)
             SELECT 'home-sale-' || g, 'sale', 'posted', 'HOME-' || g,
                    date_trunc('day', now(), 'Asia/Qatar')
             FROM generate_series(1, 201) AS g",
        )
        .execute(&pool)
        .await
        .expect("daily posted sales");
        sqlx::query(
            "INSERT INTO document_lines
                (id, document_id, line_no, line_kind, quantity, unit_price, line_amount)
             SELECT 'home-line-' || g, 'home-sale-' || g, 1, 'service', 1, 10, 10
             FROM generate_series(1, 201) AS g",
        )
        .execute(&pool)
        .await
        .expect("posted sale lines");
        sqlx::query(
            "INSERT INTO document_lines
                (id, document_id, line_no, line_kind, quantity, unit_price, line_amount)
             VALUES ('home-discount', 'home-sale-1', 2, 'account', 0, 0, 2)",
        )
        .execute(&pool)
        .await
        .expect("discount line");
        sqlx::query(
            "INSERT INTO documents (id, doc_type, status, doc_number, posted_at)
             VALUES
               ('home-old', 'sale', 'posted', 'HOME-OLD',
                date_trunc('day', now(), 'Asia/Qatar') - interval '1 second'),
               ('home-next', 'sale', 'posted', 'HOME-NEXT',
                date_trunc('day', now() + interval '1 day', 'Asia/Qatar')),
               ('home-reversed', 'sale', 'reversed', 'HOME-REVERSED', now()),
               ('home-return', 'sale_return', 'posted', 'HOME-RETURN', now())",
        )
        .execute(&pool)
        .await
        .expect("excluded documents");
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
    }
}

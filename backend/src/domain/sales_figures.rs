//! Money figures for the invoice register strip and the dashboard (lane
//! BE-A, 12 Dec 2026). Every figure is read from posted facts only:
//!
//! - Owed, overdue and due soon follow [`derive_payment_state`]: reversed and
//!   zero-total sales never count. Today's figures read the live open
//!   receivable exactly like `sales_summary`; the weekly history rebuilds each
//!   sale's open amount at a past shop date from its receivable minus the
//!   allocations dated on or before it (the only way an invoice's open amount
//!   goes down; a reversal is only possible before any allocation).
//! - Collected is money actually received, by shop date: payments taken at
//!   the sale plus customer receipts, cash, card and bank transfer only, never
//!   on-account amounts, deposits, store credit or trade-ins, and never a
//!   reversed document. `collected_money_sql!` is the one definition the
//!   KPIs and the dashboard reports share.
//!
//! [`derive_payment_state`]: super::ledger::derive_payment_state

use chrono::{Datelike, NaiveDate};
use rust_decimal::Decimal;
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Row};

use crate::error::AppError;
use crate::money::money_string;

/// Money received, one row per payment: `amount`, `method` (`cash`,
/// `card_terminal`, `bank_transfer`) and `shop_date`. A SQL literal for
/// `concat!`, used as a CTE body.
macro_rules! collected_money_sql {
    () => {
        "SELECT rs.amount, rs.method,
                COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE business_time_zone())::date) AS shop_date
         FROM recorded_settlements rs
         JOIN documents d ON d.id = rs.document_id
         WHERE d.doc_type IN ('sale', 'customer_receipt')
           AND d.status = 'posted' AND d.posted_at IS NOT NULL
           AND rs.method IN ('cash', 'card_terminal', 'bank_transfer')
           AND NOT EXISTS (SELECT 1 FROM documents collected_rev
                           WHERE collected_rev.originating_document_id = d.id
                             AND collected_rev.doc_type = 'reversal'
                             AND collected_rev.status = 'posted')"
    };
}

/// Posted, unreversed, non-zero sales with their shop date and total. A SQL
/// literal for `concat!`, used as a CTE body.
macro_rules! counted_sales_sql {
    () => {
        "SELECT d.id,
                COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE business_time_zone())::date) AS sale_date,
                lt.total
         FROM documents d
         JOIN (SELECT dl.document_id,
                      SUM(CASE WHEN dl.line_kind = 'account' THEN -dl.line_amount ELSE dl.line_amount END) AS total
               FROM document_lines dl GROUP BY dl.document_id) lt ON lt.document_id = d.id
         WHERE d.doc_type = 'sale' AND d.status = 'posted' AND d.posted_at IS NOT NULL
           AND lt.total <> 0
           AND NOT EXISTS (SELECT 1 FROM documents sale_rev
                           WHERE sale_rev.originating_document_id = d.id
                             AND sale_rev.doc_type = 'reversal' AND sale_rev.status = 'posted')"
    };
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FigurePoint {
    pub period_end: NaiveDate,
    pub amount: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CountedFigure {
    pub count: i64,
    pub amount: String,
    /// Eight weekly points, oldest first; the last ends today.
    pub series: Vec<FigurePoint>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CollectedFigure {
    /// This month so far (first of the month to today).
    pub amount: String,
    /// The same days of the month before (capped at its last day).
    pub prev_amount: String,
    /// Percent change, one decimal; `None` when last month had nothing.
    pub change_pct: Option<String>,
    /// Eight weeks of money received, oldest first; the last ends today.
    pub series: Vec<FigurePoint>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SalesKpis {
    pub business_date: NaiveDate,
    pub currency: String,
    pub owed: CountedFigure,
    pub overdue: CountedFigure,
    pub due_next_30: CountedFigure,
    pub collected_month: CollectedFigure,
}

pub const SERIES_WEEKS: i64 = 8;

/// The ends of the eight weekly periods, oldest first.
pub fn week_ends(today: NaiveDate) -> Vec<NaiveDate> {
    (0..SERIES_WEEKS)
        .rev()
        .map(|weeks_back| today - chrono::Duration::days(7 * weeks_back))
        .collect()
}

/// First day of `today`'s month and the matching span of the month before:
/// `(month_start, prev_start, prev_end)`.
pub fn month_spans(today: NaiveDate) -> (NaiveDate, NaiveDate, NaiveDate) {
    let month_start = today.with_day(1).expect("day one exists");
    let prev_start = (month_start - chrono::Duration::days(1))
        .with_day(1)
        .expect("day one exists");
    let prev_last = month_start - chrono::Duration::days(1);
    let prev_end = prev_start
        .with_day(today.day())
        .filter(|day| *day <= prev_last)
        .unwrap_or(prev_last);
    (month_start, prev_start, prev_end)
}

/// `(now - before) / before * 100`, one decimal; `None` when `before` is zero.
pub fn change_percent(now: Decimal, before: Decimal) -> Option<String> {
    if before == Decimal::ZERO {
        return None;
    }
    let change = ((now - before) / before * Decimal::from(100)).round_dp(1);
    Some(format!("{change:.1}"))
}

pub async fn business_date(conn: &mut PgConnection) -> Result<NaiveDate, AppError> {
    Ok(
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut *conn)
            .await?,
    )
}

pub async fn sales_kpis(pool: &PgPool) -> Result<SalesKpis, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let today = business_date(&mut tx).await?;

    // Today, from the live open receivable (the same buckets as the
    // register cards and `sales_summary`).
    let now = sqlx::query(concat!(
        "WITH sales AS (",
        counted_sales_sql!(),
        "), receivables AS (
            SELECT se.document_id, SUM(se.open_amount) AS open_amount, MIN(se.due_on) AS due_on
            FROM subledger_entries se JOIN sales s ON s.id = se.document_id
            WHERE se.entry_kind = 'receivable'
            GROUP BY se.document_id
         ), owed AS (SELECT * FROM receivables WHERE open_amount > 0)
         SELECT COUNT(*) AS owed_count, COALESCE(SUM(open_amount), 0) AS owed_amount,
                COUNT(*) FILTER (WHERE due_on < $1) AS overdue_count,
                COALESCE(SUM(open_amount) FILTER (WHERE due_on < $1), 0) AS overdue_amount,
                COUNT(*) FILTER (WHERE due_on >= $1 AND due_on <= $1 + 30) AS soon_count,
                COALESCE(SUM(open_amount) FILTER (WHERE due_on >= $1 AND due_on <= $1 + 30), 0) AS soon_amount
         FROM owed"
    ))
    .bind(today)
    .fetch_one(&mut *tx)
    .await?;

    // Each week end: every counted sale dated by then, its receivable minus
    // the allocations dated by then.
    let ends = week_ends(today);
    let history = sqlx::query(concat!(
        "WITH sales AS (",
        counted_sales_sql!(),
        "), entries AS (
            SELECT se.id, se.document_id, se.amount, se.due_on, s.sale_date
            FROM subledger_entries se JOIN sales s ON s.id = se.document_id
            WHERE se.entry_kind = 'receivable'
         ), reductions AS (
            SELECT e.document_id, a.amount,
                   COALESCE(ad.transaction_date, (ad.posted_at AT TIME ZONE business_time_zone())::date,
                            (a.created_at AT TIME ZONE business_time_zone())::date) AS applied_on
            FROM allocations a
            JOIN entries e ON e.id = a.source_entry_id OR e.id = a.target_entry_id
            LEFT JOIN documents ad ON ad.id = a.document_id
         ), points AS (
            SELECT unnest($1::date[]) AS period_end
         ), sale_points AS (
            SELECT p.period_end, e.document_id, MIN(e.due_on) AS due_on,
                   SUM(e.amount) AS amount
            FROM points p JOIN entries e ON e.sale_date <= p.period_end
            GROUP BY p.period_end, e.document_id
         ), open_points AS (
            SELECT sp.period_end, sp.due_on,
                   sp.amount - COALESCE((SELECT SUM(r.amount) FROM reductions r
                                         WHERE r.document_id = sp.document_id
                                           AND r.applied_on <= sp.period_end), 0) AS open_amount
            FROM sale_points sp
         )
         SELECT p.period_end,
                COUNT(o.period_end) FILTER (WHERE o.open_amount > 0) AS owed_count,
                COALESCE(SUM(o.open_amount) FILTER (WHERE o.open_amount > 0), 0) AS owed_amount,
                COUNT(o.period_end) FILTER (WHERE o.open_amount > 0 AND o.due_on < p.period_end) AS overdue_count,
                COALESCE(SUM(o.open_amount) FILTER (WHERE o.open_amount > 0 AND o.due_on < p.period_end), 0) AS overdue_amount,
                COUNT(o.period_end) FILTER (WHERE o.open_amount > 0 AND o.due_on >= p.period_end
                                              AND o.due_on <= p.period_end + 30) AS soon_count,
                COALESCE(SUM(o.open_amount) FILTER (WHERE o.open_amount > 0 AND o.due_on >= p.period_end
                                                      AND o.due_on <= p.period_end + 30), 0) AS soon_amount
         FROM points p LEFT JOIN open_points o ON o.period_end = p.period_end
         GROUP BY p.period_end ORDER BY p.period_end"
    ))
    .bind(&ends)
    .fetch_all(&mut *tx)
    .await?;

    let (month_start, prev_start, prev_end) = month_spans(today);
    let collected = sqlx::query(concat!(
        "WITH collected AS (",
        collected_money_sql!(),
        ") SELECT
            COALESCE(SUM(amount) FILTER (WHERE shop_date BETWEEN $1 AND $2), 0) AS month_amount,
            COALESCE(SUM(amount) FILTER (WHERE shop_date BETWEEN $3 AND $4), 0) AS prev_amount
         FROM collected"
    ))
    .bind(month_start)
    .bind(today)
    .bind(prev_start)
    .bind(prev_end)
    .fetch_one(&mut *tx)
    .await?;
    let collected_weeks = sqlx::query(concat!(
        "WITH collected AS (",
        collected_money_sql!(),
        "), points AS (SELECT unnest($1::date[]) AS period_end)
         SELECT p.period_end, COUNT(c.amount) AS payments, COALESCE(SUM(c.amount), 0) AS amount
         FROM points p
         LEFT JOIN collected c ON c.shop_date > p.period_end - 7 AND c.shop_date <= p.period_end
         GROUP BY p.period_end ORDER BY p.period_end"
    ))
    .bind(&ends)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;

    let series = |count: &str, amount: &str| -> Result<Vec<FigurePoint>, AppError> {
        history
            .iter()
            .map(|row| {
                Ok(FigurePoint {
                    period_end: row.try_get("period_end")?,
                    amount: money_string(row.try_get(amount)?),
                    count: row.try_get(count)?,
                })
            })
            .collect()
    };
    let figure = |count: &str, amount: &str| -> Result<CountedFigure, AppError> {
        Ok(CountedFigure {
            count: now.try_get(count)?,
            amount: money_string(now.try_get(amount)?),
            series: series(count, amount)?,
        })
    };
    let month_amount: Decimal = collected.try_get("month_amount")?;
    let prev_amount: Decimal = collected.try_get("prev_amount")?;
    Ok(SalesKpis {
        business_date: today,
        currency: crate::money::book_currency(),
        owed: figure("owed_count", "owed_amount")?,
        overdue: figure("overdue_count", "overdue_amount")?,
        due_next_30: figure("soon_count", "soon_amount")?,
        collected_month: CollectedFigure {
            amount: money_string(month_amount),
            prev_amount: money_string(prev_amount),
            change_pct: change_percent(month_amount, prev_amount),
            series: collected_weeks
                .iter()
                .map(|row| {
                    Ok(FigurePoint {
                        period_end: row.try_get("period_end")?,
                        amount: money_string(row.try_get("amount")?),
                        count: row.try_get("payments")?,
                    })
                })
                .collect::<Result<_, AppError>>()?,
        },
    })
}

/// `sales_vs_collected_monthly`: twelve shop months, oldest first, ending
/// with the month of `to_date` (today when absent). Sales are the totals of
/// counted sales dated in the month; collected follows `collected_money_sql!`.
pub async fn sales_vs_collected_monthly(
    conn: &mut PgConnection,
    to_date: Option<NaiveDate>,
) -> Result<Vec<Value>, AppError> {
    let end = match to_date {
        Some(date) => date,
        None => business_date(conn).await?,
    };
    let last_month = end.with_day(1).expect("day one exists");
    let rows = sqlx::query(concat!(
        "WITH months AS (
            SELECT (date_trunc('month', $1::date) - make_interval(months => n))::date AS month_start
            FROM generate_series(0, 11) AS n
         ), sales AS (",
        counted_sales_sql!(),
        "), collected AS (",
        collected_money_sql!(),
        ")
         SELECT m.month_start,
                COALESCE((SELECT SUM(s.total) FROM sales s
                          WHERE s.sale_date >= m.month_start
                            AND s.sale_date < (m.month_start + interval '1 month')::date
                            AND s.sale_date <= $2), 0) AS sales,
                COALESCE((SELECT SUM(c.amount) FROM collected c
                          WHERE c.shop_date >= m.month_start
                            AND c.shop_date < (m.month_start + interval '1 month')::date
                            AND c.shop_date <= $2), 0) AS collected
         FROM months m ORDER BY m.month_start"
    ))
    .bind(last_month)
    .bind(end)
    .fetch_all(&mut *conn)
    .await?;
    rows.into_iter()
        .map(|row| {
            let month: NaiveDate = row.try_get("month_start")?;
            Ok(json!({
                "id": month.format("%Y-%m").to_string(),
                "month": month.format("%Y-%m").to_string(),
                "sales": money_string(row.try_get("sales")?),
                "collected": money_string(row.try_get("collected")?),
            }))
        })
        .collect()
}

/// `payment_mix`: money received per method between `from` and `to` (this
/// month so far when absent), with each method's share of the whole as a
/// percent with one decimal.
pub async fn payment_mix(
    conn: &mut PgConnection,
    from_date: Option<NaiveDate>,
    to_date: Option<NaiveDate>,
) -> Result<Vec<Value>, AppError> {
    let today = business_date(conn).await?;
    let to = to_date.unwrap_or(today);
    let from = from_date.unwrap_or_else(|| to.with_day(1).expect("day one exists"));
    let rows = sqlx::query(concat!(
        "WITH collected AS (",
        collected_money_sql!(),
        ") SELECT method, SUM(amount) AS amount FROM collected
           WHERE shop_date BETWEEN $1 AND $2
           GROUP BY method ORDER BY SUM(amount) DESC, method"
    ))
    .bind(from)
    .bind(to)
    .fetch_all(&mut *conn)
    .await?;
    let amounts = rows
        .iter()
        .map(|row| Ok((row.try_get::<String, _>("method")?, row.try_get("amount")?)))
        .collect::<Result<Vec<(String, Decimal)>, AppError>>()?;
    let whole: Decimal = amounts.iter().map(|(_, amount)| *amount).sum();
    Ok(amounts
        .into_iter()
        .map(|(method, amount)| {
            let share = if whole == Decimal::ZERO {
                None
            } else {
                Some(format!(
                    "{:.1}",
                    (amount / whole * Decimal::from(100)).round_dp(1)
                ))
            };
            json!({
                "id": method,
                "method": method,
                "amount": money_string(amount),
                "share": share,
            })
        })
        .collect())
}

/// `daily_sales_series`: fourteen shop days ending `to_date` (today when
/// absent), oldest first; each day's counted sales total and count.
pub async fn daily_sales_series(
    conn: &mut PgConnection,
    to_date: Option<NaiveDate>,
) -> Result<Vec<Value>, AppError> {
    let end = match to_date {
        Some(date) => date,
        None => business_date(conn).await?,
    };
    daily_sales(conn, end, 14).await
}

/// The same rows for any number of shop days ending `end`.
pub async fn daily_sales(
    conn: &mut PgConnection,
    end: NaiveDate,
    days: i32,
) -> Result<Vec<Value>, AppError> {
    let rows = sqlx::query(concat!(
        "WITH days AS (
            SELECT ($1::date - n) AS day FROM generate_series(0, $2 - 1) AS n
         ), sales AS (",
        counted_sales_sql!(),
        ")
         SELECT d.day, COUNT(s.id) AS sales_count, COALESCE(SUM(s.total), 0) AS sales
         FROM days d LEFT JOIN sales s ON s.sale_date = d.day
         GROUP BY d.day ORDER BY d.day"
    ))
    .bind(end)
    .bind(days)
    .fetch_all(&mut *conn)
    .await?;
    rows.into_iter()
        .map(|row| {
            let day: NaiveDate = row.try_get("day")?;
            Ok(json!({
                "id": day.to_string(),
                "date": day.to_string(),
                "sales": money_string(row.try_get("sales")?),
                "sales_count": row.try_get::<i64, _>("sales_count")?,
            }))
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ApprovedQuoteSource {
    pub work_item_id: String,
    pub number: String,
    pub revision_number: i32,
    pub total: String,
    pub approved_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct UnpaidCounterSales {
    pub count: i64,
    /// Still owed on them.
    pub total: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct InvoiceSources {
    pub approved_quotes: Vec<ApprovedQuoteSource>,
    pub unpaid_counter_sales: UnpaidCounterSales,
}

/// What a new invoice for one customer can start from: their approved quotes
/// not yet fully invoiced, and the counter sales (not from a draft or quote)
/// they still owe on.
pub async fn invoice_sources(pool: &PgPool, party_id: &str) -> Result<InvoiceSources, AppError> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM parties WHERE id = $1)")
        .bind(party_id)
        .fetch_one(pool)
        .await?;
    if !exists {
        return Err(AppError::not_found("Customer not found."));
    }
    let quotes = sqlx::query(
        "SELECT swi.id, swi.work_number, qr.revision_number, qr.public_snapshot->>'net' AS total,
                ar.accepted_at
         FROM sales_work_items swi
         JOIN quote_revisions qr ON qr.id = swi.quote_revision_id
         JOIN quote_approval_receipts ar ON ar.revision_id = qr.id
         WHERE swi.party_id = $1
           AND swi.status IN ('accepted', 'partially_fulfilled')
         ORDER BY ar.accepted_at DESC, swi.id DESC
         LIMIT 50",
    )
    .bind(party_id)
    .fetch_all(pool)
    .await?;
    let counter = sqlx::query(concat!(
        "WITH sales AS (",
        counted_sales_sql!(),
        ") SELECT COUNT(*) AS sales_count, COALESCE(SUM(se.open_amount), 0) AS owed
         FROM (SELECT se.document_id, SUM(se.open_amount) AS open_amount
               FROM subledger_entries se JOIN sales s ON s.id = se.document_id
               JOIN documents d ON d.id = se.document_id
               WHERE se.entry_kind = 'receivable' AND d.party_id = $1
                 AND NOT EXISTS (SELECT 1 FROM invoice_drafts dr WHERE dr.consumed_document_id = d.id)
                 AND NOT EXISTS (SELECT 1 FROM sales_work_fulfillments f WHERE f.sale_document_id = d.id)
               GROUP BY se.document_id) se
         WHERE se.open_amount > 0"
    ))
    .bind(party_id)
    .fetch_one(pool)
    .await?;
    Ok(InvoiceSources {
        approved_quotes: quotes
            .into_iter()
            .map(|row| {
                let total: Option<String> = row.try_get("total")?;
                Ok(ApprovedQuoteSource {
                    work_item_id: row.try_get("id")?,
                    number: row.try_get("work_number")?,
                    revision_number: row.try_get("revision_number")?,
                    total: total.ok_or_else(AppError::internal)?,
                    approved_at: row
                        .try_get::<chrono::DateTime<chrono::Utc>, _>("accepted_at")?
                        .to_rfc3339(),
                })
            })
            .collect::<Result<_, AppError>>()?,
        unpaid_counter_sales: UnpaidCounterSales {
            count: counter.try_get("sales_count")?,
            total: money_string(counter.try_get("owed")?),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn week_ends_are_eight_weekly_points_ending_today() {
        let ends = week_ends(date("2026-12-12"));
        assert_eq!(ends.len(), 8);
        assert_eq!(ends[0], date("2026-10-24"));
        assert_eq!(ends[7], date("2026-12-12"));
    }

    #[test]
    fn month_spans_cap_the_previous_month() {
        assert_eq!(
            month_spans(date("2026-03-31")),
            (date("2026-03-01"), date("2026-02-01"), date("2026-02-28"))
        );
        assert_eq!(
            month_spans(date("2026-01-15")),
            (date("2026-01-01"), date("2025-12-01"), date("2025-12-15"))
        );
    }

    #[test]
    fn change_percent_is_exact_and_null_without_a_base() {
        assert_eq!(
            change_percent(Decimal::from(150), Decimal::from(100)),
            Some("50.0".into())
        );
        assert_eq!(
            change_percent(Decimal::from(1), Decimal::from(3)),
            Some("-66.7".into())
        );
        assert_eq!(change_percent(Decimal::from(5), Decimal::ZERO), None);
    }
}

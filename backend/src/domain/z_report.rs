//! The till's Z report (migration 0123, café step P4). A shift is the time
//! between a till's open and its close; one open till per shop
//! (`cash_sessions_one_open`) makes that window unambiguous, so card and
//! on-account sales, which never name a till, still land in exactly one
//! report. Documents count by when they were posted, not their backdated
//! business date. The cash figures use the till's own movements and cash
//! payments, as the close always has, and the close takes its expected cash
//! from this report so the two never disagree. Closing freezes the report.
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool, Row};

use crate::error::AppError;
use crate::money::money_string;

/// The frozen report's layout version.
pub const Z_REPORT_VERSION: i32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZCountAmount {
    pub count: i64,
    pub amount: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZSales {
    pub count: i64,
    /// Items before discount.
    pub items: String,
    pub discounts: String,
    pub service_charge: String,
    /// Owed to staff, so not part of `net_sales`.
    pub tips: String,
    /// Items after discount plus service charge.
    pub net_sales: String,
    /// What customers were charged: net sales plus tips.
    pub total: String,
    /// Total divided by sales, null with no sales.
    pub average_bill: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZOrderType {
    /// `dine_in`, `takeaway`, `delivery`, or `other` for sales without one.
    pub order_type: String,
    pub count: i64,
    pub total: String,
    pub guests: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZPayment {
    /// A settlement method, or `on_account` for what is still owed.
    pub method: String,
    pub amount: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZCash {
    pub opening: String,
    /// Brought from the bank.
    pub brought_in: String,
    /// Taken to the bank.
    pub taken_out: String,
    pub tips_paid_out: String,
    /// Cash payments in less cash paid back, across every kind of document.
    pub cash_payments: String,
    pub expected: String,
    pub counted: Option<String>,
    pub variance: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZReport {
    pub version: i32,
    pub session_id: String,
    /// Given at close, one after the shop's last; null while the till is open.
    pub z_number: Option<i32>,
    pub opened_at: String,
    pub opened_by_user_id: String,
    /// The close time, or when this live report was read.
    pub until: String,
    pub closed_by_user_id: Option<String>,
    pub sales: ZSales,
    /// Empty when no sale in the shift recorded how it was served.
    pub order_types: Vec<ZOrderType>,
    pub payments: Vec<ZPayment>,
    pub returns: ZCountAmount,
    pub cancellations: ZCountAmount,
    pub cash: ZCash,
}

/// What the endpoint returns: the frozen report of a closed till, the live
/// report of an open one, or nothing for a till closed before 0123.
#[derive(Debug, Serialize)]
pub struct ZReportView {
    /// `final`, `live` or `unavailable`.
    pub status: &'static str,
    pub report: Option<ZReport>,
}

/// The parts the close needs besides the report.
pub struct ZFigures {
    pub report: ZReport,
    pub expected: Decimal,
}

/// Sales posted in the shift (`$1` to `$2`) that are not cancelled, with
/// their parts, followed by the query that reads them.
macro_rules! with_shift_sales {
    ($query:literal) => {
        concat!(
            "WITH shift_sales AS (
            SELECT d.id,
                   COALESCE(SUM(dl.line_amount) FILTER (
                       WHERE dl.line_kind NOT IN ('account', 'charge')), 0) AS items,
                   COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind = 'account'), 0)
                     AS discounts,
                   COALESCE(SUM(dl.line_amount) FILTER (
                       WHERE dl.line_kind = 'charge' AND dl.memo = 'service_charge'), 0)
                     AS service_charge,
                   COALESCE(SUM(dl.line_amount) FILTER (
                       WHERE dl.line_kind = 'charge' AND dl.memo = 'tip'), 0) AS tips
            FROM documents d
            LEFT JOIN document_lines dl ON dl.document_id = d.id
            WHERE d.doc_type = 'sale' AND d.status = 'posted'
              AND d.posted_at >= $1 AND d.posted_at <= $2
              AND NOT EXISTS (
                  SELECT 1 FROM documents rev
                  WHERE rev.originating_document_id = d.id
                    AND rev.doc_type = 'reversal' AND rev.status = 'posted')
            GROUP BY d.id
        ), totals AS (
            SELECT id, items, discounts, service_charge, tips,
                   items - discounts + service_charge + tips AS total
            FROM shift_sales
        )",
            "\n",
            $query
        )
    };
}

/// Builds the report for a till from its open to `until`. `until` is the
/// clock time when this runs, not the transaction's start: at close the
/// period lock is already held, so a sale that committed while the close
/// waited for it still falls inside the window. `counted` is set only at
/// close.
pub async fn build_report(
    conn: &mut PgConnection,
    session_id: &str,
    counted: Option<Decimal>,
    closed_by_user_id: Option<&str>,
) -> Result<ZFigures, AppError> {
    let session = sqlx::query(
        "SELECT opened_at, opened_by_user_id, opening_cash, clock_timestamp() AS until
         FROM cash_sessions WHERE id = $1",
    )
    .bind(session_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| AppError::not_found("Till not found."))?;
    let opened_at: chrono::DateTime<chrono::Utc> = session.try_get("opened_at")?;
    let until: chrono::DateTime<chrono::Utc> = session.try_get("until")?;
    let opening: Decimal = session.try_get("opening_cash")?;

    let sales_row = sqlx::query(with_shift_sales!(
        "SELECT COUNT(*) AS count,
                COALESCE(SUM(items), 0) AS items,
                COALESCE(SUM(discounts), 0) AS discounts,
                COALESCE(SUM(service_charge), 0) AS service_charge,
                COALESCE(SUM(tips), 0) AS tips,
                COALESCE(SUM(total), 0) AS total
         FROM totals"
    ))
    .bind(opened_at)
    .bind(until)
    .fetch_one(&mut *conn)
    .await?;
    let count: i64 = sales_row.try_get("count")?;
    let items: Decimal = sales_row.try_get("items")?;
    let discounts: Decimal = sales_row.try_get("discounts")?;
    let service_charge: Decimal = sales_row.try_get("service_charge")?;
    let tips: Decimal = sales_row.try_get("tips")?;
    let total: Decimal = sales_row.try_get("total")?;
    let average_bill = (count > 0).then(|| money_string(total / Decimal::from(count)));

    let order_types = sqlx::query(with_shift_sales!(
        "SELECT COALESCE(sf.order_type, 'other') AS order_type,
                COUNT(*) AS count, SUM(t.total) AS total,
                COALESCE(SUM(sf.guests), 0) AS guests
         FROM totals t
         LEFT JOIN document_issue_service_facts sf ON sf.document_id = t.id
         GROUP BY 1
         ORDER BY CASE COALESCE(sf.order_type, 'other')
                    WHEN 'dine_in' THEN 1 WHEN 'takeaway' THEN 2
                    WHEN 'delivery' THEN 3 ELSE 4 END"
    ))
    .bind(opened_at)
    .bind(until)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|row| {
        Ok(ZOrderType {
            order_type: row.try_get("order_type")?,
            count: row.try_get("count")?,
            total: money_string(row.try_get("total")?),
            guests: row.try_get("guests")?,
        })
    })
    .collect::<Result<Vec<_>, AppError>>()?;
    // Shops that never record how a sale was served get no breakdown.
    let order_types = if order_types.iter().all(|row| row.order_type == "other") {
        Vec::new()
    } else {
        order_types
    };

    let payment_rows = sqlx::query(with_shift_sales!(
        "SELECT rs.method, SUM(rs.amount) AS amount
         FROM recorded_settlements rs
         JOIN totals t ON t.id = rs.document_id
         GROUP BY rs.method
         ORDER BY CASE rs.method WHEN 'cash' THEN 1 WHEN 'card_terminal' THEN 2 ELSE 3 END,
                  rs.method"
    ))
    .bind(opened_at)
    .bind(until)
    .fetch_all(&mut *conn)
    .await?;
    let mut paid = Decimal::ZERO;
    let mut payments = Vec::with_capacity(payment_rows.len() + 1);
    for row in payment_rows {
        let amount: Decimal = row.try_get("amount")?;
        paid += amount;
        payments.push(ZPayment {
            method: row.try_get("method")?,
            amount: money_string(amount),
        });
    }
    let owed = total - paid;
    if owed > Decimal::ZERO {
        payments.push(ZPayment {
            method: "on_account".into(),
            amount: money_string(owed),
        });
    }

    // Returns refund items only (D4), so a return's value is its items
    // after discount. Return lines keep the gross price; the discount given
    // back is the clawback credited to Discounts on the return's journal.
    let returns = sqlx::query(
        "SELECT COUNT(*) AS count, COALESCE(SUM(value), 0) AS amount FROM (
            SELECT COALESCE(SUM(dl.line_amount), 0)
                   - COALESCE((
                       SELECT SUM(jl.credit_amount - jl.debit_amount)
                       FROM journals j
                       JOIN journal_lines jl ON jl.journal_id = j.id
                       JOIN accounts a ON a.id = jl.account_id
                       WHERE j.document_id = d.id
                         AND a.account_purpose = 'contra_revenue_discounts'), 0)
                     AS value
            FROM documents d
            LEFT JOIN document_lines dl ON dl.document_id = d.id
            WHERE d.doc_type = 'sale_return' AND d.status = 'posted'
              AND d.posted_at >= $1 AND d.posted_at <= $2
              AND NOT EXISTS (
                  SELECT 1 FROM documents rev
                  WHERE rev.originating_document_id = d.id
                    AND rev.doc_type = 'reversal' AND rev.status = 'posted')
            GROUP BY d.id) q",
    )
    .bind(opened_at)
    .bind(until)
    .fetch_one(&mut *conn)
    .await?;
    // A cancellation is a sale's reversal posted in the shift, at the sale's
    // full value, wherever the sale itself was made.
    let cancellations = sqlx::query(
        "SELECT COUNT(*) AS count, COALESCE(SUM(value), 0) AS amount FROM (
            SELECT COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind <> 'account'), 0)
                   - COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind = 'account'), 0)
                     AS value
            FROM documents rev
            JOIN documents sale ON sale.id = rev.originating_document_id
                               AND sale.doc_type = 'sale'
            LEFT JOIN document_lines dl ON dl.document_id = sale.id
            WHERE rev.doc_type = 'reversal' AND rev.status = 'posted'
              AND rev.posted_at >= $1 AND rev.posted_at <= $2
            GROUP BY rev.id) q",
    )
    .bind(opened_at)
    .bind(until)
    .fetch_one(&mut *conn)
    .await?;

    let movements = sqlx::query(
        "SELECT
            COALESCE(SUM(amount) FILTER (WHERE movement_kind = 'in'), 0) AS brought_in,
            COALESCE(SUM(amount) FILTER (WHERE movement_kind = 'out'), 0) AS taken_out,
            COALESCE(SUM(amount) FILTER (WHERE movement_kind = 'tip_payout'), 0)
              AS tips_paid_out
         FROM cash_session_movements m
         WHERE session_id = $1
           AND NOT EXISTS (
                SELECT 1 FROM documents rev
                WHERE rev.originating_document_id = m.document_id
                  AND rev.doc_type = 'reversal'
                  AND rev.status = 'posted')",
    )
    .bind(session_id)
    .fetch_one(&mut *conn)
    .await?;
    let brought_in: Decimal = movements.try_get("brought_in")?;
    let taken_out: Decimal = movements.try_get("taken_out")?;
    let tips_paid_out: Decimal = movements.try_get("tips_paid_out")?;
    let cash_payments: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(
            CASE
              WHEN d.doc_type IN (
                    'sale', 'customer_receipt', 'customer_deposit',
                    'purchase_return', 'supplier_advance_refund'
              ) THEN rs.amount
              WHEN d.doc_type IN (
                    'sale_return', 'supplier_payment', 'supplier_advance',
                    'customer_deposit_refund', 'cash_expense', 'supplier_purchase',
                    'customer_purchase'
              ) THEN -rs.amount
              ELSE 0
            END
         ), 0)
         FROM recorded_settlements rs
         JOIN documents d ON d.id = rs.document_id
         WHERE rs.cash_session_id = $1 AND rs.method = 'cash'
           AND NOT EXISTS (
                SELECT 1 FROM documents rev
                WHERE rev.originating_document_id = d.id
                  AND rev.doc_type = 'reversal'
                  AND rev.status = 'posted'
           )",
    )
    .bind(session_id)
    .fetch_one(&mut *conn)
    .await?;
    let expected = opening + brought_in - taken_out - tips_paid_out + cash_payments;

    let report = ZReport {
        version: Z_REPORT_VERSION,
        session_id: session_id.to_string(),
        z_number: None,
        opened_at: opened_at.to_rfc3339(),
        opened_by_user_id: session.try_get("opened_by_user_id")?,
        until: until.to_rfc3339(),
        closed_by_user_id: closed_by_user_id.map(str::to_string),
        sales: ZSales {
            count,
            items: money_string(items),
            discounts: money_string(discounts),
            service_charge: money_string(service_charge),
            tips: money_string(tips),
            net_sales: money_string(total - tips),
            total: money_string(total),
            average_bill,
        },
        order_types,
        payments,
        returns: ZCountAmount {
            count: returns.try_get("count")?,
            amount: money_string(returns.try_get("amount")?),
        },
        cancellations: ZCountAmount {
            count: cancellations.try_get("count")?,
            amount: money_string(cancellations.try_get("amount")?),
        },
        cash: ZCash {
            opening: money_string(opening),
            brought_in: money_string(brought_in),
            taken_out: money_string(taken_out),
            tips_paid_out: money_string(tips_paid_out),
            cash_payments: money_string(cash_payments),
            expected: money_string(expected),
            counted: counted.map(money_string),
            variance: counted.map(|value| money_string(value - expected)),
        },
    };
    Ok(ZFigures { report, expected })
}

/// Freezes a closed till's report with the next Z number. Runs inside the
/// close transaction after the till row is marked closed; the till lock and
/// one open till per shop keep the numbers in order.
pub async fn freeze_report(
    conn: &mut PgConnection,
    mut report: ZReport,
) -> Result<ZReport, AppError> {
    let z_number: i32 =
        sqlx::query_scalar("SELECT COALESCE(MAX(z_number), 0) + 1 FROM cash_session_z_reports")
            .fetch_one(&mut *conn)
            .await?;
    report.z_number = Some(z_number);
    sqlx::query(
        "INSERT INTO cash_session_z_reports (session_id, z_number, report)
         VALUES ($1, $2, $3)",
    )
    .bind(&report.session_id)
    .bind(z_number)
    .bind(serde_json::to_value(&report).map_err(|_| AppError::internal())?)
    .execute(&mut *conn)
    .await?;
    Ok(report)
}

/// The Z report of a till: frozen once closed, live while open. A cashier
/// sees only their own till's (`actor_scope`).
pub async fn z_report(
    pool: &PgPool,
    session_id: &str,
    actor_scope: Option<&str>,
) -> Result<ZReportView, AppError> {
    let status: String = sqlx::query_scalar(
        "SELECT status FROM cash_sessions
         WHERE id = $1 AND ($2::text IS NULL OR opened_by_user_id = $2)",
    )
    .bind(session_id)
    .bind(actor_scope)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Till not found."))?;
    if status == "open" {
        let mut conn = pool.acquire().await?;
        let figures = build_report(&mut conn, session_id, None, None).await?;
        return Ok(ZReportView {
            status: "live",
            report: Some(figures.report),
        });
    }
    let stored: Option<serde_json::Value> =
        sqlx::query_scalar("SELECT report FROM cash_session_z_reports WHERE session_id = $1")
            .bind(session_id)
            .fetch_optional(pool)
            .await?;
    match stored {
        Some(value) => Ok(ZReportView {
            status: "final",
            report: Some(serde_json::from_value(value).map_err(|_| AppError::internal())?),
        }),
        None => Ok(ZReportView {
            status: "unavailable",
            report: None,
        }),
    }
}

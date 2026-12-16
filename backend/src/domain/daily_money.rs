use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

#[derive(Debug, Serialize)]
pub struct ExpenseCategoryView {
    pub id: String,
    pub name: String,
    pub account_id: String,
    pub account_code: String,
    pub account_name: String,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct ExpenseCategoryWrite {
    pub name: String,
    pub account_id: String,
    pub is_active: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct DueQueueRow {
    pub document_id: String,
    pub doc_number: String,
    pub doc_type: String,
    pub party_id: String,
    pub party_name: String,
    pub entry_kind: String,
    pub posted_at: String,
    pub transaction_date: Option<NaiveDate>,
    pub transaction_sequence: Option<i64>,
    pub transaction_date_source: Option<String>,
    pub due_on: Option<String>,
    pub due_status: String,
    pub payment_terms_days_snapshot: Option<i32>,
    pub payment_terms_snapshot_source: String,
    pub original_amount: String,
    pub open_amount: String,
}

#[derive(Debug, Serialize)]
pub struct ReconciliationSource {
    pub document_id: String,
    pub doc_number: String,
    pub doc_type: String,
    pub method: String,
    pub direction: String,
    pub amount: String,
}

#[derive(Debug, Serialize)]
pub struct AvailabilityAmount {
    pub status: String,
    pub amount: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DailyReconciliationView {
    pub session_id: String,
    pub session_status: String,
    pub opened_by_user_id: String,
    pub opening_cash: String,
    pub cash_movements_in: String,
    pub cash_movements_out: String,
    /// Tips owed to staff paid from this till (0123).
    pub tips_paid_out: String,
    pub cash_settlements_in: String,
    pub cash_settlements_out: String,
    pub expected_cash: String,
    pub counted_cash: AvailabilityAmount,
    pub variance: AvailabilityAmount,
    pub card_collected: AvailabilityAmount,
    pub card_settled: AvailabilityAmount,
    pub card_outstanding: AvailabilityAmount,
    pub card_scope: String,
    pub sources: Vec<ReconciliationSource>,
    pub card_sources: Vec<ReconciliationSource>,
    pub correction_policy: String,
}

fn validate_category(write: &ExpenseCategoryWrite) -> Result<&str, AppError> {
    let name = write.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::validation(
            "The name must be 1 to 120 characters long.",
        ));
    }
    Ok(name)
}

async fn validate_expense_account(pool: &PgPool, account_id: &str) -> Result<(), AppError> {
    let allowed: Option<bool> = sqlx::query_scalar(
        "SELECT nature = 'expense' AND report_group IN ('operating_expense','operating_expenses')
                AND manual_posting_allowed AND is_active
         FROM accounts WHERE id = $1",
    )
    .bind(account_id)
    .fetch_optional(pool)
    .await?;
    match allowed {
        Some(true) => Ok(()),
        Some(false) => Err(AppError::validation("Choose an active expense category.")),
        None => Err(AppError::validation("Account not found.")),
    }
}

pub async fn list_expense_categories(
    pool: &PgPool,
    include_inactive: bool,
) -> Result<Vec<ExpenseCategoryView>, AppError> {
    let rows = sqlx::query(
        "SELECT c.id, c.name, c.account_id, a.code AS account_code,
                a.name AS account_name, c.is_active
         FROM expense_categories c JOIN accounts a ON a.id = c.account_id
         WHERE $1 OR c.is_active
         ORDER BY c.is_active DESC, lower(c.name)",
    )
    .bind(include_inactive)
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_category).collect()
}

pub async fn create_expense_category(
    pool: &PgPool,
    actor_id: &str,
    write: ExpenseCategoryWrite,
) -> Result<ExpenseCategoryView, AppError> {
    let name = validate_category(&write)?;
    validate_expense_account(pool, &write.account_id).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO expense_categories (
            id, name, account_id, is_active, created_by_user_id, updated_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$5)",
    )
    .bind(&id)
    .bind(name)
    .bind(&write.account_id)
    .bind(write.is_active.unwrap_or(true))
    .bind(actor_id)
    .execute(pool)
    .await?;
    get_category(pool, &id).await
}

pub async fn update_expense_category(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: ExpenseCategoryWrite,
) -> Result<ExpenseCategoryView, AppError> {
    let name = validate_category(&write)?;
    validate_expense_account(pool, &write.account_id).await?;
    let result = sqlx::query(
        "UPDATE expense_categories
         SET name=$2, account_id=$3, is_active=COALESCE($4,is_active),
             updated_at=now(), updated_by_user_id=$5
         WHERE id=$1",
    )
    .bind(id)
    .bind(name)
    .bind(&write.account_id)
    .bind(write.is_active)
    .bind(actor_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Expense category not found."));
    }
    get_category(pool, id).await
}

async fn get_category(pool: &PgPool, id: &str) -> Result<ExpenseCategoryView, AppError> {
    let row = sqlx::query(
        "SELECT c.id, c.name, c.account_id, a.code AS account_code,
                a.name AS account_name, c.is_active
         FROM expense_categories c JOIN accounts a ON a.id = c.account_id
         WHERE c.id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Expense category not found."))?;
    map_category(row)
}

fn map_category(row: sqlx::postgres::PgRow) -> Result<ExpenseCategoryView, AppError> {
    Ok(ExpenseCategoryView {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        account_id: row.try_get("account_id")?,
        account_code: row.try_get("account_code")?,
        account_name: row.try_get("account_name")?,
        is_active: row.try_get("is_active")?,
    })
}

pub async fn due_queue(pool: &PgPool, entry_kind: &str) -> Result<Vec<DueQueueRow>, AppError> {
    due_queue_on(&mut *pool.acquire().await?, entry_kind).await
}

/// The same list on the caller's connection.
pub async fn due_queue_on(
    conn: &mut PgConnection,
    entry_kind: &str,
) -> Result<Vec<DueQueueRow>, AppError> {
    if !matches!(entry_kind, "receivable" | "payable") {
        return Err(AppError::validation(
            "Choose money owed to you or money you owe.",
        ));
    }
    let rows = sqlx::query(
        "SELECT d.id AS document_id, d.doc_number, d.doc_type, d.posted_at,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,d.transaction_sequence,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source WHEN d.posted_at IS NOT NULL THEN 'legacy_recorded' END AS transaction_date_source,
                p.id AS party_id, p.display_name AS party_name, s.entry_kind,
                s.payment_terms_days_snapshot, s.payment_terms_snapshot_source, s.due_on,
                SUM(s.amount) AS original_amount, SUM(s.open_amount) AS open_amount
         FROM subledger_entries s
         JOIN documents d ON d.id = s.document_id
         JOIN parties p ON p.id = s.party_id
         WHERE s.entry_kind = $1 AND s.open_amount > 0 AND d.status = 'posted'
         GROUP BY d.id, d.doc_number, d.doc_type, d.posted_at, p.id, p.display_name,
                  s.entry_kind, s.payment_terms_days_snapshot,
                  s.payment_terms_snapshot_source, s.due_on
         HAVING SUM(s.open_amount) > 0
         ORDER BY s.due_on NULLS LAST,COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date),COALESCE(d.transaction_sequence,0),d.posted_at,d.doc_number",
    )
    .bind(entry_kind)
    .fetch_all(&mut *conn)
    .await?;
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(conn)
            .await?;
    rows.into_iter()
        .map(|row| {
            let due_on: Option<NaiveDate> = row.try_get("due_on")?;
            let due_status = match due_on {
                None => "unavailable",
                Some(date) if date < today => "overdue",
                Some(date) if date == today => "due_today",
                Some(_) => "upcoming",
            };
            Ok(DueQueueRow {
                transaction_date: row.try_get("transaction_date")?,
                transaction_sequence: row.try_get("transaction_sequence")?,
                transaction_date_source: row.try_get("transaction_date_source")?,
                document_id: row.try_get("document_id")?,
                doc_number: row.try_get("doc_number")?,
                doc_type: row.try_get("doc_type")?,
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                entry_kind: row.try_get("entry_kind")?,
                posted_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
                    .to_rfc3339(),
                due_on: due_on.map(|date| date.to_string()),
                due_status: due_status.into(),
                payment_terms_days_snapshot: row.try_get("payment_terms_days_snapshot")?,
                payment_terms_snapshot_source: row
                    .try_get::<Option<String>, _>("payment_terms_snapshot_source")?
                    .unwrap_or_else(|| "legacy_unknown".into()),
                original_amount: money_string(row.try_get("original_amount")?),
                open_amount: money_string(row.try_get("open_amount")?),
            })
        })
        .collect()
}

pub async fn reconciliation(
    pool: &PgPool,
    session_id: &str,
    actor_scope: Option<&str>,
    include_card: bool,
) -> Result<DailyReconciliationView, AppError> {
    let session = sqlx::query(
        "SELECT id, status, opened_by_user_id, opening_cash, counted_cash, variance_amount
         FROM cash_sessions
         WHERE id=$1 AND ($2::text IS NULL OR opened_by_user_id=$2)",
    )
    .bind(session_id)
    .bind(actor_scope)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Till not found."))?;

    let movements = sqlx::query(
        "SELECT
            COALESCE(SUM(amount) FILTER (WHERE movement_kind='in'),0) AS cash_in,
            COALESCE(SUM(amount) FILTER (WHERE movement_kind='out'),0) AS cash_out,
            COALESCE(SUM(amount) FILTER (WHERE movement_kind='tip_payout'),0) AS tips_paid_out
         FROM cash_session_movements m
         WHERE session_id=$1 AND NOT EXISTS (
            SELECT 1 FROM documents rev WHERE rev.originating_document_id=m.document_id
              AND rev.doc_type='reversal' AND rev.status='posted')",
    )
    .bind(session_id)
    .fetch_one(pool)
    .await?;
    let settlements = sqlx::query(
        "SELECT COALESCE(SUM(signed) FILTER (WHERE signed > 0),0) AS inbound,
                COALESCE(SUM(-signed) FILTER (WHERE signed < 0),0) AS outbound
         FROM (SELECT CASE
                WHEN d.doc_type IN ('sale','customer_receipt','customer_deposit','purchase_return','supplier_advance_refund') THEN rs.amount
                WHEN d.doc_type IN ('sale_return','supplier_payment','supplier_advance','customer_deposit_refund','cash_expense','supplier_purchase','customer_purchase') THEN -rs.amount
                ELSE 0 END AS signed
               FROM recorded_settlements rs JOIN documents d ON d.id=rs.document_id
               WHERE rs.cash_session_id=$1 AND rs.method='cash' AND d.status='posted'
                 AND NOT EXISTS (SELECT 1 FROM documents rev
                    WHERE rev.originating_document_id=d.id
                      AND rev.doc_type='reversal' AND rev.status='posted')) q",
    )
        .bind(session_id)
        .fetch_one(pool)
        .await?;
    let opening: Decimal = session.try_get("opening_cash")?;
    let movement_in: Decimal = movements.try_get("cash_in")?;
    let movement_out: Decimal = movements.try_get("cash_out")?;
    let tips_paid_out: Decimal = movements.try_get("tips_paid_out")?;
    let settlement_in: Decimal = settlements.try_get("inbound")?;
    let settlement_out: Decimal = settlements.try_get("outbound")?;
    let expected =
        opening + movement_in - movement_out - tips_paid_out + settlement_in - settlement_out;
    let counted: Option<Decimal> = session.try_get("counted_cash")?;
    let variance: Option<Decimal> = counted.map(|value| value - expected);

    let movement_sources = sqlx::query(
        "SELECT d.id AS document_id, d.doc_number, d.doc_type,
                m.movement_kind, m.amount
         FROM cash_session_movements m JOIN documents d ON d.id=m.document_id
         WHERE m.session_id=$1 AND d.status='posted' AND NOT EXISTS (
            SELECT 1 FROM documents rev WHERE rev.originating_document_id=d.id
              AND rev.doc_type='reversal' AND rev.status='posted')
         ORDER BY m.created_at",
    )
    .bind(session_id)
    .fetch_all(pool)
    .await?;
    let source_rows = sqlx::query(
        "SELECT d.id AS document_id, d.doc_number, d.doc_type, rs.method,
                CASE
                  WHEN d.doc_type IN ('sale','customer_receipt','customer_deposit','purchase_return','supplier_advance_refund') THEN rs.amount
                  WHEN d.doc_type IN ('sale_return','supplier_payment','supplier_advance','customer_deposit_refund','cash_expense','supplier_purchase','customer_purchase') THEN -rs.amount
                  ELSE 0 END AS signed
         FROM recorded_settlements rs JOIN documents d ON d.id=rs.document_id
         WHERE rs.cash_session_id=$1 AND rs.method='cash'
           AND d.status='posted' AND NOT EXISTS (
              SELECT 1 FROM documents rev WHERE rev.originating_document_id=d.id
                AND rev.doc_type='reversal' AND rev.status='posted')
         ORDER BY rs.created_at",
    )
        .bind(session_id)
        .fetch_all(pool)
        .await?;
    let mut sources = movement_sources
        .into_iter()
        .map(|row| {
            let kind: String = row.try_get("movement_kind")?;
            let tip_payout = kind == "tip_payout";
            Ok(ReconciliationSource {
                document_id: row.try_get("document_id")?,
                doc_number: row.try_get("doc_number")?,
                doc_type: row.try_get("doc_type")?,
                method: if tip_payout {
                    "tip_payout"
                } else {
                    "cash_movement"
                }
                .into(),
                direction: if kind == "in" { "in" } else { "out" }.into(),
                amount: money_string(row.try_get("amount")?),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let card_rows = if include_card {
        sqlx::query(
            "SELECT d.id AS document_id,d.doc_number,d.doc_type,rs.method,
                    CASE
                      WHEN d.doc_type IN ('sale','customer_receipt','customer_deposit','purchase_return','supplier_advance_refund') THEN rs.amount
                      WHEN d.doc_type IN ('sale_return','supplier_payment','supplier_advance','customer_deposit_refund','cash_expense','supplier_purchase','customer_purchase') THEN -rs.amount
                      ELSE 0 END AS signed
             FROM recorded_settlements rs JOIN documents d ON d.id=rs.document_id
             WHERE rs.method='card_terminal' AND d.status='posted'
               AND NOT EXISTS (SELECT 1 FROM documents rev
                  WHERE rev.originating_document_id=d.id
                    AND rev.doc_type='reversal' AND rev.status='posted')
             ORDER BY rs.created_at",
        )
        .fetch_all(pool)
        .await?
    } else {
        Vec::new()
    };
    for row in source_rows {
        let method: String = row.try_get("method")?;
        let signed: Decimal = row.try_get("signed")?;
        sources.push(ReconciliationSource {
            document_id: row.try_get("document_id")?,
            doc_number: row.try_get("doc_number")?,
            doc_type: row.try_get("doc_type")?,
            method,
            direction: if signed >= Decimal::ZERO { "in" } else { "out" }.into(),
            amount: money_string(signed.abs()),
        });
    }
    let mut card_collected = Decimal::ZERO;
    let mut card_sources = Vec::new();
    for row in card_rows {
        let signed: Decimal = row.try_get("signed")?;
        card_collected += signed;
        card_sources.push(ReconciliationSource {
            document_id: row.try_get("document_id")?,
            doc_number: row.try_get("doc_number")?,
            doc_type: row.try_get("doc_type")?,
            method: row.try_get("method")?,
            direction: if signed >= Decimal::ZERO { "in" } else { "out" }.into(),
            amount: money_string(signed.abs()),
        });
    }
    let (card_settled, card_outstanding) = if include_card {
        let settled: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(css.amount),0)
             FROM card_settlement_sources css
             JOIN card_settlements cs ON cs.id=css.card_settlement_id
             JOIN documents d ON d.id=cs.document_id
             WHERE d.status='posted'",
        )
        .fetch_one(pool)
        .await?;
        (Some(settled), Some(card_collected - settled))
    } else {
        (None, None)
    };
    let available = |value: Option<Decimal>| AvailabilityAmount {
        status: if value.is_some() {
            "available"
        } else {
            "unavailable"
        }
        .into(),
        amount: value.map(money_string),
    };
    let pending = |value: Option<Decimal>| AvailabilityAmount {
        status: if value.is_some() {
            "available"
        } else {
            "pending"
        }
        .into(),
        amount: value.map(money_string),
    };
    Ok(DailyReconciliationView {
        session_id: session.try_get("id")?,
        session_status: session.try_get("status")?,
        opened_by_user_id: session.try_get("opened_by_user_id")?,
        opening_cash: money_string(opening),
        cash_movements_in: money_string(movement_in),
        cash_movements_out: money_string(movement_out),
        tips_paid_out: money_string(tips_paid_out),
        cash_settlements_in: money_string(settlement_in),
        cash_settlements_out: money_string(settlement_out),
        expected_cash: money_string(expected),
        counted_cash: pending(counted),
        variance: pending(variance),
        card_collected: available(include_card.then_some(card_collected)),
        card_settled: available(card_settled),
        card_outstanding: available(card_outstanding),
        card_scope: if include_card {
            "shop_all_posted_history"
        } else {
            "unavailable_for_role"
        }
        .into(),
        sources,
        card_sources,
        correction_policy: "Investigate source documents first. Phase 8 adds no adjustment or write-off route beyond the established till-close contract.".into(),
    })
}

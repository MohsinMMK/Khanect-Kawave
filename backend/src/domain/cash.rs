use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money};

use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, credit, debit, hash_payload, load_document,
    lock_idempotency, post_ledger, record_idempotency, record_idempotency_optional,
    require_idempotency_key,
};

#[derive(Debug, Serialize)]
pub struct CashSessionView {
    pub id: String,
    pub status: String,
    pub opened_by_user_id: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
    pub opening_cash: String,
    pub counted_cash: Option<String>,
    pub expected_cash: Option<String>,
    pub variance_amount: Option<String>,
    pub notes: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct OpenSessionRequest {
    /// Optional so older clients keep working; with a key, a retried open
    /// returns the till this request opened instead of the one-open-till refusal.
    #[serde(default)]
    pub idempotency_key: Option<String>,
    pub opening_cash: String,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MovementRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub kind: String,
    pub amount: String,
    pub memo: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CloseSessionRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub counted_cash: String,
    pub notes: Option<String>,
}

pub async fn list_sessions(pool: &PgPool) -> Result<Vec<CashSessionView>, AppError> {
    let rows = sqlx::query(
        "SELECT id, status, opened_by_user_id, opened_at, closed_at, opening_cash,
                counted_cash, expected_cash, variance_amount, notes
         FROM cash_sessions ORDER BY opened_at DESC LIMIT 100",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_session).collect()
}

// Cashiers can attribute cash to any open till, but retain only their own history.
// Detail, reconciliation, movement and close use the separate ownership check.
pub async fn list_sessions_for_user(
    pool: &PgPool,
    user_id: &str,
) -> Result<Vec<CashSessionView>, AppError> {
    let rows = sqlx::query(
        "SELECT id, status, opened_by_user_id, opened_at, closed_at, opening_cash,
                counted_cash, expected_cash, variance_amount, notes
         FROM cash_sessions
         WHERE status='open' OR id IN (
             SELECT id FROM cash_sessions WHERE opened_by_user_id=$1
             ORDER BY opened_at DESC LIMIT 100
         )
         ORDER BY opened_at DESC",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_session).collect()
}

pub async fn list_open_sessions(pool: &PgPool) -> Result<Vec<CashSessionView>, AppError> {
    let rows = sqlx::query(
        "SELECT id, status, opened_by_user_id, opened_at, closed_at, opening_cash,
                counted_cash, expected_cash, variance_amount, notes
         FROM cash_sessions
         WHERE status = 'open'
         ORDER BY opened_at DESC",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_session).collect()
}

pub async fn get_session(pool: &PgPool, id: &str) -> Result<CashSessionView, AppError> {
    let row = sqlx::query(
        "SELECT id, status, opened_by_user_id, opened_at, closed_at, opening_cash,
                counted_cash, expected_cash, variance_amount, notes
         FROM cash_sessions WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Till not found."))?;
    map_session(row)
}

pub async fn get_session_for_user(
    pool: &PgPool,
    id: &str,
    user_id: &str,
) -> Result<CashSessionView, AppError> {
    let row = sqlx::query(
        "SELECT id, status, opened_by_user_id, opened_at, closed_at, opening_cash,
                counted_cash, expected_cash, variance_amount, notes
         FROM cash_sessions WHERE id=$1 AND opened_by_user_id=$2",
    )
    .bind(id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Till not found."))?;
    map_session(row)
}

pub async fn open_session(
    pool: &PgPool,
    actor_id: &str,
    request: OpenSessionRequest,
) -> Result<CashSessionView, AppError> {
    let opening = parse_money(&request.opening_cash)
        .map_err(|_| AppError::validation("Enter a valid opening cash amount."))?;
    super::ledger::check_posting_memo(request.notes.as_deref())?;
    if opening < Decimal::ZERO {
        return Err(AppError::validation("Opening cash cannot be below zero."));
    }
    let idempotency_key = request.idempotency_key.as_deref();
    if let Some(key) = idempotency_key {
        require_idempotency_key(key)?;
    }
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let id = new_id();
    let mut tx = pool.begin().await?;
    if let Some(key) = idempotency_key {
        let replayed = lock_idempotency(&mut tx, actor_id, key, &hash).await?;
        if replayed.is_some() {
            let opened_id = replayed_session_id(&mut tx, actor_id, key).await?;
            tx.commit().await?;
            return get_session(pool, &opened_id).await;
        }
    }
    if opening != Decimal::ZERO {
        super::transaction_date::admit_today(&mut tx, actor_id).await?;
    }
    sqlx::query(
        "INSERT INTO cash_sessions (id, opened_by_user_id, opening_cash, status, notes)
         VALUES ($1,$2,$3,'open',$4)",
    )
    .bind(&id)
    .bind(actor_id)
    .bind(opening)
    .bind(request.notes.clone().unwrap_or_default())
    .execute(&mut *tx)
    .await?;
    if let Some(key) = idempotency_key {
        // Opening a till posts nothing, so the key maps to no document or
        // journal (the zero-variance stocktake approval does the same).
        record_idempotency_optional(&mut tx, actor_id, key, &hash, None, None).await?;
    }
    tx.commit().await?;
    get_session(pool, &id).await
}

/// The till a replayed open request opened. The key row and the till were
/// written in one transaction, so both carry that transaction's `now()`; the
/// match still finds the till after it has been closed. One open till per
/// shop is enforced by the `cash_sessions_one_open` index.
async fn replayed_session_id(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    actor_id: &str,
    key: &str,
) -> Result<String, AppError> {
    sqlx::query_scalar::<_, String>(
        "SELECT s.id FROM cash_sessions s
         JOIN idempotency_keys k
           ON k.actor_user_id = s.opened_by_user_id AND k.created_at = s.opened_at
         WHERE k.actor_user_id = $1 AND k.request_key = $2
         ORDER BY s.opened_at DESC
         LIMIT 1",
    )
    .bind(actor_id)
    .bind(key.trim())
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Till not found."))
}

pub async fn move_cash(
    pool: &PgPool,
    actor_id: &str,
    session_id: &str,
    request: MovementRequest,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    // Period before till, the order every sale and payment uses.
    super::period::lock_period_row(&mut tx, &request.period_id).await?;
    let status: String =
        sqlx::query_scalar("SELECT status FROM cash_sessions WHERE id = $1 FOR UPDATE")
            .bind(session_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Till not found."))?;
    if status != "open" {
        return Err(AppError::conflict("This till is closed."));
    }
    let amount =
        parse_money(&request.amount).map_err(|_| AppError::validation("Enter a valid amount."))?;
    if amount <= Decimal::ZERO {
        return Err(AppError::validation("Enter an amount above zero."));
    }
    let cash = account_by_purpose(&mut tx, "cash").await?;
    let bank = account_by_purpose(&mut tx, "bank").await?;
    let (lines, kind) = match request.kind.as_str() {
        // Memos and the error follow the Money task's labels; the accounts
        // and amounts are the same as before.
        "in" => (
            vec![
                debit(cash, amount, None, "bring from the bank"),
                credit(bank, amount, None, "bring from the bank"),
            ],
            "in",
        ),
        "out" => (
            vec![
                debit(bank, amount, None, "take to the bank"),
                credit(cash, amount, None, "take to the bank"),
            ],
            "out",
        ),
        _ => {
            return Err(AppError::validation(
                "Choose Bring from the bank or Take to the bank.",
            ));
        }
    };
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "cash_movement",
            number_prefix: "CM",
            period_id: request.period_id.clone(),
            party_id: None,
            originating_document_id: None,
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_default(),
            lines,
            reversal_of_journal_id: None,
            source: "cash_movement",
        },
    )
    .await?;
    sqlx::query(
        "INSERT INTO cash_session_movements (
            id, session_id, movement_kind, amount, document_id, journal_id, memo, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(new_id())
    .bind(session_id)
    .bind(kind)
    .bind(amount)
    .bind(&posted.document_id)
    .bind(&posted.journal_id)
    .bind(request.memo.clone().unwrap_or_default())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &posted.document_id,
        Some(&posted.journal_id),
    )
    .await?;
    let view = load_document(&mut tx, &posted.document_id).await?;
    tx.commit().await?;
    Ok(view)
}

pub async fn close_session(
    pool: &PgPool,
    actor_id: &str,
    session_id: &str,
    request: CloseSessionRequest,
) -> Result<CashSessionView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    // The closing note is also the variance document's memo.
    super::ledger::check_posting_memo(request.notes.as_deref())?;
    let hash = hash_payload(&serde_json::json!({
        "session_id": session_id,
        "idempotency_key": request.idempotency_key,
        "period_id": request.period_id,
        "counted_cash": request.counted_cash,
        "notes": request.notes,
    }));
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let _ = document_id;
        tx.commit().await?;
        return get_session(pool, session_id).await;
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    // Period before till, the order every sale and payment uses; the period is
    // still checked below, after the till checks.
    super::period::lock_period_row(&mut tx, &request.period_id).await?;
    let row =
        sqlx::query("SELECT status, opening_cash FROM cash_sessions WHERE id = $1 FOR UPDATE")
            .bind(session_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Till not found."))?;
    let status: String = row.try_get("status")?;
    if status != "open" {
        return Err(AppError::conflict("This till is already closed."));
    }
    let opening: Decimal = row.try_get("opening_cash")?;
    let counted = parse_money(&request.counted_cash)
        .map_err(|_| AppError::validation("Enter a valid counted cash amount."))?;
    if counted < Decimal::ZERO {
        return Err(AppError::validation("Counted cash cannot be below zero."));
    }
    let moved: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(CASE WHEN movement_kind = 'in' THEN amount ELSE -amount END), 0)
         FROM cash_session_movements m
         WHERE session_id = $1
           AND NOT EXISTS (
                SELECT 1 FROM documents rev
                WHERE rev.originating_document_id = m.document_id
                  AND rev.doc_type = 'reversal'
                  AND rev.status = 'posted'
           )",
    )
    .bind(session_id)
    .fetch_one(&mut *tx)
    .await?;
    let net_sales: Decimal = sqlx::query_scalar(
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
    .fetch_one(&mut *tx)
    .await?;
    let expected = opening + moved + net_sales;
    let variance = counted - expected;
    // A zero-variance close posts nothing, so check the period here to keep closing
    // inside an open period like every other cash posting.
    super::period::lock_open_period(&mut tx, &request.period_id).await?;
    let mut variance_document_id: Option<String> = None;
    if variance != Decimal::ZERO {
        let cash = account_by_purpose(&mut tx, "cash").await?;
        let opex = account_by_purpose(&mut tx, "opex").await?;
        let lines = if variance > Decimal::ZERO {
            vec![
                debit(cash, variance, None, "cash over"),
                credit(opex, variance, None, "cash over"),
            ]
        } else {
            let shortage = -variance;
            vec![
                debit(opex, shortage, None, "cash short"),
                credit(cash, shortage, None, "cash short"),
            ]
        };
        let posted = post_ledger(
            &mut tx,
            actor_id,
            LedgerPost {
                document_id: new_id(),
                doc_type: "cash_variance",
                number_prefix: "CV",
                period_id: request.period_id.clone(),
                party_id: None,
                originating_document_id: None,
                linked_document_id: None,
                offset_amount: Some(variance.abs()),
                memo: request
                    .notes
                    .clone()
                    .unwrap_or_else(|| "cash variance".into()),
                lines,
                reversal_of_journal_id: None,
                source: "cash_variance",
            },
        )
        .await?;
        variance_document_id = Some(posted.document_id.clone());
    }
    record_idempotency_optional(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        variance_document_id.as_deref(),
        None,
    )
    .await?;
    sqlx::query(
        "UPDATE cash_sessions
         SET status = 'closed', closed_at = now(), closed_by_user_id = $2,
             counted_cash = $3, expected_cash = $4, variance_amount = $5,
             variance_document_id = $6, notes = $7
         WHERE id = $1",
    )
    .bind(session_id)
    .bind(actor_id)
    .bind(counted)
    .bind(expected)
    .bind(variance)
    .bind(&variance_document_id)
    .bind(request.notes.clone().unwrap_or_default())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_session(pool, session_id).await
}

fn map_session(row: sqlx::postgres::PgRow) -> Result<CashSessionView, AppError> {
    Ok(CashSessionView {
        id: row.try_get("id")?,
        status: row.try_get("status")?,
        opened_by_user_id: row.try_get("opened_by_user_id")?,
        opened_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("opened_at")?
            .to_rfc3339(),
        closed_at: row
            .try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("closed_at")?
            .map(|value| value.to_rfc3339()),
        opening_cash: money_string(row.try_get("opening_cash")?),
        counted_cash: row
            .try_get::<Option<Decimal>, _>("counted_cash")?
            .map(money_string),
        expected_cash: row
            .try_get::<Option<Decimal>, _>("expected_cash")?
            .map(money_string),
        variance_amount: row
            .try_get::<Option<Decimal>, _>("variance_amount")?
            .map(money_string),
        notes: row.try_get("notes")?,
    })
}

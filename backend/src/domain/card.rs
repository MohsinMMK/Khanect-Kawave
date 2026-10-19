use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

use super::commerce::money_positive;
use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, credit, debit, hash_payload, load_document,
    lock_idempotency, post_ledger, record_idempotency, require_idempotency_key,
};

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CardSettlementRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub clearing_amount: String,
    pub fee_amount: String,
    pub bank_amount: String,
    pub terminal_reference: Option<String>,
    pub memo: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CardSettlementView {
    pub id: String,
    pub document: DocumentView,
    pub clearing_amount: String,
    pub fee_amount: String,
    pub bank_amount: String,
    pub terminal_reference: Option<String>,
    pub status: String,
}

pub async fn post_card_settlement(
    pool: &PgPool,
    actor_id: &str,
    request: CardSettlementRequest,
) -> Result<CardSettlementView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_settlement(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    // Period before `card_clearing`, the order card sales and returns use.
    super::period::lock_period_row(&mut tx, &request.period_id).await?;
    super::business_lock::lock_business_key(&mut tx, "card_clearing").await?;
    let clearing = money_positive(&request.clearing_amount, "clearing_amount")?;
    let fee = money_positive(&request.fee_amount, "fee_amount")?;
    let bank = money_positive(&request.bank_amount, "bank_amount")?;
    if clearing <= Decimal::ZERO {
        return Err(AppError::validation("The card total must be above zero."));
    }
    if bank + fee != clearing {
        return Err(AppError::validation(
            "The bank amount plus the fee must equal the card total.",
        ));
    }
    let terminal_reference = request
        .terminal_reference
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(reference) = terminal_reference {
        let taken: bool = sqlx::query_scalar(
            "SELECT EXISTS(
                SELECT 1 FROM card_settlements
                WHERE terminal_reference = $1
             )",
        )
        .bind(reference)
        .fetch_one(&mut *tx)
        .await?;
        if taken {
            return Err(AppError::conflict(
                "This card payment was already paid out.",
            ));
        }
    }
    let sources = sqlx::query(
        "SELECT rs.id, rs.amount, rs.terminal_reference,
                rs.amount - COALESCE((
                    SELECT SUM(css.amount) FROM card_settlement_sources css
                    WHERE css.recorded_settlement_id = rs.id
                ), 0) AS remaining
         FROM recorded_settlements rs
         JOIN documents d ON d.id = rs.document_id
         WHERE rs.method = 'card_terminal'
           AND d.doc_type IN (
                'sale', 'customer_receipt', 'customer_deposit',
                'purchase_return', 'supplier_advance_refund'
           )
           AND d.status = 'posted'
           AND NOT EXISTS (
                SELECT 1 FROM documents rev
                WHERE rev.originating_document_id = d.id
                  AND rev.doc_type = 'reversal'
                  AND rev.status = 'posted'
           )
         ORDER BY rs.created_at
         FOR UPDATE OF rs",
    )
    .fetch_all(&mut *tx)
    .await?;
    let mut remaining_sources: Vec<(String, Decimal)> = Vec::new();
    for row in sources {
        let remaining: Decimal = row.try_get("remaining")?;
        if remaining <= Decimal::ZERO {
            continue;
        }
        let recorded_ref: Option<String> = row.try_get("terminal_reference")?;
        if let Some(wanted) = terminal_reference
            && recorded_ref.as_deref() != Some(wanted)
        {
            continue;
        }
        remaining_sources.push((row.try_get("id")?, remaining));
    }
    let clearing_acct = account_by_purpose(&mut tx, "card_clearing").await?;
    let ledger_outstanding: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount),0)
         FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
         WHERE jl.account_id=$1",
    )
    .bind(&clearing_acct)
    .fetch_one(&mut *tx)
    .await?;
    let receipt_outstanding: Decimal = remaining_sources.iter().map(|(_, amount)| *amount).sum();
    let outstanding = receipt_outstanding.min(ledger_outstanding.max(Decimal::ZERO));
    if clearing > outstanding {
        return Err(AppError::conflict(
            "This card payout is more than the card payments still waiting to be paid out.",
        ));
    }
    let mut to_allocate = clearing;
    let mut allocations: Vec<(String, Decimal)> = Vec::new();
    for (id, remaining) in remaining_sources {
        if to_allocate <= Decimal::ZERO {
            break;
        }
        let take = to_allocate.min(remaining);
        allocations.push((id, take));
        to_allocate -= take;
    }
    if to_allocate > Decimal::ZERO || allocations.is_empty() {
        return Err(AppError::conflict(
            "No card payments match this card payout.",
        ));
    }
    let bank_acct = account_by_purpose(&mut tx, "bank").await?;
    let fees = account_by_purpose(&mut tx, "card_fees").await?;
    let mut lines = vec![credit(clearing_acct, clearing, None, "card settlement")];
    if bank > Decimal::ZERO {
        lines.push(debit(bank_acct, bank, None, "card settlement"));
    }
    if fee > Decimal::ZERO {
        lines.push(debit(fees, fee, None, "card settlement fee"));
    }
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "card_settlement",
            number_prefix: "CS",
            period_id: request.period_id.clone(),
            party_id: None,
            originating_document_id: None,
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_default(),
            lines,
            reversal_of_journal_id: None,
            source: "card_settlement",
        },
    )
    .await?;
    let settlement_id = new_id();
    sqlx::query(
        "INSERT INTO card_settlements (
            id, document_id, journal_id, clearing_amount, fee_amount, bank_amount,
            terminal_reference, status, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'reconciled',$8)",
    )
    .bind(&settlement_id)
    .bind(&posted.document_id)
    .bind(&posted.journal_id)
    .bind(clearing)
    .bind(fee)
    .bind(bank)
    .bind(terminal_reference)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    for (recorded_id, amount) in allocations {
        sqlx::query(
            "INSERT INTO card_settlement_sources (
                id, card_settlement_id, recorded_settlement_id, amount
             ) VALUES ($1,$2,$3,$4)",
        )
        .bind(new_id())
        .bind(&settlement_id)
        .bind(&recorded_id)
        .bind(amount)
        .execute(&mut *tx)
        .await?;
    }
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &posted.document_id,
        Some(&posted.journal_id),
    )
    .await?;
    let view = load_settlement(&mut tx, &posted.document_id).await?;
    tx.commit().await?;
    Ok(view)
}

async fn load_settlement(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    document_id: &str,
) -> Result<CardSettlementView, AppError> {
    use sqlx::Row;
    let document = load_document(tx, document_id).await?;
    let row = sqlx::query(
        "SELECT id, clearing_amount, fee_amount, bank_amount, terminal_reference, status
         FROM card_settlements WHERE document_id = $1",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(CardSettlementView {
        id: row.try_get("id")?,
        document,
        clearing_amount: money_string(row.try_get("clearing_amount")?),
        fee_amount: money_string(row.try_get("fee_amount")?),
        bank_amount: money_string(row.try_get("bank_amount")?),
        terminal_reference: row.try_get("terminal_reference")?,
        status: row.try_get("status")?,
    })
}

use chrono::Utc;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money};

use super::period::lock_open_period;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct JournalLineInput {
    pub account_id: String,
    pub debit: String,
    pub credit: String,
    pub party_id: Option<String>,
    pub memo: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PostJournalRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub memo: Option<String>,
    pub lines: Vec<JournalLineInput>,
}

#[derive(Debug, Clone, Serialize)]
pub struct JournalLineView {
    pub line_no: i32,
    pub account_id: String,
    pub debit: String,
    pub credit: String,
    pub party_id: Option<String>,
    pub memo: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct JournalView {
    pub id: String,
    pub document_id: String,
    pub period_id: String,
    pub memo: String,
    pub posted_at: String,
    pub lines: Vec<JournalLineView>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BalancedLine {
    pub account_id: String,
    pub debit: Decimal,
    pub credit: Decimal,
    pub party_id: Option<String>,
    pub memo: String,
}

pub fn validate_balanced_lines(lines: &[JournalLineInput]) -> Result<Vec<BalancedLine>, AppError> {
    if lines.len() < 2 {
        return Err(AppError::validation(
            "A journal entry needs at least two lines.",
        ));
    }
    parse_journal_lines_allow_unbalanced(lines, true)
}

pub fn parse_journal_lines_allow_unbalanced(
    lines: &[JournalLineInput],
    must_balance: bool,
) -> Result<Vec<BalancedLine>, AppError> {
    let mut balanced = Vec::with_capacity(lines.len());
    let mut debit_total = Decimal::ZERO;
    let mut credit_total = Decimal::ZERO;
    for line in lines {
        if line.account_id.trim().is_empty() {
            return Err(AppError::validation("Choose an account for each line."));
        }
        let debit = parse_money(&line.debit)
            .map_err(|_| AppError::validation("Enter a valid debit amount."))?;
        let credit = parse_money(&line.credit)
            .map_err(|_| AppError::validation("Enter a valid credit amount."))?;
        if debit < Decimal::ZERO || credit < Decimal::ZERO {
            return Err(AppError::validation(
                "Debit and credit amounts cannot be below zero.",
            ));
        }
        let debit_pos = debit > Decimal::ZERO;
        let credit_pos = credit > Decimal::ZERO;
        if debit_pos == credit_pos {
            return Err(AppError::validation(
                "Each line needs a debit or a credit, not both.",
            ));
        }
        debit_total += debit;
        credit_total += credit;
        balanced.push(BalancedLine {
            account_id: line.account_id.trim().to_string(),
            debit,
            credit,
            party_id: line.party_id.clone().filter(|value| !value.is_empty()),
            memo: line.memo.clone().unwrap_or_default(),
        });
    }
    if must_balance && debit_total != credit_total {
        return Err(AppError::unbalanced_journal());
    }
    Ok(balanced)
}

pub fn payload_hash(request: &PostJournalRequest) -> String {
    let canonical = serde_json::json!({
        "period_id": request.period_id,
        "memo": request.memo,
        "lines": request.lines.iter().map(|line| {
            serde_json::json!({
                "account_id": line.account_id,
                "debit": line.debit,
                "credit": line.credit,
                "party_id": line.party_id,
                "memo": line.memo,
            })
        }).collect::<Vec<_>>(),
    });
    let bytes = serde_json::to_vec(&canonical).unwrap_or_default();
    hex::encode(Sha256::digest(bytes))
}

pub async fn post_accountant_journal(
    pool: &PgPool,
    actor_id: &str,
    request: PostJournalRequest,
) -> Result<JournalView, AppError> {
    if request.idempotency_key.trim().is_empty() || request.idempotency_key.len() > 80 {
        return Err(AppError::validation(
            "Something went wrong with this request. Reload the page and try again.",
        ));
    }
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    for line in &request.lines {
        super::ledger::check_posting_memo(line.memo.as_deref())?;
    }
    let lines = validate_balanced_lines(&request.lines)?;
    let hash = payload_hash(&request);
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("{}:{}", actor_id, request.idempotency_key.trim()))
        .execute(&mut *tx)
        .await?;

    if let Some(existing) =
        load_idempotent(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        tx.commit().await?;
        return Ok(existing);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;

    // Money lock order: parties (sorted) before the period. The journal line
    // foreign key would otherwise take each party lock after the period.
    let party_ids: Vec<&str> = lines
        .iter()
        .filter_map(|line| line.party_id.as_deref())
        .collect();
    super::subledger::lock_parties_sorted(&mut tx, &party_ids).await?;
    lock_open_period(&mut tx, &request.period_id).await?;
    assert_manual_accounts(&mut tx, &lines).await?;

    let document_id = new_id();
    let journal_id = new_id();
    let doc_number = super::ledger::document_snapshot::allocate_document_number(
        &mut tx,
        "accountant_journal",
        "AJ",
    )
    .await?;
    let posted_at = Utc::now();
    let memo = request.memo.clone().unwrap_or_default();

    sqlx::query(
        "INSERT INTO documents (
            id, doc_type, status, doc_number, period_id, memo, posted_at, posted_by_user_id,
            created_by_user_id
         ) VALUES ($1,'accountant_journal','posted',$2,$3,$4,$5,$6,$6)",
    )
    .bind(&document_id)
    .bind(&doc_number)
    .bind(&request.period_id)
    .bind(&memo)
    .bind(posted_at)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;

    super::ledger::document_snapshot::capture_issue_identity(&mut tx, &document_id).await?;

    sqlx::query(
        "INSERT INTO journals (
            id, document_id, period_id, source, memo, posted_at, posted_by_user_id
         ) VALUES ($1,$2,$3,'accountant_journal',$4,$5,$6)",
    )
    .bind(&journal_id)
    .bind(&document_id)
    .bind(&request.period_id)
    .bind(&memo)
    .bind(posted_at)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;

    for (index, line) in lines.iter().enumerate() {
        let line_no = (index + 1) as i32;
        sqlx::query(
            "INSERT INTO journal_lines (
                id, journal_id, line_no, account_id, party_id, debit_amount, credit_amount, memo
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        )
        .bind(new_id())
        .bind(&journal_id)
        .bind(line_no)
        .bind(&line.account_id)
        .bind(&line.party_id)
        .bind(line.debit)
        .bind(line.credit)
        .bind(&line.memo)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        "INSERT INTO idempotency_keys (actor_user_id, request_key, payload_hash, journal_id, document_id)
         VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(actor_id)
    .bind(request.idempotency_key.trim())
    .bind(&hash)
    .bind(&journal_id)
    .bind(&document_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'journal.post','journal',$3,jsonb_build_object('document_id',$4))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(&journal_id)
    .bind(&document_id)
    .execute(&mut *tx)
    .await?;

    let view = load_journal(&mut tx, &journal_id).await?;
    tx.commit().await?;
    Ok(view)
}

async fn load_idempotent(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    hash: &str,
) -> Result<Option<JournalView>, AppError> {
    let row = sqlx::query(
        "SELECT payload_hash, journal_id FROM idempotency_keys
         WHERE actor_user_id = $1 AND request_key = $2",
    )
    .bind(actor_id)
    .bind(key.trim())
    .fetch_optional(&mut **tx)
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    use sqlx::Row;
    let stored_hash: String = row.try_get("payload_hash")?;
    if stored_hash != hash {
        return Err(AppError::idempotency_mismatch());
    }
    let journal_id: Option<String> = row.try_get("journal_id")?;
    let journal_id = journal_id.ok_or_else(AppError::internal)?;
    let journal = load_journal(tx, &journal_id).await?;
    Ok(Some(journal))
}

async fn assert_manual_accounts(
    tx: &mut Transaction<'_, Postgres>,
    lines: &[BalancedLine],
) -> Result<(), AppError> {
    for line in lines {
        let row =
            sqlx::query("SELECT is_active, manual_posting_allowed FROM accounts WHERE id = $1")
                .bind(&line.account_id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| AppError::validation("Account not found."))?;
        use sqlx::Row;
        let is_active: bool = row.try_get("is_active")?;
        let allowed: bool = row.try_get("manual_posting_allowed")?;
        if !is_active {
            return Err(AppError::validation("This account is not active."));
        }
        if !allowed {
            return Err(AppError::forbidden());
        }
        if let Some(party_id) = &line.party_id {
            let exists: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM parties WHERE id = $1)")
                    .bind(party_id)
                    .fetch_one(&mut **tx)
                    .await?;
            if !exists {
                return Err(AppError::validation("Customer or supplier not found."));
            }
        }
    }
    Ok(())
}

async fn load_journal(
    tx: &mut Transaction<'_, Postgres>,
    journal_id: &str,
) -> Result<JournalView, AppError> {
    let header = sqlx::query(
        "SELECT id, document_id, period_id, memo, posted_at FROM journals WHERE id = $1",
    )
    .bind(journal_id)
    .fetch_one(&mut **tx)
    .await?;
    let lines = sqlx::query(
        "SELECT line_no, account_id, debit_amount, credit_amount, party_id, memo
         FROM journal_lines WHERE journal_id = $1 ORDER BY line_no",
    )
    .bind(journal_id)
    .fetch_all(&mut **tx)
    .await?;
    use sqlx::Row;
    Ok(JournalView {
        id: header.try_get("id")?,
        document_id: header.try_get("document_id")?,
        period_id: header.try_get("period_id")?,
        memo: header.try_get("memo")?,
        posted_at: header
            .try_get::<chrono::DateTime<Utc>, _>("posted_at")?
            .to_rfc3339(),
        lines: lines
            .into_iter()
            .map(|row| {
                Ok(JournalLineView {
                    line_no: row.try_get("line_no")?,
                    account_id: row.try_get("account_id")?,
                    debit: money_string(row.try_get("debit_amount")?),
                    credit: money_string(row.try_get("credit_amount")?),
                    party_id: row.try_get("party_id")?,
                    memo: row.try_get("memo")?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
    })
}

pub async fn journal_is_immutable(pool: &PgPool, journal_id: &str) -> Result<bool, AppError> {
    let result = sqlx::query("UPDATE journals SET memo = memo WHERE id = $1")
        .bind(journal_id)
        .execute(pool)
        .await;
    match result {
        Ok(_) => Ok(false),
        Err(error) => {
            let message = error.to_string();
            if message.contains("immutable") {
                Ok(true)
            } else {
                Err(error.into())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(account: &str, debit: &str, credit: &str) -> JournalLineInput {
        JournalLineInput {
            account_id: account.to_string(),
            debit: debit.to_string(),
            credit: credit.to_string(),
            party_id: None,
            memo: None,
        }
    }

    #[test]
    fn balanced_two_line_journal() {
        let lines =
            validate_balanced_lines(&[line("a", "10.00", "0.00"), line("b", "0.00", "10.00")])
                .unwrap();
        assert_eq!(lines.len(), 2);
    }

    #[test]
    fn rejects_unbalanced() {
        let error =
            validate_balanced_lines(&[line("a", "10.00", "0.00"), line("b", "0.00", "9.00")])
                .unwrap_err();
        assert_eq!(error.code, "unbalanced_journal");
    }

    #[test]
    fn rejects_both_debit_and_credit() {
        let error =
            validate_balanced_lines(&[line("a", "10.00", "10.00"), line("b", "0.00", "0.00")])
                .unwrap_err();
        assert_eq!(error.code, "validation_failed");
    }

    #[test]
    fn payload_hash_binds_body() {
        let a = PostJournalRequest {
            idempotency_key: "k1".into(),
            period_id: "p1".into(),
            memo: Some("m".into()),
            lines: vec![line("a", "1.00", "0.00"), line("b", "0.00", "1.00")],
        };
        let mut b = a.clone();
        b.lines[0].debit = "2.00".into();
        assert_ne!(payload_hash(&a), payload_hash(&b));
        b.lines[0].debit = "1.00".into();
        assert_eq!(payload_hash(&a), payload_hash(&b));
    }
}

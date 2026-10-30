use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AllocationDirection {
    Source,
    Target,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct BalanceAllocation {
    pub allocation_id: String,
    pub amount: String,
    pub direction: AllocationDirection,
    pub document_id: Option<String>,
    pub counterpart_document_id: String,
    pub counterpart_entry_kind: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct DocumentBalance {
    pub entry_id: String,
    pub entry_kind: String,
    pub original_amount: String,
    pub open_amount: String,
    pub allocated_amount: String,
    pub allocations: Vec<BalanceAllocation>,
}

/// Live, authorized staff facts, separate from S2's immutable render snapshot.
/// A zero balance may result from reversal; only persisted allocations count
/// as allocated, and neither proves cash was refunded or a provider charged.
pub async fn document_balances(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<Vec<DocumentBalance>, AppError> {
    let rows = sqlx::query(
        "SELECT s.id, s.entry_kind, s.amount, s.open_amount,
                COALESCE(a.allocated_amount,0) AS allocated_amount,
                COALESCE(a.allocations,'[]'::jsonb) AS allocations
         FROM subledger_entries s
         LEFT JOIN LATERAL (
           SELECT SUM(a.amount) AS allocated_amount,
                  jsonb_agg(jsonb_build_object(
                    'allocation_id',a.id,'amount',a.amount::text,
                    'direction',CASE WHEN a.source_entry_id=s.id THEN 'source' ELSE 'target' END,
                    'document_id',a.document_id,
                    'counterpart_document_id',other.document_id,
                    'counterpart_entry_kind',other.entry_kind
                  ) ORDER BY a.created_at,a.id) AS allocations
           FROM allocations a JOIN subledger_entries other ON other.id=
             CASE WHEN a.source_entry_id=s.id THEN a.target_entry_id ELSE a.source_entry_id END
           WHERE a.source_entry_id=s.id OR a.target_entry_id=s.id
         ) a ON TRUE WHERE s.document_id=$1 ORDER BY s.entry_kind,s.id",
    )
    .bind(document_id)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(DocumentBalance {
                entry_id: row.try_get("id")?,
                entry_kind: row.try_get("entry_kind")?,
                original_amount: money_string(row.try_get("amount")?),
                open_amount: money_string(row.try_get("open_amount")?),
                allocated_amount: money_string(row.try_get("allocated_amount")?),
                allocations: serde_json::from_value(row.try_get("allocations")?)
                    .map_err(|_| AppError::internal())?,
            })
        })
        .collect()
}

/// Existing document locks precede subledger, period and tender locks. All
/// allocation callers share this boundary with linked reversal.
pub async fn lock_allocation_documents(
    tx: &mut Transaction<'_, Postgres>,
    document_ids: &[String],
) -> Result<(), AppError> {
    let mut ids = document_ids.to_vec();
    ids.sort();
    ids.dedup();
    for id in ids {
        let status: String =
            sqlx::query_scalar("SELECT status FROM documents WHERE id=$1 FOR UPDATE")
                .bind(&id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| AppError::not_found("Document not found."))?;
        let reversed: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM documents WHERE originating_document_id=$1
             AND doc_type='reversal' AND status='posted')",
        )
        .bind(&id)
        .fetch_one(&mut **tx)
        .await?;
        if status != "posted" || reversed {
            return Err(AppError::conflict(
                "A draft or cancelled document cannot be used.",
            ));
        }
    }
    Ok(())
}

/// Take the FK/party read guard before period and tender locks. Sale credit
/// validation holds this party FOR UPDATE before its period, so a late implicit
/// INSERT foreign-key lock could otherwise invert that order.
pub async fn lock_subledger_party(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT id FROM parties WHERE id=$1 FOR SHARE")
        .bind(party_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    Ok(())
}

/// Take the party read guard for several parties at once, in id order, before
/// the period lock (money lock order: documents, parties, period). Missing ids
/// are skipped so each caller keeps its own not-found message.
pub async fn lock_parties_sorted(
    tx: &mut Transaction<'_, Postgres>,
    party_ids: &[&str],
) -> Result<(), AppError> {
    let mut sorted: Vec<&str> = party_ids
        .iter()
        .copied()
        .filter(|id| !id.is_empty())
        .collect();
    sorted.sort_unstable();
    sorted.dedup();
    if sorted.is_empty() {
        return Ok(());
    }
    sqlx::query("SELECT id FROM parties WHERE id = ANY($1) ORDER BY id FOR SHARE")
        .bind(&sorted)
        .fetch_all(&mut **tx)
        .await?;
    Ok(())
}

pub async fn insert_entry(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    entry_kind: &str,
    document_id: &str,
    journal_id: &str,
    amount: Decimal,
) -> Result<String, AppError> {
    let terms_days: Option<i32> = match entry_kind {
        "receivable" => {
            sqlx::query_scalar(
                "SELECT COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
                 FROM parties p LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
                 WHERE p.id = $1",
            )
            .bind(party_id)
            .fetch_optional(&mut **tx)
            .await?
        }
        "payable" => {
            sqlx::query_scalar(
                "SELECT COALESCE(supplier_payment_terms_days, 0) FROM parties WHERE id = $1",
            )
            .bind(party_id)
            .fetch_optional(&mut **tx)
            .await?
        }
        _ => None,
    };
    insert_entry_snapshot(
        tx,
        party_id,
        entry_kind,
        document_id,
        journal_id,
        amount,
        EntryTermsSnapshot {
            days: terms_days,
            source: terms_days.map(|_| "captured_at_posting"),
        },
    )
    .await
}

/// A trusted internal accepted offer, never a customer SaleRequest override.
/// `None` days means the accepted offer recorded unknown terms; it does not
/// permit rereading the customer's current policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AcceptedQuoteTerms {
    payment_terms_days: Option<i32>,
}

impl AcceptedQuoteTerms {
    pub fn new(payment_terms_days: Option<i32>) -> Result<Self, AppError> {
        if payment_terms_days.is_some_and(|days| !(0..=3650).contains(&days)) {
            return Err(AppError::validation(
                "Payment terms must be 0 to 3650 days.",
            ));
        }
        Ok(Self { payment_terms_days })
    }
}

/// S2 calls only after server-loading S3's exact accepted commercial revision.
/// Due date derives from this invoice's actual posted UTC day, never quote day.
pub async fn insert_entry_with_accepted_terms(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    entry_kind: &str,
    document_id: &str,
    journal_id: &str,
    amount: Decimal,
    accepted: AcceptedQuoteTerms,
) -> Result<String, AppError> {
    if entry_kind != "receivable" || amount <= Decimal::ZERO {
        return Err(AppError::validation(
            "These payment terms need an invoice with an amount to be paid.",
        ));
    }
    insert_entry_snapshot(
        tx,
        party_id,
        entry_kind,
        document_id,
        journal_id,
        amount,
        EntryTermsSnapshot {
            days: accepted.payment_terms_days,
            source: Some("accepted_quote_revision"),
        },
    )
    .await
}

/// Staff override of the customer's effective terms on one direct invoice
/// (0081). The due date derives from this invoice's business date exactly as
/// for captured policy terms; provenance records that staff chose it.
pub async fn insert_entry_with_invoice_override(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    document_id: &str,
    journal_id: &str,
    amount: Decimal,
    payment_terms_days: i32,
) -> Result<String, AppError> {
    if amount <= Decimal::ZERO || !(0..=3650).contains(&payment_terms_days) {
        return Err(AppError::validation(
            "Payment terms need an invoice with an amount to be paid, and 0 to 3650 days.",
        ));
    }
    insert_entry_snapshot(
        tx,
        party_id,
        "receivable",
        document_id,
        journal_id,
        amount,
        EntryTermsSnapshot {
            days: Some(payment_terms_days),
            source: Some("invoice_override"),
        },
    )
    .await
}

/// A receivable correction (credit note) row that inherits the original
/// invoice entry's due terms and provenance, including explicit
/// legacy_unknown; today's customer terms are not history. The terms are
/// written at insert because posted subledger facts never change after it.
pub async fn insert_entry_inheriting_terms(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    document_id: &str,
    journal_id: &str,
    amount: Decimal,
    original_entry_id: &str,
) -> Result<String, AppError> {
    super::transaction_date::require(tx).await?;
    let id = new_id();
    let inserted = sqlx::query(
        "INSERT INTO subledger_entries (
            id, party_id, entry_kind, document_id, journal_id, amount, open_amount,
            payment_terms_days_snapshot, due_on, payment_terms_snapshot_source
         )
         SELECT $1,$2,'receivable',$3,$4,$5,$5,
                original.payment_terms_days_snapshot, original.due_on,
                original.payment_terms_snapshot_source
         FROM documents d, subledger_entries original
         WHERE d.id = $3 AND original.id = $6",
    )
    .bind(&id)
    .bind(party_id)
    .bind(document_id)
    .bind(journal_id)
    .bind(amount)
    .bind(original_entry_id)
    .execute(&mut **tx)
    .await?;
    if inserted.rows_affected() != 1 {
        return Err(AppError::conflict(
            "The credit terms of the original invoice are not available.",
        ));
    }
    Ok(id)
}

struct EntryTermsSnapshot {
    days: Option<i32>,
    source: Option<&'static str>,
}

async fn insert_entry_snapshot(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    entry_kind: &str,
    document_id: &str,
    journal_id: &str,
    amount: Decimal,
    terms: EntryTermsSnapshot,
) -> Result<String, AppError> {
    super::transaction_date::require(tx).await?;
    let id = new_id();
    let inserted = sqlx::query(
        "INSERT INTO subledger_entries (
            id, party_id, entry_kind, document_id, journal_id, amount, open_amount,
            payment_terms_days_snapshot, due_on, payment_terms_snapshot_source
         )
         SELECT $1,$2,$3,$4,$5,$6,$6,$7,
                CASE WHEN $7::integer IS NULL THEN NULL
                     ELSE COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) + $7 END,
                $8
         FROM documents WHERE id = $4",
    )
    .bind(&id)
    .bind(party_id)
    .bind(entry_kind)
    .bind(document_id)
    .bind(journal_id)
    .bind(amount)
    .bind(terms.days)
    .bind(terms.source)
    .execute(&mut **tx)
    .await?;
    if inserted.rows_affected() != 1 {
        return Err(AppError::not_found("Document not found."));
    }
    Ok(id)
}

pub async fn lock_entry(
    tx: &mut Transaction<'_, Postgres>,
    entry_id: &str,
) -> Result<(String, String, String, Decimal, Decimal), AppError> {
    let row = sqlx::query(
        "SELECT id, party_id, entry_kind, amount, open_amount
         FROM subledger_entries WHERE id = $1 FOR UPDATE",
    )
    .bind(entry_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Entry not found."))?;
    Ok((
        row.try_get("id")?,
        row.try_get("party_id")?,
        row.try_get("entry_kind")?,
        row.try_get("amount")?,
        row.try_get("open_amount")?,
    ))
}

pub async fn entry_for_document(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    entry_kind: &str,
    party_id: &str,
) -> Result<(String, Decimal), AppError> {
    lock_allocation_documents(tx, &[document_id.to_owned()]).await?;
    let rows = sqlx::query(
        "SELECT id, open_amount FROM subledger_entries
         WHERE document_id = $1 AND entry_kind = $2 AND party_id = $3 FOR UPDATE",
    )
    .bind(document_id)
    .bind(entry_kind)
    .bind(party_id)
    .fetch_all(&mut **tx)
    .await?;
    if rows.len() > 1 {
        return Err(AppError::conflict(
            "This document has more than one amount owed. Contact support.",
        ));
    }
    let row = rows
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("Nothing owed was found for this document."))?;
    Ok((row.try_get("id")?, row.try_get("open_amount")?))
}

pub async fn allocate(
    tx: &mut Transaction<'_, Postgres>,
    source_id: &str,
    target_id: &str,
    amount: Decimal,
    document_id: &str,
    actor_id: &str,
    expected_source_kind: &str,
    expected_target_kind: &str,
) -> Result<(), AppError> {
    super::transaction_date::require(tx).await?;
    if amount <= Decimal::ZERO {
        return Err(AppError::validation(
            "Enter an amount above zero for each document.",
        ));
    }
    if source_id == target_id {
        return Err(AppError::validation(
            "A document cannot be applied to itself.",
        ));
    }
    let document_ids: Vec<String> = sqlx::query_scalar(
        "SELECT document_id FROM subledger_entries WHERE id = ANY($1) ORDER BY document_id",
    )
    .bind(vec![source_id, target_id])
    .fetch_all(&mut **tx)
    .await?;
    if document_ids.len() != 2 {
        return Err(AppError::not_found("Entry not found."));
    }
    super::transaction_date::validate_sources(tx, &document_ids).await?;
    lock_allocation_documents(tx, &document_ids).await?;
    // Prelock both entries in a stable order before inspecting their balances.
    sqlx::query("SELECT id FROM subledger_entries WHERE id = ANY($1) ORDER BY id FOR UPDATE")
        .bind(vec![source_id, target_id])
        .fetch_all(&mut **tx)
        .await?;
    let (source_id, source_party, source_kind, _source_amount, source_open) =
        lock_entry(tx, source_id).await?;
    let (target_id, target_party, target_kind, _target_amount, target_open) =
        lock_entry(tx, target_id).await?;
    if source_id == target_id {
        return Err(AppError::validation(
            "A document cannot be applied to itself.",
        ));
    }
    if source_party != target_party {
        return Err(AppError::validation(
            "Both must be for the same customer or supplier.",
        ));
    }
    if source_kind != expected_source_kind || target_kind != expected_target_kind {
        return Err(AppError::validation(
            "These two cannot be applied to each other.",
        ));
    }
    let source_available = source_open.abs();
    let target_available = target_open.abs();
    if amount > source_available || amount > target_available {
        return Err(AppError::conflict("That is more than is still owed."));
    }
    if source_open == Decimal::ZERO || target_open == Decimal::ZERO {
        return Err(AppError::conflict("Nothing is still owed on this."));
    }
    let same_sign = (source_open > Decimal::ZERO) == (target_open > Decimal::ZERO);
    if same_sign && source_kind == target_kind {
        return Err(AppError::validation(
            "A payment or credit can only be applied to an invoice or purchase that is still owed.",
        ));
    }
    let new_source = if source_open < Decimal::ZERO {
        source_open + amount
    } else {
        source_open - amount
    };
    let new_target = if target_open < Decimal::ZERO {
        target_open + amount
    } else {
        target_open - amount
    };
    let source_update = sqlx::query(
        "UPDATE subledger_entries SET open_amount = $2 WHERE id = $1 AND open_amount = $3",
    )
    .bind(&source_id)
    .bind(new_source)
    .bind(source_open)
    .execute(&mut **tx)
    .await?;
    let target_update = sqlx::query(
        "UPDATE subledger_entries SET open_amount = $2 WHERE id = $1 AND open_amount = $3",
    )
    .bind(&target_id)
    .bind(new_target)
    .bind(target_open)
    .execute(&mut **tx)
    .await?;
    if source_update.rows_affected() != 1 || target_update.rows_affected() != 1 {
        return Err(AppError::conflict(
            "The amount still owed changed. Reload and try again.",
        ));
    }
    sqlx::query(
        "INSERT INTO allocations (
            id, source_entry_id, target_entry_id, amount, document_id, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(new_id())
    .bind(&source_id)
    .bind(&target_id)
    .bind(amount)
    .bind(document_id)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn has_allocations(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<bool, AppError> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM allocations a
            JOIN subledger_entries e ON e.id = a.source_entry_id OR e.id = a.target_entry_id
            WHERE e.document_id = $1
         )",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(exists)
}

#[cfg(test)]
#[path = "../live_tests_payments_upgrade.rs"]
mod live_tests_payments_upgrade;

#[cfg(test)]
mod accepted_terms_tests {
    use super::*;

    #[test]
    fn accepted_terms_are_explicit_and_bounded_without_current_policy_fallback() {
        assert_eq!(
            AcceptedQuoteTerms::new(None).unwrap().payment_terms_days,
            None
        );
        assert_eq!(
            AcceptedQuoteTerms::new(Some(0)).unwrap().payment_terms_days,
            Some(0)
        );
        assert!(AcceptedQuoteTerms::new(Some(3650)).is_ok());
        assert!(AcceptedQuoteTerms::new(Some(-1)).is_err());
        assert!(AcceptedQuoteTerms::new(Some(3651)).is_err());
    }
}

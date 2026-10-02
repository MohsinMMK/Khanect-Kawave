use rust_decimal::Decimal;
use sqlx::{Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

pub async fn insert_entry(
    tx: &mut Transaction<'_, Postgres>,
    party_id: &str,
    entry_kind: &str,
    document_id: &str,
    journal_id: &str,
    amount: Decimal,
) -> Result<String, AppError> {
    let id = new_id();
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
    sqlx::query(
        "INSERT INTO subledger_entries (
            id, party_id, entry_kind, document_id, journal_id, amount, open_amount,
            payment_terms_days_snapshot, due_on, payment_terms_snapshot_source
         )
         SELECT $1,$2,$3,$4,$5,$6,$6,$7,
                CASE WHEN $7::integer IS NULL THEN NULL
                     ELSE (posted_at AT TIME ZONE 'UTC')::date + $7 END,
                CASE WHEN $7::integer IS NULL THEN NULL ELSE 'captured_at_posting' END
         FROM documents WHERE id = $4",
    )
    .bind(&id)
    .bind(party_id)
    .bind(entry_kind)
    .bind(document_id)
    .bind(journal_id)
    .bind(amount)
    .bind(terms_days)
    .execute(&mut **tx)
    .await?;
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
    .ok_or_else(|| AppError::not_found("subledger entry not found"))?;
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
            "ambiguous subledger entry for document and party",
        ));
    }
    let row = rows
        .into_iter()
        .next()
        .ok_or_else(|| AppError::not_found("subledger entry not found for document"))?;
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
    if amount <= Decimal::ZERO {
        return Err(AppError::validation("allocation amount must be positive"));
    }
    let (source_id, source_party, source_kind, _source_amount, source_open) =
        lock_entry(tx, source_id).await?;
    let (target_id, target_party, target_kind, _target_amount, target_open) =
        lock_entry(tx, target_id).await?;
    if source_id == target_id {
        return Err(AppError::validation("cannot allocate an entry to itself"));
    }
    if source_party != target_party {
        return Err(AppError::validation("allocation parties must match"));
    }
    if source_kind != expected_source_kind || target_kind != expected_target_kind {
        return Err(AppError::validation("allocation kinds are not compatible"));
    }
    let source_available = source_open.abs();
    let target_available = target_open.abs();
    if amount > source_available || amount > target_available {
        return Err(AppError::conflict("allocation exceeds open amount"));
    }
    if source_open == Decimal::ZERO || target_open == Decimal::ZERO {
        return Err(AppError::conflict("entry has no open amount"));
    }
    let same_sign = (source_open > Decimal::ZERO) == (target_open > Decimal::ZERO);
    if same_sign && source_kind == target_kind {
        return Err(AppError::validation(
            "allocation must apply a reducing entry to an open bill",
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
    sqlx::query("UPDATE subledger_entries SET open_amount = $2 WHERE id = $1")
        .bind(&source_id)
        .bind(new_source)
        .execute(&mut **tx)
        .await?;
    sqlx::query("UPDATE subledger_entries SET open_amount = $2 WHERE id = $1")
        .bind(&target_id)
        .bind(new_target)
        .execute(&mut **tx)
        .await?;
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

pub async fn open_amount_for_document(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<Decimal, AppError> {
    let amount: Option<Decimal> = sqlx::query_scalar(
        "SELECT COALESCE(SUM(open_amount), 0) FROM subledger_entries WHERE document_id = $1",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(amount.unwrap_or(Decimal::ZERO))
}

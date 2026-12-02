//! Original-linked monetary allowances, independently implemented. These
//! commands reuse the existing journal/subledger services and never move stock.
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::auth::extract::Role;
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money, parse_money_uncapped};

use super::super::ledger::{
    LedgerPost, account_by_purpose, credit, debit, hash_payload, insert_document_line_snapshot,
    post_ledger, require_idempotency_key,
};
use super::super::subledger::{
    allocate, entry_for_document, insert_entry, insert_entry_inheriting_terms,
    lock_allocation_documents, lock_subledger_party,
};

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CreditDisposition {
    ReduceReceivable,
    CustomerCredit,
}

impl CreditDisposition {
    fn as_str(self) -> &'static str {
        match self {
            Self::ReduceReceivable => "reduce_receivable",
            Self::CustomerCredit => "customer_credit",
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreditLineInput {
    pub original_line_no: i32,
    pub amount: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreditDraftRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub original_sale_id: String,
    pub disposition: CreditDisposition,
    pub reason: String,
    pub lines: Vec<CreditLineInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CreditTransitionRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreditLineView {
    pub original_line_no: i32,
    pub amount: String,
    pub original_net_amount: String,
    pub original_snapshot: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreditNoteView {
    pub id: String,
    pub original_sale_id: String,
    pub party_id: String,
    pub period_id: String,
    pub disposition: CreditDisposition,
    pub reason: String,
    pub amount: String,
    pub status: String,
    pub version: i32,
    pub issued_document_id: Option<String>,
    pub lines: Vec<CreditLineView>,
    /// Issuance creates a liability or reduces AR. It never records cash refund.
    pub refund_status: String,
    pub stock_effect: String,
}

fn correction_actor(role: Role) -> Result<(), AppError> {
    if matches!(role, Role::Owner | Role::Accountant) {
        Ok(())
    } else {
        Err(AppError::forbidden())
    }
}

fn normalize_draft(mut request: CreditDraftRequest) -> Result<CreditDraftRequest, AppError> {
    request.idempotency_key = request.idempotency_key.trim().to_owned();
    require_idempotency_key(&request.idempotency_key)?;
    request.reason = request.reason.trim().to_owned();
    if request.reason.is_empty() || request.reason.chars().count() > 500 {
        return Err(AppError::validation(
            "The reason must be 1 to 500 characters.",
        ));
    }
    if request.lines.is_empty() || request.lines.len() > 200 {
        return Err(AppError::validation(
            "Choose 1 to 200 invoice lines to credit.",
        ));
    }
    request.lines.sort_by_key(|line| line.original_line_no);
    let mut last = None;
    for line in &mut request.lines {
        if line.original_line_no <= 0 || last == Some(line.original_line_no) {
            return Err(AppError::validation(
                "Each invoice line can only be credited once.",
            ));
        }
        let amount = parse_money(&line.amount).map_err(|_| {
            AppError::validation(format!(
                "The credit amount can have {}.",
                crate::money::decimal_places_rule()
            ))
        })?;
        if amount <= Decimal::ZERO {
            return Err(AppError::validation("Enter a credit amount above zero."));
        }
        line.amount = money_string(amount);
        last = Some(line.original_line_no);
    }
    Ok(request)
}

pub fn remaining_credit_entitlement(
    original: Decimal,
    returned: Decimal,
    issued_credit: Decimal,
) -> Result<Decimal, AppError> {
    if original < Decimal::ZERO
        || returned < Decimal::ZERO
        || issued_credit < Decimal::ZERO
        || returned + issued_credit > original
    {
        return Err(AppError::conflict(
            "The amounts on the original invoice line do not add up. Contact support.",
        ));
    }
    Ok(original - returned - issued_credit)
}

async fn command_hash(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
    operation: &str,
    request: serde_json::Value,
) -> Result<String, AppError> {
    // Only the connection-pinned server schema defines this storage scope.
    // A request business/schema string must never redirect this transaction.
    let storage_scope: String = sqlx::query_scalar("SELECT current_schema()::text")
        .fetch_one(&mut **tx)
        .await?;
    Ok(hash_payload(&serde_json::json!({
        "business_storage_scope":storage_scope,"actor":actor,
        "operation":operation,"request":request
    })))
}

async fn replay(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
    operation: &str,
    key: &str,
    hash: &str,
) -> Result<Option<CreditNoteView>, AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("sale-credit-command:{actor}:{operation}:{key}"))
        .execute(&mut **tx)
        .await?;
    let row=sqlx::query("SELECT request_hash,response FROM sale_credit_note_commands WHERE actor_user_id=$1 AND operation=$2 AND idempotency_key=$3").bind(actor).bind(operation).bind(key).fetch_optional(&mut **tx).await?;
    if let Some(row) = row {
        if row.try_get::<String, _>("request_hash")? != hash {
            return Err(AppError::idempotency_mismatch());
        }
        return serde_json::from_value(row.try_get("response")?)
            .map(Some)
            .map_err(|_| AppError::internal());
    }
    Ok(None)
}

async fn record_command(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
    operation: &str,
    key: &str,
    hash: &str,
    view: &CreditNoteView,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO sale_credit_note_commands(actor_user_id,operation,idempotency_key,request_hash,credit_note_id,response) VALUES($1,$2,$3,$4,$5,$6)")
        .bind(actor).bind(operation).bind(key).bind(hash).bind(&view.id).bind(serde_json::to_value(view).map_err(|_|AppError::internal())?).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload) VALUES($1,$2,$3,'sale_credit_note',$4,$5)")
        .bind(new_id()).bind(actor).bind(format!("sale_credit_note.{operation}")).bind(&view.id)
        .bind(serde_json::json!({"original_sale_id":view.original_sale_id,"disposition":view.disposition,"amount":view.amount,"version":view.version,"reason":view.reason,"issued_document_id":view.issued_document_id,"idempotency_key":key}))
        .execute(&mut **tx).await?;
    Ok(())
}

async fn load_note(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<CreditNoteView, AppError> {
    let row = sqlx::query("SELECT * FROM sale_credit_notes WHERE id=$1")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Credit note not found."))?;
    let lines = sqlx::query(
        "SELECT * FROM sale_credit_note_lines WHERE credit_note_id=$1 ORDER BY original_line_no",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(CreditNoteView {
        id: row.try_get("id")?,
        original_sale_id: row.try_get("original_sale_id")?,
        party_id: row.try_get("party_id")?,
        period_id: row.try_get("period_id")?,
        disposition: match row.try_get::<String, _>("disposition")?.as_str() {
            "reduce_receivable" => CreditDisposition::ReduceReceivable,
            "customer_credit" => CreditDisposition::CustomerCredit,
            _ => return Err(AppError::internal()),
        },
        reason: row.try_get("reason")?,
        amount: money_string(row.try_get("amount")?),
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        issued_document_id: row.try_get("issued_document_id")?,
        lines: lines
            .into_iter()
            .map(|line| {
                Ok(CreditLineView {
                    original_line_no: line.try_get("original_line_no")?,
                    amount: money_string(line.try_get("amount")?),
                    original_net_amount: money_string(line.try_get("original_net_amount")?),
                    original_snapshot: line.try_get("line_snapshot")?,
                })
            })
            .collect::<Result<_, AppError>>()?,
        refund_status: "not_recorded_by_credit_issue".into(),
        stock_effect: "none".into(),
    })
}

pub async fn get_credit_note(
    pool: &PgPool,
    role: Role,
    id: &str,
) -> Result<CreditNoteView, AppError> {
    correction_actor(role)?;
    let mut tx = pool.begin().await?;
    let view = load_note(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

#[derive(Debug, Clone, Serialize)]
pub struct CreditNotePage {
    pub rows: Vec<CreditNoteView>,
    pub next_before_id: Option<String>,
}

pub async fn list_credit_notes(
    pool: &PgPool,
    role: Role,
    original_sale_id: &str,
    before_id: Option<&str>,
    limit: i64,
) -> Result<CreditNotePage, AppError> {
    correction_actor(role)?;
    if !(1..=100).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    let mut tx = pool.begin().await?;
    if let Some(before_id) = before_id {
        let valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sale_credit_notes WHERE id=$1 AND original_sale_id=$2)",
        )
        .bind(before_id)
        .bind(original_sale_id)
        .fetch_one(&mut *tx)
        .await?;
        if !valid {
            return Err(AppError::validation(
                "The list could not be loaded further. Reload and try again.",
            ));
        }
    }
    let mut ids:Vec<String>=sqlx::query_scalar("SELECT id FROM sale_credit_notes WHERE original_sale_id=$1 AND ($2::text IS NULL OR (created_at,id)<(SELECT created_at,id FROM sale_credit_notes WHERE id=$2 AND original_sale_id=$1)) ORDER BY created_at DESC,id DESC LIMIT $3")
        .bind(original_sale_id).bind(before_id).bind(limit+1).fetch_all(&mut *tx).await?;
    let has_more = ids.len() > limit as usize;
    ids.truncate(limit as usize);
    let next_before_id = if has_more { ids.last().cloned() } else { None };
    let mut notes = Vec::with_capacity(ids.len());
    for id in ids {
        notes.push(load_note(&mut tx, &id).await?);
    }
    tx.commit().await?;
    Ok(CreditNotePage {
        rows: notes,
        next_before_id,
    })
}

async fn original_party(tx: &mut Transaction<'_, Postgres>, id: &str) -> Result<String, AppError> {
    // Take the invoice lock first so a cancelled invoice gets its own reason
    // instead of the allocation lock's general cancelled-document refusal.
    let doc_type: Option<String> =
        sqlx::query_scalar("SELECT doc_type FROM documents WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?;
    if doc_type.as_deref() == Some("sale")
        && crate::domain::reversal::has_posted_reversal(tx, id).await?
    {
        return Err(AppError::conflict(
            "This invoice was cancelled, so it cannot get a credit note.",
        ));
    }
    lock_allocation_documents(tx, &[id.to_owned()]).await?;
    let row = sqlx::query("SELECT doc_type,currency,party_id FROM documents WHERE id=$1")
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
    if row.try_get::<String, _>("doc_type")? != "sale"
        || row.try_get::<String, _>("currency")? != crate::money::book_currency()
    {
        return Err(AppError::validation(
            "A credit note can only be given for a saved invoice in the shop's currency.",
        ));
    }
    let party = row
        .try_get::<Option<String>, _>("party_id")?
        .ok_or_else(|| {
            AppError::validation(
                "A credit needs the original customer. For a walk-in sale, use a return to refund.",
            )
        })?;
    lock_subledger_party(tx, &party).await?;
    Ok(party)
}

async fn line_entitlement(
    tx: &mut Transaction<'_, Postgres>,
    sale: &str,
    line_no: i32,
) -> Result<(Decimal, serde_json::Value, Decimal), AppError> {
    let row=sqlx::query("SELECT line_kind,variant_id,device_id,service_id,identity_snapshot,pricing_snapshot FROM document_lines WHERE document_id=$1 AND line_no=$2")
        .bind(sale).bind(line_no).fetch_optional(&mut **tx).await?.ok_or_else(||AppError::validation("That line is not on the original invoice."))?;
    let kind: String = row.try_get("line_kind")?;
    if !matches!(kind.as_str(), "device" | "accessory" | "service") {
        return Err(AppError::validation(
            "Choose an item or service line from the original invoice.",
        ));
    }
    let pricing: Option<serde_json::Value> = row.try_get("pricing_snapshot")?;
    let net = pricing
        .as_ref()
        .and_then(|p| p.get("net_entitlement"))
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| {
            AppError::conflict(
                "This older invoice has no saved line amounts. Use a return instead of a credit note.",
            )
        })?;
    let original = parse_money_uncapped(net).map_err(|_| {
        AppError::conflict(
            "The saved amounts on the original invoice cannot be read. Contact support.",
        )
    })?;
    let item: Option<String> = match kind.as_str() {
        "device" => row.try_get("device_id")?,
        "accessory" => row.try_get("variant_id")?,
        _ => row.try_get("service_id")?,
    };
    let item = item.ok_or_else(AppError::internal)?;
    let identity: Option<serde_json::Value> = row.try_get("identity_snapshot")?;
    let options_key = crate::domain::returns::line_options_key(identity.as_ref()).to_string();
    let matching_lines: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM document_lines WHERE document_id=$1 AND line_kind=$2
         AND (variant_id=$3 OR device_id=$3 OR service_id=$3)
         AND COALESCE(identity_snapshot->>'options_key','')=$4",
    )
    .bind(sale)
    .bind(&kind)
    .bind(&item)
    .bind(&options_key)
    .fetch_one(&mut **tx)
    .await?;
    if matching_lines != 1 {
        return Err(AppError::conflict(
            "This item appears on more than one invoice line. Return it from the invoice instead.",
        ));
    }
    let returned=sqlx::query("SELECT COALESCE(SUM(COALESCE(dl.pricing_snapshot->>'return_net_entitlement',dl.pricing_snapshot->>'net_entitlement')::numeric),0) AS amount, COALESCE(BOOL_OR(COALESCE(dl.pricing_snapshot->>'return_net_entitlement',dl.pricing_snapshot->>'net_entitlement') IS NULL),FALSE) AS unknown_net FROM document_lines dl JOIN documents d ON d.id=dl.document_id WHERE d.originating_document_id=$1 AND d.doc_type='sale_return' AND d.status='posted' AND dl.line_kind=$2 AND (dl.variant_id=$3 OR dl.device_id=$3 OR dl.service_id=$3) AND COALESCE(dl.identity_snapshot->>'options_key','')=$4")
        .bind(sale).bind(&kind).bind(item).bind(&options_key).fetch_one(&mut **tx).await?;
    if returned.try_get::<bool, _>("unknown_net")? {
        return Err(AppError::conflict(
            "An earlier return on this invoice has no saved line amounts, so a credit note cannot be given.",
        ));
    }
    let returned: Decimal = returned.try_get("amount")?;
    let issued = issued_credit_for_line(tx, sale, line_no).await?;
    let remaining = remaining_credit_entitlement(original, returned, issued)?;
    let snapshot = serde_json::json!({"line_kind":kind,"variant_id":row.try_get::<Option<String>,_>("variant_id")?,"device_id":row.try_get::<Option<String>,_>("device_id")?,"service_id":row.try_get::<Option<String>,_>("service_id")?,"identity_snapshot":row.try_get::<Option<serde_json::Value>,_>("identity_snapshot")?,"pricing_snapshot":pricing});
    Ok((original, snapshot, remaining))
}

pub async fn issued_credit_for_line(
    tx: &mut Transaction<'_, Postgres>,
    sale: &str,
    line_no: i32,
) -> Result<Decimal, AppError> {
    sqlx::query_scalar("SELECT COALESCE(SUM(l.amount),0) FROM sale_credit_note_lines l JOIN sale_credit_notes n ON n.id=l.credit_note_id WHERE n.original_sale_id=$1 AND n.status='issued' AND l.original_line_no=$2")
        .bind(sale).bind(line_no).fetch_one(&mut **tx).await.map_err(AppError::from)
}

/// Credit issued against the original lines of one item and option set
/// (`options_key`, migration 0119; empty for a line without options).
pub async fn issued_credit_for_item(
    tx: &mut Transaction<'_, Postgres>,
    sale: &str,
    kind: &str,
    item: &str,
    options_key: &str,
) -> Result<Decimal, AppError> {
    sqlx::query_scalar("SELECT COALESCE(SUM(l.amount),0) FROM sale_credit_note_lines l JOIN sale_credit_notes n ON n.id=l.credit_note_id JOIN document_lines original ON original.document_id=n.original_sale_id AND original.line_no=l.original_line_no WHERE n.original_sale_id=$1 AND n.status='issued' AND original.line_kind=$2 AND (original.variant_id=$3 OR original.device_id=$3 OR original.service_id=$3) AND COALESCE(original.identity_snapshot->>'options_key','')=$4")
        .bind(sale).bind(kind).bind(item).bind(options_key).fetch_one(&mut **tx).await.map_err(AppError::from)
}

pub async fn create_credit_draft(
    pool: &PgPool,
    actor: &str,
    role: Role,
    request: CreditDraftRequest,
) -> Result<CreditNoteView, AppError> {
    correction_actor(role)?;
    let request = normalize_draft(request)?;
    let mut tx = pool.begin().await?;
    let hash = command_hash(
        &mut tx,
        actor,
        "create",
        serde_json::to_value(&request).map_err(|_| AppError::internal())?,
    )
    .await?;
    if let Some(view) = replay(&mut tx, actor, "create", &request.idempotency_key, &hash).await? {
        tx.commit().await?;
        return Ok(view);
    }
    let party = original_party(&mut tx, &request.original_sale_id).await?;
    let mut snapshots = Vec::new();
    let mut total = Decimal::ZERO;
    for line in &request.lines {
        let (original, snapshot, remaining) =
            line_entitlement(&mut tx, &request.original_sale_id, line.original_line_no).await?;
        let amount = parse_money(&line.amount).map_err(|_| AppError::internal())?;
        if amount > remaining {
            return Err(AppError::conflict(
                "The credit is more than what is left on that invoice line.",
            ));
        }
        total += amount;
        snapshots.push((line, original, snapshot));
    }
    let id = new_id();
    sqlx::query("INSERT INTO sale_credit_notes(id,original_sale_id,party_id,period_id,disposition,reason,amount,created_by_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(&id).bind(&request.original_sale_id).bind(party).bind(&request.period_id).bind(request.disposition.as_str()).bind(&request.reason).bind(total).bind(actor).execute(&mut *tx).await?;
    for (line, original, snapshot) in snapshots {
        sqlx::query("INSERT INTO sale_credit_note_lines(credit_note_id,original_line_no,amount,original_net_amount,line_snapshot) VALUES($1,$2,$3,$4,$5)")
            .bind(&id).bind(line.original_line_no).bind(parse_money(&line.amount).map_err(|_|AppError::internal())?).bind(original).bind(snapshot).execute(&mut *tx).await?;
    }
    let view = load_note(&mut tx, &id).await?;
    record_command(
        &mut tx,
        actor,
        "create",
        &request.idempotency_key,
        &hash,
        &view,
    )
    .await?;
    tx.commit().await?;
    Ok(view)
}

pub async fn issue_credit_note(
    pool: &PgPool,
    actor: &str,
    role: Role,
    id: &str,
    request: CreditTransitionRequest,
) -> Result<CreditNoteView, AppError> {
    transition_credit_note(pool, actor, role, id, request, true).await
}

pub async fn cancel_credit_draft(
    pool: &PgPool,
    actor: &str,
    role: Role,
    id: &str,
    request: CreditTransitionRequest,
) -> Result<CreditNoteView, AppError> {
    transition_credit_note(pool, actor, role, id, request, false).await
}

async fn transition_credit_note(
    pool: &PgPool,
    actor: &str,
    role: Role,
    id: &str,
    mut request: CreditTransitionRequest,
    issue: bool,
) -> Result<CreditNoteView, AppError> {
    correction_actor(role)?;
    request.idempotency_key = request.idempotency_key.trim().to_owned();
    require_idempotency_key(&request.idempotency_key)?;
    if request.expected_version <= 0 {
        return Err(AppError::validation(
            "Something is out of date. Reload and try again.",
        ));
    }
    let operation = if issue { "issue" } else { "cancel" };
    let mut tx = pool.begin().await?;
    let hash = command_hash(
        &mut tx,
        actor,
        operation,
        serde_json::json!({"credit_note_id":id,"command":request}),
    )
    .await?;
    if let Some(view) = replay(&mut tx, actor, operation, &request.idempotency_key, &hash).await? {
        tx.commit().await?;
        return Ok(view);
    }
    if issue {
        crate::domain::transaction_date::admit_today(&mut tx, actor).await?;
    }
    let sale: String =
        sqlx::query_scalar("SELECT original_sale_id FROM sale_credit_notes WHERE id=$1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Credit note not found."))?;
    if issue {
        original_party(&mut tx, &sale).await?;
    } else {
        sqlx::query("SELECT id FROM documents WHERE id=$1 FOR UPDATE")
            .bind(&sale)
            .fetch_one(&mut *tx)
            .await?;
    }
    sqlx::query("SELECT id FROM sale_credit_notes WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    let note = load_note(&mut tx, id).await?;
    if note.version != request.expected_version {
        return Err(AppError::new(
            axum::http::StatusCode::CONFLICT,
            "version_conflict",
            "This credit note changed. Reload and try again.",
        ));
    }
    if note.status != "draft" {
        return Err(AppError::conflict(
            "Only a draft credit note can be given or cancelled.",
        ));
    }
    let mut document_id = None;
    if issue {
        let mut line_total = Decimal::ZERO;
        for line in &note.lines {
            let (original, snapshot, remaining) =
                line_entitlement(&mut tx, &sale, line.original_line_no).await?;
            if money_string(original) != line.original_net_amount
                || snapshot != line.original_snapshot
            {
                return Err(AppError::conflict(
                    "This invoice line changed. Reload and try again.",
                ));
            }
            let line_amount =
                parse_money_uncapped(&line.amount).map_err(|_| AppError::internal())?;
            if line_amount > remaining {
                return Err(AppError::conflict(
                    "The credit is more than what is left on that invoice line.",
                ));
            }
            line_total += line_amount;
        }
        let amount = parse_money_uncapped(&note.amount).map_err(|_| AppError::internal())?;
        if line_total != amount {
            return Err(AppError::conflict(
                "The credit total does not match its lines. Reload and try again.",
            ));
        }
        let target = if note.disposition == CreditDisposition::ReduceReceivable {
            let (entry, open) =
                entry_for_document(&mut tx, &sale, "receivable", &note.party_id).await?;
            if amount > open {
                return Err(AppError::conflict(
                    "The credit is more than the customer still owes on this invoice. Give the rest as customer credit instead.",
                ));
            }
            Some(entry)
        } else {
            None
        };
        let contra = account_by_purpose(&mut tx, "contra_revenue_returns").await?;
        let control = account_by_purpose(
            &mut tx,
            if target.is_some() {
                "ar"
            } else {
                "customer_deposit"
            },
        )
        .await?;
        let posted = post_ledger(
            &mut tx,
            actor,
            LedgerPost {
                document_id: new_id(),
                doc_type: "sale_credit_note",
                number_prefix: "CN",
                period_id: note.period_id.clone(),
                party_id: Some(note.party_id.clone()),
                originating_document_id: Some(sale.clone()),
                linked_document_id: None,
                offset_amount: None,
                memo: note.reason.clone(),
                lines: vec![
                    debit(contra, amount, None, "retained-item monetary allowance"),
                    credit(
                        control,
                        amount,
                        Some(note.party_id.clone()),
                        if target.is_some() {
                            "on_account"
                        } else {
                            "customer credit liability"
                        },
                    ),
                ],
                reversal_of_journal_id: None,
                source: "sale_credit_note",
            },
        )
        .await?;
        for (i, line) in note.lines.iter().enumerate() {
            let snapshot = &line.original_snapshot;
            let amount = parse_money_uncapped(&line.amount).map_err(|_| AppError::internal())?;
            insert_document_line_snapshot(
                &mut tx,
                &posted.document_id,
                (i + 1) as i32,
                snapshot["line_kind"]
                    .as_str()
                    .ok_or_else(AppError::internal)?,
                snapshot["variant_id"].as_str(),
                snapshot["device_id"].as_str(),
                snapshot["service_id"].as_str(),
                Decimal::ZERO,
                Decimal::ZERO,
                None,
                amount,
                "monetary allowance; no quantity returned",
                snapshot
                    .get("identity_snapshot")
                    .filter(|v| !v.is_null())
                    .cloned(),
            )
            .await?;
            sqlx::query("UPDATE document_lines SET pricing_snapshot=$3 WHERE document_id=$1 AND line_no=$2")
                .bind(&posted.document_id).bind((i+1) as i32).bind(serde_json::json!({"source_type":"credit_note","source_label":"Original-linked allowance","price_group_id":null,"configured_price":null,"final_unit_price":crate::money::money_string(Decimal::ZERO),"overridden":false,"net_entitlement":line.amount,"original_document_id":sale,"original_line_no":line.original_line_no})).execute(&mut *tx).await?;
        }
        let source = match &target {
            Some(target) => {
                insert_entry_inheriting_terms(
                    &mut tx,
                    &note.party_id,
                    &posted.document_id,
                    &posted.journal_id,
                    -amount,
                    target,
                )
                .await?
            }
            None => {
                insert_entry(
                    &mut tx,
                    &note.party_id,
                    "customer_deposit",
                    &posted.document_id,
                    &posted.journal_id,
                    amount,
                )
                .await?
            }
        };
        if let Some(target) = target {
            allocate(
                &mut tx,
                &source,
                &target,
                amount,
                &posted.document_id,
                actor,
                "receivable",
                "receivable",
            )
            .await?;
        }
        document_id = Some(posted.document_id);
    }
    let result=sqlx::query("UPDATE sale_credit_notes SET status=$2,version=version+1,issued_document_id=$3,updated_at=now() WHERE id=$1 AND status='draft' AND version=$4")
        .bind(id).bind(if issue{"issued"}else{"cancelled"}).bind(document_id).bind(request.expected_version).execute(&mut *tx).await?;
    if result.rows_affected() != 1 {
        return Err(AppError::conflict(
            "This credit note changed. Reload and try again.",
        ));
    }
    let view = load_note(&mut tx, id).await?;
    record_command(
        &mut tx,
        actor,
        operation,
        &request.idempotency_key,
        &hash,
        &view,
    )
    .await?;
    tx.commit().await?;
    Ok(view)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credit_and_return_share_the_original_exact_cap() {
        assert_eq!(
            remaining_credit_entitlement(
                Decimal::new(101, 2),
                Decimal::new(34, 2),
                Decimal::new(66, 2)
            )
            .unwrap(),
            Decimal::new(1, 2)
        );
        assert!(
            remaining_credit_entitlement(Decimal::ONE, Decimal::new(51, 2), Decimal::new(50, 2))
                .is_err()
        );
        assert!(remaining_credit_entitlement(Decimal::ONE, -Decimal::ONE, Decimal::ZERO).is_err());
    }
    #[test]
    fn correction_scope_excludes_cashier() {
        assert!(correction_actor(Role::Cashier).is_err());
        assert!(correction_actor(Role::Accountant).is_ok());
    }
    #[test]
    fn credit_inputs_require_exact_positive_unique_original_lines() {
        let input = CreditDraftRequest {
            idempotency_key: " key ".into(),
            period_id: "period".into(),
            original_sale_id: "sale".into(),
            disposition: CreditDisposition::ReduceReceivable,
            reason: " reason ".into(),
            lines: vec![CreditLineInput {
                original_line_no: 1,
                amount: "1.00".into(),
            }],
        };
        assert_eq!(
            normalize_draft(input.clone()).unwrap().idempotency_key,
            "key"
        );
        let mut invalid = input.clone();
        invalid.lines[0].amount = "1.001".into();
        assert!(normalize_draft(invalid).is_err());
        let mut invalid = input;
        invalid.lines.push(invalid.lines[0].clone());
        assert!(normalize_draft(invalid).is_err());
    }
}

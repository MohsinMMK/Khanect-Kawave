//! Server-saved direct-invoice drafts. A draft is non-posting working state:
//! it has no stock, ledger, receivable, price or catalog effect and carries no
//! authority. Content is syntax-validated only (no catalog, party or price
//! lookups and no business locks), so autosave can accept incomplete lines.
//! Posting goes through the existing atomic sale path, which fully revalidates
//! the submitted sale and consumes the linked draft in the same transaction.
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money_uncapped, parse_quantity_uncapped, round_money};

use super::ledger::{hash_payload, require_idempotency_key};
use super::sale::SaleRequest;
use super::transaction_date::DatedRequest;

pub const MAX_DRAFT_LINES: usize = 200;
pub const MAX_DRAFT_CONTENT_BYTES: usize = 262_144;
pub const MAX_MEMO_CHARS: usize = 500;
pub const MAX_CUSTOMER_REFERENCE_CHARS: usize = 200;
pub const MAX_CUSTOMER_NOTES_CHARS: usize = 2000;
const MAX_REASON_CHARS: usize = 500;
const MAX_ID_CHARS: usize = 128;
const MAX_CLIENT_LINE_ID_CHARS: usize = 64;
const MAX_SEARCH_CHARS: usize = 120;

/// Editable invoice content. Deliberately excludes period, settlements,
/// transaction dates/backdate reasons, promotion tokens and credit override
/// reasons: those are decided at review/post time, never stored as a draft.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct InvoiceDraftContent {
    #[serde(default)]
    pub party_id: Option<String>,
    #[serde(default)]
    pub memo: Option<String>,
    #[serde(default)]
    pub discount_amount: Option<String>,
    #[serde(default)]
    pub manual_discount_reason: Option<String>,
    #[serde(default)]
    pub warranty_policy_id: Option<String>,
    #[serde(default)]
    pub customer_reference: Option<String>,
    #[serde(default)]
    pub customer_notes: Option<String>,
    #[serde(default)]
    pub lines: Vec<InvoiceDraftLine>,
    /// Staff payment-terms override (0081), 0..=3650 days; exclusive with
    /// `due_on`. Omitted when absent so earlier content hashes are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payment_terms_days: Option<i32>,
    /// Staff due-date override `YYYY-MM-DD`; checked against the invoice date
    /// only when the sale posts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_on: Option<String>,
}

/// One possibly incomplete line. Only `kind` is required while editing.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct InvoiceDraftLine {
    #[serde(default)]
    pub client_line_id: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub variant_id: Option<String>,
    #[serde(default)]
    pub service_id: Option<String>,
    #[serde(default)]
    pub quantity: Option<String>,
    #[serde(default)]
    pub unit_price: Option<String>,
    #[serde(default)]
    pub pack_version_id: Option<String>,
    /// Staff line discount (0081) as money or as a percent, never both.
    /// Omitted when absent so earlier content hashes are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_amount: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_percent: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct InvoiceDraftCreate {
    pub idempotency_key: String,
    pub content: InvoiceDraftContent,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InvoiceDraftUpdate {
    pub expected_version: i32,
    pub content: InvoiceDraftContent,
}

#[derive(Debug, Serialize)]
pub struct InvoiceDraftView {
    pub id: String,
    pub status: String,
    pub version: i32,
    pub party_id: Option<String>,
    /// Current party display name; drafts are live working state, not frozen.
    pub party_name: Option<String>,
    pub content: InvoiceDraftContent,
    pub line_count: i32,
    /// Sum of complete lines before discount; `None` while any line is incomplete.
    pub estimated_gross: Option<String>,
    pub created_by_user_id: String,
    pub created_by_name: String,
    pub updated_by_user_id: String,
    pub created_at: String,
    pub updated_at: String,
    pub consumed_document_id: Option<String>,
    pub consumed_document_number: Option<String>,
    pub consumed_at: Option<String>,
    pub discarded_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct InvoiceDraftSummary {
    pub id: String,
    pub status: String,
    pub version: i32,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    pub customer_reference: Option<String>,
    pub line_count: i32,
    pub estimated_gross: Option<String>,
    pub created_by_user_id: String,
    pub created_by_name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
pub struct InvoiceDraftPage {
    pub items: Vec<InvoiceDraftSummary>,
    pub next_cursor: Option<String>,
}

/// Who is asking. Owner/accountant see and edit every draft; a cashier sees
/// and edits only drafts they created. Out-of-scope drafts are not found.
#[derive(Debug, Clone, Copy)]
pub struct DraftActor<'a> {
    pub user_id: &'a str,
    pub sees_all: bool,
}

impl DraftActor<'_> {
    fn scope_filter(&self) -> Option<&str> {
        (!self.sees_all).then_some(self.user_id)
    }
}

pub fn draft_not_found() -> AppError {
    AppError::not_found("Invoice draft not found.")
}

pub fn draft_changed() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "invoice_draft_changed",
        "This draft changed. Reload it and try again.",
    )
}

pub fn draft_closed() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "invoice_draft_closed",
        "This draft was already used or discarded.",
    )
}

fn bounded_text(
    value: Option<&str>,
    field: &str,
    max_chars: usize,
    multiline: bool,
) -> Result<(), AppError> {
    let Some(value) = value else {
        return Ok(());
    };
    let control = value
        .chars()
        .any(|c| c.is_control() && !(multiline && matches!(c, '\n' | '\r' | '\t')));
    if value.chars().count() > max_chars || control {
        return Err(AppError::validation(format!(
            "The {field} must be at most {max_chars} characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(())
}

fn optional_id(value: Option<&str>, field: &str, max_chars: usize) -> Result<(), AppError> {
    if let Some(value) = value
        && (value.trim().is_empty()
            || value.len() > max_chars
            || value.chars().any(char::is_control))
    {
        return Err(AppError::validation(format!(
            "The {field} is not valid. Reload and try again.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(())
}

fn optional_money(value: Option<&str>, field: &str) -> Result<Option<Decimal>, AppError> {
    value
        .map(|text| {
            parse_money_uncapped(text)
                .ok()
                .filter(|amount| *amount >= Decimal::ZERO)
                .ok_or_else(|| {
                    AppError::validation(format!(
                        "The {field} must be an amount of 0 or more with {places}.",
                        field = crate::error::field_label(field),
                        places = crate::money::decimal_places_rule()
                    ))
                })
        })
        .transpose()
}

fn optional_quantity(value: Option<&str>) -> Result<Option<Decimal>, AppError> {
    value
        .map(|text| {
            parse_quantity_uncapped(text)
                .ok()
                .filter(|quantity| *quantity >= Decimal::ZERO)
                .ok_or_else(|| {
                    AppError::validation(
                        "Enter a quantity of 0 or more with at most 4 decimal places.",
                    )
                })
        })
        .transpose()
}

/// Syntax only: the due date is checked against the invoice date at posting.
fn validate_terms(content: &InvoiceDraftContent) -> Result<(), AppError> {
    if content.payment_terms_days.is_some() && content.due_on.is_some() {
        return Err(AppError::validation(
            "Give payment terms or a due date, not both.",
        ));
    }
    if content
        .payment_terms_days
        .is_some_and(|days| !(0..=super::sale::MAX_PAYMENT_TERMS_DAYS).contains(&days))
    {
        return Err(AppError::validation(
            "Payment terms must be 0 to 3650 days.",
        ));
    }
    if let Some(text) = content.due_on.as_deref() {
        let valid = chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .is_ok_and(|date| text.len() == 10 && date.format("%Y-%m-%d").to_string() == text);
        if !valid {
            return Err(AppError::validation(
                "Enter the due date as year-month-day.",
            ));
        }
    }
    Ok(())
}

/// A draft line discount percent: 0 or more, two decimal places in every
/// currency.
pub(crate) fn optional_percent(value: Option<&str>) -> Result<Option<Decimal>, AppError> {
    value
        .map(|text| {
            crate::money::parse_percent(text)
                .ok()
                .filter(|percent| *percent >= Decimal::ZERO)
                .ok_or_else(|| {
                    AppError::validation(
                        "The discount percent must be 0 or more with at most 2 decimal places.",
                    )
                })
        })
        .transpose()
}

/// A draft line discount may be zero while editing; posting requires > 0.
fn validate_line_discount(line: &InvoiceDraftLine) -> Result<(), AppError> {
    if line.discount_amount.is_some() && line.discount_percent.is_some() {
        return Err(AppError::validation(
            "Give a line discount as an amount or a percentage, not both.",
        ));
    }
    optional_money(line.discount_amount.as_deref(), "discount_amount")?;
    if optional_percent(line.discount_percent.as_deref())?
        .is_some_and(|percent| percent > Decimal::ONE_HUNDRED)
    {
        return Err(AppError::validation("A discount cannot be more than 100%."));
    }
    Ok(())
}

/// Largest value of the stored `estimated_gross` money column (0075, scaled
/// to the shop's minor units by 0092).
fn max_estimated_gross() -> Decimal {
    crate::money::max_column_money()
}

/// A line amount or running estimate must be computable without Decimal
/// overflow and fit the stored column; otherwise the draft is refused.
fn bounded_amount(amount: Option<Decimal>) -> Result<Decimal, AppError> {
    amount
        .filter(|value| *value <= max_estimated_gross())
        .ok_or_else(|| {
            AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "invoice_draft_amount_too_large",
                "An amount on this draft is too large.",
            )
        })
}

/// Facts derived from validated content and stored for register rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DraftDerivedFacts {
    pub line_count: i32,
    pub estimated_gross: Option<Decimal>,
}

/// Syntax-only validation. Never reads the catalog, parties or prices.
pub fn validate_content(content: &InvoiceDraftContent) -> Result<DraftDerivedFacts, AppError> {
    optional_id(content.party_id.as_deref(), "party_id", MAX_ID_CHARS)?;
    optional_id(
        content.warranty_policy_id.as_deref(),
        "warranty_policy_id",
        MAX_ID_CHARS,
    )?;
    bounded_text(content.memo.as_deref(), "memo", MAX_MEMO_CHARS, true)?;
    bounded_text(
        content.manual_discount_reason.as_deref(),
        "manual_discount_reason",
        MAX_REASON_CHARS,
        false,
    )?;
    bounded_text(
        content.customer_reference.as_deref(),
        "customer_reference",
        MAX_CUSTOMER_REFERENCE_CHARS,
        false,
    )?;
    bounded_text(
        content.customer_notes.as_deref(),
        "customer_notes",
        MAX_CUSTOMER_NOTES_CHARS,
        true,
    )?;
    optional_money(content.discount_amount.as_deref(), "discount_amount")?;
    validate_terms(content)?;
    if content.lines.len() > MAX_DRAFT_LINES {
        return Err(AppError::validation(format!(
            "An invoice draft can have at most {MAX_DRAFT_LINES} lines."
        )));
    }
    let mut gross = Some(Decimal::ZERO);
    for line in &content.lines {
        optional_id(
            line.client_line_id.as_deref(),
            "client_line_id",
            MAX_CLIENT_LINE_ID_CHARS,
        )?;
        for (value, field) in [
            (&line.device_id, "device_id"),
            (&line.variant_id, "variant_id"),
            (&line.service_id, "service_id"),
            (&line.pack_version_id, "pack_version_id"),
        ] {
            optional_id(value.as_deref(), field, MAX_ID_CHARS)?;
        }
        let quantity = optional_quantity(line.quantity.as_deref())?;
        let unit_price = optional_money(line.unit_price.as_deref(), "unit_price")?;
        validate_line_discount(line)?;
        let (identified, quantity) = match line.kind.as_str() {
            "device" => {
                if line.service_id.is_some() || line.pack_version_id.is_some() {
                    return Err(AppError::validation(
                        "This device line is not set up correctly. Remove it and add it again.",
                    ));
                }
                (line.device_id.is_some(), Some(Decimal::ONE))
            }
            "accessory" => {
                if line.device_id.is_some() || line.service_id.is_some() {
                    return Err(AppError::validation(
                        "This accessory line is not set up correctly. Remove it and add it again.",
                    ));
                }
                (line.variant_id.is_some(), quantity)
            }
            "service" => {
                if line.device_id.is_some()
                    || line.variant_id.is_some()
                    || line.pack_version_id.is_some()
                {
                    return Err(AppError::validation(
                        "This service line is not set up correctly. Remove it and add it again.",
                    ));
                }
                (line.service_id.is_some(), quantity.or(Some(Decimal::ONE)))
            }
            _ => {
                return Err(AppError::validation(
                    "Each line must be a device, an accessory or a service.",
                ));
            }
        };
        let line_amount = match (quantity, unit_price) {
            (Some(quantity), Some(price)) => Some(bounded_amount(
                quantity.checked_mul(price).map(round_money),
            )?),
            _ => None,
        };
        gross = match (gross, identified, line_amount) {
            (Some(total), true, Some(amount)) => Some(bounded_amount(total.checked_add(amount))?),
            _ => None,
        };
    }
    let content_bytes = serde_json::to_vec(content)
        .map_err(|_| AppError::internal())?
        .len();
    if content_bytes > MAX_DRAFT_CONTENT_BYTES {
        return Err(AppError::validation("This draft is too large to save."));
    }
    Ok(DraftDerivedFacts {
        line_count: i32::try_from(content.lines.len()).map_err(|_| AppError::internal())?,
        estimated_gross: gross,
    })
}

/// Typed serde output is canonical: field order is the struct order.
pub fn content_payload_hash(content: &InvoiceDraftContent) -> Result<String, AppError> {
    Ok(hash_payload(&json!({
        "content": serde_json::to_value(content).map_err(|_| AppError::internal())?
    })))
}

fn map_write_error(error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(db) = &error
        && db.constraint() == Some("invoice_drafts_party_fk")
    {
        return AppError::validation("Customer or supplier not found.");
    }
    error.into()
}

fn timestamp(value: DateTime<Utc>) -> String {
    value.to_rfc3339()
}

const VIEW_SELECT: &str =
    "SELECT d.*, p.display_name AS party_name, cu.username AS created_by_name,
        doc.doc_number AS consumed_document_number
 FROM invoice_drafts d
 LEFT JOIN parties p ON p.id = d.party_id
 JOIN users cu ON cu.id = d.created_by_user_id
 LEFT JOIN documents doc ON doc.id = d.consumed_document_id
 WHERE d.id = $1 AND ($2::text IS NULL OR d.created_by_user_id = $2)";

fn view_from_row(row: &sqlx::postgres::PgRow) -> Result<InvoiceDraftView, AppError> {
    let content: serde_json::Value = row.try_get("content")?;
    Ok(InvoiceDraftView {
        id: row.try_get("id")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        party_id: row.try_get("party_id")?,
        party_name: row.try_get("party_name")?,
        content: serde_json::from_value(content).map_err(|_| AppError::internal())?,
        line_count: row.try_get("line_count")?,
        estimated_gross: row
            .try_get::<Option<Decimal>, _>("estimated_gross")?
            .map(money_string),
        created_by_user_id: row.try_get("created_by_user_id")?,
        created_by_name: row.try_get("created_by_name")?,
        updated_by_user_id: row.try_get("updated_by_user_id")?,
        created_at: timestamp(row.try_get("created_at")?),
        updated_at: timestamp(row.try_get("updated_at")?),
        consumed_document_id: row.try_get("consumed_document_id")?,
        consumed_document_number: row.try_get("consumed_document_number")?,
        consumed_at: row
            .try_get::<Option<DateTime<Utc>>, _>("consumed_at")?
            .map(timestamp),
        discarded_at: row
            .try_get::<Option<DateTime<Utc>>, _>("discarded_at")?
            .map(timestamp),
    })
}

async fn load_view_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: DraftActor<'_>,
    id: &str,
) -> Result<InvoiceDraftView, AppError> {
    let row = sqlx::query(VIEW_SELECT)
        .bind(id)
        .bind(actor.scope_filter())
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(draft_not_found)?;
    view_from_row(&row)
}

async fn audit_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES ($1,$2,$3,'invoice_draft',$4,$5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Idempotent on creator + key. Only create, discard and consume are audited;
/// autosave updates are not.
pub async fn create_invoice_draft(
    pool: &PgPool,
    actor: DraftActor<'_>,
    request: InvoiceDraftCreate,
) -> Result<InvoiceDraftView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let key = request.idempotency_key.trim();
    let facts = validate_content(&request.content)?;
    let payload_hash = content_payload_hash(&request.content)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("invoice-draft:{}:{key}", actor.user_id))
        .execute(&mut *tx)
        .await?;
    let existing = sqlx::query(
        "SELECT id, payload_hash FROM invoice_drafts
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor.user_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(row) = existing {
        if row.try_get::<String, _>("payload_hash")? != payload_hash {
            return Err(AppError::idempotency_mismatch());
        }
        let id: String = row.try_get("id")?;
        let view = load_view_tx(&mut tx, actor, &id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO invoice_drafts
            (id,status,version,party_id,content,line_count,estimated_gross,
             created_by_user_id,updated_by_user_id,idempotency_key,payload_hash)
         VALUES ($1,'open',1,$2,$3,$4,$5,$6,$6,$7,$8)",
    )
    .bind(&id)
    .bind(&request.content.party_id)
    .bind(serde_json::to_value(&request.content).map_err(|_| AppError::internal())?)
    .bind(facts.line_count)
    .bind(facts.estimated_gross)
    .bind(actor.user_id)
    .bind(key)
    .bind(&payload_hash)
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    audit_tx(
        &mut tx,
        actor.user_id,
        "invoice_draft.create",
        &id,
        json!({"version": 1, "line_count": facts.line_count}),
    )
    .await?;
    let view = load_view_tx(&mut tx, actor, &id).await?;
    tx.commit().await?;
    Ok(view)
}

pub async fn get_invoice_draft(
    pool: &PgPool,
    actor: DraftActor<'_>,
    id: &str,
) -> Result<InvoiceDraftView, AppError> {
    let row = sqlx::query(VIEW_SELECT)
        .bind(id)
        .bind(actor.scope_filter())
        .fetch_optional(pool)
        .await?
        .ok_or_else(draft_not_found)?;
    view_from_row(&row)
}

/// Locks the visible draft row; closed state wins over a stale version so a
/// client learns the draft was posted or discarded rather than merely changed.
async fn lock_open_draft_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: DraftActor<'_>,
    id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    let row = sqlx::query(
        "SELECT status, version FROM invoice_drafts
         WHERE id = $1 AND ($2::text IS NULL OR created_by_user_id = $2)
         FOR UPDATE",
    )
    .bind(id)
    .bind(actor.scope_filter())
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(draft_not_found)?;
    if row.try_get::<String, _>("status")? != "open" {
        return Err(draft_closed());
    }
    if row.try_get::<i32, _>("version")? != expected_version {
        return Err(draft_changed());
    }
    Ok(())
}

pub async fn update_invoice_draft(
    pool: &PgPool,
    actor: DraftActor<'_>,
    id: &str,
    request: InvoiceDraftUpdate,
) -> Result<InvoiceDraftView, AppError> {
    let facts = validate_content(&request.content)?;
    let mut tx = pool.begin().await?;
    lock_open_draft_tx(&mut tx, actor, id, request.expected_version).await?;
    sqlx::query(
        "UPDATE invoice_drafts
         SET party_id = $3, content = $4, line_count = $5, estimated_gross = $6,
             updated_by_user_id = $7, version = version + 1,
             updated_at = GREATEST(clock_timestamp(), updated_at)
         WHERE id = $1 AND status = 'open' AND version = $2",
    )
    .bind(id)
    .bind(request.expected_version)
    .bind(&request.content.party_id)
    .bind(serde_json::to_value(&request.content).map_err(|_| AppError::internal())?)
    .bind(facts.line_count)
    .bind(facts.estimated_gross)
    .bind(actor.user_id)
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    let view = load_view_tx(&mut tx, actor, id).await?;
    tx.commit().await?;
    Ok(view)
}

/// Soft discard. Repeating a discard succeeds; a posted draft cannot be discarded.
pub async fn discard_invoice_draft(
    pool: &PgPool,
    actor: DraftActor<'_>,
    id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query(
        "SELECT status, version FROM invoice_drafts
         WHERE id = $1 AND ($2::text IS NULL OR created_by_user_id = $2)
         FOR UPDATE",
    )
    .bind(id)
    .bind(actor.scope_filter())
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(draft_not_found)?;
    match row.try_get::<String, _>("status")?.as_str() {
        "discarded" => {
            tx.commit().await?;
            return Ok(());
        }
        "consumed" => return Err(draft_closed()),
        _ => {}
    }
    if row.try_get::<i32, _>("version")? != expected_version {
        return Err(draft_changed());
    }
    sqlx::query(
        "UPDATE invoice_drafts
         SET status = 'discarded', version = version + 1, updated_by_user_id = $2,
             updated_at = GREATEST(clock_timestamp(), updated_at),
             discarded_by_user_id = $2, discarded_at = clock_timestamp()
         WHERE id = $1 AND status = 'open'",
    )
    .bind(id)
    .bind(actor.user_id)
    .execute(&mut *tx)
    .await?;
    audit_tx(
        &mut tx,
        actor.user_id,
        "invoice_draft.discard",
        id,
        json!({"version": expected_version + 1}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

fn parse_cursor(value: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let (time, id) = value
        .rsplit_once('~')
        .filter(|(_, id)| !id.is_empty() && id.len() <= MAX_ID_CHARS)
        .ok_or_else(|| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?;
    let time = DateTime::parse_from_rfc3339(time)
        .map_err(|_| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?
        .with_timezone(&Utc);
    Ok((time, id.to_string()))
}

/// Open drafts, most recently saved first. `mine` narrows owner/accountant
/// lists to their own drafts; cashiers always see only their own.
pub async fn list_invoice_draft_page(
    pool: &PgPool,
    actor: DraftActor<'_>,
    mine: bool,
    search: Option<&str>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<InvoiceDraftPage, AppError> {
    if !(1..=100).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    let search = search.map(str::trim).filter(|value| !value.is_empty());
    if search.is_some_and(|value| value.chars().count() > MAX_SEARCH_CHARS) {
        return Err(AppError::validation("Search is too long."));
    }
    let cursor = cursor.map(parse_cursor).transpose()?;
    let creator = if mine || !actor.sees_all {
        Some(actor.user_id)
    } else {
        None
    };
    let rows = sqlx::query(
        "SELECT d.id, d.status, d.version, d.party_id, p.display_name AS party_name,
                d.content->>'customer_reference' AS customer_reference,
                d.line_count, d.estimated_gross, d.created_by_user_id,
                cu.username AS created_by_name, d.created_at, d.updated_at
         FROM invoice_drafts d
         LEFT JOIN parties p ON p.id = d.party_id
         JOIN users cu ON cu.id = d.created_by_user_id
         WHERE d.status = 'open'
           AND ($1::text IS NULL OR d.created_by_user_id = $1)
           AND ($2::text IS NULL OR strpos(lower(
                 COALESCE(p.display_name, 'Walk-in customer') || ' ' ||
                 COALESCE(d.content->>'customer_reference', '') || ' ' || cu.username),
                 lower($2)) > 0)
           AND ($3::timestamptz IS NULL OR (d.updated_at, d.id) < ($3, $4))
         ORDER BY d.updated_at DESC, d.id DESC
         LIMIT $5",
    )
    .bind(creator)
    .bind(search)
    .bind(cursor.as_ref().map(|value| value.0))
    .bind(cursor.as_ref().map(|value| value.1.as_str()))
    .bind(limit + 1)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let items = rows
        .iter()
        .take(limit as usize)
        .map(|row| {
            Ok(InvoiceDraftSummary {
                id: row.try_get("id")?,
                status: row.try_get("status")?,
                version: row.try_get("version")?,
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                customer_reference: row.try_get("customer_reference")?,
                line_count: row.try_get("line_count")?,
                estimated_gross: row
                    .try_get::<Option<Decimal>, _>("estimated_gross")?
                    .map(money_string),
                created_by_user_id: row.try_get("created_by_user_id")?,
                created_by_name: row.try_get("created_by_name")?,
                created_at: timestamp(row.try_get("created_at")?),
                updated_at: timestamp(row.try_get("updated_at")?),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let next_cursor = if has_more {
        items
            .last()
            .map(|item| format!("{}~{}", item.updated_at, item.id))
    } else {
        None
    };
    Ok(InvoiceDraftPage { items, next_cursor })
}

/// Optional top-level link on `POST /api/sales`; removed before the strict
/// `SaleRequest` so existing idempotency hashes are unchanged without it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InvoiceDraftLink {
    pub draft_id: String,
    pub draft_version: i32,
}

/// Link plus the caller's draft visibility, resolved from trusted auth.
#[derive(Debug, Clone)]
pub struct DraftPostingLink {
    pub link: InvoiceDraftLink,
    pub sees_all: bool,
}

fn draft_link_invalid() -> AppError {
    AppError::new(
        axum::http::StatusCode::BAD_REQUEST,
        "invoice_draft_link_invalid",
        "This draft could not be identified. Reload and try again.",
    )
}

/// `POST /api/sales` body: optional draft link, then the dated strict sale.
pub struct DraftLinkedSale {
    pub draft: Option<InvoiceDraftLink>,
    pub sale: DatedRequest<SaleRequest>,
}

impl DraftLinkedSale {
    pub fn from_value(mut value: serde_json::Value) -> Result<Self, AppError> {
        let fields = value.as_object_mut().ok_or_else(|| {
            AppError::validation("This request could not be read. Reload and try again.")
        })?;
        let draft = match (fields.remove("draft_id"), fields.remove("draft_version")) {
            (None, None) => None,
            (Some(serde_json::Value::String(draft_id)), Some(version)) => {
                let draft_version = version
                    .as_i64()
                    .and_then(|value| i32::try_from(value).ok())
                    .filter(|value| *value >= 1)
                    .ok_or_else(draft_link_invalid)?;
                if draft_id.trim().is_empty()
                    || draft_id.len() > MAX_ID_CHARS
                    || draft_id.chars().any(char::is_control)
                {
                    return Err(draft_link_invalid());
                }
                Some(InvoiceDraftLink {
                    draft_id,
                    draft_version,
                })
            }
            _ => return Err(draft_link_invalid()),
        };
        Ok(Self {
            draft,
            sale: DatedRequest::from_value(value)?,
        })
    }
}

impl<S> axum::extract::FromRequest<S> for DraftLinkedSale
where
    S: Send + Sync,
{
    type Rejection = AppError;
    async fn from_request(
        request: axum::extract::Request,
        state: &S,
    ) -> Result<Self, Self::Rejection> {
        let axum::Json(value) =
            <axum::Json<serde_json::Value> as axum::extract::FromRequest<S>>::from_request(
                request, state,
            )
            .await
            .map_err(|_| {
                AppError::validation("This request could not be read. Reload and try again.")
            })?;
        Self::from_value(value)
    }
}

/// Lock the linked draft FOR UPDATE inside the posting transaction, after
/// idempotency replay resolution and before date admission or business locks.
pub async fn lock_draft_for_posting_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    link: &DraftPostingLink,
) -> Result<(), AppError> {
    lock_open_draft_tx(
        tx,
        DraftActor {
            user_id: actor_id,
            sees_all: link.sees_all,
        },
        &link.link.draft_id,
        link.link.draft_version,
    )
    .await
}

/// Consume in the same transaction as the posted sale. Commit makes both visible.
pub async fn consume_draft_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    link: &InvoiceDraftLink,
    document_id: &str,
) -> Result<(), AppError> {
    let consumed = sqlx::query(
        "UPDATE invoice_drafts
         SET status = 'consumed', version = version + 1, updated_by_user_id = $3,
             updated_at = GREATEST(clock_timestamp(), updated_at),
             consumed_document_id = $4, consumed_by_user_id = $3,
             consumed_at = clock_timestamp()
         WHERE id = $1 AND version = $2 AND status = 'open'",
    )
    .bind(&link.draft_id)
    .bind(link.draft_version)
    .bind(actor_id)
    .bind(document_id)
    .execute(&mut **tx)
    .await?;
    if consumed.rows_affected() != 1 {
        return Err(draft_changed());
    }
    audit_tx(
        tx,
        actor_id,
        "invoice_draft.consume",
        &link.draft_id,
        json!({"version": link.draft_version + 1, "document_id": document_id}),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn service_line(price: Option<&str>) -> InvoiceDraftLine {
        InvoiceDraftLine {
            client_line_id: Some("line-1".into()),
            kind: "service".into(),
            device_id: None,
            variant_id: None,
            service_id: Some("service-1".into()),
            quantity: Some("2".into()),
            unit_price: price.map(str::to_owned),
            pack_version_id: None,
            discount_amount: None,
            discount_percent: None,
        }
    }

    #[test]
    fn draft_content_rejects_unknown_and_unmounted_posting_fields() {
        let base = json!({"party_id": "party-1", "lines": [{"kind": "service"}]});
        assert!(serde_json::from_value::<InvoiceDraftContent>(base.clone()).is_ok());
        for field in [
            "period_id",
            "settlements",
            "transaction_date",
            "backdate_reason",
            "promotion_preview_token",
            "credit_override_reason",
            "idempotency_key",
        ] {
            let mut value = base.clone();
            value[field] = json!("x");
            assert!(
                serde_json::from_value::<InvoiceDraftContent>(value).is_err(),
                "{field}"
            );
        }
        let line_extra = json!({"lines": [{"kind": "service", "line_amount_override": "1.00"}]});
        assert!(serde_json::from_value::<InvoiceDraftContent>(line_extra).is_err());
        let missing_kind = json!({"lines": [{"service_id": "service-1"}]});
        assert!(serde_json::from_value::<InvoiceDraftContent>(missing_kind).is_err());
    }

    #[test]
    fn draft_content_is_syntax_validated_and_estimates_only_complete_lines() {
        let mut content = InvoiceDraftContent {
            lines: vec![service_line(Some("12.50"))],
            ..Default::default()
        };
        assert_eq!(
            validate_content(&content).unwrap(),
            DraftDerivedFacts {
                line_count: 1,
                estimated_gross: Some(Decimal::new(2500, 2))
            }
        );
        content.lines.push(InvoiceDraftLine {
            client_line_id: None,
            kind: "accessory".into(),
            device_id: None,
            variant_id: Some("variant-1".into()),
            service_id: None,
            quantity: None,
            unit_price: Some("3.00".into()),
            pack_version_id: None,
            discount_amount: None,
            discount_percent: None,
        });
        assert_eq!(validate_content(&content).unwrap().estimated_gross, None);
        assert_eq!(
            validate_content(&InvoiceDraftContent::default()).unwrap(),
            DraftDerivedFacts {
                line_count: 0,
                estimated_gross: Some(Decimal::ZERO)
            }
        );

        let invalid = [
            InvoiceDraftContent {
                customer_reference: Some("R".repeat(201)),
                ..Default::default()
            },
            InvoiceDraftContent {
                customer_notes: Some("N".repeat(2001)),
                ..Default::default()
            },
            InvoiceDraftContent {
                memo: Some("M".repeat(501)),
                ..Default::default()
            },
            InvoiceDraftContent {
                customer_reference: Some("PO\n1".into()),
                ..Default::default()
            },
            InvoiceDraftContent {
                discount_amount: Some("1.005".into()),
                ..Default::default()
            },
            InvoiceDraftContent {
                discount_amount: Some("-1.00".into()),
                ..Default::default()
            },
            InvoiceDraftContent {
                party_id: Some("  ".into()),
                ..Default::default()
            },
            InvoiceDraftContent {
                lines: vec![service_line(Some("abc"))],
                ..Default::default()
            },
            InvoiceDraftContent {
                lines: vec![InvoiceDraftLine {
                    kind: "gift".into(),
                    ..service_line(None)
                }],
                ..Default::default()
            },
            InvoiceDraftContent {
                lines: vec![InvoiceDraftLine {
                    device_id: Some("device-1".into()),
                    ..service_line(None)
                }],
                ..Default::default()
            },
            InvoiceDraftContent {
                lines: vec![service_line(None); MAX_DRAFT_LINES + 1],
                ..Default::default()
            },
        ];
        for content in invalid {
            assert!(validate_content(&content).is_err(), "{content:?}");
        }
        let notes = InvoiceDraftContent {
            customer_notes: Some("Deliver to gate 2.\nCall first.".into()),
            ..Default::default()
        };
        assert!(validate_content(&notes).is_ok());
    }

    #[test]
    fn draft_terms_and_line_discounts_round_trip_and_are_syntax_checked() {
        let plain = InvoiceDraftContent {
            lines: vec![service_line(Some("12.50"))],
            ..Default::default()
        };
        // Absent new fields serialize exactly as before (stable content hashes).
        let json = serde_json::to_value(&plain).unwrap();
        assert!(json.get("payment_terms_days").is_none());
        assert!(json.get("due_on").is_none());
        assert!(json["lines"][0].get("discount_amount").is_none());
        assert!(json["lines"][0].get("discount_percent").is_none());

        let value = json!({
            "party_id": "party-1", "payment_terms_days": 45,
            "lines": [
                {"kind": "service", "service_id": "s", "quantity": "1", "unit_price": "10.00",
                 "discount_amount": "2.50"},
                {"kind": "service", "service_id": "t", "unit_price": "10.00",
                 "discount_percent": "12.50"}
            ]
        });
        let content: InvoiceDraftContent = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(
            serde_json::to_value(&content).unwrap()["payment_terms_days"],
            45
        );
        assert_eq!(content.lines[0].discount_amount.as_deref(), Some("2.50"));
        assert_eq!(content.lines[1].discount_percent.as_deref(), Some("12.50"));
        // Estimated gross stays before any discount.
        assert_eq!(
            validate_content(&content).unwrap().estimated_gross,
            Some(Decimal::new(2000, 2))
        );
        let dated: InvoiceDraftContent =
            serde_json::from_value(json!({"due_on": "2026-12-31"})).unwrap();
        assert!(validate_content(&dated).is_ok());
        let zero_line = InvoiceDraftContent {
            lines: vec![InvoiceDraftLine {
                discount_amount: Some("0.00".into()),
                ..service_line(Some("1.00"))
            }],
            ..Default::default()
        };
        assert!(validate_content(&zero_line).is_ok());

        let invalid = [
            json!({"payment_terms_days": 30, "due_on": "2026-12-31"}),
            json!({"payment_terms_days": 3651}),
            json!({"payment_terms_days": -1}),
            json!({"due_on": "2026-2-3"}),
            json!({"due_on": "2026-02-30"}),
            json!({"lines": [{"kind": "service", "discount_amount": "1.00", "discount_percent": "5"}]}),
            json!({"lines": [{"kind": "service", "discount_amount": "-1.00"}]}),
            json!({"lines": [{"kind": "service", "discount_amount": "1.005"}]}),
            json!({"lines": [{"kind": "service", "discount_percent": "100.01"}]}),
            json!({"lines": [{"kind": "service", "discount_percent": "abc"}]}),
        ];
        for value in invalid {
            let content: InvoiceDraftContent = serde_json::from_value(value.clone()).unwrap();
            assert!(validate_content(&content).is_err(), "{value}");
        }
    }

    #[test]
    fn draft_content_hash_is_stable_and_sensitive() {
        let content = InvoiceDraftContent {
            lines: vec![service_line(Some("12.50"))],
            ..Default::default()
        };
        let reparsed: InvoiceDraftContent =
            serde_json::from_value(serde_json::to_value(&content).unwrap()).unwrap();
        assert_eq!(
            content_payload_hash(&content).unwrap(),
            content_payload_hash(&reparsed).unwrap()
        );
        let changed = InvoiceDraftContent {
            memo: Some("changed".into()),
            ..content.clone()
        };
        assert_ne!(
            content_payload_hash(&content).unwrap(),
            content_payload_hash(&changed).unwrap()
        );
    }

    fn sale_body() -> serde_json::Value {
        json!({
            "idempotency_key": "linked", "period_id": "period-1",
            "lines": [{"kind": "service", "service_id": "service-1", "unit_price": "10.00"}],
            "settlements": [{"method": "cash", "amount": "10.00"}],
        })
    }

    #[test]
    fn draft_link_is_stripped_before_the_strict_sale_request() {
        let plain = DraftLinkedSale::from_value(sale_body()).unwrap();
        assert!(plain.draft.is_none());
        let mut linked = sale_body();
        linked["draft_id"] = json!("draft-1");
        linked["draft_version"] = json!(4);
        linked["transaction_date"] = json!("2026-10-01");
        linked["backdate_reason"] = json!("Paper invoice");
        let parsed = DraftLinkedSale::from_value(linked).unwrap();
        assert_eq!(
            parsed.draft,
            Some(InvoiceDraftLink {
                draft_id: "draft-1".into(),
                draft_version: 4
            })
        );
        assert_eq!(
            parsed.sale.date.transaction_date,
            chrono::NaiveDate::from_ymd_opt(2026, 10, 1)
        );
        assert_eq!(parsed.sale.command.idempotency_key, "linked");
        for (id, version) in [
            (Some(json!("draft-1")), None),
            (None, Some(json!(1))),
            (Some(json!("draft-1")), Some(json!(0))),
            (Some(json!("draft-1")), Some(json!("1"))),
            (Some(json!("draft-1")), Some(json!(1.5))),
            (Some(json!("")), Some(json!(1))),
            (Some(json!(7)), Some(json!(1))),
        ] {
            let mut body = sale_body();
            if let Some(id) = id {
                body["draft_id"] = id;
            }
            if let Some(version) = version {
                body["draft_version"] = version;
            }
            let error = DraftLinkedSale::from_value(body).err().unwrap();
            assert_eq!(error.code, "invoice_draft_link_invalid");
        }
        // Only the command root links a draft; the strict root rejects extras.
        let mut nested = sale_body();
        nested["lines"][0]["draft_id"] = json!("draft-1");
        assert!(DraftLinkedSale::from_value(nested).unwrap().draft.is_none());
        let mut unknown = sale_body();
        unknown["draft"] = json!({"id": "draft-1", "version": 1});
        assert!(DraftLinkedSale::from_value(unknown).is_err());
    }

    #[test]
    fn draft_estimated_gross_rejects_extreme_amounts_without_panicking() {
        fn line(quantity: &str, price: &str) -> InvoiceDraftLine {
            InvoiceDraftLine {
                quantity: Some(quantity.into()),
                ..service_line(Some(price))
            }
        }
        fn content(lines: Vec<InvoiceDraftLine>) -> InvoiceDraftContent {
            InvoiceDraftContent {
                lines,
                ..Default::default()
            }
        }
        const MAX: &str = "999999999999999999.99";
        const HUGE: &str = "100000000000000000000";
        const DECIMAL_MAX: &str = "79228162514264337593543950335";
        // At the NUMERIC(20,2) column limit the estimate is still stored.
        assert_eq!(
            validate_content(&content(vec![line("1", MAX)]))
                .unwrap()
                .estimated_gross,
            Some(MAX.parse().unwrap())
        );
        for (case, lines) in [
            // Decimal multiplication overflow (1e20 x 1e20).
            ("mul overflow", vec![line(HUGE, HUGE)]),
            ("decimal max", vec![line("2", DECIMAL_MAX)]),
            // Representable, but beyond the stored column precision.
            (
                "line over column",
                vec![line("1", "1000000000000000000.00")],
            ),
            ("sum over column", vec![line("1", MAX), line("1", "0.01")]),
            // Each line is bounded first, so the checked sum cannot overflow.
            (
                "decimal max lines",
                vec![line("1", DECIMAL_MAX), line("1", DECIMAL_MAX)],
            ),
            // An incomplete line still may not carry an unrepresentable amount.
            (
                "incomplete",
                vec![
                    InvoiceDraftLine {
                        service_id: None,
                        ..line(HUGE, HUGE)
                    },
                    line("1", "1.00"),
                ],
            ),
        ] {
            let error = validate_content(&content(lines)).unwrap_err();
            assert_eq!(error.status, axum::http::StatusCode::BAD_REQUEST, "{case}");
            assert_eq!(error.code, "invoice_draft_amount_too_large", "{case}");
        }
        // A zero quantity never overflows, whatever the price.
        assert_eq!(
            validate_content(&content(vec![line("0", DECIMAL_MAX)]))
                .unwrap()
                .estimated_gross,
            Some(Decimal::ZERO)
        );
    }

    #[test]
    fn draft_cursor_round_trips_and_rejects_malformed_values() {
        let (time, id) = parse_cursor("2026-10-08T09:30:00.123456+00:00~draft-1").unwrap();
        assert_eq!(id, "draft-1");
        assert_eq!(
            timestamp(time),
            "2026-10-08T09:30:00.123456+00:00".to_string()
        );
        for bad in ["", "draft-1", "not-a-time~draft-1", "2026-10-08T09:30:00Z~"] {
            assert!(parse_cursor(bad).is_err(), "{bad}");
        }
    }
}

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::Row;
use sqlx::{Postgres, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money, parse_quantity};

use super::custom_properties::CustomRecordQuery;
use super::period::lock_open_period;
use super::posting::{BalancedLine, JournalLineInput};
use super::pricing::PricingSnapshot;

#[path = "document_snapshot.rs"]
pub mod document_snapshot;
pub use document_snapshot::RenderDocument;

#[derive(Debug, Clone)]
pub struct LedgerPost {
    pub document_id: String,
    pub doc_type: &'static str,
    pub number_prefix: &'static str,
    pub period_id: String,
    pub party_id: Option<String>,
    pub originating_document_id: Option<String>,
    pub linked_document_id: Option<String>,
    pub offset_amount: Option<Decimal>,
    pub memo: String,
    pub lines: Vec<BalancedLine>,
    pub source: &'static str,
    pub reversal_of_journal_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PostedLedger {
    pub document_id: String,
    pub journal_id: String,
    pub posted_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DocumentView {
    pub id: String,
    pub doc_type: String,
    pub status: String,
    pub doc_number: String,
    pub period_id: Option<String>,
    pub party_id: Option<String>,
    pub originating_document_id: Option<String>,
    pub linked_document_id: Option<String>,
    pub sales_work_item_id: Option<String>,
    pub currency: String,
    pub memo: String,
    pub offset_amount: Option<String>,
    pub posted_at: Option<String>,
    pub transaction_date: Option<chrono::NaiveDate>,
    pub transaction_date_source: Option<String>,
    pub transaction_sequence: Option<i64>,
    /// Cancelled: status `reversed`, or a posted reversal exists. Same rule as
    /// the register row; a cancelled document otherwise stays `posted`.
    pub reversed: bool,
    pub journal_id: Option<String>,
    /// Posting origin of the journal, e.g. `deposit_apply`. Lets the UI hide Reverse for
    /// generated apply documents.
    pub source: Option<String>,
    pub tax_status: String,
    pub tax_applied: bool,
    pub lines: Vec<DocumentLineView>,
    pub journal_lines: Vec<super::posting::JournalLineView>,
    pub settlements: Vec<SettlementView>,
    /// Posted on-account AR/AP `amount`. Not `open_amount`. Not line total minus tender.
    pub original_on_account: String,
    pub render_document: RenderDocument,
    pub render_document_sha256: String,
}

/// List row. Full lines, journal, and settlements stay on `load_document`.
#[derive(Debug, Clone, Serialize)]
pub struct DocumentSummary {
    pub id: String,
    pub doc_type: String,
    pub status: String,
    pub doc_number: String,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    pub party_name_provenance: String,
    pub originating_document_id: Option<String>,
    pub total: String,
    pub item_count: i64,
    pub posted_at: Option<String>,
    pub transaction_date: Option<chrono::NaiveDate>,
    pub transaction_date_source: Option<String>,
    pub transaction_sequence: Option<i64>,
    pub search_text: String,
    /// Current open receivable (`subledger_entries.open_amount` sum) for sales;
    /// `None` for every other document type. Live state, not a posting fact.
    pub outstanding_amount: Option<String>,
    /// Earliest receivable due date for an on-account sale; otherwise `None`.
    pub due_on: Option<chrono::NaiveDate>,
    /// `paid | partially_paid | unpaid | overdue | not_applicable`; see
    /// [`derive_payment_state`].
    pub payment_state: String,
    /// A posted reversal document references this document.
    pub reversed: bool,
    /// At least one posted sale return references this sale.
    pub has_returns: bool,
    /// Sales: when the invoice was first emailed or shared by link.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sent_at: Option<String>,
    /// Sales: customer views over every public link; omitted without a link.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view_count: Option<i64>,
    /// Who saved the document, when recorded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub made_by_name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DocumentPage {
    pub rows: Vec<DocumentSummary>,
    pub has_more: bool,
    /// Shop business date used to classify `overdue` rows on this page.
    pub business_date: chrono::NaiveDate,
}

/// Register payment state for a sale row. Reversal zeroes the original
/// receivable open amount, so the reversal check must run before `paid`.
/// "Paid" means the receivable is settled (receipts, deposits, credit notes,
/// returns or trade-in offsets), not proof that cash was collected.
pub fn derive_payment_state(
    doc_type: &str,
    reversed: bool,
    total: Decimal,
    receivable_entries: i64,
    receivable_open: Decimal,
    due_on: Option<chrono::NaiveDate>,
    business_date: chrono::NaiveDate,
) -> &'static str {
    if doc_type != "sale" || reversed || total == Decimal::ZERO {
        return "not_applicable";
    }
    if receivable_entries == 0 || receivable_open <= Decimal::ZERO {
        return "paid";
    }
    if due_on.is_some_and(|due| due < business_date) {
        return "overdue";
    }
    if receivable_open >= total {
        "unpaid"
    } else {
        "partially_paid"
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DocumentLineView {
    pub line_no: i32,
    pub line_kind: String,
    pub variant_id: Option<String>,
    pub device_id: Option<String>,
    pub service_id: Option<String>,
    pub quantity: String,
    pub unit_price: String,
    pub unit_cost: Option<String>,
    pub line_amount: String,
    pub memo: String,
    pub identity: LineIdentityView,
    pub pricing: Option<PricingSnapshot>,
}

/// Catalog/identifier text frozen at posting. Missing snapshot is not current catalog.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LineIdentityView {
    pub recorded_at_posting: bool,
    pub brand: Option<String>,
    pub trim_name: Option<String>,
    pub attributes: Vec<super::catalog::CatalogAttribute>,
    pub product_name: Option<String>,
    pub variant_name: Option<String>,
    pub sku: Option<String>,
    pub base_unit_name: Option<String>,
    pub base_unit_symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stock_precision_class: Option<String>,
    pub imeis: Vec<String>,
    pub serial: Option<String>,
    pub serial_manufacturer_scope: Option<String>,
    pub service_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pack_version_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pack_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pack_symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stock_numerator: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stock_denominator: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transaction_quantity: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transaction_unit_cost: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transaction_unit_price: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub partial_pack_fulfillment: Option<bool>,
    /// Item options chosen at posting (0119), with their frozen prices.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<document_snapshot::RenderLineOption>>,
    /// The line's option set; a return names it to return this line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options_key: Option<String>,
}

impl LineIdentityView {
    pub fn unrecorded() -> Self {
        Self {
            recorded_at_posting: false,
            brand: None,
            trim_name: None,
            attributes: Vec::new(),
            product_name: None,
            variant_name: None,
            sku: None,
            base_unit_name: None,
            base_unit_symbol: None,
            stock_precision_class: None,
            imeis: Vec::new(),
            serial: None,
            serial_manufacturer_scope: None,
            service_name: None,
            pack_version_id: None,
            pack_name: None,
            pack_symbol: None,
            stock_numerator: None,
            stock_denominator: None,
            transaction_quantity: None,
            transaction_unit_cost: None,
            transaction_unit_price: None,
            partial_pack_fulfillment: None,
            options: None,
            options_key: None,
        }
    }
}

fn json_opt_string(value: &serde_json::Value, key: &str) -> Option<String> {
    match value.get(key) {
        Some(serde_json::Value::String(text)) if !text.is_empty() => Some(text.clone()),
        _ => None,
    }
}

pub fn line_identity_from_snapshot(snapshot: Option<serde_json::Value>) -> LineIdentityView {
    let Some(value) = snapshot else {
        return LineIdentityView::unrecorded();
    };
    let imeis = value
        .get("imeis")
        .and_then(|item| item.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .filter(|item| !item.is_empty())
                .collect()
        })
        .unwrap_or_default();
    LineIdentityView {
        recorded_at_posting: true,
        brand: json_opt_string(&value, "brand"),
        trim_name: json_opt_string(&value, "trim_name"),
        attributes: value
            .get("attributes")
            .and_then(|attributes| serde_json::from_value(attributes.clone()).ok())
            .unwrap_or_default(),
        product_name: json_opt_string(&value, "product_name"),
        variant_name: json_opt_string(&value, "variant_name"),
        sku: json_opt_string(&value, "sku"),
        base_unit_name: json_opt_string(&value, "base_unit_name"),
        base_unit_symbol: json_opt_string(&value, "base_unit_symbol"),
        stock_precision_class: json_opt_string(&value, "stock_precision_class"),
        imeis,
        serial: json_opt_string(&value, "serial"),
        serial_manufacturer_scope: json_opt_string(&value, "serial_manufacturer_scope"),
        service_name: json_opt_string(&value, "service_name"),
        pack_version_id: json_opt_string(&value, "pack_version_id"),
        pack_name: json_opt_string(&value, "pack_name"),
        pack_symbol: json_opt_string(&value, "pack_symbol"),
        stock_numerator: json_opt_string(&value, "stock_numerator"),
        stock_denominator: json_opt_string(&value, "stock_denominator"),
        transaction_quantity: json_opt_string(&value, "transaction_quantity"),
        transaction_unit_cost: json_opt_string(&value, "transaction_unit_cost"),
        transaction_unit_price: json_opt_string(&value, "transaction_unit_price"),
        partial_pack_fulfillment: value
            .get("partial_pack_fulfillment")
            .and_then(serde_json::Value::as_bool),
        options: value
            .get("options")
            .and_then(|options| serde_json::from_value(options.clone()).ok())
            .filter(|options: &Vec<document_snapshot::RenderLineOption>| !options.is_empty()),
        options_key: json_opt_string(&value, "options_key"),
    }
}

fn nonempty_id(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|item| !item.is_empty())
}

pub(crate) async fn capture_line_identity(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: Option<&str>,
    device_id: Option<&str>,
    service_id: Option<&str>,
) -> Result<serde_json::Value, AppError> {
    let mut brand: Option<String> = None;
    let mut trim_name: Option<String> = None;
    let mut attributes = serde_json::json!([]);
    let mut product_name: Option<String> = None;
    let mut variant_name: Option<String> = None;
    let mut sku: Option<String> = None;
    let mut base_unit_name: Option<String> = None;
    let mut base_unit_symbol: Option<String> = None;
    let mut stock_precision_class: Option<String> = None;
    let mut category_id: Option<String> = None;
    let mut category_name: Option<String> = None;
    let mut imeis: Vec<String> = Vec::new();
    let mut serial: Option<String> = None;
    let mut serial_manufacturer_scope: Option<String> = None;
    let mut service_name: Option<String> = None;

    let variant_id = nonempty_id(variant_id);
    let device_id = nonempty_id(device_id);
    let service_id = nonempty_id(service_id);

    if let Some(variant_id) = variant_id
        && let Some(row) = sqlx::query(
            "SELECT p.name AS product_name, v.name AS variant_name, v.sku,
                    COALESCE(b.name, NULLIF(p.brand, '')) AS brand, t.name AS trim_name, p.attributes,
                    u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                    v.stock_precision_class,
                    c.id AS category_id, c.name AS category_name
             FROM variants v
             JOIN products p ON p.id = v.product_id
             LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
             LEFT JOIN catalog_categories c ON c.id = p.category_id
             LEFT JOIN brands b ON b.id = p.brand_id
             LEFT JOIN product_trims t ON t.id = v.trim_id
             WHERE v.id = $1
             FOR SHARE OF v, p",
        )
        .bind(variant_id)
        .fetch_optional(&mut **tx)
        .await?
    {
        brand = row.try_get("brand")?;
        trim_name = row.try_get("trim_name")?;
        attributes = row.try_get("attributes")?;
        product_name = Some(row.try_get("product_name")?);
        variant_name = Some(row.try_get("variant_name")?);
        sku = Some(row.try_get("sku")?);
        base_unit_name = row.try_get("base_unit_name")?;
        base_unit_symbol = row.try_get("base_unit_symbol")?;
        stock_precision_class = row.try_get("stock_precision_class")?;
        category_id = row.try_get("category_id")?;
        category_name = row.try_get("category_name")?;
    }

    if let Some(device_id) = device_id {
        if product_name.is_none()
            && let Some(row) = sqlx::query(
                "SELECT p.name AS product_name, v.name AS variant_name, v.sku,
                    COALESCE(b.name, NULLIF(p.brand, '')) AS brand, t.name AS trim_name, p.attributes,
                        u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                        v.stock_precision_class,
                        c.id AS category_id, c.name AS category_name
                 FROM devices d
                 JOIN variants v ON v.id = d.variant_id
                 JOIN products p ON p.id = v.product_id
                 LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
                 LEFT JOIN catalog_categories c ON c.id = p.category_id
             LEFT JOIN brands b ON b.id = p.brand_id
             LEFT JOIN product_trims t ON t.id = v.trim_id
                 WHERE d.id = $1
                 FOR SHARE OF v, p",
            )
            .bind(device_id)
            .fetch_optional(&mut **tx)
            .await?
        {
            brand = row.try_get("brand")?;
            trim_name = row.try_get("trim_name")?;
            attributes = row.try_get("attributes")?;
            product_name = Some(row.try_get("product_name")?);
            variant_name = Some(row.try_get("variant_name")?);
            sku = Some(row.try_get("sku")?);
            base_unit_name = row.try_get("base_unit_name")?;
            base_unit_symbol = row.try_get("base_unit_symbol")?;
            stock_precision_class = row.try_get("stock_precision_class")?;
            category_id = row.try_get("category_id")?;
            category_name = row.try_get("category_name")?;
        }
        let rows = sqlx::query(
            "SELECT identifier_type, value, manufacturer_scope
             FROM device_identifiers
             WHERE device_id = $1
             ORDER BY created_at, id",
        )
        .bind(device_id)
        .fetch_all(&mut **tx)
        .await?;
        for row in rows {
            let kind: String = row.try_get("identifier_type")?;
            let value: String = row.try_get("value")?;
            match kind.as_str() {
                "imei" if !value.is_empty() => imeis.push(value),
                "serial" if serial.is_none() && !value.is_empty() => {
                    serial = Some(value);
                    serial_manufacturer_scope = row.try_get("manufacturer_scope")?;
                }
                _ => {}
            }
        }
        imeis.sort();
    }

    if let Some(captured_category_id) = category_id.as_deref() {
        category_name =
            sqlx::query_scalar("SELECT name FROM catalog_categories WHERE id = $1 FOR SHARE")
                .bind(captured_category_id)
                .fetch_optional(&mut **tx)
                .await?;
    }

    if let Some(service_id) = service_id {
        service_name = sqlx::query_scalar("SELECT name FROM services WHERE id = $1")
            .bind(service_id)
            .fetch_optional(&mut **tx)
            .await?;
    }

    Ok(serde_json::json!({
        "brand": brand,
        "trim_name": trim_name,
        "attributes": attributes,
        "product_name": product_name,
        "variant_name": variant_name,
        "sku": sku,
        "base_unit_name": base_unit_name,
        "base_unit_symbol": base_unit_symbol,
        "stock_precision_class": stock_precision_class,
        "category_id": category_id,
        "category_name": category_name,
        "category_snapshot_source": if variant_id.is_some() || device_id.is_some() {
            "captured_at_posting"
        } else {
            "not_applicable"
        },
        "imeis": imeis,
        "serial": serial,
        "serial_manufacturer_scope": serial_manufacturer_scope,
        "service_name": service_name,
    }))
}

#[derive(Debug, Clone, Serialize)]
pub struct SettlementView {
    pub id: String,
    pub method: String,
    pub amount: String,
    pub terminal_reference: Option<String>,
    pub cash_session_id: Option<String>,
}

pub fn hash_payload(value: &serde_json::Value) -> String {
    let bytes = serde_json::to_vec(value).unwrap_or_default();
    hex::encode(Sha256::digest(bytes))
}

/// The longest memo a receipt, payment, deposit, refund, expense, purchase,
/// trade-in or write-off may carry: the same cap invoice drafts and POS held
/// sales apply, counted in Unicode characters. A posted memo is immutable and
/// appears in snapshots and PDFs, so the API caps it as the UI does.
pub const MAX_POSTING_MEMO_CHARS: usize = super::invoice_drafts::MAX_MEMO_CHARS;

/// Backstop for every posted document's memo. Typed memos are checked against
/// `MAX_POSTING_MEMO_CHARS` where they arrive; memos the server composes
/// (`adjustment <reason> <note>`, `stocktake ...`, `transfer loss ...`) put a
/// short label in front of a note that may itself be 500 characters, so the
/// shared path leaves room for that label.
pub const MAX_STORED_MEMO_CHARS: usize = MAX_POSTING_MEMO_CHARS + 100;

fn check_stored_memo(memo: &str) -> Result<(), AppError> {
    if memo.chars().count() > MAX_STORED_MEMO_CHARS {
        return Err(AppError::validation(format!(
            "The memo must be at most {MAX_POSTING_MEMO_CHARS} characters."
        )));
    }
    Ok(())
}

pub fn check_posting_memo(memo: Option<&str>) -> Result<(), AppError> {
    if memo.is_some_and(|memo| memo.chars().count() > MAX_POSTING_MEMO_CHARS) {
        return Err(AppError::validation(format!(
            "The memo must be at most {MAX_POSTING_MEMO_CHARS} characters."
        )));
    }
    Ok(())
}

pub fn require_idempotency_key(key: &str) -> Result<(), AppError> {
    if key.trim().is_empty() || key.len() > 80 {
        return Err(AppError::validation(
            "Something went wrong with this request. Reload the page and try again.",
        ));
    }
    Ok(())
}

pub async fn lock_idempotency(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    hash: &str,
) -> Result<Option<(String, Option<String>)>, AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("{actor_id}:{}", key.trim()))
        .execute(&mut **tx)
        .await?;
    let row = sqlx::query(
        "SELECT payload_hash, document_id, journal_id FROM idempotency_keys
         WHERE actor_user_id = $1 AND request_key = $2",
    )
    .bind(actor_id)
    .bind(key.trim())
    .fetch_optional(&mut **tx)
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let stored_hash: String = row.try_get("payload_hash")?;
    if stored_hash != hash {
        return Err(AppError::idempotency_mismatch());
    }
    let document_id: Option<String> = row.try_get("document_id")?;
    let journal_id: Option<String> = row.try_get("journal_id")?;
    Ok(Some((document_id.unwrap_or_default(), journal_id)))
}

pub async fn record_idempotency(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    hash: &str,
    document_id: &str,
    journal_id: Option<&str>,
) -> Result<(), AppError> {
    record_idempotency_optional(tx, actor_id, key, hash, Some(document_id), journal_id).await
}

pub async fn record_idempotency_optional(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    hash: &str,
    document_id: Option<&str>,
    journal_id: Option<&str>,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO idempotency_keys (
            actor_user_id, request_key, payload_hash, document_id, journal_id
         ) VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(actor_id)
    .bind(key.trim())
    .bind(hash)
    .bind(document_id)
    .bind(journal_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn account_by_purpose(
    tx: &mut Transaction<'_, Postgres>,
    purpose: &str,
) -> Result<String, AppError> {
    sqlx::query_scalar("SELECT id FROM accounts WHERE account_purpose = $1 AND is_active = TRUE")
        .bind(purpose)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(AppError::internal)
}

/// Active purpose → account id. One read for a posting transaction.
pub async fn load_purpose_chart(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<HashMap<String, String>, AppError> {
    let rows = sqlx::query(
        "SELECT account_purpose, id FROM accounts
         WHERE is_active = TRUE",
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut chart = HashMap::with_capacity(rows.len());
    for row in rows {
        chart.insert(
            row.try_get::<String, _>("account_purpose")?,
            row.try_get::<String, _>("id")?,
        );
    }
    Ok(chart)
}

pub fn chart_account(chart: &HashMap<String, String>, purpose: &str) -> Result<String, AppError> {
    chart.get(purpose).cloned().ok_or_else(AppError::internal)
}

pub fn debit(
    account_id: String,
    amount: Decimal,
    party_id: Option<String>,
    memo: &str,
) -> BalancedLine {
    BalancedLine {
        account_id,
        debit: amount,
        credit: Decimal::ZERO,
        party_id,
        memo: memo.to_string(),
    }
}

pub fn credit(
    account_id: String,
    amount: Decimal,
    party_id: Option<String>,
    memo: &str,
) -> BalancedLine {
    BalancedLine {
        account_id,
        debit: Decimal::ZERO,
        credit: amount,
        party_id,
        memo: memo.to_string(),
    }
}

pub fn merge_balanced_lines(lines: Vec<BalancedLine>) -> Result<Vec<BalancedLine>, AppError> {
    let mut merged: Vec<BalancedLine> = Vec::new();
    for line in lines {
        if line.debit == Decimal::ZERO && line.credit == Decimal::ZERO {
            continue;
        }
        if let Some(existing) = merged.iter_mut().find(|row| {
            row.account_id == line.account_id
                && row.party_id == line.party_id
                && row.memo == line.memo
        }) {
            existing.debit += line.debit;
            existing.credit += line.credit;
        } else {
            merged.push(line);
        }
    }
    let mut out = Vec::new();
    for mut line in merged {
        if line.debit == line.credit {
            continue;
        }
        if line.debit > line.credit {
            line.debit -= line.credit;
            line.credit = Decimal::ZERO;
        } else {
            line.credit -= line.debit;
            line.debit = Decimal::ZERO;
        }
        out.push(line);
    }
    if out.len() < 2 {
        return Err(AppError::validation(
            "A journal entry needs at least two lines.",
        ));
    }
    let debit_total: Decimal = out.iter().map(|line| line.debit).sum();
    let credit_total: Decimal = out.iter().map(|line| line.credit).sum();
    if debit_total != credit_total {
        return Err(AppError::unbalanced_journal());
    }
    Ok(out)
}

pub async fn post_ledger(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    post: LedgerPost,
) -> Result<PostedLedger, AppError> {
    post_ledger_with_issue_identity(tx, actor_id, post, None).await
}

pub async fn post_ledger_with_issue_identity(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    post: LedgerPost,
    identity: Option<&document_snapshot::IssueIdentityOverride>,
) -> Result<PostedLedger, AppError> {
    super::transaction_date::require(tx).await?;
    check_stored_memo(&post.memo)?;
    lock_open_period(tx, &post.period_id).await?;
    let lines = merge_balanced_lines(post.lines)?;
    let posted_at = Utc::now();
    let journal_id = new_id();
    let doc_number =
        document_snapshot::allocate_document_number(tx, post.doc_type, post.number_prefix).await?;

    sqlx::query(
        "INSERT INTO documents (
            id, doc_type, status, doc_number, period_id, party_id,
            originating_document_id, linked_document_id, memo, offset_amount,
            posted_at, posted_by_user_id, created_by_user_id
         ) VALUES ($1,$2,'posted',$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)",
    )
    .bind(&post.document_id)
    .bind(post.doc_type)
    .bind(&doc_number)
    .bind(&post.period_id)
    .bind(&post.party_id)
    .bind(&post.originating_document_id)
    .bind(&post.linked_document_id)
    .bind(&post.memo)
    .bind(post.offset_amount)
    .bind(posted_at)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;

    document_snapshot::capture_issue_identity_with_override(tx, &post.document_id, identity)
        .await?;

    sqlx::query(
        "INSERT INTO journals (
            id, document_id, period_id, source, memo, reversal_of_journal_id,
            posted_at, posted_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(&journal_id)
    .bind(&post.document_id)
    .bind(&post.period_id)
    .bind(post.source)
    .bind(&post.memo)
    .bind(&post.reversal_of_journal_id)
    .bind(posted_at)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;

    for (index, line) in lines.iter().enumerate() {
        sqlx::query(
            "INSERT INTO journal_lines (
                id, journal_id, line_no, account_id, party_id, debit_amount, credit_amount, memo
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        )
        .bind(new_id())
        .bind(&journal_id)
        .bind((index + 1) as i32)
        .bind(&line.account_id)
        .bind(&line.party_id)
        .bind(line.debit)
        .bind(line.credit)
        .bind(&line.memo)
        .execute(&mut **tx)
        .await?;
    }

    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'document',$4,jsonb_build_object('journal_id',$5,'doc_type',$6))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(format!("{}.post", post.doc_type))
    .bind(&post.document_id)
    .bind(&journal_id)
    .bind(post.doc_type)
    .execute(&mut **tx)
    .await?;

    Ok(PostedLedger {
        document_id: post.document_id,
        journal_id,
        posted_at,
    })
}

/// Sales-work may post an exact zero-cent partial entitlement. It retains an
/// immutable document, journal shell, period check, and audit trail, but emits
/// no financial journal lines. Ordinary `post_ledger` remains strict.
pub async fn post_zero_effect_ledger(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    post: LedgerPost,
) -> Result<PostedLedger, AppError> {
    super::transaction_date::require(tx).await?;
    post_zero_effect_ledger_with_issue_identity(tx, actor_id, post, None).await
}

pub async fn post_zero_effect_ledger_with_issue_identity(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    post: LedgerPost,
    identity: Option<&document_snapshot::IssueIdentityOverride>,
) -> Result<PostedLedger, AppError> {
    super::transaction_date::require(tx).await?;
    check_stored_memo(&post.memo)?;
    lock_open_period(tx, &post.period_id).await?;
    let posted_at = Utc::now();
    let journal_id = new_id();
    let doc_number =
        document_snapshot::allocate_document_number(tx, post.doc_type, post.number_prefix).await?;
    sqlx::query(
        "INSERT INTO documents (id,doc_type,status,doc_number,period_id,party_id,originating_document_id,linked_document_id,memo,offset_amount,posted_at,posted_by_user_id,created_by_user_id)
         VALUES ($1,$2,'posted',$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)",
    )
    .bind(&post.document_id).bind(post.doc_type).bind(&doc_number).bind(&post.period_id)
    .bind(&post.party_id).bind(&post.originating_document_id).bind(&post.linked_document_id)
    .bind(&post.memo).bind(post.offset_amount).bind(posted_at).bind(actor_id)
    .execute(&mut **tx).await?;
    document_snapshot::capture_issue_identity_with_override(tx, &post.document_id, identity)
        .await?;

    sqlx::query(
        "INSERT INTO journals (id,document_id,period_id,source,memo,reversal_of_journal_id,posted_at,posted_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(&journal_id).bind(&post.document_id).bind(&post.period_id).bind(post.source)
    .bind(&post.memo).bind(&post.reversal_of_journal_id).bind(posted_at).bind(actor_id)
    .execute(&mut **tx).await?;
    sqlx::query(
        "INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES ($1,$2,$3,'document',$4,jsonb_build_object('journal_id',$5,'doc_type',$6,'zero_financial_effect',true))",
    )
    .bind(new_id()).bind(actor_id).bind(format!("{}.post", post.doc_type))
    .bind(&post.document_id).bind(&journal_id).bind(post.doc_type)
    .execute(&mut **tx).await?;
    Ok(PostedLedger {
        document_id: post.document_id,
        journal_id,
        posted_at,
    })
}

pub async fn insert_document_line(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    line_no: i32,
    line_kind: &str,
    variant_id: Option<&str>,
    device_id: Option<&str>,
    service_id: Option<&str>,
    quantity: Decimal,
    unit_price: Decimal,
    unit_cost: Option<Decimal>,
    line_amount: Decimal,
    memo: &str,
) -> Result<(), AppError> {
    let identity_snapshot = capture_line_identity(tx, variant_id, device_id, service_id).await?;
    insert_document_line_full(
        tx,
        document_id,
        line_no,
        line_kind,
        variant_id,
        device_id,
        service_id,
        quantity,
        unit_price,
        unit_cost,
        line_amount,
        memo,
        Some(identity_snapshot),
        None,
    )
    .await
}

pub async fn insert_document_line_with_pricing(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    line_no: i32,
    line_kind: &str,
    variant_id: Option<&str>,
    device_id: Option<&str>,
    service_id: Option<&str>,
    quantity: Decimal,
    unit_price: Decimal,
    unit_cost: Option<Decimal>,
    line_amount: Decimal,
    memo: &str,
    pricing_snapshot: PricingSnapshot,
) -> Result<(), AppError> {
    let identity_snapshot = capture_line_identity(tx, variant_id, device_id, service_id).await?;
    insert_document_line_full(
        tx,
        document_id,
        line_no,
        line_kind,
        variant_id,
        device_id,
        service_id,
        quantity,
        unit_price,
        unit_cost,
        line_amount,
        memo,
        Some(identity_snapshot),
        Some(pricing_snapshot),
    )
    .await
}

/// Insert a document line using a copied `identity_snapshot`, including SQL NULL.
pub async fn insert_document_line_snapshot(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    line_no: i32,
    line_kind: &str,
    variant_id: Option<&str>,
    device_id: Option<&str>,
    service_id: Option<&str>,
    quantity: Decimal,
    unit_price: Decimal,
    unit_cost: Option<Decimal>,
    line_amount: Decimal,
    memo: &str,
    identity_snapshot: Option<serde_json::Value>,
) -> Result<(), AppError> {
    insert_document_line_full(
        tx,
        document_id,
        line_no,
        line_kind,
        variant_id,
        device_id,
        service_id,
        quantity,
        unit_price,
        unit_cost,
        line_amount,
        memo,
        identity_snapshot,
        None,
    )
    .await
}

async fn insert_document_line_full(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    line_no: i32,
    line_kind: &str,
    variant_id: Option<&str>,
    device_id: Option<&str>,
    service_id: Option<&str>,
    quantity: Decimal,
    unit_price: Decimal,
    unit_cost: Option<Decimal>,
    line_amount: Decimal,
    memo: &str,
    identity_snapshot: Option<serde_json::Value>,
    pricing_snapshot: Option<PricingSnapshot>,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO document_lines (
            id, document_id, line_no, line_kind, variant_id, device_id, service_id,
            quantity, unit_price, unit_cost, line_amount, memo, identity_snapshot, pricing_snapshot
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
    )
    .bind(new_id())
    .bind(document_id)
    .bind(line_no)
    .bind(line_kind)
    .bind(variant_id)
    .bind(device_id)
    .bind(service_id)
    .bind(quantity)
    .bind(unit_price)
    .bind(unit_cost)
    .bind(line_amount)
    .bind(memo)
    .bind(identity_snapshot)
    .bind(pricing_snapshot.map(|snapshot| serde_json::json!(snapshot)))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn load_document(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<DocumentView, AppError> {
    let header = sqlx::query(
        "SELECT d.id, d.doc_type, d.status, d.doc_number, d.period_id, d.party_id,
                d.originating_document_id, d.linked_document_id, d.currency, d.memo,
                d.offset_amount, d.posted_at, j.id AS journal_id, j.source AS journal_source,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source WHEN d.posted_at IS NOT NULL THEN 'legacy_recorded' END AS transaction_date_source,d.transaction_sequence,
                (SELECT swf.work_item_id FROM sales_work_fulfillments swf
                 WHERE swf.sale_document_id = d.id LIMIT 1) AS sales_work_item_id,
                (d.status = 'reversed' OR EXISTS (
                    SELECT 1 FROM documents rev
                    WHERE rev.originating_document_id = d.id
                      AND rev.doc_type = 'reversal' AND rev.status = 'posted'
                )) AS reversed,
                d.created_at
         FROM documents d
         LEFT JOIN journals j ON j.document_id = d.id
         WHERE d.id = $1",
    )
    .bind(document_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Document not found."))?;

    let lines = sqlx::query(
        "SELECT line_no, line_kind, variant_id, device_id, service_id, quantity,
                unit_price, unit_cost, line_amount, memo, identity_snapshot, pricing_snapshot
         FROM document_lines WHERE document_id = $1 ORDER BY line_no",
    )
    .bind(document_id)
    .fetch_all(&mut **tx)
    .await?;

    let journal_id: Option<String> = header.try_get("journal_id")?;
    let doc_type: String = header.try_get("doc_type")?;
    let originating_document_id: Option<String> = header.try_get("originating_document_id")?;
    let journal_lines = if let Some(journal_id) = journal_id.as_ref() {
        load_journal_lines(tx, journal_id).await?
    } else {
        Vec::new()
    };

    let settlements = sqlx::query(
        "SELECT id, method, amount, terminal_reference, cash_session_id
         FROM recorded_settlements WHERE document_id = $1 ORDER BY created_at",
    )
    .bind(document_id)
    .fetch_all(&mut **tx)
    .await?;

    let original_on_account = match journal_id.as_deref() {
        Some(journal_id) => {
            load_original_on_account(
                tx,
                document_id,
                journal_id,
                &doc_type,
                originating_document_id.as_deref(),
            )
            .await?
        }
        None => Decimal::ZERO,
    };

    let render_document = document_snapshot::load_render_document(tx, document_id).await?;
    let render_document_sha256 = document_snapshot::render_document_sha256(&render_document)?;

    Ok(DocumentView {
        id: header.try_get("id")?,
        doc_type,
        status: header.try_get("status")?,
        doc_number: header.try_get("doc_number")?,
        period_id: header.try_get("period_id")?,
        party_id: header.try_get("party_id")?,
        originating_document_id,
        linked_document_id: header.try_get("linked_document_id")?,
        sales_work_item_id: header.try_get("sales_work_item_id")?,
        currency: header.try_get("currency")?,
        memo: header.try_get("memo")?,
        offset_amount: header
            .try_get::<Option<Decimal>, _>("offset_amount")?
            .map(money_string),
        transaction_date: header.try_get("transaction_date")?,
        transaction_date_source: header.try_get("transaction_date_source")?,
        transaction_sequence: header.try_get("transaction_sequence")?,
        reversed: header.try_get("reversed")?,
        posted_at: header
            .try_get::<Option<DateTime<Utc>>, _>("posted_at")?
            .map(|value| value.to_rfc3339()),
        journal_id,
        source: header.try_get("journal_source")?,
        tax_status: render_document.tax_status.clone(),
        tax_applied: render_document.tax_applied,
        lines: lines
            .into_iter()
            .map(|row| {
                Ok(DocumentLineView {
                    line_no: row.try_get("line_no")?,
                    line_kind: row.try_get("line_kind")?,
                    variant_id: row.try_get("variant_id")?,
                    device_id: row.try_get("device_id")?,
                    service_id: row.try_get("service_id")?,
                    quantity: crate::money::quantity_string(row.try_get("quantity")?),
                    unit_price: money_string(row.try_get("unit_price")?),
                    unit_cost: row
                        .try_get::<Option<Decimal>, _>("unit_cost")?
                        .map(money_string),
                    line_amount: money_string(row.try_get("line_amount")?),
                    memo: row.try_get("memo")?,
                    identity: line_identity_from_snapshot(
                        row.try_get::<Option<serde_json::Value>, _>("identity_snapshot")?,
                    ),
                    pricing: row
                        .try_get::<Option<serde_json::Value>, _>("pricing_snapshot")?
                        .map(serde_json::from_value)
                        .transpose()
                        .map_err(|_| {
                            AppError::validation(
                                "The saved prices on this sale cannot be read. Contact support.",
                            )
                        })?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
        journal_lines,
        settlements: settlements
            .into_iter()
            .map(|row| {
                Ok(SettlementView {
                    id: row.try_get("id")?,
                    method: row.try_get("method")?,
                    amount: money_string(row.try_get("amount")?),
                    terminal_reference: row.try_get("terminal_reference")?,
                    cash_session_id: row.try_get("cash_session_id")?,
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
        original_on_account: money_string(original_on_account),
        render_document,
        render_document_sha256,
    })
}

/// Stored sale/purchase/return types that may carry original on-account credit.
/// Individual buy-ins persist as `customer_purchase`, not `individual_purchase`.
/// `trade_in_offset` is a link document; credit lives on linked sale/purchase.
pub fn original_on_account_source_eligible(doc_type: &str) -> bool {
    matches!(
        doc_type,
        "sale"
            | "supplier_purchase"
            | "customer_purchase"
            | "sale_return"
            | "purchase_return"
            | "sale_credit_note"
    )
}

/// Reversal is eligible only when originating document is sale/purchase/return.
/// Memo `on_account` alone never qualifies opening, receipts, or other types.
pub fn original_on_account_doc_eligible(
    doc_type: &str,
    originating_doc_type: Option<&str>,
) -> bool {
    if doc_type == "reversal" {
        originating_doc_type.is_some_and(original_on_account_source_eligible)
    } else {
        original_on_account_source_eligible(doc_type)
    }
}

/// Original on-account credit from eligible doc type plus journal memo plus immutable subledger `amount`.
/// Sign follows posted `amount`. Receipts, openings, and ineligible reversals → zero.
pub fn original_on_account_from_evidence(
    doc_eligible: bool,
    has_on_account_journal: bool,
    ar_ap_subledger_amount: Decimal,
) -> Decimal {
    if doc_eligible && has_on_account_journal {
        ar_ap_subledger_amount
    } else {
        Decimal::ZERO
    }
}

async fn load_original_on_account(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    journal_id: &str,
    doc_type: &str,
    originating_document_id: Option<&str>,
) -> Result<Decimal, AppError> {
    let originating_doc_type: Option<String> = if doc_type == "reversal" {
        match originating_document_id {
            Some(origin_id) => {
                sqlx::query_scalar("SELECT doc_type FROM documents WHERE id = $1")
                    .bind(origin_id)
                    .fetch_optional(&mut **tx)
                    .await?
            }
            None => None,
        }
    } else {
        None
    };
    let doc_eligible = original_on_account_doc_eligible(doc_type, originating_doc_type.as_deref());
    if !doc_eligible {
        return Ok(Decimal::ZERO);
    }
    let has_on_account: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM journal_lines WHERE journal_id = $1 AND memo = 'on_account'
         )",
    )
    .bind(journal_id)
    .fetch_one(&mut **tx)
    .await?;
    if !has_on_account {
        return Ok(Decimal::ZERO);
    }
    let amount: Option<Decimal> = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount), 0) FROM subledger_entries
         WHERE document_id = $1 AND entry_kind IN ('receivable', 'payable')",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(original_on_account_from_evidence(
        true,
        true,
        amount.unwrap_or(Decimal::ZERO),
    ))
}

pub async fn load_document_pool(
    pool: &sqlx::PgPool,
    document_id: &str,
) -> Result<DocumentView, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION READ ONLY")
        .execute(&mut *tx)
        .await?;
    let view = load_document(&mut tx, document_id).await?;
    tx.commit().await?;
    Ok(view)
}

pub async fn list_origin_returns(
    pool: &sqlx::PgPool,
    origin_id: &str,
) -> Result<Vec<DocumentView>, AppError> {
    let origin = load_document_pool(pool, origin_id).await?;
    let return_type = match origin.doc_type.as_str() {
        "sale" => "sale_return",
        "supplier_purchase" | "customer_purchase" => "purchase_return",
        _ => {
            return Err(AppError::validation(
                "A return cannot be made against this document.",
            ));
        }
    };
    let return_ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM documents
         WHERE originating_document_id = $1 AND doc_type = $2 AND status = 'posted'
         ORDER BY COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) DESC, transaction_sequence DESC NULLS LAST, posted_at DESC, created_at DESC, id DESC",
    )
    .bind(origin_id)
    .bind(return_type)
    .fetch_all(pool)
    .await?;
    let mut returns = Vec::with_capacity(return_ids.len());
    for return_id in return_ids {
        returns.push(load_document_pool(pool, &return_id).await?);
    }
    Ok(returns)
}

pub async fn list_documents(
    pool: &sqlx::PgPool,
    doc_type: Option<&str>,
) -> Result<Vec<DocumentSummary>, AppError> {
    Ok(list_documents_page(
        pool,
        doc_type,
        None,
        false,
        200,
        0,
        None,
        None,
        None,
        false,
        &[],
        None,
        &CustomRecordQuery::default(),
    )
    .await?
    .0)
}

#[cfg(test)]
pub async fn list_document_register_page(
    pool: &sqlx::PgPool,
    scope: &str,
    cashier_only: bool,
    search: Option<&str>,
    date_from: Option<chrono::NaiveDate>,
    date_to: Option<chrono::NaiveDate>,
    oldest_first: bool,
    offset: i64,
    limit: i64,
) -> Result<DocumentPage, AppError> {
    list_document_register_page_filtered(
        pool,
        &RegisterPageFilter {
            scope,
            cashier_only,
            search,
            date_from,
            date_to,
            oldest_first,
            offset,
            limit,
            payment_states: &[],
            sort: None,
            custom: &CustomRecordQuery::default(),
        },
    )
    .await
}

/// Register summary-card bucket. `Open` is unpaid or partially paid and not
/// yet overdue; `Overdue` and `Paid` follow [`derive_payment_state`].
/// `DueSoon` is the part of `Open` due within seven shop days.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RegisterPaymentFilter {
    Open,
    Overdue,
    Paid,
    DueSoon,
}

impl RegisterPaymentFilter {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "open" => Ok(Self::Open),
            "overdue" => Ok(Self::Overdue),
            "paid" => Ok(Self::Paid),
            "due_soon" => Ok(Self::DueSoon),
            _ => Err(AppError::validation(
                "Choose open, overdue, paid or due soon.",
            )),
        }
    }
    /// Parses a comma-separated list (`open,overdue`), dropping repeats.
    pub fn parse_list(value: &str) -> Result<Vec<Self>, AppError> {
        let mut states = Vec::new();
        for part in value
            .split(',')
            .map(str::trim)
            .filter(|part| !part.is_empty())
        {
            let state = Self::parse(part)?;
            if !states.contains(&state) {
                states.push(state);
            }
        }
        Ok(states)
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Overdue => "overdue",
            Self::Paid => "paid",
            Self::DueSoon => "due_soon",
        }
    }
    /// Summary bucket of a register row `payment_state`. `None` (reversed,
    /// zero-total and non-sale rows) is excluded from cards and filters.
    #[cfg(test)]
    pub fn bucket(payment_state: &str) -> Option<Self> {
        match payment_state {
            "unpaid" | "partially_paid" => Some(Self::Open),
            "overdue" => Some(Self::Overdue),
            "paid" => Some(Self::Paid),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct RegisterPageFilter<'a> {
    pub scope: &'a str,
    pub cashier_only: bool,
    pub search: Option<&'a str>,
    pub date_from: Option<chrono::NaiveDate>,
    pub date_to: Option<chrono::NaiveDate>,
    pub oldest_first: bool,
    pub offset: i64,
    pub limit: i64,
    /// Applied in SQL before OFFSET/LIMIT, so every page is a true slice of
    /// the filtered register. Empty matches every row; a row matches when its
    /// bucket is any listed state. Only valid for the `sale` scope.
    pub payment_states: &'a [RegisterPaymentFilter],
    /// Register order; `None` is the business date (`oldest_first` picks the
    /// direction). Every other order breaks ties newest first.
    pub sort: Option<RegisterSort>,
    /// The shop's own sale or purchase properties: filters narrow the page
    /// and a sort property orders it before `sort`.
    pub custom: &'a CustomRecordQuery,
}

/// Column a register page is ordered by, besides the default business date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RegisterSortKey {
    Date,
    /// Earliest receivable due date; rows without one come last. Sales only.
    Due,
    /// Net document total. Sales only.
    Total,
    /// Customer name as listed (issue snapshot, else current profile).
    Customer,
    Number,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RegisterSort {
    pub key: RegisterSortKey,
    pub ascending: bool,
}

impl RegisterSort {
    /// Parses `<key>_<asc|desc>`, for example `due_asc` or `total_desc`.
    pub fn parse(value: &str) -> Result<Self, AppError> {
        let invalid = || AppError::validation("Choose a valid sort order.");
        let (key, direction) = value.rsplit_once('_').ok_or_else(invalid)?;
        let key = match key {
            "date" => RegisterSortKey::Date,
            "due" => RegisterSortKey::Due,
            "total" => RegisterSortKey::Total,
            "customer" => RegisterSortKey::Customer,
            "number" => RegisterSortKey::Number,
            _ => return Err(invalid()),
        };
        let ascending = match direction {
            "asc" => true,
            "desc" => false,
            _ => return Err(invalid()),
        };
        Ok(Self { key, ascending })
    }
    fn sql_key(self) -> Option<&'static str> {
        match self.key {
            RegisterSortKey::Date => None,
            RegisterSortKey::Due => Some("due"),
            RegisterSortKey::Total => Some("total"),
            RegisterSortKey::Customer => Some("customer"),
            RegisterSortKey::Number => Some("number"),
        }
    }
}

/// Checks a register filter; returns the trimmed search. Paging limits are
/// checked by the page only.
fn checked_register_filter<'a>(
    filter: &RegisterPageFilter<'a>,
) -> Result<Option<&'a str>, AppError> {
    let RegisterPageFilter {
        scope,
        cashier_only,
        search,
        date_from,
        date_to,
        payment_states,
        sort,
        ..
    } = *filter;
    if !payment_states.is_empty() && scope != "sale" {
        return Err(AppError::validation(
            "Payment status can only be used for sales.",
        ));
    }
    if sort.is_some_and(|sort| matches!(sort.key, RegisterSortKey::Due | RegisterSortKey::Total))
        && scope != "sale"
    {
        return Err(AppError::validation(
            "Due date and amount order can only be used for sales.",
        ));
    }
    if !matches!(
        scope,
        "sale"
            | "sale_return"
            | "purchases"
            | "supplier_purchase"
            | "customer_purchase"
            | "purchase_return"
    ) {
        return Err(AppError::validation("Choose a valid kind of document."));
    }
    if cashier_only
        && matches!(
            scope,
            "purchases" | "supplier_purchase" | "customer_purchase" | "purchase_return"
        )
    {
        return Err(AppError::forbidden());
    }
    let search = search.map(str::trim).filter(|value| !value.is_empty());
    if search.is_some_and(|value| value.chars().count() > 120) {
        return Err(AppError::validation("Search is too long."));
    }
    if date_from.zip(date_to).is_some_and(|(from, to)| from > to) {
        return Err(AppError::validation(
            "The start date must be on or before the end date.",
        ));
    }
    Ok(search)
}

pub async fn list_document_register_page_filtered(
    pool: &sqlx::PgPool,
    filter: &RegisterPageFilter<'_>,
) -> Result<DocumentPage, AppError> {
    let search = checked_register_filter(filter)?;
    let RegisterPageFilter {
        scope,
        cashier_only,
        date_from,
        date_to,
        oldest_first,
        offset,
        limit,
        payment_states,
        sort,
        custom,
        ..
    } = *filter;
    // Date order keeps its own direction; other orders break ties newest first.
    let oldest_first = match sort {
        Some(RegisterSort {
            key: RegisterSortKey::Date,
            ascending,
        }) => ascending,
        Some(_) => false,
        None => oldest_first,
    };
    if !(1..=100).contains(&limit) || offset < 0 {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    let (mut rows, business_date) = list_documents_page(
        pool,
        Some(scope),
        None,
        cashier_only,
        limit + 1,
        offset,
        search,
        date_from,
        date_to,
        oldest_first,
        payment_states,
        sort,
        custom,
    )
    .await?;
    let has_more = rows.len() > limit as usize;
    rows.truncate(limit as usize);
    Ok(DocumentPage {
        rows,
        has_more,
        business_date,
    })
}

/// One summary card: invoice count and amount (outstanding for open/overdue,
/// invoice total for paid).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SalesSummaryBucket {
    pub count: i64,
    pub amount: String,
}

/// Server totals for the invoice register cards. Buckets follow
/// [`derive_payment_state`] exactly; reversed and zero-total sales are
/// excluded and `open` never includes `overdue`.
#[derive(Debug, Clone, Serialize)]
pub struct SalesSummary {
    pub business_date: chrono::NaiveDate,
    pub currency: String,
    pub date_from: Option<chrono::NaiveDate>,
    pub date_to: Option<chrono::NaiveDate>,
    pub open: SalesSummaryBucket,
    pub overdue: SalesSummaryBucket,
    pub paid: SalesSummaryBucket,
}

pub async fn sales_summary(
    pool: &sqlx::PgPool,
    date_from: Option<chrono::NaiveDate>,
    date_to: Option<chrono::NaiveDate>,
) -> Result<SalesSummary, AppError> {
    if date_from.zip(date_to).is_some_and(|(from, to)| from > to) {
        return Err(AppError::validation(
            "The start date must be on or before the end date.",
        ));
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let business_date: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut *tx)
            .await?;
    // Same date predicate as the register; the CASE mirrors
    // derive_payment_state (reversal before paid, MIN(due_on) for overdue).
    // Lines, receivables and reversals are each grouped once for the whole
    // range rather than looked up per sale: on 50,000 sales that is about
    // 0.2 s instead of 0.7 s.
    let rows = sqlx::query(
        "WITH sales AS (
            SELECT d.id, d.status FROM documents d
            WHERE d.doc_type = 'sale'
              AND ($1::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) >= $1)
              AND ($2::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) <= $2)
         ), line_totals AS (
            SELECT dl.document_id,
                   SUM(CASE WHEN dl.line_kind = 'account'
                            THEN -dl.line_amount ELSE dl.line_amount END) AS total
            FROM document_lines dl JOIN sales s ON s.id = dl.document_id
            GROUP BY dl.document_id
         ), receivables AS (
            SELECT se.document_id, SUM(se.open_amount) AS ar_open,
                   MIN(se.due_on) AS ar_due_on, COUNT(*) AS ar_entries
            FROM subledger_entries se JOIN sales s ON s.id = se.document_id
            WHERE se.entry_kind = 'receivable'
            GROUP BY se.document_id
         ), reversed_sales AS (
            SELECT DISTINCT rev.originating_document_id AS id FROM documents rev
            WHERE rev.doc_type = 'reversal' AND rev.status = 'posted'
         ), facts AS (
            SELECT (s.status = 'reversed' OR r.id IS NOT NULL) AS reversed,
                   COALESCE(l.total, 0) AS total,
                   ar.ar_open, ar.ar_due_on, COALESCE(ar.ar_entries, 0) AS ar_entries
            FROM sales s
            LEFT JOIN line_totals l ON l.document_id = s.id
            LEFT JOIN receivables ar ON ar.document_id = s.id
            LEFT JOIN reversed_sales r ON r.id = s.id
         ), classified AS (
            SELECT CASE
                     WHEN reversed OR total = 0 THEN 'not_applicable'
                     WHEN ar_entries = 0 OR COALESCE(ar_open, 0) <= 0 THEN 'paid'
                     WHEN COALESCE(ar_due_on < $3, FALSE) THEN 'overdue'
                     ELSE 'open'
                   END AS bucket,
                   total, COALESCE(ar_open, 0) AS outstanding
            FROM facts
         )
         SELECT bucket, COUNT(*) AS invoices,
                COALESCE(SUM(CASE WHEN bucket = 'paid' THEN total ELSE outstanding END), 0) AS amount
         FROM classified WHERE bucket <> 'not_applicable' GROUP BY bucket",
    )
    .bind(date_from)
    .bind(date_to)
    .bind(business_date)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let empty = || SalesSummaryBucket {
        count: 0,
        amount: money_string(Decimal::ZERO),
    };
    let mut summary = SalesSummary {
        business_date,
        currency: crate::money::book_currency(),
        date_from,
        date_to,
        open: empty(),
        overdue: empty(),
        paid: empty(),
    };
    for row in rows {
        let bucket = SalesSummaryBucket {
            count: row.try_get("invoices")?,
            amount: money_string(row.try_get::<Decimal, _>("amount")?),
        };
        match row.try_get::<String, _>("bucket")?.as_str() {
            "open" => summary.open = bucket,
            "overdue" => summary.overdue = bucket,
            "paid" => summary.paid = bucket,
            _ => return Err(AppError::internal()),
        }
    }
    Ok(summary)
}

pub async fn list_party_documents(
    pool: &sqlx::PgPool,
    party_id: &str,
    cashier_only: bool,
    limit: i64,
    offset: i64,
) -> Result<Vec<DocumentSummary>, AppError> {
    Ok(list_documents_page(
        pool,
        None,
        Some(party_id),
        cashier_only,
        limit,
        offset,
        None,
        None,
        None,
        false,
        &[],
        None,
        &CustomRecordQuery::default(),
    )
    .await?
    .0)
}

/// The register's row predicate as a SQL literal for `concat!`, shared by
/// the page, its totals and its tab counts so they always agree. The table is
/// `documents` without an alias; binds `$1` scope, `$2` party, `$3` cashier
/// only, `$6` search, `$7`/`$8` dates, `$10` business date, `$11` payment
/// states and `$14`–`$16` the shop property filters.
macro_rules! document_register_where_sql {
    () => {
        concat!(
            "
            WHERE ($1::text IS NULL OR doc_type = $1 OR
                   ($1 = 'purchases' AND doc_type IN ('supplier_purchase', 'customer_purchase')))
              AND ($2::text IS NULL OR (party_id = $2 AND status IN ('posted', 'reversed')))
              AND (NOT $3::boolean OR doc_type IN (
                  'sale', 'sale_return', 'customer_receipt', 'customer_deposit',
                  'customer_deposit_refund', 'cash_movement', 'warranty_claim'
              ))
              AND ($6::text IS NULL OR strpos(lower(doc_number), lower($6)) > 0
                   OR (party_id IS NULL AND strpos('walk-in customer', lower($6)) > 0)
                   -- Each list is read once, not once per document. The
                   -- names agree with document_recorded_customer_name.
                   OR documents.id IN (
                       SELECT known.document_id FROM document_issue_snapshots known
                       WHERE strpos(lower(known.customer->>'name'), lower($6)) > 0
                         AND NOT EXISTS (SELECT 1 FROM document_render_revisions corrected
                                         WHERE corrected.document_id = known.document_id))
                   OR documents.id IN (
                       SELECT corrected.document_id FROM document_render_revisions corrected
                       WHERE strpos(lower(corrected.render_document->'customer'->>'name'), lower($6)) > 0
                         AND NOT EXISTS (SELECT 1 FROM document_render_revisions later
                                         WHERE later.document_id = corrected.document_id
                                           AND later.revision > corrected.revision))
                   OR (documents.party_id IN (
                           SELECT search_party.id FROM parties search_party
                           WHERE strpos(lower(search_party.display_name), lower($6)) > 0)
                       AND NOT EXISTS (SELECT 1 FROM document_issue_snapshots known
                                       WHERE known.document_id = documents.id))
                   OR documents.id IN (
                       SELECT search_line.document_id FROM document_lines search_line
                       WHERE strpos(lower(search_line.identity_snapshot::text), lower($6)) > 0))
              AND ($7::date IS NULL OR COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) >= $7)
              AND ($8::date IS NULL OR COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) <= $8)
              AND (cardinality($11::text[]) = 0 OR (
                  doc_type = 'sale' AND status <> 'reversed'
                  AND NOT EXISTS (SELECT 1 FROM documents filter_rev
                                  WHERE filter_rev.originating_document_id = documents.id
                                    AND filter_rev.doc_type = 'reversal' AND filter_rev.status = 'posted')
                  AND (SELECT COALESCE(SUM(CASE WHEN filter_line.line_kind = 'account'
                                               THEN -filter_line.line_amount ELSE filter_line.line_amount END), 0)
                       FROM document_lines filter_line WHERE filter_line.document_id = documents.id) <> 0
                  -- A row's tags are its bucket, plus `due_soon` when it is
                  -- open and due within seven shop days; it matches when any
                  -- tag is listed, so `open` keeps every open row.
                  AND (SELECT ARRAY[filter_tags.bucket,
                                    CASE WHEN filter_tags.bucket = 'open'
                                              AND filter_tags.due_on <= $10 + 7
                                         THEN 'due_soon' END]
                       FROM (SELECT CASE WHEN EXISTS (SELECT 1 FROM subledger_entries filter_open
                                         WHERE filter_open.document_id = documents.id
                                           AND filter_open.entry_kind = 'receivable'
                                           AND filter_open.open_amount > 0)
                                 AND (SELECT SUM(filter_ar.open_amount) FROM subledger_entries filter_ar
                                      WHERE filter_ar.document_id = documents.id
                                        AND filter_ar.entry_kind = 'receivable') > 0
                            THEN CASE WHEN COALESCE(filter_due.due_on < $10, FALSE)
                                      THEN 'overdue' ELSE 'open' END
                            ELSE 'paid' END AS bucket, filter_due.due_on
                             FROM (SELECT MIN(filter_min.due_on) AS due_on FROM subledger_entries filter_min
                                   WHERE filter_min.document_id = documents.id
                                     AND filter_min.entry_kind = 'receivable') filter_due) filter_tags
                      ) && $11::text[]))
              AND ",
            crate::custom_property_filter_sql!("documents.id", "$14", "$15", "$16")
        )
    };
}

async fn list_documents_page(
    pool: &sqlx::PgPool,
    doc_type: Option<&str>,
    party_id: Option<&str>,
    cashier_only: bool,
    limit: i64,
    offset: i64,
    search: Option<&str>,
    date_from: Option<chrono::NaiveDate>,
    date_to: Option<chrono::NaiveDate>,
    oldest_first: bool,
    payment_states: &[RegisterPaymentFilter],
    sort: Option<RegisterSort>,
    custom: &CustomRecordQuery,
) -> Result<(Vec<DocumentSummary>, chrono::NaiveDate), AppError> {
    // One business date per page so every row is classified consistently.
    let business_date: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(pool)
            .await?;
    let query = sqlx::query(concat!(
        "SELECT d.id, d.doc_type, d.status, d.doc_number, d.party_id,
                COALESCE(document_recorded_customer_name(d.id),p.display_name) AS party_name,
                CASE WHEN d.party_id IS NULL THEN 'not_applicable'
                     WHEN EXISTS (SELECT 1 FROM document_render_revisions rv
                                  WHERE rv.document_id = d.id) THEN 'owner_correction'
                     WHEN i.document_id IS NOT NULL THEN 'recorded_at_issue'
                     ELSE 'current_profile_fallback' END AS party_name_provenance,
                d.originating_document_id, d.posted_at,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source WHEN d.posted_at IS NOT NULL THEN 'legacy_recorded' END AS transaction_date_source,d.transaction_sequence,
                COUNT(dl.id) FILTER (WHERE dl.line_kind NOT IN ('account', 'charge')) AS item_count,
                COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind <> 'account'), 0) AS gross,
                COALESCE(SUM(dl.line_amount) FILTER (WHERE dl.line_kind = 'account'), 0) AS discount,
                COALESCE((
                    SELECT SUM(rs.amount) FROM recorded_settlements rs WHERE rs.document_id = d.id
                ), 0) AS settlement_total,
                CASE
                    WHEN d.doc_type IN (
                        'sale', 'supplier_purchase', 'customer_purchase',
                        'sale_return', 'purchase_return'
                    ) AND EXISTS (
                        SELECT 1 FROM journals j
                        JOIN journal_lines jl ON jl.journal_id = j.id AND jl.memo = 'on_account'
                        WHERE j.document_id = d.id
                    )
                    THEN COALESCE((
                        SELECT SUM(se.amount) FROM subledger_entries se
                        WHERE se.document_id = d.id
                          AND se.entry_kind IN ('receivable', 'payable')
                    ), 0)
                    ELSE 0
                END AS on_account,
                COALESCE((
                    SELECT string_agg(token, ' ' ORDER BY token)
                    FROM (
                        SELECT DISTINCT token FROM (
                            SELECT jsonb_array_elements_text(
                                COALESCE(line.identity_snapshot->'imeis', '[]'::jsonb)
                            ) AS token
                            FROM document_lines line
                            WHERE line.document_id = d.id
                            UNION ALL
                            SELECT line.identity_snapshot->>'serial'
                            FROM document_lines line
                            WHERE line.document_id = d.id
                              AND COALESCE(line.identity_snapshot->>'serial', '') <> ''
                            UNION ALL
                            SELECT line.identity_snapshot->>'sku'
                            FROM document_lines line
                            WHERE line.document_id = d.id
                              AND COALESCE(line.identity_snapshot->>'sku', '') <> ''
                            UNION ALL
                            SELECT line.identity_snapshot->>'product_name'
                            FROM document_lines line
                            WHERE line.document_id = d.id
                              AND COALESCE(line.identity_snapshot->>'product_name', '') <> ''
                            UNION ALL
                            SELECT line.identity_snapshot->>'variant_name'
                            FROM document_lines line
                            WHERE line.document_id = d.id
                              AND COALESCE(line.identity_snapshot->>'variant_name', '') <> ''
                            UNION ALL
                            SELECT line.identity_snapshot->>'service_name'
                            FROM document_lines line
                            WHERE line.document_id = d.id
                              AND COALESCE(line.identity_snapshot->>'service_name', '') <> ''
                        ) tokens
                        WHERE token IS NOT NULL AND token <> ''
                    ) deduped
                ), '') AS search_text,
                ar.ar_open, ar.ar_due_on, ar.ar_entries,
                (d.status = 'reversed' OR EXISTS (
                    SELECT 1 FROM documents rev
                    WHERE rev.originating_document_id = d.id
                      AND rev.doc_type = 'reversal' AND rev.status = 'posted'
                )) AS reversed,
                EXISTS (
                    SELECT 1 FROM documents ret
                    WHERE ret.originating_document_id = d.id
                      AND ret.doc_type = 'sale_return' AND ret.status = 'posted'
                ) AS has_returns,
                -- First time the invoice left the shop: emailed or shared.
                (SELECT MIN(sent.at) FROM (
                    SELECT sent_mail.created_at AS at FROM document_deliveries sent_mail
                    WHERE sent_mail.document_id = d.id AND sent_mail.purpose = 'document'
                    UNION ALL
                    SELECT sent_link.created_at FROM invoice_share_links sent_link
                    WHERE sent_link.document_id = d.id
                 ) sent WHERE d.doc_type = 'sale') AS sent_at,
                (SELECT SUM(seen.view_count) FROM invoice_share_links seen
                 WHERE seen.document_id = d.id AND d.doc_type = 'sale') AS view_count,
                (SELECT ",
        crate::staff_name_sql!("maker."),
        " FROM users maker WHERE maker.id = d.posted_by_user_id) AS made_by_name
         FROM (
            SELECT id, ROW_NUMBER() OVER (ORDER BY
                     -- A shop property, then a chosen column; the business
                     -- date breaks ties.
                     ",
        crate::custom_property_sort_sql!("$18", "$19", "$20"),
        "
                     CASE WHEN $12::text = 'due' AND $13::boolean THEN (
                         SELECT MIN(sort_due.due_on) FROM subledger_entries sort_due
                         WHERE sort_due.document_id = documents.id AND sort_due.entry_kind = 'receivable'
                     ) END ASC NULLS LAST,
                     CASE WHEN $12 = 'due' AND NOT $13 THEN (
                         SELECT MIN(sort_due.due_on) FROM subledger_entries sort_due
                         WHERE sort_due.document_id = documents.id AND sort_due.entry_kind = 'receivable'
                     ) END DESC NULLS LAST,
                     CASE WHEN $12 = 'total' AND $13 THEN (
                         SELECT COALESCE(SUM(CASE WHEN sort_line.line_kind = 'account'
                                                  THEN -sort_line.line_amount ELSE sort_line.line_amount END), 0)
                         FROM document_lines sort_line WHERE sort_line.document_id = documents.id
                     ) END ASC,
                     CASE WHEN $12 = 'total' AND NOT $13 THEN (
                         SELECT COALESCE(SUM(CASE WHEN sort_line.line_kind = 'account'
                                                  THEN -sort_line.line_amount ELSE sort_line.line_amount END), 0)
                         FROM document_lines sort_line WHERE sort_line.document_id = documents.id
                     ) END DESC,
                     CASE WHEN $12 = 'customer' AND $13 THEN lower(COALESCE(
                         document_recorded_customer_name(documents.id),
                         (SELECT sort_party.display_name FROM parties sort_party WHERE sort_party.id = documents.party_id),
                         CASE WHEN documents.party_id IS NULL THEN 'walk-in customer' END,
                         ''
                     )) END ASC,
                     CASE WHEN $12 = 'customer' AND NOT $13 THEN lower(COALESCE(
                         document_recorded_customer_name(documents.id),
                         (SELECT sort_party.display_name FROM parties sort_party WHERE sort_party.id = documents.party_id),
                         CASE WHEN documents.party_id IS NULL THEN 'walk-in customer' END,
                         ''
                     )) END DESC,
                     -- Length first so SI-9 sorts before SI-10.
                     CASE WHEN $12 = 'number' AND $13 THEN length(doc_number) END ASC,
                     CASE WHEN $12 = 'number' AND $13 THEN doc_number END ASC,
                     CASE WHEN $12 = 'number' AND NOT $13 THEN length(doc_number) END DESC,
                     CASE WHEN $12 = 'number' AND NOT $13 THEN doc_number END DESC,
                     CASE WHEN $9::boolean THEN COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) END ASC NULLS LAST,
                     CASE WHEN NOT $9 THEN COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date) END DESC NULLS LAST,
                     CASE WHEN $9 THEN transaction_sequence END ASC NULLS FIRST,
                     CASE WHEN NOT $9 THEN transaction_sequence END DESC NULLS LAST,
                     CASE WHEN $9 THEN posted_at END ASC NULLS LAST,
                     CASE WHEN NOT $9 THEN posted_at END DESC NULLS LAST,
                     CASE WHEN $9 THEN created_at END ASC,
                     CASE WHEN NOT $9 THEN created_at END DESC,
                     CASE WHEN $9 THEN id END ASC,
                     CASE WHEN NOT $9 THEN id END DESC
                   ) AS page_rank
            FROM documents",
        crate::custom_property_sort_join_sql!("documents.id", "$17"),
        document_register_where_sql!(),
        "
            ORDER BY page_rank
            LIMIT $4 OFFSET $5
         ) page
         JOIN documents d ON d.id = page.id
         LEFT JOIN parties p ON p.id = d.party_id
         LEFT JOIN document_issue_snapshots i ON i.document_id = d.id
         LEFT JOIN document_lines dl ON dl.document_id = d.id
         LEFT JOIN LATERAL (
            SELECT SUM(se.open_amount) AS ar_open, MIN(se.due_on) AS ar_due_on,
                   COUNT(*) AS ar_entries
            FROM subledger_entries se
            WHERE se.document_id = d.id AND se.entry_kind = 'receivable'
              AND d.doc_type = 'sale'
         ) ar ON TRUE
         GROUP BY d.id, page.page_rank, p.display_name, i.document_id, ar.ar_open, ar.ar_due_on, ar.ar_entries
         ORDER BY page.page_rank"
    ))
    .bind(doc_type)
    .bind(party_id)
    .bind(cashier_only)
    .bind(limit)
    .bind(offset)
    .bind(search)
    .bind(date_from)
    .bind(date_to)
    .bind(oldest_first)
    .bind(business_date)
    .bind(
        payment_states
            .iter()
            .map(|state| state.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(sort.and_then(RegisterSort::sql_key))
    .bind(sort.is_none_or(|sort| sort.ascending));
    let rows = custom.bind_filters_and_sort(query).fetch_all(pool).await?;
    let rows = rows
        .into_iter()
        .map(|row| {
            let doc_type: String = row.try_get("doc_type")?;
            let gross: Decimal = row.try_get("gross")?;
            let discount: Decimal = row.try_get("discount")?;
            let settlement_total: Decimal = row.try_get("settlement_total")?;
            let on_account: Decimal = row.try_get("on_account")?;
            let total = if doc_type == "sale_return" {
                settlement_total + on_account.abs()
            } else {
                gross - discount
            };
            let reversed: bool = row.try_get("reversed")?;
            let ar_open: Option<Decimal> = row.try_get("ar_open")?;
            let ar_due_on: Option<chrono::NaiveDate> = row.try_get("ar_due_on")?;
            let ar_entries: i64 = row.try_get("ar_entries")?;
            let is_sale = doc_type == "sale";
            let payment_state = derive_payment_state(
                &doc_type,
                reversed,
                total,
                ar_entries,
                ar_open.unwrap_or(Decimal::ZERO),
                ar_due_on,
                business_date,
            );
            Ok(DocumentSummary {
                id: row.try_get("id")?,
                doc_type,
                status: row.try_get("status")?,
                doc_number: row.try_get("doc_number")?,
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                party_name_provenance: row.try_get("party_name_provenance")?,
                originating_document_id: row.try_get("originating_document_id")?,
                total: money_string(total),
                item_count: row.try_get("item_count")?,
                transaction_date: row.try_get("transaction_date")?,
                transaction_date_source: row.try_get("transaction_date_source")?,
                transaction_sequence: row.try_get("transaction_sequence")?,
                posted_at: row
                    .try_get::<Option<DateTime<Utc>>, _>("posted_at")?
                    .map(|value| value.to_rfc3339()),
                search_text: row.try_get("search_text")?,
                outstanding_amount: is_sale.then(|| money_string(ar_open.unwrap_or(Decimal::ZERO))),
                due_on: if is_sale { ar_due_on } else { None },
                payment_state: payment_state.to_string(),
                reversed,
                has_returns: row.try_get("has_returns")?,
                sent_at: row
                    .try_get::<Option<DateTime<Utc>>, _>("sent_at")?
                    .map(|value| value.to_rfc3339()),
                view_count: row.try_get("view_count")?,
                made_by_name: row.try_get("made_by_name")?,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok((rows, business_date))
}

/// Figures over every row a register filter matches, not one page: the
/// row count, the money and the payment buckets of the status tabs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegisterAggregate {
    pub business_date: chrono::NaiveDate,
    /// Every matching row, reversed ones included (the register lists them).
    pub count: i64,
    /// Sum of the row totals, leaving out reversed documents.
    pub total: Decimal,
    /// Sum of the open receivable of sales, leaving out reversed sales.
    pub balance: Decimal,
    /// Rows per [`derive_payment_state`] bucket: unpaid and partly paid
    /// (`open`), `overdue` and `paid`; `due_soon` is the part of `open` due
    /// within seven shop days.
    pub open: i64,
    pub overdue: i64,
    pub paid: i64,
    pub due_soon: i64,
}

/// Totals and tab counts for a register filter, using the page's own row
/// predicate (`document_register_where_sql!`) so they always agree with the
/// pages. Grouped once per table rather than looked up per row.
pub async fn document_register_aggregate(
    pool: &sqlx::PgPool,
    filter: &RegisterPageFilter<'_>,
) -> Result<RegisterAggregate, AppError> {
    let search = checked_register_filter(filter)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let business_date: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut *tx)
            .await?;
    let query = sqlx::query(concat!(
        "WITH matched AS (
            SELECT documents.id, documents.doc_type, documents.status FROM documents",
        document_register_where_sql!(),
        "
         ), line_totals AS (
            SELECT dl.document_id,
                   SUM(CASE WHEN dl.line_kind = 'account'
                            THEN -dl.line_amount ELSE dl.line_amount END) AS total
            FROM document_lines dl JOIN matched m ON m.id = dl.document_id
            GROUP BY dl.document_id
         ), return_settlements AS (
            SELECT rs.document_id, SUM(rs.amount) AS amount
            FROM recorded_settlements rs
            JOIN matched m ON m.id = rs.document_id AND m.doc_type = 'sale_return'
            GROUP BY rs.document_id
         ), return_on_account AS (
            SELECT se.document_id, SUM(se.amount) AS amount
            FROM subledger_entries se
            JOIN matched m ON m.id = se.document_id AND m.doc_type = 'sale_return'
            WHERE se.entry_kind IN ('receivable', 'payable')
              AND EXISTS (SELECT 1 FROM journals j
                          JOIN journal_lines jl ON jl.journal_id = j.id AND jl.memo = 'on_account'
                          WHERE j.document_id = se.document_id)
            GROUP BY se.document_id
         ), receivables AS (
            SELECT se.document_id, SUM(se.open_amount) AS ar_open,
                   MIN(se.due_on) AS ar_due_on, COUNT(*) AS ar_entries
            FROM subledger_entries se
            JOIN matched m ON m.id = se.document_id AND m.doc_type = 'sale'
            WHERE se.entry_kind = 'receivable'
            GROUP BY se.document_id
         ), reversed_documents AS (
            SELECT DISTINCT rev.originating_document_id AS id
            FROM documents rev JOIN matched m ON m.id = rev.originating_document_id
            WHERE rev.doc_type = 'reversal' AND rev.status = 'posted'
         ), facts AS (
            SELECT m.doc_type,
                   (m.status = 'reversed' OR r.id IS NOT NULL) AS reversed,
                   CASE WHEN m.doc_type = 'sale_return'
                        THEN COALESCE(rs.amount, 0) + abs(COALESCE(ra.amount, 0))
                        ELSE COALESCE(l.total, 0) END AS total,
                   COALESCE(ar.ar_open, 0) AS ar_open, ar.ar_due_on,
                   COALESCE(ar.ar_entries, 0) AS ar_entries
            FROM matched m
            LEFT JOIN line_totals l ON l.document_id = m.id
            LEFT JOIN return_settlements rs ON rs.document_id = m.id
            LEFT JOIN return_on_account ra ON ra.document_id = m.id
            LEFT JOIN receivables ar ON ar.document_id = m.id
            LEFT JOIN reversed_documents r ON r.id = m.id
         ), classified AS (
            -- Mirrors derive_payment_state.
            SELECT facts.*, CASE
                     WHEN doc_type <> 'sale' OR reversed OR total = 0 THEN 'not_applicable'
                     WHEN ar_entries = 0 OR ar_open <= 0 THEN 'paid'
                     WHEN COALESCE(ar_due_on < $10, FALSE) THEN 'overdue'
                     ELSE 'open'
                   END AS bucket
            FROM facts
         )
         SELECT COUNT(*) AS row_count,
                COALESCE(SUM(total) FILTER (WHERE NOT reversed), 0) AS total,
                COALESCE(SUM(ar_open) FILTER (WHERE doc_type = 'sale' AND NOT reversed), 0) AS balance,
                COUNT(*) FILTER (WHERE bucket = 'open') AS open_count,
                COUNT(*) FILTER (WHERE bucket = 'overdue') AS overdue_count,
                COUNT(*) FILTER (WHERE bucket = 'paid') AS paid_count,
                COUNT(*) FILTER (WHERE bucket = 'open' AND ar_due_on <= $10 + 7) AS due_soon_count
         FROM classified"
    ))
    .bind(filter.scope)
    .bind(None::<String>)
    .bind(filter.cashier_only)
    .bind(0_i64)
    .bind(0_i64)
    .bind(search)
    .bind(filter.date_from)
    .bind(filter.date_to)
    .bind(false)
    .bind(business_date)
    .bind(
        filter
            .payment_states
            .iter()
            .map(|state| state.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(None::<String>)
    .bind(true);
    let row = filter
        .custom
        .bind_filters(query)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(RegisterAggregate {
        business_date,
        count: row.try_get("row_count")?,
        total: row.try_get("total")?,
        balance: row.try_get("balance")?,
        open: row.try_get("open_count")?,
        overdue: row.try_get("overdue_count")?,
        paid: row.try_get("paid_count")?,
        due_soon: row.try_get("due_soon_count")?,
    })
}

async fn load_journal_lines(
    tx: &mut Transaction<'_, Postgres>,
    journal_id: &str,
) -> Result<Vec<super::posting::JournalLineView>, AppError> {
    let lines = sqlx::query(
        "SELECT line_no, account_id, debit_amount, credit_amount, party_id, memo
         FROM journal_lines WHERE journal_id = $1 ORDER BY line_no",
    )
    .bind(journal_id)
    .fetch_all(&mut **tx)
    .await?;
    lines
        .into_iter()
        .map(|row| {
            Ok(super::posting::JournalLineView {
                line_no: row.try_get("line_no")?,
                account_id: row.try_get("account_id")?,
                debit: money_string(row.try_get("debit_amount")?),
                credit: money_string(row.try_get("credit_amount")?),
                party_id: row.try_get("party_id")?,
                memo: row.try_get("memo")?,
            })
        })
        .collect()
}

pub fn parse_money_field(value: &str, field: &str) -> Result<Decimal, AppError> {
    parse_money(value).map_err(|error| match error {
        crate::money::MoneyError::TooLarge => AppError::validation(format!(
            "The {field} is too large.",
            field = crate::error::field_label(field)
        )),
        _ => AppError::validation(format!(
            "Enter a valid {field}.",
            field = crate::error::field_label(field)
        )),
    })
}

pub fn parse_qty_field(value: &str, field: &str) -> Result<Decimal, AppError> {
    parse_quantity(value).map_err(|error| match error {
        crate::money::MoneyError::TooLarge => AppError::validation(format!(
            "The {field} is too large.",
            field = crate::error::field_label(field)
        )),
        _ => AppError::validation(format!(
            "Enter a valid {field}.",
            field = crate::error::field_label(field)
        )),
    })
}

pub fn parse_opening_lines(lines: &[JournalLineInput]) -> Result<Vec<BalancedLine>, AppError> {
    super::posting::parse_journal_lines_allow_unbalanced(lines, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(account: &str, debit: Decimal, credit: Decimal) -> BalancedLine {
        BalancedLine {
            account_id: account.into(),
            debit,
            credit,
            party_id: None,
            memo: String::new(),
        }
    }

    #[test]
    fn posting_memo_is_capped_in_characters() {
        assert!(check_posting_memo(None).is_ok());
        assert!(check_posting_memo(Some(&"ق".repeat(500))).is_ok());
        let error = check_posting_memo(Some(&"a".repeat(501))).unwrap_err();
        assert_eq!(error.code, "validation_failed");
        assert_eq!(error.message, "The memo must be at most 500 characters.");
    }

    #[test]
    fn stored_memo_backstop_leaves_room_for_a_composed_label() {
        let note = "n".repeat(MAX_POSTING_MEMO_CHARS);
        assert!(check_stored_memo(&format!("transfer loss damaged {note}")).is_ok());
        let error = check_stored_memo(&"a".repeat(MAX_STORED_MEMO_CHARS + 1)).unwrap_err();
        assert_eq!(error.code, "validation_failed");
    }

    #[test]
    fn chart_account_uses_the_loaded_id() {
        let chart = HashMap::from([("cash".to_string(), "acct-cash".to_string())]);
        assert_eq!(chart_account(&chart, "cash").unwrap(), "acct-cash");
        assert!(chart_account(&chart, "missing").is_err());
    }

    #[test]
    fn merges_same_account() {
        let merged = merge_balanced_lines(vec![
            line("cash", Decimal::new(10, 0), Decimal::ZERO),
            line("cash", Decimal::new(5, 0), Decimal::ZERO),
            line("rev", Decimal::ZERO, Decimal::new(15, 0)),
        ])
        .unwrap();
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].debit, Decimal::new(15, 0));
    }

    #[test]
    fn missing_snapshot_is_unrecorded_not_invented() {
        let view = line_identity_from_snapshot(None);
        assert!(!view.recorded_at_posting);
        assert_eq!(view, LineIdentityView::unrecorded());
        assert!(view.product_name.is_none());
        assert!(view.sku.is_none());
        assert!(view.imeis.is_empty());
        assert!(view.service_name.is_none());
    }

    #[test]
    fn snapshot_keeps_posted_names_after_catalog_rename() {
        let posted = serde_json::json!({
            "product_name": "QA Phone",
            "brand": "Acme",
            "trim_name": "Pro",
            "attributes": [{"name":"Color", "value":"Black"}],
            "variant_name": "128GB",
            "sku": "QA-PHONE",
            "imeis": ["111111111111111", "222222222222222"],
            "serial": "SN-1",
            "serial_manufacturer_scope": "Acme",
            "service_name": "QA Setup"
        });
        let view = line_identity_from_snapshot(Some(posted));
        assert!(view.recorded_at_posting);
        assert_eq!(view.brand.as_deref(), Some("Acme"));
        assert_eq!(view.trim_name.as_deref(), Some("Pro"));
        assert_eq!(view.attributes[0].value, "Black");
        assert_eq!(view.product_name.as_deref(), Some("QA Phone"));
        assert_eq!(view.variant_name.as_deref(), Some("128GB"));
        assert_eq!(view.sku.as_deref(), Some("QA-PHONE"));
        assert_eq!(
            view.imeis,
            vec!["111111111111111".to_string(), "222222222222222".to_string()]
        );
        assert_eq!(view.serial.as_deref(), Some("SN-1"));
        assert_eq!(view.serial_manufacturer_scope.as_deref(), Some("Acme"));
        assert_eq!(view.service_name.as_deref(), Some("QA Setup"));
        assert_ne!(view.product_name.as_deref(), Some("RENAMED PHONE"));
        assert_ne!(view.service_name.as_deref(), Some("RENAMED SETUP"));
    }

    #[test]
    fn snapshot_mapping_drops_cost_keys() {
        let posted = serde_json::json!({
            "product_name": "QA Phone",
            "unit_cost": "999.00",
            "imeis": ["111111111111111"]
        });
        let view = line_identity_from_snapshot(Some(posted));
        let encoded = serde_json::to_value(&view).unwrap();
        assert!(encoded.get("unit_cost").is_none());
        assert_eq!(encoded["product_name"], "QA Phone");
        assert!(view.recorded_at_posting);
    }

    #[test]
    fn original_on_account_uses_posted_subledger_not_receipt_amount() {
        let credit = Decimal::new(550, 0);
        assert_eq!(
            original_on_account_from_evidence(true, true, credit),
            credit,
            "sale/purchase posted on-account keeps original amount"
        );
        assert_eq!(
            original_on_account_from_evidence(true, true, -credit),
            -credit,
            "return/reversal keep signed original credit"
        );
        assert_eq!(
            original_on_account_from_evidence(false, true, -Decimal::new(800, 0)),
            Decimal::ZERO,
            "opening/receipt AR/AP plus on_account memo is not original on-account"
        );
        assert_eq!(
            original_on_account_from_evidence(true, false, credit),
            Decimal::ZERO,
            "eligible type without on_account journal is zero"
        );
        assert_eq!(
            original_on_account_from_evidence(false, false, Decimal::ZERO),
            Decimal::ZERO
        );
    }

    #[test]
    fn original_on_account_eligibility_is_sale_purchase_return_not_memo() {
        for doc_type in [
            "sale",
            "supplier_purchase",
            "customer_purchase",
            "sale_return",
            "purchase_return",
        ] {
            assert!(original_on_account_source_eligible(doc_type), "{doc_type}");
            assert!(original_on_account_doc_eligible(doc_type, None));
            assert!(original_on_account_doc_eligible("reversal", Some(doc_type)));
        }
        assert!(!original_on_account_source_eligible("individual_purchase"));
        assert!(!original_on_account_source_eligible("trade_in_offset"));
        assert!(!original_on_account_source_eligible("opening_balance"));
        assert!(!original_on_account_source_eligible("customer_receipt"));
        assert!(!original_on_account_source_eligible("reversal"));
        assert!(!original_on_account_doc_eligible("opening_balance", None));
        assert!(!original_on_account_doc_eligible(
            "reversal",
            Some("opening_balance")
        ));
        assert!(!original_on_account_doc_eligible(
            "reversal",
            Some("trade_in_offset")
        ));
        assert!(!original_on_account_doc_eligible("reversal", None));
        assert!(original_on_account_doc_eligible(
            "reversal",
            Some("customer_purchase")
        ));
    }

    #[test]
    fn payment_state_follows_open_receivable_due_date_and_reversal() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 10, 8).unwrap();
        let yesterday = today.pred_opt().unwrap();
        let total = Decimal::new(10000, 2);
        let state = |doc_type, reversed, total, entries, open, due| {
            derive_payment_state(doc_type, reversed, total, entries, open, due, today)
        };
        // Cash sale: no receivable entry at all.
        assert_eq!(state("sale", false, total, 0, Decimal::ZERO, None), "paid");
        // Settled receivable (receipt, credit note, return or offset).
        assert_eq!(
            state("sale", false, total, 1, Decimal::ZERO, Some(yesterday)),
            "paid"
        );
        assert_eq!(state("sale", false, total, 1, total, None), "unpaid");
        assert_eq!(state("sale", false, total, 1, total, Some(today)), "unpaid");
        assert_eq!(
            state("sale", false, total, 1, Decimal::new(4000, 2), Some(today)),
            "partially_paid"
        );
        assert_eq!(
            state(
                "sale",
                false,
                total,
                1,
                Decimal::new(4000, 2),
                Some(yesterday)
            ),
            "overdue"
        );
        assert_eq!(
            state("sale", false, total, 1, total, Some(yesterday)),
            "overdue"
        );
        // Reversal zeroes the open amount; it must not read as paid.
        assert_eq!(
            state("sale", true, total, 1, Decimal::ZERO, Some(yesterday)),
            "not_applicable"
        );
        assert_eq!(
            state("sale", false, Decimal::ZERO, 0, Decimal::ZERO, None),
            "not_applicable"
        );
        for doc_type in ["sale_return", "supplier_purchase", "customer_receipt"] {
            assert_eq!(
                state(doc_type, false, total, 1, total, Some(yesterday)),
                "not_applicable"
            );
        }
    }
}

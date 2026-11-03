//! Read-only registers for money documents: customer and supplier payments
//! (receipts, payments, deposits, advances and their refunds) and cash
//! expenses. Each page is filtered, ordered and paged by the server, like the
//! Customers register. Nothing here writes or posts.

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::money::money_string;

/// Every money document kind the Payments register lists. Internal apply
/// documents (deposit or advance applied to an invoice or bill) share the
/// receipt and payment kinds but carry an originating document, so the
/// register leaves them out and shows them as what the deposit was applied to.
pub const PAYMENT_KINDS: [&str; 6] = [
    "customer_receipt",
    "customer_deposit",
    "customer_deposit_refund",
    "supplier_payment",
    "supplier_advance",
    "supplier_advance_refund",
];

/// The payment kinds a cashier may open (see `cashier_may_view_doc`).
pub const CUSTOMER_PAYMENT_KINDS: [&str; 3] = [
    "customer_receipt",
    "customer_deposit",
    "customer_deposit_refund",
];

/// Money in or money out of the shop for a payment kind.
pub fn payment_direction(kind: &str) -> &'static str {
    match kind {
        "customer_receipt" | "customer_deposit" | "supplier_advance_refund" => "in",
        _ => "out",
    }
}

/// The page size and offset rules every register shares.
pub(crate) fn check_paging(offset: i64, limit: i64) -> Result<(), AppError> {
    if !(1..=100).contains(&limit) || !(0..=100_000).contains(&offset) {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    Ok(())
}

/// The search length every register accepts.
pub(crate) fn check_search(search: Option<&str>) -> Result<(), AppError> {
    if search.is_some_and(|value| value.trim().chars().count() > 120) {
        return Err(AppError::validation("Search is too long."));
    }
    Ok(())
}

/// Lower-cased search words; every word must match.
pub(crate) fn search_tokens(search: Option<&str>) -> Vec<String> {
    search
        .unwrap_or("")
        .split_whitespace()
        .map(str::to_lowercase)
        .collect()
}

pub(crate) fn check_date_range(
    date_from: Option<NaiveDate>,
    date_to: Option<NaiveDate>,
) -> Result<(), AppError> {
    if let (Some(from), Some(to)) = (date_from, date_to)
        && from > to
    {
        return Err(AppError::validation(
            "Choose a start date on or before the end date.",
        ));
    }
    Ok(())
}

/// A register sort: `<key>_<asc|desc>` where the key is one the register allows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RegisterSort {
    pub key: &'static str,
    pub ascending: bool,
}

impl RegisterSort {
    pub fn parse(value: &str, keys: &[&'static str]) -> Result<Self, AppError> {
        let invalid = || AppError::validation("Choose a valid sort order.");
        let (key, direction) = value.rsplit_once('_').ok_or_else(invalid)?;
        let key = keys
            .iter()
            .copied()
            .find(|candidate| *candidate == key)
            .ok_or_else(invalid)?;
        let ascending = match direction {
            "asc" => true,
            "desc" => false,
            _ => return Err(invalid()),
        };
        Ok(Self { key, ascending })
    }

    /// Newest first.
    pub fn newest() -> Self {
        Self {
            key: "date",
            ascending: false,
        }
    }
}

impl Default for RegisterSort {
    fn default() -> Self {
        Self::newest()
    }
}

/// Whether a saved money document still stands or was cancelled (reversed).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordStatus {
    Posted,
    Cancelled,
}

impl RecordStatus {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "posted" => Ok(Self::Posted),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(AppError::validation("Choose saved or cancelled records.")),
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Posted => "posted",
            Self::Cancelled => "cancelled",
        }
    }

    pub(crate) fn from_cancelled(cancelled: bool) -> Self {
        if cancelled {
            Self::Cancelled
        } else {
            Self::Posted
        }
    }
}

/// Parses a comma list of settlement methods a money document can use.
pub fn parse_methods(value: &str) -> Result<Vec<String>, AppError> {
    let mut methods = Vec::new();
    for part in value
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
    {
        if !matches!(part, "cash" | "card_terminal" | "bank_transfer") {
            return Err(AppError::validation("Choose a valid payment method."));
        }
        if !methods.iter().any(|known: &String| known == part) {
            methods.push(part.to_string());
        }
    }
    Ok(methods)
}

/// One recorded settlement line (how the money moved).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterSettlement {
    pub method: String,
    pub amount: String,
    pub terminal_reference: Option<String>,
}

/// A document a payment was applied to, with the amount applied.
#[derive(Debug, Clone, Serialize)]
pub struct AppliedDocument {
    pub document_id: String,
    pub doc_type: String,
    pub doc_number: String,
    pub amount: String,
}

fn posted_at_string(row: &sqlx::postgres::PgRow) -> Result<Option<String>, AppError> {
    Ok(row
        .try_get::<Option<DateTime<Utc>>, _>("posted_at")?
        .map(|value| value.to_rfc3339()))
}

fn settlements_from(row: &sqlx::postgres::PgRow) -> Result<Vec<RegisterSettlement>, AppError> {
    serde_json::from_value(row.try_get("settlements")?).map_err(|_| AppError::internal())
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

pub const PAYMENT_SORT_KEYS: [&str; 4] = ["date", "amount", "number", "party"];

/// Works out which payment kinds to list from the `kind` and `direction`
/// filters. `customer_only` (cashiers) may only ask for customer kinds.
pub fn payment_kinds(
    kind: Option<&str>,
    direction: Option<&str>,
    customer_only: bool,
) -> Result<Vec<&'static str>, AppError> {
    let allowed: &[&'static str] = if customer_only {
        &CUSTOMER_PAYMENT_KINDS
    } else {
        &PAYMENT_KINDS
    };
    let mut kinds: Vec<&'static str> = Vec::new();
    let requested: Vec<&str> = kind
        .unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    if requested.is_empty() {
        kinds.extend_from_slice(allowed);
    } else {
        for part in requested {
            let known = PAYMENT_KINDS
                .iter()
                .copied()
                .find(|candidate| *candidate == part)
                .ok_or_else(|| AppError::validation("Choose a valid payment kind."))?;
            if !allowed.contains(&known) {
                return Err(AppError::forbidden());
            }
            if !kinds.contains(&known) {
                kinds.push(known);
            }
        }
    }
    match direction {
        None | Some("") => {}
        Some(direction @ ("in" | "out")) => {
            kinds.retain(|kind| payment_direction(kind) == direction);
        }
        Some(_) => return Err(AppError::validation("Choose money in or money out.")),
    }
    Ok(kinds)
}

pub struct PaymentRegisterFilter<'a> {
    /// Payment kinds to list, already narrowed for the person's role.
    pub kinds: Vec<&'static str>,
    /// Any of these settlement methods.
    pub methods: Vec<String>,
    pub party_id: Option<&'a str>,
    pub status: Option<RecordStatus>,
    /// Inclusive shop business dates.
    pub date_from: Option<NaiveDate>,
    pub date_to: Option<NaiveDate>,
    /// Every word must appear in the number, party name, note, card
    /// reference or amount.
    pub search: Option<&'a str>,
    /// One payment by id, for a record sheet opened from a link.
    pub id: Option<&'a str>,
    pub sort: RegisterSort,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct PaymentRegisterRow {
    pub id: String,
    /// `customer_receipt`, `customer_deposit`, `customer_deposit_refund`,
    /// `supplier_payment`, `supplier_advance` or `supplier_advance_refund`.
    pub doc_type: String,
    /// `in` (money received) or `out` (money paid).
    pub direction: &'static str,
    pub doc_number: String,
    /// Shop business date.
    pub transaction_date: NaiveDate,
    pub posted_at: Option<String>,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    pub amount: String,
    /// Distinct settlement methods, sorted.
    pub methods: Vec<String>,
    pub settlements: Vec<RegisterSettlement>,
    pub memo: String,
    /// Who saved it.
    pub staff_name: Option<String>,
    pub status: RecordStatus,
    /// Invoices, bills or deposits this payment was applied to.
    pub applied_to: Vec<AppliedDocument>,
}

#[derive(Debug, Serialize)]
pub struct PaymentRegisterPage {
    pub rows: Vec<PaymentRegisterRow>,
    pub has_more: bool,
    pub total: i64,
}

pub async fn list_payment_register_page(
    pool: &PgPool,
    filter: &PaymentRegisterFilter<'_>,
) -> Result<PaymentRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    check_date_range(filter.date_from, filter.date_to)?;
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let rows = sqlx::query(
        // Filter, count and page on the documents' own columns first. The
        // settlement totals are read for every candidate only while a search
        // or an amount sort needs them; staff names, methods and settlement
        // lines are gathered for the page alone.
        concat!("WITH listed AS (
            SELECT d.id, d.doc_type, d.doc_number, d.party_id, p.display_name AS party_name,
                   d.memo, d.posted_at, d.posted_by_user_id,
                   COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE business_time_zone())::date)
                       AS business_date,
                   (d.status = 'reversed' OR EXISTS (
                        SELECT 1 FROM documents rev
                        WHERE rev.originating_document_id = d.id
                          AND rev.doc_type = 'reversal' AND rev.status = 'posted')) AS cancelled,
                   COALESCE(st.amount, 0) AS sort_amount
            FROM documents d
            LEFT JOIN parties p ON p.id = d.party_id
            LEFT JOIN LATERAL (
                SELECT SUM(rs.amount) AS amount,
                       string_agg(COALESCE(rs.terminal_reference, ''), ' ') AS references_text
                FROM recorded_settlements rs
                WHERE rs.document_id = d.id
                  AND (cardinality($7::text[]) > 0 OR $9 = 'amount')
            ) st ON TRUE
            WHERE d.doc_type = ANY($1::text[])
              AND d.originating_document_id IS NULL
              AND d.status IN ('posted', 'reversed') AND d.posted_at IS NOT NULL
              AND ($2::text IS NULL OR d.party_id = $2)
              AND ($3::text IS NULL OR d.id = $3)
              AND ($4::date IS NULL OR COALESCE(d.transaction_date,
                       (d.posted_at AT TIME ZONE business_time_zone())::date) >= $4)
              AND ($5::date IS NULL OR COALESCE(d.transaction_date,
                       (d.posted_at AT TIME ZONE business_time_zone())::date) <= $5)
              AND (cardinality($6::text[]) = 0 OR EXISTS (
                  SELECT 1 FROM recorded_settlements rs
                  WHERE rs.document_id = d.id AND rs.method = ANY($6::text[])))
              AND NOT EXISTS (
                  SELECT 1 FROM unnest($7::text[]) token
                  WHERE strpos(lower(concat_ws(' ', d.doc_number, p.display_name, d.memo,
                                               st.references_text, st.amount::text)),
                               token) = 0)
         ),
         ranked AS (
            SELECT listed.*, COUNT(*) OVER () AS total_count,
                   ROW_NUMBER() OVER (ORDER BY
                      CASE WHEN $9 = 'amount' AND $10 THEN sort_amount END ASC,
                      CASE WHEN $9 = 'amount' AND NOT $10 THEN sort_amount END DESC,
                      CASE WHEN $9 = 'number' AND $10 THEN length(doc_number) END ASC,
                      CASE WHEN $9 = 'number' AND $10 THEN doc_number END ASC,
                      CASE WHEN $9 = 'number' AND NOT $10 THEN length(doc_number) END DESC,
                      CASE WHEN $9 = 'number' AND NOT $10 THEN doc_number END DESC,
                      CASE WHEN $9 = 'party' THEN party_name IS NULL END ASC,
                      CASE WHEN $9 = 'party' AND $10 THEN lower(party_name) END ASC,
                      CASE WHEN $9 = 'party' AND NOT $10 THEN lower(party_name) END DESC,
                      CASE WHEN $9 = 'date' AND $10 THEN business_date END ASC,
                      CASE WHEN $9 = 'date' AND $10 THEN posted_at END ASC,
                      CASE WHEN $9 = 'date' AND $10 THEN id END ASC,
                      business_date DESC, posted_at DESC, id DESC) AS position
            FROM listed
            WHERE $8::text IS NULL OR (cancelled = ($8 = 'cancelled'))
         ),
         paged AS (
            SELECT * FROM ranked ORDER BY position LIMIT $11 OFFSET $12
         )
         SELECT paged.id, paged.doc_type, paged.doc_number, paged.party_id, paged.party_name,
                paged.memo, paged.posted_at, paged.business_date, paged.cancelled,
                paged.total_count, ", crate::staff_name_sql!("u."), " AS staff_name,
                COALESCE(st.amount, 0) AS amount,
                COALESCE(st.methods, ARRAY[]::text[]) AS methods,
                COALESCE(st.settlements, '[]'::jsonb) AS settlements
         FROM paged
         LEFT JOIN users u ON u.id = paged.posted_by_user_id
         LEFT JOIN LATERAL (
             SELECT SUM(rs.amount) AS amount,
                    array_agg(DISTINCT rs.method ORDER BY rs.method) AS methods,
                    jsonb_agg(jsonb_build_object(
                        'method', rs.method, 'amount', rs.amount::text,
                        'terminal_reference', rs.terminal_reference
                    ) ORDER BY rs.created_at, rs.id) AS settlements
             FROM recorded_settlements rs WHERE rs.document_id = paged.id
         ) st ON TRUE
         ORDER BY paged.position"),
    )
    .bind(&filter.kinds)
    .bind(filter.party_id)
    .bind(filter.id)
    .bind(filter.date_from)
    .bind(filter.date_to)
    .bind(&filter.methods)
    .bind(&tokens)
    .bind(filter.status.map(RecordStatus::as_str))
    .bind(filter.sort.key)
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let mut page = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(|row| {
            let doc_type: String = row.try_get("doc_type")?;
            let amount: Decimal = row.try_get("amount")?;
            Ok(PaymentRegisterRow {
                id: row.try_get("id")?,
                direction: payment_direction(&doc_type),
                doc_type,
                doc_number: row.try_get("doc_number")?,
                transaction_date: row.try_get("business_date")?,
                posted_at: posted_at_string(&row)?,
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                amount: money_string(amount),
                methods: row.try_get("methods")?,
                settlements: settlements_from(&row)?,
                memo: row.try_get("memo")?,
                staff_name: row.try_get("staff_name")?,
                status: RecordStatus::from_cancelled(row.try_get("cancelled")?),
                applied_to: Vec::new(),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    attach_applied_documents(pool, &mut page).await?;
    Ok(PaymentRegisterPage {
        rows: page,
        has_more,
        total,
    })
}

/// Fills `applied_to` for one page from the allocations the payment made.
/// A deposit or advance applied when it is taken records the allocation
/// under its own id. Credit used later records it under an internal apply
/// document (`deposit_apply` / `advance_apply` journal) whose originating
/// document is the deposit or advance, so that allocation is shown on the
/// deposit or advance too.
async fn attach_applied_documents(
    pool: &PgPool,
    page: &mut [PaymentRegisterRow],
) -> Result<(), AppError> {
    if page.is_empty() {
        return Ok(());
    }
    let ids: Vec<&str> = page.iter().map(|row| row.id.as_str()).collect();
    let rows = sqlx::query(
        "WITH applied AS (
             SELECT a.document_id AS payment_id, a.amount, a.source_entry_id,
                    a.target_entry_id
             FROM allocations a
             WHERE a.document_id = ANY($1)
             UNION ALL
             SELECT ad.originating_document_id, a.amount, a.source_entry_id,
                    a.target_entry_id
             FROM documents ad
             JOIN allocations a ON a.document_id = ad.id
             WHERE ad.originating_document_id = ANY($1)
               AND EXISTS (
                   SELECT 1 FROM journals j
                   WHERE j.document_id = ad.id
                     AND j.source IN ('deposit_apply', 'advance_apply'))
         )
         SELECT applied.payment_id, od.id, od.doc_type, od.doc_number,
                SUM(applied.amount) AS amount
         FROM applied
         JOIN subledger_entries src ON src.id = applied.source_entry_id
         JOIN subledger_entries tgt ON tgt.id = applied.target_entry_id
         JOIN documents od ON od.id = CASE
             WHEN src.document_id = applied.payment_id THEN tgt.document_id
             ELSE src.document_id END
         WHERE od.id <> applied.payment_id
         GROUP BY applied.payment_id, od.id, od.doc_type, od.doc_number
         ORDER BY applied.payment_id, od.doc_number, od.id",
    )
    .bind(&ids)
    .fetch_all(pool)
    .await?;
    for row in rows {
        let payment_id: String = row.try_get("payment_id")?;
        let amount: Decimal = row.try_get("amount")?;
        if let Some(payment) = page.iter_mut().find(|payment| payment.id == payment_id) {
            payment.applied_to.push(AppliedDocument {
                document_id: row.try_get("id")?,
                doc_type: row.try_get("doc_type")?,
                doc_number: row.try_get("doc_number")?,
                amount: money_string(amount),
            });
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

pub const EXPENSE_SORT_KEYS: [&str; 4] = ["date", "amount", "number", "category"];

pub struct ExpenseRegisterFilter<'a> {
    pub category_id: Option<&'a str>,
    /// Any of these settlement methods.
    pub methods: Vec<String>,
    pub status: Option<RecordStatus>,
    /// Inclusive shop business dates.
    pub date_from: Option<NaiveDate>,
    pub date_to: Option<NaiveDate>,
    /// Every word must appear in the number, note, category, account,
    /// card reference or amount.
    pub search: Option<&'a str>,
    /// One expense by id, for a record sheet opened from a link.
    pub id: Option<&'a str>,
    pub sort: RegisterSort,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct ExpenseRegisterRow {
    pub id: String,
    pub doc_number: String,
    /// Shop business date.
    pub transaction_date: NaiveDate,
    pub posted_at: Option<String>,
    /// The expense category when one was chosen (name as saved).
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    /// The expense account the cost was booked to.
    pub account_code: Option<String>,
    pub account_name: Option<String>,
    pub amount: String,
    pub methods: Vec<String>,
    pub settlements: Vec<RegisterSettlement>,
    pub memo: String,
    pub staff_name: Option<String>,
    pub status: RecordStatus,
}

#[derive(Debug, Serialize)]
pub struct ExpenseRegisterPage {
    pub rows: Vec<ExpenseRegisterRow>,
    pub has_more: bool,
    pub total: i64,
}

pub async fn list_expense_register_page(
    pool: &PgPool,
    filter: &ExpenseRegisterFilter<'_>,
) -> Result<ExpenseRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    check_date_range(filter.date_from, filter.date_to)?;
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let rows = sqlx::query(
        // As for payments: filter, count and page on cheap columns first.
        // The booked account and settlement totals are read for every
        // candidate only while a search or an amount sort needs them.
        concat!("WITH listed AS (
            SELECT d.id, d.doc_number, d.memo, d.posted_at, d.posted_by_user_id,
                   COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE business_time_zone())::date)
                       AS business_date,
                   (d.status = 'reversed' OR EXISTS (
                        SELECT 1 FROM documents rev
                        WHERE rev.originating_document_id = d.id
                          AND rev.doc_type = 'reversal' AND rev.status = 'posted')) AS cancelled,
                   edc.category_id, edc.category_name_snapshot AS category_name,
                   COALESCE(st.amount, 0) AS sort_amount
            FROM documents d
            LEFT JOIN expense_document_categories edc ON edc.document_id = d.id
            LEFT JOIN LATERAL (
                SELECT a.code, a.name
                FROM journals j
                JOIN journal_lines jl ON jl.journal_id = j.id
                JOIN accounts a ON a.id = jl.account_id
                WHERE j.document_id = d.id AND jl.debit_amount > 0
                  AND cardinality($6::text[]) > 0
                ORDER BY jl.line_no LIMIT 1
            ) acct ON TRUE
            LEFT JOIN LATERAL (
                SELECT SUM(rs.amount) AS amount,
                       string_agg(COALESCE(rs.terminal_reference, ''), ' ') AS references_text
                FROM recorded_settlements rs
                WHERE rs.document_id = d.id
                  AND (cardinality($6::text[]) > 0 OR $8 = 'amount')
            ) st ON TRUE
            WHERE d.doc_type = 'cash_expense'
              AND d.status IN ('posted', 'reversed') AND d.posted_at IS NOT NULL
              AND ($1::text IS NULL OR edc.category_id = $1)
              AND ($2::text IS NULL OR d.id = $2)
              AND ($3::date IS NULL OR COALESCE(d.transaction_date,
                       (d.posted_at AT TIME ZONE business_time_zone())::date) >= $3)
              AND ($4::date IS NULL OR COALESCE(d.transaction_date,
                       (d.posted_at AT TIME ZONE business_time_zone())::date) <= $4)
              AND (cardinality($5::text[]) = 0 OR EXISTS (
                  SELECT 1 FROM recorded_settlements rs
                  WHERE rs.document_id = d.id AND rs.method = ANY($5::text[])))
              AND NOT EXISTS (
                  SELECT 1 FROM unnest($6::text[]) token
                  WHERE strpos(lower(concat_ws(' ', d.doc_number, d.memo,
                                               edc.category_name_snapshot, acct.code, acct.name,
                                               st.references_text, st.amount::text)),
                               token) = 0)
         ),
         ranked AS (
            SELECT listed.*, COUNT(*) OVER () AS total_count,
                   ROW_NUMBER() OVER (ORDER BY
                      CASE WHEN $8 = 'amount' AND $9 THEN sort_amount END ASC,
                      CASE WHEN $8 = 'amount' AND NOT $9 THEN sort_amount END DESC,
                      CASE WHEN $8 = 'number' AND $9 THEN length(doc_number) END ASC,
                      CASE WHEN $8 = 'number' AND $9 THEN doc_number END ASC,
                      CASE WHEN $8 = 'number' AND NOT $9 THEN length(doc_number) END DESC,
                      CASE WHEN $8 = 'number' AND NOT $9 THEN doc_number END DESC,
                      CASE WHEN $8 = 'category' THEN category_name IS NULL END ASC,
                      CASE WHEN $8 = 'category' AND $9 THEN lower(category_name) END ASC,
                      CASE WHEN $8 = 'category' AND NOT $9 THEN lower(category_name) END DESC,
                      CASE WHEN $8 = 'date' AND $9 THEN business_date END ASC,
                      CASE WHEN $8 = 'date' AND $9 THEN posted_at END ASC,
                      CASE WHEN $8 = 'date' AND $9 THEN id END ASC,
                      business_date DESC, posted_at DESC, id DESC) AS position
            FROM listed
            WHERE $7::text IS NULL OR (cancelled = ($7 = 'cancelled'))
         ),
         paged AS (
            SELECT * FROM ranked ORDER BY position LIMIT $10 OFFSET $11
         )
         SELECT paged.id, paged.doc_number, paged.memo, paged.posted_at, paged.business_date,
                paged.cancelled, paged.category_id, paged.category_name, paged.total_count,
                ", crate::staff_name_sql!("u."), " AS staff_name, acct.code AS account_code, acct.name AS account_name,
                COALESCE(st.amount, 0) AS amount,
                COALESCE(st.methods, ARRAY[]::text[]) AS methods,
                COALESCE(st.settlements, '[]'::jsonb) AS settlements
         FROM paged
         LEFT JOIN users u ON u.id = paged.posted_by_user_id
         LEFT JOIN LATERAL (
             SELECT a.code, a.name
             FROM journals j
             JOIN journal_lines jl ON jl.journal_id = j.id
             JOIN accounts a ON a.id = jl.account_id
             WHERE j.document_id = paged.id AND jl.debit_amount > 0
             ORDER BY jl.line_no LIMIT 1
         ) acct ON TRUE
         LEFT JOIN LATERAL (
             SELECT SUM(rs.amount) AS amount,
                    array_agg(DISTINCT rs.method ORDER BY rs.method) AS methods,
                    jsonb_agg(jsonb_build_object(
                        'method', rs.method, 'amount', rs.amount::text,
                        'terminal_reference', rs.terminal_reference
                    ) ORDER BY rs.created_at, rs.id) AS settlements
             FROM recorded_settlements rs WHERE rs.document_id = paged.id
         ) st ON TRUE
         ORDER BY paged.position"),
    )
    .bind(filter.category_id)
    .bind(filter.id)
    .bind(filter.date_from)
    .bind(filter.date_to)
    .bind(&filter.methods)
    .bind(&tokens)
    .bind(filter.status.map(RecordStatus::as_str))
    .bind(filter.sort.key)
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(|row| {
            let amount: Decimal = row.try_get("amount")?;
            Ok(ExpenseRegisterRow {
                id: row.try_get("id")?,
                doc_number: row.try_get("doc_number")?,
                transaction_date: row.try_get("business_date")?,
                posted_at: posted_at_string(&row)?,
                category_id: row.try_get("category_id")?,
                category_name: row.try_get("category_name")?,
                account_code: row.try_get("account_code")?,
                account_name: row.try_get("account_name")?,
                amount: money_string(amount),
                methods: row.try_get("methods")?,
                settlements: settlements_from(&row)?,
                memo: row.try_get("memo")?,
                staff_name: row.try_get("staff_name")?,
                status: RecordStatus::from_cancelled(row.try_get("cancelled")?),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(ExpenseRegisterPage {
        rows,
        has_more,
        total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sort_accepts_only_listed_keys() {
        assert_eq!(
            RegisterSort::parse("amount_desc", &PAYMENT_SORT_KEYS).unwrap(),
            RegisterSort {
                key: "amount",
                ascending: false
            }
        );
        assert_eq!(
            RegisterSort::parse("date_desc", &EXPENSE_SORT_KEYS).unwrap(),
            RegisterSort::newest()
        );
        assert!(RegisterSort::parse("party_asc", &EXPENSE_SORT_KEYS).is_err());
        assert!(RegisterSort::parse("category_asc", &PAYMENT_SORT_KEYS).is_err());
        assert!(RegisterSort::parse("date_up", &PAYMENT_SORT_KEYS).is_err());
        assert!(RegisterSort::parse("date", &PAYMENT_SORT_KEYS).is_err());
    }

    #[test]
    fn payment_kinds_follow_role_and_direction() {
        assert_eq!(payment_kinds(None, None, false).unwrap(), PAYMENT_KINDS);
        assert_eq!(
            payment_kinds(None, None, true).unwrap(),
            CUSTOMER_PAYMENT_KINDS
        );
        assert_eq!(
            payment_kinds(None, Some("in"), false).unwrap(),
            [
                "customer_receipt",
                "customer_deposit",
                "supplier_advance_refund"
            ]
        );
        assert_eq!(
            payment_kinds(None, Some("out"), true).unwrap(),
            ["customer_deposit_refund"]
        );
        assert_eq!(
            payment_kinds(Some("supplier_payment, supplier_payment"), None, false).unwrap(),
            ["supplier_payment"]
        );
        assert!(payment_kinds(Some("supplier_payment"), None, true).is_err());
        assert!(payment_kinds(Some("sale"), None, false).is_err());
        assert!(payment_kinds(None, Some("sideways"), false).is_err());
        assert!(
            payment_kinds(Some("customer_receipt"), Some("out"), false)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn methods_and_status_parse_strictly() {
        assert_eq!(
            parse_methods("cash, card_terminal,cash").unwrap(),
            ["cash", "card_terminal"]
        );
        assert!(parse_methods("on_account").is_err());
        assert!(parse_methods("").unwrap().is_empty());
        assert_eq!(
            RecordStatus::parse("cancelled").unwrap(),
            RecordStatus::Cancelled
        );
        assert!(RecordStatus::parse("reversed").is_err());
    }

    #[test]
    fn paging_and_dates_are_bounded() {
        assert!(check_paging(0, 50).is_ok());
        assert!(check_paging(0, 0).is_err());
        assert!(check_paging(0, 101).is_err());
        assert!(check_paging(-1, 50).is_err());
        let early = NaiveDate::from_ymd_opt(2026, 1, 1);
        let late = NaiveDate::from_ymd_opt(2026, 2, 1);
        assert!(check_date_range(early, late).is_ok());
        assert!(check_date_range(late, early).is_err());
        assert_eq!(search_tokens(Some(" CR-1  Amal ")), ["cr-1", "amal"]);
        assert!(check_search(Some(&"a".repeat(120))).is_ok());
        assert!(check_search(Some(&"a".repeat(121))).is_err());
    }
}

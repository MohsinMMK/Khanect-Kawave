//! Owner corrections of a posted sale invoice (owner decision 18 Oct 2026,
//! migration 0084). Only the owner, behind current-password step-up, may
//! change the customer, the invoice date, the due date and the customer
//! reference/notes of a posted sale that nothing has been paid against or
//! built on. Amounts, lines, stock quantities and accounts never change.
//!
//! The invoice date moves only inside its window (`economic_date_window`):
//! never past the posting just before or after it, out of its open
//! accounting period or past today. The sale's journals, stock events and
//! bank-transfer or on-account settlements move with it and keep their
//! posting sequence, so the books stay in date order. A sale paid at the
//! till, carrying a device warranty, batch stock or customer credit, or
//! made from a quote, order or trade-in keeps its date.
//!
//! Each correction writes an immutable `document_corrections` row (who, why,
//! before and after facts) and a new sealed render revision, which
//! `load_render_document` returns from then on. The first render snapshot and
//! its digest stay as they were, so earlier PDFs, share links and queued
//! emails stop matching and are refused rather than shown with stale facts.
//! The party columns of the sale's document, journal lines and receivable and
//! the receivable's due date move only inside this transaction; the database
//! guards in 0084 refuse any other change.
use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool, Postgres, Row, Transaction};

use crate::auth::extract::{AuthUser, Role};
use crate::domain::business_access::ManagedActor;
use crate::domain::invoice_drafts::{MAX_CUSTOMER_NOTES_CHARS, MAX_CUSTOMER_REFERENCE_CHARS};
use crate::domain::ledger::document_snapshot::{
    DocumentIdentity, RenderDocument, RenderPresentation, RenderTerms, load_render_document,
    render_document_sha256,
};
use crate::domain::ledger::{
    hash_payload, lock_idempotency, record_idempotency, require_idempotency_key,
};
use crate::domain::sale::{MAX_PAYMENT_TERMS_DAYS, clean_presentation_text};
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

pub const MAX_CORRECTION_REASON_CHARS: usize = 500;
/// Render terms provenance for a due date the owner corrected.
pub const OWNER_CORRECTION_PROVENANCE: &str = "owner_correction";

/// The whole wanted state of the editable facts. The server compares it with
/// the invoice as it now reads and refuses a request that changes nothing.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InvoiceCorrectionRequest {
    /// `render_document.snapshot_version` the owner was looking at.
    pub expected_snapshot_version: i32,
    pub party_id: Option<String>,
    /// `YYYY-MM-DD`; omitted keeps the current invoice date.
    #[serde(default)]
    pub invoice_date: Option<String>,
    /// `YYYY-MM-DD`; only an on-account invoice has a due date.
    pub due_on: Option<String>,
    pub customer_reference: Option<String>,
    pub customer_notes: Option<String>,
    pub reason: String,
    #[serde(default)]
    pub current_password: String,
    /// Managed businesses only: Google step-up for people without a password.
    #[serde(default)]
    pub google_confirmation: Option<String>,
    /// One key per attempt, reused on retry. A repeat with the same key and
    /// facts changes nothing and returns the invoice as it now reads.
    #[serde(default)]
    pub idempotency_key: String,
}

/// The 0084 guards compare `invoice_date` with the raw
/// `documents.transaction_date`, so both sides always carry it (null for a
/// sale saved before dates were recorded).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct Facts {
    party_id: Option<String>,
    invoice_date: Option<NaiveDate>,
    due_on: Option<NaiveDate>,
    customer_reference: Option<String>,
    customer_notes: Option<String>,
}

struct Wanted {
    facts: Facts,
    reason: String,
}

fn parse_date(text: &str, message: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .ok()
        .filter(|date| text.len() == 10 && date.format("%Y-%m-%d").to_string() == text)
        .ok_or_else(|| AppError::validation(message))
}

fn display_date(date: NaiveDate) -> String {
    date.format("%-d %b %Y").to_string()
}

fn parse_request(request: &InvoiceCorrectionRequest) -> Result<Wanted, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let reason = request.reason.trim();
    if reason.is_empty()
        || reason.chars().count() > MAX_CORRECTION_REASON_CHARS
        || reason.chars().any(char::is_control)
    {
        return Err(AppError::validation(
            "Give a reason for the change, up to 500 characters.",
        ));
    }
    let party_id = request
        .party_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if party_id.as_ref().is_some_and(|id| id.len() > 128) {
        // No party id is this long; answer as for any unknown customer.
        return Err(AppError::validation("Choose an active customer."));
    }
    let due_on = request
        .due_on
        .as_deref()
        .map(|text| parse_date(text, "Enter the due date as year-month-day."))
        .transpose()?;
    let invoice_date = request
        .invoice_date
        .as_deref()
        .map(|text| parse_date(text, "Enter the invoice date as year-month-day."))
        .transpose()?;
    Ok(Wanted {
        facts: Facts {
            party_id,
            invoice_date,
            due_on,
            customer_reference: clean_presentation_text(
                request.customer_reference.as_deref(),
                "customer_reference",
                MAX_CUSTOMER_REFERENCE_CHARS,
                false,
            )?,
            customer_notes: clean_presentation_text(
                request.customer_notes.as_deref(),
                "customer_notes",
                MAX_CUSTOMER_NOTES_CHARS,
                true,
            )?,
        },
        reason: reason.to_owned(),
    })
}

/// The request's facts for idempotency, as parsed (trimmed and cleaned), so a
/// retry that differs only in surrounding spaces is the same request. The
/// proof (password or Google confirmation) is left out, so a retry still has
/// to prove it again.
fn request_hash(document_id: &str, expected_snapshot_version: i32, wanted: &Wanted) -> String {
    let facts = &wanted.facts;
    hash_payload(&serde_json::json!({
        "route": "invoice_correction",
        "document_id": document_id,
        "expected_snapshot_version": expected_snapshot_version,
        "party_id": facts.party_id,
        "invoice_date": facts.invoice_date.map(|date| date.to_string()),
        "due_on": facts.due_on.map(|date| date.to_string()),
        "customer_reference": facts.customer_reference,
        "customer_notes": facts.customer_notes,
        "reason": wanted.reason,
    }))
}

/// The revision the next correction writes. A sale sealed before render
/// snapshots were versioned reads as version 0; its first correction is
/// still revision 2, as the 0084 guard requires.
fn next_revision(snapshot_version: i32) -> Result<i32, AppError> {
    snapshot_version
        .max(1)
        .checked_add(1)
        .ok_or_else(AppError::internal)
}

fn refused(message: &str) -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "correction_not_allowed",
        message.to_owned(),
    )
}

/// Why this sale's invoice date cannot move, in plain words, or None. The
/// caller checks an accepted quote from the render document itself.
async fn date_move_refusal(
    conn: &mut PgConnection,
    document_id: &str,
) -> Result<Option<&'static str>, AppError> {
    let row = sqlx::query(
        "SELECT d.transaction_date IS NULL OR d.transaction_sequence IS NULL
                    OR d.period_id IS NULL AS undated,
                d.originating_document_id IS NOT NULL OR d.linked_document_id IS NOT NULL
                    OR EXISTS (SELECT 1 FROM sales_work_fulfillments f
                               WHERE f.sale_document_id = d.id) AS linked,
                EXISTS (SELECT 1 FROM recorded_settlements s WHERE s.document_id = d.id
                        AND (s.method IN ('cash','card_terminal') OR s.cash_session_id IS NOT NULL))
                    OR EXISTS (SELECT 1 FROM card_settlements c WHERE c.document_id = d.id) AS till,
                EXISTS (SELECT 1 FROM allocations a WHERE a.document_id = d.id) AS credited,
                EXISTS (SELECT 1 FROM device_warranties w WHERE w.sale_document_id = d.id
                        AND (w.status <> 'none' OR w.starts_on IS NOT NULL)) AS warranty,
                EXISTS (SELECT 1 FROM document_lot_allocations l
                        WHERE l.document_id = d.id AND l.lot_id IS NOT NULL) AS batches,
                EXISTS (SELECT 1 FROM journals j WHERE j.document_id = d.id
                        AND (j.transaction_date, j.transaction_sequence)
                            IS DISTINCT FROM (d.transaction_date, d.transaction_sequence))
                    OR EXISTS (SELECT 1 FROM stock_cost_events e WHERE e.document_id = d.id
                        AND (e.transaction_date, e.transaction_sequence)
                            IS DISTINCT FROM (d.transaction_date, d.transaction_sequence))
                    OR EXISTS (SELECT 1 FROM recorded_settlements s WHERE s.document_id = d.id
                        AND (s.transaction_date, s.transaction_sequence)
                            IS DISTINCT FROM (d.transaction_date, d.transaction_sequence)) AS split
         FROM documents d WHERE d.id = $1",
    )
    .bind(document_id)
    .fetch_one(&mut *conn)
    .await?;
    let checks: [(&str, &'static str); 7] = [
        (
            "undated",
            "This invoice was saved before invoice dates were recorded, so its date cannot change.",
        ),
        (
            "linked",
            "This invoice comes from a quote, order or trade-in, so its date cannot change.",
        ),
        (
            "till",
            "This invoice was paid at the till, so its date stays with the till session.",
        ),
        (
            "credited",
            "Customer credit was used on this invoice, so its date cannot change.",
        ),
        (
            "warranty",
            "A device warranty starts on this invoice's date, so the date cannot change.",
        ),
        (
            "batches",
            "This invoice sold stock from a batch, so its date cannot change.",
        ),
        ("split", "This invoice's date cannot change."),
    ];
    for (column, message) in checks {
        if row.try_get::<bool, _>(column)? {
            return Ok(Some(message));
        }
    }
    Ok(None)
}

/// The dates a posted sale's invoice date may move to; both None when it
/// cannot move.
async fn date_bounds(
    conn: &mut PgConnection,
    document_id: &str,
) -> Result<(Option<NaiveDate>, Option<NaiveDate>), AppError> {
    Ok(sqlx::query_as(
        "SELECT w.earliest, w.latest FROM documents d,
             LATERAL economic_date_window(d.transaction_sequence, d.transaction_date, d.period_id) w
         WHERE d.id = $1",
    )
    .bind(document_id)
    .fetch_one(&mut *conn)
    .await?)
}

/// What the owner's date field offers: the current invoice date and the
/// range it may move to, or the plain reason it cannot move.
#[derive(Debug, Serialize)]
pub struct InvoiceDateWindow {
    pub invoice_date: Option<NaiveDate>,
    pub earliest: Option<NaiveDate>,
    pub latest: Option<NaiveDate>,
    pub refusal: Option<String>,
}

/// `GET /api/documents/{id}/corrections/date-window`, read without locks;
/// the correction itself rechecks everything under its locks.
pub async fn invoice_date_window(
    pool: &PgPool,
    document_id: &str,
) -> Result<InvoiceDateWindow, AppError> {
    let mut tx = pool.begin().await?;
    let header: Option<(Option<NaiveDate>, bool)> = sqlx::query_as(
        "SELECT transaction_date, status = 'posted' FROM documents
         WHERE id = $1 AND doc_type = 'sale'",
    )
    .bind(document_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((invoice_date, posted)) = header else {
        return Err(AppError::not_found("Invoice not found."));
    };
    let mut refusal = (!posted).then_some("Only a posted invoice can be edited.");
    if refusal.is_none() {
        let current = load_render_document(&mut tx, document_id).await?;
        if current.accepted_offer.is_some() {
            refusal = Some(
                "This invoice comes from a quote, order or trade-in, so its date cannot change.",
            );
        }
    }
    if refusal.is_none() {
        refusal = date_move_refusal(&mut tx, document_id).await?;
    }
    let (earliest, latest) = if refusal.is_none() {
        date_bounds(&mut tx, document_id).await?
    } else {
        (None, None)
    };
    if refusal.is_none() && earliest.is_none() {
        refusal = Some("This invoice's accounting period is closed, so its date cannot change.");
    }
    Ok(InvoiceDateWindow {
        invoice_date,
        earliest,
        latest,
        refusal: refusal.map(str::to_owned),
    })
}

struct Receivable {
    id: String,
    amount: Decimal,
    open_amount: Decimal,
    due_on: Option<NaiveDate>,
}

/// Every check and write, under the caller's owner/step-up locks. Lock order
/// follows sale posting: transaction-date cursor, credit truth, parties (id
/// order), the document row, its open period, then its subledger rows.
async fn correct_locked(
    tx: &mut Transaction<'_, Postgres>,
    actor_user_id: &str,
    business_id: Option<&str>,
    document_id: &str,
    request: &InvoiceCorrectionRequest,
    wanted: Wanted,
) -> Result<(), AppError> {
    // Sale posting order: chronology cursor (a date move may raise it), then
    // credit policy.
    sqlx::query("SELECT 1 FROM transaction_date_cursor WHERE singleton FOR UPDATE")
        .execute(&mut **tx)
        .await?;
    crate::domain::credit::lock_credit_truth(tx).await?;
    let current_party: Option<Option<String>> =
        sqlx::query_scalar("SELECT party_id FROM documents WHERE id = $1 AND doc_type = 'sale'")
            .bind(document_id)
            .fetch_optional(&mut **tx)
            .await?;
    let Some(current_party) = current_party else {
        return Err(AppError::not_found("Invoice not found."));
    };
    let mut party_ids: Vec<&str> = current_party
        .iter()
        .chain(wanted.facts.party_id.iter())
        .map(String::as_str)
        .collect();
    party_ids.sort_unstable();
    party_ids.dedup();
    sqlx::query("SELECT id FROM parties WHERE id = ANY($1) ORDER BY id FOR UPDATE")
        .bind(&party_ids)
        .fetch_all(&mut **tx)
        .await?;
    let header = sqlx::query(
        "SELECT d.status, d.party_id, d.period_id, d.originating_document_id,
                d.linked_document_id, d.transaction_date AS recorded_date,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS invoice_date,
                EXISTS (SELECT 1 FROM document_render_snapshots r WHERE r.document_id = d.id) AS sealed
         FROM documents d WHERE d.id = $1 FOR UPDATE",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    let status: String = header.try_get("status")?;
    let locked_party: Option<String> = header.try_get("party_id")?;
    if status != "posted" || !header.try_get::<bool, _>("sealed")? {
        return Err(refused("Only a posted invoice can be edited."));
    }
    if locked_party != current_party {
        // Another correction won the race between the two reads; report the
        // version it left, not the one this request expected.
        let current_version = load_render_document(tx, document_id)
            .await?
            .snapshot_version;
        return Err(AppError::version_conflict(current_version));
    }
    if let Some(period_id) = header.try_get::<Option<String>, _>("period_id")? {
        crate::domain::period::lock_open_period(tx, &period_id).await?;
    }
    let current = load_render_document(tx, document_id).await?;
    if current.snapshot_version != request.expected_snapshot_version {
        return Err(AppError::version_conflict(current.snapshot_version));
    }

    let built_on: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM documents dep
                        WHERE dep.id <> $1
                          AND (dep.originating_document_id = $1 OR dep.linked_document_id = $1))
             OR EXISTS (SELECT 1 FROM sale_credit_notes n
                        WHERE n.original_sale_id = $1 AND n.status <> 'cancelled')",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    if built_on {
        return Err(refused(
            "This invoice has a return, credit note or reversal, so it can no longer be edited.",
        ));
    }
    let entries = sqlx::query(
        "SELECT id, entry_kind, amount, open_amount, due_on FROM subledger_entries
         WHERE document_id = $1 ORDER BY id FOR UPDATE",
    )
    .bind(document_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut receivables = Vec::new();
    for row in &entries {
        if row.try_get::<String, _>("entry_kind")? != "receivable" {
            return Err(refused(
                "This invoice moved customer credit, so it can no longer be edited.",
            ));
        }
        receivables.push(Receivable {
            id: row.try_get("id")?,
            amount: row.try_get("amount")?,
            open_amount: row.try_get("open_amount")?,
            due_on: row.try_get("due_on")?,
        });
    }
    let allocated: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM allocations a JOIN subledger_entries se
                          ON se.id = a.source_entry_id OR se.id = a.target_entry_id
                        WHERE se.document_id = $1)",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    if allocated
        || receivables
            .iter()
            .any(|entry| entry.open_amount != entry.amount)
    {
        return Err(refused(
            "A payment or credit is recorded against this invoice, so it can no longer be edited.",
        ));
    }
    if receivables.len() > 1 {
        return Err(refused("This invoice cannot be edited."));
    }
    let receivable = receivables.first();

    let presentation = current.presentation.as_ref();
    let recorded_date: Option<NaiveDate> = header.try_get("recorded_date")?;
    let invoice_date: Option<NaiveDate> = header.try_get("invoice_date")?;
    let before = Facts {
        party_id: current_party.clone(),
        invoice_date: recorded_date,
        due_on: receivable.and_then(|entry| entry.due_on),
        customer_reference: presentation.and_then(|p| p.customer_reference.clone()),
        customer_notes: presentation.and_then(|p| p.customer_notes.clone()),
    };
    let accepted_offer = current.accepted_offer.is_some();
    let mut after = wanted.facts;
    let new_date = after
        .invoice_date
        .filter(|date| Some(*date) != invoice_date);
    after.invoice_date = new_date.or(recorded_date);
    // True when only the date move shifted the due date: its terms stay.
    let mut due_shifted = false;
    if let Some(new_date) = new_date {
        let refusal = if accepted_offer {
            Some("This invoice comes from a quote, order or trade-in, so its date cannot change.")
        } else {
            date_move_refusal(tx, document_id).await?
        };
        if let Some(message) = refusal {
            return Err(refused(message));
        }
        let (Some(earliest), Some(latest)) = date_bounds(tx, document_id).await? else {
            return Err(refused(
                "This invoice's accounting period is closed, so its date cannot change.",
            ));
        };
        if new_date < earliest || new_date > latest {
            return Err(AppError::validation(format!(
                "Choose an invoice date from {} to {}. It cannot move past other records, out of its accounting period or into the future.",
                display_date(earliest),
                display_date(latest)
            )));
        }
        // A due date that only moves with the invoice date keeps its payment
        // terms: either the owner left it alone (the server shifts it) or the
        // editor already shifted it by the same number of days.
        if let (Some(old_due), Some(wanted_due), Some(old_date)) =
            (before.due_on, after.due_on, invoice_date)
        {
            let shift = new_date - old_date;
            if wanted_due == old_due {
                after.due_on = Some(old_due + shift);
                due_shifted = true;
            } else if wanted_due - old_due == shift {
                due_shifted = true;
            }
        }
    }
    if before == after {
        return Err(AppError::validation("Nothing changed on this invoice."));
    }
    let party_changed = before.party_id != after.party_id;
    let date_changed = before.invoice_date != after.invoice_date;
    let due_changed = before.due_on != after.due_on;
    let terms_changed = due_changed && !due_shifted;
    let invoice_date = new_date.or(invoice_date);

    if party_changed {
        let new_party = match (&before.party_id, &after.party_id) {
            (Some(_), Some(new_party)) => new_party,
            (None, _) => {
                return Err(refused(
                    "A walk-in sale stays walk-in. Choose a customer only on a customer's invoice.",
                ));
            }
            (Some(_), None) => {
                return Err(refused(
                    "A customer's invoice keeps a customer. Choose another customer instead of walk-in.",
                ));
            }
        };
        if accepted_offer
            || header
                .try_get::<Option<String>, _>("originating_document_id")?
                .is_some()
            || header
                .try_get::<Option<String>, _>("linked_document_id")?
                .is_some()
        {
            return Err(refused(
                "This invoice comes from a quote or trade-in, so its customer cannot change.",
            ));
        }
        let tied: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM credit_limit_overrides WHERE document_id = $1)
                 OR EXISTS (SELECT 1 FROM sales_work_fulfillments WHERE sale_document_id = $1)",
        )
        .bind(document_id)
        .fetch_one(&mut **tx)
        .await?;
        if tied {
            return Err(refused(
                "This invoice is tied to its customer's order or credit approval, so its customer cannot change.",
            ));
        }
        // A sale paid at the till has no amount owed, so the allocation check
        // above misses it; moving it would credit the payment to someone else.
        let paid_at_till: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM recorded_settlements WHERE document_id = $1)
                 OR EXISTS (SELECT 1 FROM card_settlements WHERE document_id = $1)",
        )
        .bind(document_id)
        .fetch_one(&mut **tx)
        .await?;
        if paid_at_till {
            return Err(refused(
                "A payment is recorded against this invoice, so its customer cannot change.",
            ));
        }
        let customer: Option<(bool, bool)> =
            sqlx::query_as("SELECT is_customer, is_active FROM parties WHERE id = $1")
                .bind(new_party)
                .fetch_optional(&mut **tx)
                .await?;
        if customer != Some((true, true)) {
            return Err(AppError::validation("Choose an active customer."));
        }
        if let Some(entry) = receivable {
            crate::domain::credit::decide(tx, new_party, entry.open_amount, None, false).await?;
        }
    }
    let terms_days = if terms_changed {
        if accepted_offer {
            return Err(refused(
                "This invoice keeps the terms of the customer's accepted quote.",
            ));
        }
        if receivable.is_none() {
            return Err(AppError::validation(
                "Only an invoice on account has a due date.",
            ));
        }
        let (Some(due_on), Some(invoice_date)) = (after.due_on, invoice_date) else {
            return Err(AppError::validation("Choose a due date."));
        };
        let days = (due_on - invoice_date).num_days();
        if days < 0 {
            return Err(AppError::validation(
                "The due date cannot be before the invoice date.",
            ));
        }
        if days > i64::from(MAX_PAYMENT_TERMS_DAYS) {
            return Err(AppError::validation(
                "The due date must be within 3650 days of the invoice date.",
            ));
        }
        Some(i32::try_from(days).map_err(|_| AppError::internal())?)
    } else {
        None
    };

    let revision = next_revision(current.snapshot_version)?;
    let correction_id = new_id();
    let before_json = serde_json::to_value(&before).map_err(|_| AppError::internal())?;
    let after_json = serde_json::to_value(&after).map_err(|_| AppError::internal())?;
    sqlx::query(
        "INSERT INTO document_corrections
            (id, document_id, revision, corrected_by_user_id, reason, before_facts, after_facts)
         VALUES ($1,$2,$3,$4,$5,$6,$7)",
    )
    .bind(&correction_id)
    .bind(document_id)
    .bind(revision)
    .bind(actor_user_id)
    .bind(&wanted.reason)
    .bind(&before_json)
    .bind(&after_json)
    .execute(&mut **tx)
    .await?;
    sqlx::query("SELECT set_config('khanect.document_correction', $1, true)")
        .bind(&correction_id)
        .execute(&mut **tx)
        .await?;

    let mut next: RenderDocument = current.clone();
    next.snapshot_version = revision;
    if party_changed || date_changed {
        // One statement: the 0084 guard compares party and date together.
        sqlx::query(
            "UPDATE documents
             SET party_id = $2,
                 transaction_date = $3,
                 transaction_date_source = CASE WHEN $4 THEN 'explicit' ELSE transaction_date_source END
             WHERE id = $1",
        )
        .bind(document_id)
        .bind(&after.party_id)
        .bind(after.invoice_date)
        .bind(date_changed)
        .execute(&mut **tx)
        .await?;
    }
    if date_changed {
        for statement in [
            "UPDATE journals SET transaction_date = $2, transaction_date_source = 'explicit'
             WHERE document_id = $1",
            "UPDATE stock_cost_events SET transaction_date = $2, transaction_date_source = 'explicit'
             WHERE document_id = $1",
            "UPDATE recorded_settlements SET transaction_date = $2, transaction_date_source = 'explicit'
             WHERE document_id = $1",
        ] {
            sqlx::query(statement)
                .bind(document_id)
                .bind(after.invoice_date)
                .execute(&mut **tx)
                .await?;
        }
        next.transaction_date = after
            .invoice_date
            .map(|date| date.format("%Y-%m-%d").to_string());
        next.transaction_date_source = Some("explicit".to_owned());
    }
    if party_changed {
        sqlx::query(
            "UPDATE journal_lines SET party_id = $3
             WHERE journal_id IN (SELECT id FROM journals WHERE document_id = $1)
               AND party_id = $2",
        )
        .bind(document_id)
        .bind(&before.party_id)
        .bind(&after.party_id)
        .execute(&mut **tx)
        .await?;
        let identity: serde_json::Value = sqlx::query_scalar(
            "SELECT jsonb_build_object('name',p.display_name,
                        'address',NULLIF(to_jsonb(p)->>'address',''),
                        'phone',NULLIF(p.phone,''),'email',NULLIF(p.email,''),
                        'legal_name',NULLIF(to_jsonb(p)->>'legal_name',''),
                        'contact_name',NULLIF(to_jsonb(p)->>'contact_name',''))
                    || jsonb_strip_nulls(jsonb_build_object('entity_type',to_jsonb(p)->>'entity_type'))
             FROM parties p WHERE p.id = $1",
        )
        .bind(&after.party_id)
        .fetch_one(&mut **tx)
        .await?;
        next.party_id = after.party_id.clone();
        next.customer = Some(
            serde_json::from_value::<DocumentIdentity>(identity)
                .map_err(|_| AppError::internal())?,
        );
    }
    if let Some(entry) = receivable
        && (party_changed || due_changed)
    {
        sqlx::query(
            "UPDATE subledger_entries
             SET party_id = $2,
                 due_on = $3,
                 payment_terms_days_snapshot = CASE WHEN $5 THEN $4 ELSE payment_terms_days_snapshot END,
                 payment_terms_snapshot_source = CASE WHEN $5 THEN $6 ELSE payment_terms_snapshot_source END
             WHERE id = $1",
        )
        .bind(&entry.id)
        .bind(&after.party_id)
        .bind(after.due_on)
        .bind(terms_days)
        .bind(terms_changed)
        .bind(OWNER_CORRECTION_PROVENANCE)
        .execute(&mut **tx)
        .await?;
    }
    let new_due_on = after.due_on.map(|date| date.format("%Y-%m-%d").to_string());
    if terms_changed {
        next.terms = RenderTerms {
            payment_terms_days: terms_days,
            due_on: new_due_on,
            provenance: OWNER_CORRECTION_PROVENANCE.to_owned(),
        };
    } else if due_changed {
        next.terms.due_on = new_due_on;
    }
    next.presentation = (after.customer_reference.is_some() || after.customer_notes.is_some())
        .then(|| RenderPresentation {
            customer_reference: after.customer_reference.clone(),
            customer_notes: after.customer_notes.clone(),
        });
    let render_json = serde_json::to_value(&next).map_err(|_| AppError::internal())?;
    sqlx::query(
        "INSERT INTO document_render_revisions (document_id, revision, correction_id, render_document)
         VALUES ($1,$2,$3,$4)",
    )
    .bind(document_id)
    .bind(revision)
    .bind(&correction_id)
    .bind(&render_json)
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'document.correct', 'document', $3, $4)",
    )
    .bind(new_id())
    .bind(actor_user_id)
    .bind(document_id)
    .bind(serde_json::json!({
        "business_id": business_id,
        "correction_id": correction_id,
        "revision": revision,
        "reason": wanted.reason,
        "before": before_json,
        "after": after_json,
        "outstanding": receivable.map(|entry| money_string(entry.open_amount)),
        "prior_render_document_sha256": render_document_sha256(&current)?,
        "render_document_sha256": render_document_sha256(&next)?,
    }))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Runs the correction once per idempotency key: a replay with the same key
/// and facts returns without writing, and the same key with other facts is
/// refused.
async fn correct_once(
    tx: &mut Transaction<'_, Postgres>,
    actor_user_id: &str,
    business_id: Option<&str>,
    document_id: &str,
    request: &InvoiceCorrectionRequest,
    wanted: Wanted,
) -> Result<(), AppError> {
    let hash = request_hash(document_id, request.expected_snapshot_version, &wanted);
    if lock_idempotency(tx, actor_user_id, &request.idempotency_key, &hash)
        .await?
        .is_some()
    {
        return Ok(());
    }
    correct_locked(tx, actor_user_id, business_id, document_id, request, wanted).await?;
    record_idempotency(
        tx,
        actor_user_id,
        &request.idempotency_key,
        &hash,
        document_id,
        None,
    )
    .await
}

/// Managed business: owner (canonical admin) with current-password or Google
/// step-up, under the business_access lock order, then the invoice locks.
pub async fn correct_managed(
    actor: &ManagedActor,
    document_id: &str,
    request: InvoiceCorrectionRequest,
) -> Result<(), AppError> {
    let wanted = parse_request(&request)?;
    let proof = crate::domain::business_access::step_up(
        &actor.control,
        &actor.meta.identity_id,
        &request.current_password,
        request.google_confirmation.as_deref(),
    )
    .await?;
    let mut tx = actor.pool.begin().await?;
    crate::domain::business_access::lock_actor(&mut tx, actor, &[], true, Some(&proof)).await?;
    correct_once(
        &mut tx,
        &actor.meta.actor_user_id,
        Some(&actor.meta.business_id),
        document_id,
        &request,
        wanted,
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Legacy business: the owner, current password verified before the
/// transaction and rechecked unchanged under the owner's auth lock.
pub async fn correct_legacy(
    pool: &PgPool,
    actor: &AuthUser,
    document_id: &str,
    request: InvoiceCorrectionRequest,
) -> Result<(), AppError> {
    if actor.role != Role::Owner {
        return Err(AppError::forbidden());
    }
    let wanted = parse_request(&request)?;
    let password = request.current_password.clone();
    if password.is_empty() || password.len() > 2048 {
        return Err(AppError::unauthenticated());
    }
    let stored_hash: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1 AND is_active")
            .bind(&actor.id)
            .fetch_optional(pool)
            .await?;
    let Some(stored_hash) = stored_hash else {
        return Err(AppError::unauthenticated());
    };
    // Wrong tries count on the re-entry throttle, keyed like the legacy
    // staff-permissions check (BE-10).
    if !crate::auth::credentials::verify_reentry_bounded(
        pool,
        &format!("user:{}", actor.id),
        password,
        stored_hash.clone(),
    )
    .await?
    {
        return Err(AppError::unauthenticated());
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("user-auth:{}", actor.id))
        .execute(&mut *tx)
        .await?;
    let live: Option<(String, String, bool)> =
        sqlx::query_as("SELECT password_hash, role, is_active FROM users WHERE id = $1 FOR SHARE")
            .bind(&actor.id)
            .fetch_optional(&mut *tx)
            .await?;
    match live {
        Some((hash, role, true)) if hash == stored_hash && role == Role::Owner.as_str() => {}
        _ => return Err(AppError::unauthenticated()),
    }
    correct_once(&mut tx, &actor.id, None, document_id, &request, wanted).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> InvoiceCorrectionRequest {
        InvoiceCorrectionRequest {
            expected_snapshot_version: 1,
            party_id: Some(" party-1 ".into()),
            invoice_date: None,
            due_on: Some("2026-11-01".into()),
            customer_reference: Some("  PO-7 ".into()),
            customer_notes: Some("   ".into()),
            reason: " Wrong customer chosen ".into(),
            current_password: String::new(),
            google_confirmation: None,
            idempotency_key: "correction-1".into(),
        }
    }

    #[test]
    fn idempotency_key_is_required_and_proof_stays_out_of_the_hash() {
        let mut missing = request();
        missing.idempotency_key = "  ".into();
        assert_eq!(
            parse_request(&missing).err().map(|e| e.code),
            Some("validation_failed")
        );
        let mut long = request();
        long.idempotency_key = "k".repeat(81);
        assert!(parse_request(&long).is_err());
        let hash = |document_id: &str, request: &InvoiceCorrectionRequest| {
            let wanted = parse_request(request).expect("valid request");
            request_hash(document_id, request.expected_snapshot_version, &wanted)
        };
        let first = request();
        let mut retried = request();
        retried.current_password = "secret".into();
        retried.google_confirmation = Some("google".into());
        retried.reason = format!("  {}  ", retried.reason);
        assert_eq!(hash("doc-1", &first), hash("doc-1", &retried));
        assert_ne!(hash("doc-1", &first), hash("doc-2", &first));
        let mut other = request();
        other.reason = "Another reason".into();
        assert_ne!(hash("doc-1", &first), hash("doc-1", &other));
    }

    #[test]
    fn first_correction_of_an_unversioned_sale_is_revision_two() {
        assert_eq!(next_revision(0).ok(), Some(2));
        assert_eq!(next_revision(1).ok(), Some(2));
        assert_eq!(next_revision(2).ok(), Some(3));
        assert!(next_revision(i32::MAX).is_err());
    }

    #[test]
    fn request_values_are_trimmed_and_blank_means_none() {
        let wanted = parse_request(&request()).expect("valid");
        assert_eq!(wanted.reason, "Wrong customer chosen");
        assert_eq!(wanted.facts.party_id.as_deref(), Some("party-1"));
        assert_eq!(wanted.facts.due_on, NaiveDate::from_ymd_opt(2026, 11, 1));
        assert_eq!(wanted.facts.customer_reference.as_deref(), Some("PO-7"));
        assert_eq!(wanted.facts.customer_notes, None);
    }

    #[test]
    fn invoice_date_is_optional_and_strict() {
        assert_eq!(
            parse_request(&request()).expect("valid").facts.invoice_date,
            None
        );
        let mut moved = request();
        moved.invoice_date = Some("2026-10-12".into());
        assert_eq!(
            parse_request(&moved).expect("valid").facts.invoice_date,
            NaiveDate::from_ymd_opt(2026, 10, 12)
        );
        for bad in ["2026-10-1", "12/10/2026", "2026-02-30", " 2026-10-12"] {
            moved.invoice_date = Some(bad.into());
            assert!(parse_request(&moved).is_err(), "{bad}");
        }
        assert_eq!(
            display_date(NaiveDate::from_ymd_opt(2026, 10, 2).expect("date")),
            "2 Oct 2026"
        );
    }

    #[test]
    fn reason_and_dates_are_bounded() {
        let mut blank = request();
        blank.reason = "  ".into();
        assert_eq!(
            parse_request(&blank).err().map(|e| e.code),
            Some("validation_failed")
        );
        let mut long = request();
        long.reason = "x".repeat(MAX_CORRECTION_REASON_CHARS + 1);
        assert!(parse_request(&long).is_err());
        let mut date = request();
        date.due_on = Some("2026-11-1".into());
        assert!(parse_request(&date).is_err());
        let mut party = request();
        party.party_id = Some("p".repeat(129));
        let error = parse_request(&party).err().expect("too long");
        assert_eq!(error.code, "validation_failed");
        assert_eq!(error.message, "Choose an active customer.");
    }
}

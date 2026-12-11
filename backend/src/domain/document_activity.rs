//! Read-only activity timelines (round 2, R2-BB) for sale invoices and quotes.
//! Every event is derived from facts that already exist (documents, drafts,
//! fulfillments, allocations, delivery/artifact history, reminders, share
//! links and quote audit rows). No cost, journal, memo or payload dump is
//! returned; related-document links are omitted when the viewer's role may not
//! open that document type.

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::auth::extract::Role;
use crate::error::AppError;
use crate::money::money_string;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ActivityEvent {
    pub at: DateTime<Utc>,
    pub kind: &'static str,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Related document the viewer may open (receipt, return, invoice).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_id: Option<String>,
    /// The quote an invoice was made from (its `posted` event only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work_item_id: Option<String>,
}

fn event(
    at: DateTime<Utc>,
    kind: &'static str,
    label: impl Into<String>,
    actor_name: Option<String>,
    detail: Option<String>,
) -> ActivityEvent {
    ActivityEvent {
        at,
        kind,
        label: label.into(),
        actor_name,
        detail,
        document_id: None,
        work_item_id: None,
    }
}

/// An amount in the shop's book currency, e.g. `QAR 12.50`.
fn book_amount(amount: Decimal) -> String {
    format!("{} {}", crate::money::book_currency(), money_string(amount))
}

/// Customer-facing wording for an S5 delivery state.
pub fn delivery_state_label(status: &str) -> &'static str {
    match status {
        "queued" | "rendering" | "ready" | "dispatching" | "retry" => "Queued",
        "provider_accepted" => "Sent",
        "delivered_confirmed" => "Delivered",
        "bounced" => "Bounced",
        "failed" => "Failed",
        "uncertain" => "Delivery uncertain",
        "suppressed" => "Not sent",
        _ => "Unknown",
    }
}

fn template_label(template: &str, paper: &str) -> String {
    let template = if template == "detailed" {
        "Detailed"
    } else {
        "Simple"
    };
    let paper = match paper {
        "a5" => "A5",
        "thermal" => "80 mm",
        _ => "A4",
    };
    format!("{template} · {paper}")
}

/// The owner's reason for a correction is an internal note: cashiers see that
/// the invoice changed, not why.
fn correction_detail(role: Role, reason: &str) -> Option<String> {
    (role != Role::Cashier).then(|| format!("Reason: {reason}"))
}

fn may_link(role: Role, doc_type: &str) -> bool {
    role != Role::Cashier || crate::http::business::cashier_may_view_doc(doc_type)
}

/// Stable chronological order (oldest first); equal timestamps keep the
/// derivation order, which follows the document lifecycle.
fn ordered(mut events: Vec<ActivityEvent>) -> Vec<ActivityEvent> {
    events.sort_by_key(|event| event.at);
    events
}

pub async fn invoice_activity(
    pool: &PgPool,
    document_id: &str,
    role: Role,
) -> Result<Vec<ActivityEvent>, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let invoice = sqlx::query(concat!(
        "SELECT d.doc_type, d.doc_number, d.posted_at, d.created_at, ",
        crate::staff_name_sql!("u."),
        " AS actor_name,
                (SELECT COALESCE(SUM(CASE WHEN dl.line_kind = 'account'
                     THEN -dl.line_amount ELSE dl.line_amount END), 0)
                 FROM document_lines dl WHERE dl.document_id = d.id) AS total
         FROM documents d LEFT JOIN users u ON u.id = d.posted_by_user_id WHERE d.id = $1"
    ))
    .bind(document_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Invoice not found."))?;
    if invoice.try_get::<String, _>("doc_type")? != "sale" {
        return Err(AppError::not_found("Invoice not found."));
    }
    let mut events = Vec::new();

    let draft = sqlx::query(concat!(
        "SELECT dr.created_at, ",
        crate::staff_name_sql!("u."),
        " AS actor_name FROM invoice_drafts dr
         LEFT JOIN users u ON u.id = dr.created_by_user_id WHERE dr.consumed_document_id = $1"
    ))
    .bind(document_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(row) = &draft {
        events.push(event(
            row.try_get("created_at")?,
            "draft_created",
            "Draft started",
            row.try_get("actor_name")?,
            None,
        ));
    }
    let quote = sqlx::query(
        "SELECT w.id, w.work_number FROM sales_work_fulfillments f
         JOIN sales_work_items w ON w.id = f.work_item_id WHERE f.sale_document_id = $1",
    )
    .bind(document_id)
    .fetch_optional(&mut *tx)
    .await?;
    let mut posted_detail = vec![format!("Total {}", book_amount(invoice.try_get("total")?))];
    if draft.is_some() {
        posted_detail.push("from a saved draft".into());
    }
    if let Some(row) = &quote {
        posted_detail.push(format!(
            "from quote {}",
            row.try_get::<String, _>("work_number")?
        ));
    }
    let posted_at: Option<DateTime<Utc>> = invoice.try_get("posted_at")?;
    let mut posted = event(
        posted_at.unwrap_or(invoice.try_get("created_at")?),
        "posted",
        format!(
            "Invoice {} saved",
            invoice.try_get::<String, _>("doc_number")?
        ),
        invoice.try_get("actor_name")?,
        Some(posted_detail.join(" · ")),
    );
    if let Some(row) = &quote {
        posted.work_item_id = Some(row.try_get("id")?);
    }
    events.push(posted);

    // Owner corrections (0084): what changed and why, newest last.
    let corrections = sqlx::query(concat!(
        "SELECT c.created_at, c.reason, c.before_facts, c.after_facts, ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM document_corrections c LEFT JOIN users u ON u.id = c.corrected_by_user_id
         WHERE c.document_id = $1 ORDER BY c.revision"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for row in corrections {
        let before: serde_json::Value = row.try_get("before_facts")?;
        let after: serde_json::Value = row.try_get("after_facts")?;
        let changed: Vec<&str> = [
            ("party_id", "customer"),
            ("invoice_date", "invoice date"),
            ("due_on", "due date"),
            ("customer_reference", "customer reference"),
            ("customer_notes", "notes"),
        ]
        .into_iter()
        .filter(|(key, _)| before.get(key) != after.get(key))
        .map(|(_, label)| label)
        .collect();
        let reason: String = row.try_get("reason")?;
        events.push(event(
            row.try_get("created_at")?,
            "corrected",
            if changed.is_empty() {
                "Invoice edited".to_owned()
            } else {
                format!("Changed {}", changed.join(", "))
            },
            row.try_get("actor_name")?,
            correction_detail(role, &reason),
        ));
    }

    // Staff PDF generation (each authorized artifact request).
    for row in sqlx::query(concat!(
        "SELECT r.created_at, a.template, a.paper, ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM document_artifact_requests r
         JOIN document_artifacts a ON a.id = r.artifact_id AND a.document_id = r.document_id
         LEFT JOIN users u ON u.id = r.actor_id
         WHERE r.document_id = $1 ORDER BY r.created_at LIMIT 200"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?
    {
        events.push(event(
            row.try_get("created_at")?,
            "pdf_generated",
            "PDF generated",
            row.try_get("actor_name")?,
            Some(template_label(
                &row.try_get::<String, _>("template")?,
                &row.try_get::<String, _>("paper")?,
            )),
        ));
    }
    // Invoice emails (reminders are listed from their own records below).
    for row in sqlx::query(concat!(
        "SELECT dd.created_at, dd.recipient_email, dd.status, ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM document_deliveries dd LEFT JOIN users u ON u.id = dd.actor_id
         WHERE dd.document_id = $1 AND dd.purpose = 'document'
         ORDER BY dd.created_at LIMIT 200"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?
    {
        events.push(event(
            row.try_get("created_at")?,
            "emailed",
            format!(
                "Emailed to {}",
                row.try_get::<String, _>("recipient_email")?
            ),
            row.try_get("actor_name")?,
            Some(delivery_state_label(&row.try_get::<String, _>("status")?).to_owned()),
        ));
    }
    for row in sqlx::query(concat!(
        "SELECT r.created_at, r.recipient_email, r.outstanding_amount, dd.status,
                ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM invoice_payment_reminders r
         LEFT JOIN document_deliveries dd ON dd.id = r.delivery_id
         LEFT JOIN users u ON u.id = r.created_by_user_id
         WHERE r.document_id = $1 ORDER BY r.created_at LIMIT 200"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let status: Option<String> = row.try_get("status")?;
        events.push(event(
            row.try_get("created_at")?,
            "reminder_sent",
            format!(
                "Payment reminder to {}",
                row.try_get::<String, _>("recipient_email")?
            ),
            row.try_get("actor_name")?,
            Some(format!(
                "Outstanding {} · {}",
                book_amount(row.try_get("outstanding_amount")?),
                delivery_state_label(status.as_deref().unwrap_or("queued"))
            )),
        ));
    }
    for row in sqlx::query(concat!(
        "SELECT l.created_at, l.expires_at, l.revoked_at, l.first_viewed_at, l.last_viewed_at,
                l.view_count, l.last_downloaded_at, l.download_count,
                ",
        crate::staff_name_sql!("creator."),
        " AS creator_name, ",
        crate::staff_name_sql!("revoker."),
        " AS revoker_name
         FROM invoice_share_links l
         LEFT JOIN users creator ON creator.id = l.created_by_user_id
         LEFT JOIN users revoker ON revoker.id = l.revoked_by_user_id
         WHERE l.document_id = $1 ORDER BY l.created_at LIMIT 100"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let expires_at: DateTime<Utc> = row.try_get("expires_at")?;
        events.push(event(
            row.try_get("created_at")?,
            "public_link_created",
            "Public link created",
            row.try_get("creator_name")?,
            Some(format!("Expires {}", expires_at.format("%Y-%m-%d"))),
        ));
        if let Some(first) = row.try_get::<Option<DateTime<Utc>>, _>("first_viewed_at")? {
            let count: i32 = row.try_get("view_count")?;
            events.push(event(
                first,
                "public_link_viewed",
                "Customer viewed the invoice",
                None,
                Some(if count == 1 {
                    "Viewed once".to_owned()
                } else {
                    let last: DateTime<Utc> = row.try_get("last_viewed_at")?;
                    format!(
                        "Viewed {count} times, last {}",
                        last.format("%Y-%m-%d %H:%M UTC")
                    )
                }),
            ));
        }
        if let Some(last) = row.try_get::<Option<DateTime<Utc>>, _>("last_downloaded_at")? {
            let count: i32 = row.try_get("download_count")?;
            events.push(event(
                last,
                "public_pdf_downloaded",
                "Customer downloaded the PDF",
                None,
                Some(format!("Downloads: {count}")),
            ));
        }
        if let Some(revoked) = row.try_get::<Option<DateTime<Utc>>, _>("revoked_at")? {
            events.push(event(
                revoked,
                "public_link_revoked",
                "Public link revoked",
                row.try_get("revoker_name")?,
                None,
            ));
        }
    }
    // Allocations against this invoice's receivable. Credits from returns,
    // credit notes and reversals are reported on their own documents below.
    // Credit used later is allocated under an internal apply document
    // (`deposit_apply` journal); the event names and links the deposit or
    // credit note the credit came from instead.
    for row in sqlx::query(concat!(
        "SELECT a.created_at, a.amount, src.id AS source_document_id, src.doc_type,
                src.doc_number, se.entry_kind AS source_kind, ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM allocations a
         JOIN subledger_entries target ON target.id = a.target_entry_id
         JOIN subledger_entries se ON se.id = a.source_entry_id
         LEFT JOIN documents ad ON ad.id = a.document_id
         LEFT JOIN documents src ON src.id = CASE
             WHEN ad.originating_document_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM journals j
                 WHERE j.document_id = ad.id AND j.source = 'deposit_apply')
             THEN ad.originating_document_id
             ELSE ad.id END
         LEFT JOIN users u ON u.id = a.created_by_user_id
         WHERE target.document_id = $1 AND target.entry_kind = 'receivable'
           AND COALESCE(ad.doc_type, '') NOT IN ('sale_return', 'sale_credit_note', 'reversal')
         ORDER BY a.created_at, a.id LIMIT 500"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let doc_type: Option<String> = row.try_get("doc_type")?;
        let source_kind: String = row.try_get("source_kind")?;
        let source_document: Option<String> = row.try_get("source_document_id")?;
        let (kind, label) = match (doc_type.as_deref(), source_kind.as_str()) {
            (Some("sale_credit_note"), _) => ("credit_applied", "Credit applied"),
            (Some("customer_deposit"), _) | (_, "customer_deposit") => {
                ("deposit_applied", "Customer deposit applied")
            }
            (Some("customer_receipt"), _) => ("payment_received", "Payment received"),
            _ => ("credit_applied", "Credit applied"),
        };
        let mut detail = book_amount(row.try_get("amount")?);
        let same_invoice = source_document.as_deref() == Some(document_id);
        if let (Some(number), false) = (
            row.try_get::<Option<String>, _>("doc_number")?,
            same_invoice,
        ) {
            detail.push_str(&format!(" · {number}"));
        }
        let mut item = event(
            row.try_get("created_at")?,
            kind,
            label,
            row.try_get("actor_name")?,
            Some(detail),
        );
        if let (Some(id), Some(doc_type)) = (source_document, doc_type.as_deref())
            && id != document_id
            && may_link(role, doc_type)
        {
            item.document_id = Some(id);
        }
        events.push(item);
    }
    // Returns, credit notes and reversal recorded against this invoice.
    for row in sqlx::query(concat!(
        "SELECT d.id, d.doc_type, d.doc_number, COALESCE(d.posted_at, d.created_at) AS at,
                ",
        crate::staff_name_sql!("u."),
        " AS actor_name, cn.amount AS credit_amount,
                (SELECT COALESCE(SUM(a.amount), 0) FROM allocations a
                 JOIN subledger_entries target ON target.id = a.target_entry_id
                 WHERE a.document_id = d.id AND target.document_id = $1) AS applied
         FROM documents d
         LEFT JOIN users u ON u.id = d.posted_by_user_id
         LEFT JOIN sale_credit_notes cn ON cn.issued_document_id = d.id
         WHERE d.status = 'posted'
           AND ((d.originating_document_id = $1
                 AND d.doc_type IN ('sale_return', 'sale_credit_note', 'reversal'))
                OR d.id IN (SELECT issued_document_id FROM sale_credit_notes
                            WHERE original_sale_id = $1 AND issued_document_id IS NOT NULL))
         ORDER BY at, d.id"
    ))
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let doc_type: String = row.try_get("doc_type")?;
        let number: String = row.try_get("doc_number")?;
        let applied: Decimal = row.try_get("applied")?;
        let (kind, label) = match doc_type.as_str() {
            "sale_return" => ("return_posted", format!("Return {number} saved")),
            "sale_credit_note" => ("credit_note_issued", format!("Credit note {number} issued")),
            _ => ("reversed", format!("Invoice cancelled by {number}")),
        };
        let mut detail = Vec::new();
        if let Some(amount) = row.try_get::<Option<Decimal>, _>("credit_amount")? {
            detail.push(format!("Credit {}", book_amount(amount)));
        }
        if applied > Decimal::ZERO {
            detail.push(format!("{} applied to this invoice", book_amount(applied)));
        }
        let mut item = event(
            row.try_get("at")?,
            kind,
            label,
            row.try_get("actor_name")?,
            (!detail.is_empty()).then(|| detail.join(" · ")),
        );
        if may_link(role, &doc_type) {
            item.document_id = Some(row.try_get("id")?);
        }
        events.push(item);
    }
    tx.commit().await?;
    Ok(ordered(events))
}

pub async fn quote_activity(
    pool: &PgPool,
    work_id: &str,
    role: Role,
) -> Result<Vec<ActivityEvent>, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let work = sqlx::query(concat!(
        "SELECT w.kind, w.work_number, w.created_at, ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM sales_work_items w LEFT JOIN users u ON u.id = w.created_by_user_id WHERE w.id = $1"
    ))
    .bind(work_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Quote not found."))?;
    if work.try_get::<String, _>("kind")? == "held_cart" {
        return Err(AppError::not_found("Quote not found."));
    }
    let mut events = Vec::new();
    let mut saw_create = false;
    for row in sqlx::query(
        concat!("SELECT ae.occurred_at, ae.action, ", crate::staff_name_sql!("u."), " AS actor_name,
                ae.payload->>'revision_id' AS revision_id, ae.payload->>'reason' AS reason,
                ae.payload->>'document_id' AS document_id, ae.payload->>'channel' AS channel,
                rev.revision_number, d.doc_number, d.doc_type,
                declined.reason AS decline_reason, declined.recipient_email AS decline_recipient,
                approval.actor_kind AS approval_actor_kind
         FROM audit_events ae
         LEFT JOIN users u ON u.id = ae.actor_user_id
         LEFT JOIN quote_revisions rev ON rev.id = ae.payload->>'revision_id'
         LEFT JOIN documents d ON d.id = ae.payload->>'document_id'
         LEFT JOIN quote_decline_receipts declined ON declined.revision_id = ae.payload->>'revision_id'
              AND ae.action = 'quote.decline'
         LEFT JOIN quote_approval_receipts approval ON approval.revision_id = ae.payload->>'revision_id'
              AND ae.action = 'quote.approve'
         WHERE ae.entity_type = 'sales_work_item' AND ae.entity_id = $1
           AND ae.action IN ('sales_work.create','sales_work.issue','quote.revision.issue',
                             'quote.approve','sales_work.accept','quote.decline','quote.revise',
                             'quote.grant.revoke','sales_work.cancel','sales_work.fulfill',
                             'quote.grant.create','quote.expire')
           -- Emailed links show as sends from their delivery rows instead.
           AND (ae.action <> 'quote.grant.create' OR ae.payload->>'channel' IN ('whatsapp','link'))
         ORDER BY ae.occurred_at, ae.id LIMIT 500"),
    )
    .bind(work_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let at: DateTime<Utc> = row.try_get("occurred_at")?;
        let actor: Option<String> = row.try_get("actor_name")?;
        let revision: Option<i32> = row.try_get("revision_number")?;
        let revision_detail = revision.map(|number| format!("Revision {number}"));
        let action: String = row.try_get("action")?;
        let item = match action.as_str() {
            "sales_work.create" => {
                saw_create = true;
                event(at, "created", "Quote created", actor, None)
            }
            "sales_work.issue" => event(at, "issued", "Quote issued", actor, None),
            "quote.revision.issue" => event(at, "issued", "Quote issued", actor, revision_detail),
            "quote.approve" | "sales_work.accept" => {
                let customer = row
                    .try_get::<Option<String>, _>("approval_actor_kind")?
                    .as_deref()
                    == Some("customer_recipient");
                event(
                    at,
                    "accepted",
                    if customer {
                        "Accepted by customer"
                    } else {
                        "Accepted"
                    },
                    actor,
                    revision_detail,
                )
            }
            "quote.decline" => {
                let mut detail = Vec::new();
                if let Some(email) = row.try_get::<Option<String>, _>("decline_recipient")? {
                    detail.push(email);
                }
                if let Some(reason) = row.try_get::<Option<String>, _>("decline_reason")? {
                    detail.push(format!("Reason: {reason}"));
                }
                event(
                    at,
                    "declined",
                    "Declined by customer",
                    None,
                    (!detail.is_empty()).then(|| detail.join(" · ")),
                )
            }
            "quote.revise" => event(
                at,
                "revised",
                "Quote revised",
                actor,
                row.try_get::<Option<String>, _>("reason")?
                    .map(|reason| format!("Reason: {reason}")),
            ),
            "quote.grant.create" => event(
                at,
                "link_shared",
                match row.try_get::<Option<String>, _>("channel")?.as_deref() {
                    Some("whatsapp") => "Shared on WhatsApp",
                    _ => "Link created",
                },
                actor,
                revision_detail,
            ),
            "quote.grant.revoke" => event(at, "link_revoked", "Customer link revoked", actor, None),
            "sales_work.cancel" => event(at, "cancelled", "Quote cancelled", actor, None),
            "quote.expire" => event(at, "expired", "Marked expired", actor, revision_detail),
            "sales_work.fulfill" => {
                let number: Option<String> = row.try_get("doc_number")?;
                let mut item = event(
                    at,
                    "converted",
                    match &number {
                        Some(number) => format!("Converted to invoice {number}"),
                        None => "Converted to invoice".to_owned(),
                    },
                    actor,
                    None,
                );
                if let (Some(id), Some(doc_type)) = (
                    row.try_get::<Option<String>, _>("document_id")?,
                    row.try_get::<Option<String>, _>("doc_type")?,
                ) && may_link(role, &doc_type)
                {
                    item.document_id = Some(id);
                }
                item
            }
            _ => continue,
        };
        events.push(item);
    }
    if !saw_create {
        events.push(event(
            work.try_get("created_at")?,
            "created",
            "Quote created",
            work.try_get("actor_name")?,
            None,
        ));
    }
    // Customer link openings (0136): one event per link at its first
    // opening, with how often and when it was last opened.
    for row in sqlx::query(
        "SELECT v.first_viewed_at, v.last_viewed_at, v.view_count, qr.revision_number
         FROM quote_grant_views v
         JOIN quote_resource_grants g ON g.id = v.grant_id
         JOIN quote_revisions qr ON qr.id = g.revision_id
         WHERE g.work_item_id = $1
         ORDER BY v.first_viewed_at, v.grant_id LIMIT 200",
    )
    .bind(work_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let count: i32 = row.try_get("view_count")?;
        let last: DateTime<Utc> = row.try_get("last_viewed_at")?;
        let mut detail = vec![format!(
            "Revision {}",
            row.try_get::<i32, _>("revision_number")?
        )];
        if count > 1 {
            detail.push(format!(
                "Opened {count} times, last {}",
                last.format("%Y-%m-%d %H:%M UTC")
            ));
        }
        events.push(event(
            row.try_get("first_viewed_at")?,
            "quote_viewed",
            "Viewed by customer",
            None,
            Some(detail.join(" · ")),
        ));
    }
    for row in sqlx::query(concat!(
        "SELECT dd.created_at, dd.recipient_email, dd.status, dd.quote_revision,
                ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM document_deliveries dd LEFT JOIN users u ON u.id = dd.actor_id
         WHERE dd.document_id = $1 AND dd.purpose = 'quote_approval'
         ORDER BY dd.created_at LIMIT 200"
    ))
    .bind(work_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let revision: Option<i32> = row.try_get("quote_revision")?;
        let mut detail =
            vec![delivery_state_label(&row.try_get::<String, _>("status")?).to_owned()];
        if let Some(number) = revision {
            detail.insert(0, format!("Revision {number}"));
        }
        events.push(event(
            row.try_get("created_at")?,
            "sent",
            format!("Sent to {}", row.try_get::<String, _>("recipient_email")?),
            row.try_get("actor_name")?,
            Some(detail.join(" · ")),
        ));
    }
    for row in sqlx::query(concat!(
        "SELECT r.created_at, a.template, a.paper, a.snapshot_version, ",
        crate::staff_name_sql!("u."),
        " AS actor_name
         FROM document_artifact_requests r
         JOIN document_artifacts a ON a.id = r.artifact_id AND a.document_id = r.document_id
         LEFT JOIN users u ON u.id = r.actor_id
         WHERE r.document_id = $1 ORDER BY r.created_at LIMIT 200"
    ))
    .bind(work_id)
    .fetch_all(&mut *tx)
    .await?
    {
        let version: i32 = row.try_get("snapshot_version")?;
        events.push(event(
            row.try_get("created_at")?,
            "pdf_generated",
            "PDF generated",
            row.try_get("actor_name")?,
            Some(format!(
                "Revision {version} · {}",
                template_label(
                    &row.try_get::<String, _>("template")?,
                    &row.try_get::<String, _>("paper")?
                )
            )),
        ));
    }
    tx.commit().await?;
    Ok(ordered(events))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activity_orders_chronologically_and_keeps_lifecycle_ties() {
        let t = |s: i64| DateTime::<Utc>::from_timestamp(1_800_000_000 + s, 0).unwrap();
        let events = ordered(vec![
            event(t(5), "emailed", "b", None, None),
            event(t(1), "draft_created", "a", None, None),
            event(t(5), "pdf_generated", "c", None, None),
        ]);
        let kinds: Vec<_> = events.iter().map(|event| event.kind).collect();
        assert_eq!(kinds, ["draft_created", "emailed", "pdf_generated"]);
        let json = serde_json::to_value(&events[0]).unwrap();
        assert!(json.get("actor_name").is_none());
        assert!(json.get("document_id").is_none());
    }

    #[test]
    fn delivery_states_use_customer_wording() {
        assert_eq!(delivery_state_label("provider_accepted"), "Sent");
        assert_eq!(delivery_state_label("retry"), "Queued");
        assert_eq!(delivery_state_label("suppressed"), "Not sent");
        assert_eq!(template_label("detailed", "thermal"), "Detailed · 80 mm");
    }

    #[test]
    fn cashier_links_follow_document_visibility() {
        assert!(may_link(Role::Cashier, "customer_receipt"));
        assert!(!may_link(Role::Cashier, "sale_credit_note"));
        assert!(may_link(Role::Accountant, "sale_credit_note"));
    }

    #[test]
    fn cashiers_do_not_see_correction_reasons() {
        assert_eq!(correction_detail(Role::Cashier, "Wrong customer"), None);
        assert_eq!(
            correction_detail(Role::Accountant, "Wrong customer").as_deref(),
            Some("Reason: Wrong customer")
        );
        assert_eq!(
            correction_detail(Role::Owner, "Wrong customer").as_deref(),
            Some("Reason: Wrong customer")
        );
    }
}

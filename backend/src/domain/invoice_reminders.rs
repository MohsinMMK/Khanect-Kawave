//! Staff payment reminder emails (round 2, R2-BB). A reminder is one staff
//! request that queues an ordinary document delivery (purpose `reminder`)
//! with the invoice PDF attached. Nothing is scheduled or recurring; nothing
//! posts. The dispatch guard rechecks live payment facts immediately before
//! the provider call and suppresses outdated reminders.

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::document_delivery::contract::{
    ArtifactSelection, DeliveryRequest, DeliveryResult, Paper, RecipientSnapshot, Template,
};
use crate::document_delivery::repository::{Claim, DeliveryAccess, enqueue_payment_reminder};
use crate::document_delivery::service::{GuardDecision, PreparedMessage};
use crate::domain::invoice_links::{live_payment_tx, load_pdf_selection};
use crate::domain::ledger::document_snapshot::load_render_document;
use crate::domain::ledger::{hash_payload, require_idempotency_key};
use crate::domain::sales_work::quote_approval::normalize_recipient;
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

/// One reminder per invoice and recipient within this window.
pub const REMINDER_COOLDOWN_MINUTES: i64 = 60;
pub const MAX_MESSAGE_CHARS: usize = 1000;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReminderRequest {
    pub idempotency_key: String,
    pub recipient_email: String,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReminderView {
    pub id: String,
    pub document_id: String,
    pub delivery_id: String,
    pub recipient_email: String,
    pub outstanding_amount: String,
    pub due_on: Option<NaiveDate>,
    pub message: Option<String>,
    pub created_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
    /// Current S5 delivery state (`queued`, `provider_accepted`, `suppressed`…).
    pub delivery_status: String,
    pub replayed: bool,
}

fn not_eligible(message: &str) -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "reminder_not_eligible",
        message.to_owned(),
    )
}

/// Trimmed, blank → none, at most 1000 characters, newlines only.
pub fn normalize_message(message: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(message) = message else {
        return Ok(None);
    };
    let message = message.replace("\r\n", "\n");
    let message = message.trim();
    if message.is_empty() {
        return Ok(None);
    }
    if message.chars().count() > MAX_MESSAGE_CHARS
        || message.chars().any(|c| c.is_control() && c != '\n')
    {
        return Err(AppError::validation(
            "The message must be at most 1000 characters.",
        ));
    }
    Ok(Some(message.to_owned()))
}

pub struct ReminderText {
    pub subject: String,
    pub body: String,
}

/// Plain-text template: invoice number, outstanding amount and due date.
pub fn reminder_text(
    business_name: &str,
    customer_name: Option<&str>,
    invoice_number: &str,
    outstanding: Decimal,
    due_on: Option<NaiveDate>,
    business_date: NaiveDate,
    message: Option<&str>,
) -> ReminderText {
    let greeting = match customer_name.map(str::trim).filter(|name| !name.is_empty()) {
        Some(name) => format!("Dear {name},"),
        None => "Dear customer,".to_owned(),
    };
    let due = match due_on {
        Some(due) if due < business_date => {
            format!(" It was due on {}.", due.format("%d %B %Y"))
        }
        Some(due) => format!(" It is due on {}.", due.format("%d %B %Y")),
        None => String::new(),
    };
    let currency = crate::money::book_currency();
    let mut body = format!(
        "{greeting}\n\nThis is a friendly reminder that invoice {invoice_number} has an outstanding balance of {currency} {}.{due}\n",
        money_string(outstanding)
    );
    if let Some(message) = message {
        body.push('\n');
        body.push_str(message);
        body.push('\n');
    }
    body.push_str(
        "\nThe invoice is attached as a PDF. If you have already paid, please disregard this reminder.\n",
    );
    body.push_str(&format!("\n{business_name}\n"));
    ReminderText {
        subject: format!("Payment reminder: invoice {invoice_number}"),
        body,
    }
}

fn parse_selection(template: &str, paper: &str) -> ArtifactSelection {
    ArtifactSelection {
        template: if template == "detailed" {
            Template::Detailed
        } else {
            Template::Simple
        },
        template_version: 1,
        paper: match paper {
            "a5" => Paper::A5,
            "thermal" => Paper::Thermal,
            _ => Paper::A4,
        },
    }
}

fn delivery_error(error: crate::document_delivery::contract::DeliveryError) -> AppError {
    use crate::document_delivery::contract::DeliveryError;
    match error {
        DeliveryError::Validation(reason) => {
            AppError::validation(crate::error::delivery_validation_message(reason))
        }
        DeliveryError::IdempotencyMismatch => AppError::idempotency_mismatch(),
        DeliveryError::Forbidden => AppError::forbidden(),
        DeliveryError::NotFound => AppError::not_found("Document not found."),
        DeliveryError::VersionConflict | DeliveryError::StaleLease => {
            AppError::conflict("This invoice changed. Reload and try again.")
        }
        DeliveryError::Database(error) => AppError::from(error),
        DeliveryError::Plan(error) => error,
        _ => AppError::unavailable(),
    }
}

macro_rules! reminder_select {
    () => {
        concat!(
            "SELECT r.id, r.document_id, r.delivery_id, r.recipient_email,
        r.outstanding_amount, r.due_on, r.staff_message, r.created_at,
        ",
            crate::staff_name_sql!("u."),
            " AS created_by_name, dd.status AS delivery_status
     FROM invoice_payment_reminders r
     LEFT JOIN users u ON u.id = r.created_by_user_id
     LEFT JOIN document_deliveries dd ON dd.id = r.delivery_id"
        )
    };
}

fn reminder_view(row: &sqlx::postgres::PgRow, replayed: bool) -> Result<ReminderView, AppError> {
    Ok(ReminderView {
        id: row.try_get("id")?,
        document_id: row.try_get("document_id")?,
        delivery_id: row.try_get("delivery_id")?,
        recipient_email: row.try_get("recipient_email")?,
        outstanding_amount: money_string(row.try_get("outstanding_amount")?),
        due_on: row.try_get("due_on")?,
        message: row.try_get("staff_message")?,
        created_at: row.try_get("created_at")?,
        created_by_name: row.try_get("created_by_name")?,
        delivery_status: row
            .try_get::<Option<String>, _>("delivery_status")?
            .unwrap_or_else(|| "queued".into()),
        replayed,
    })
}

pub async fn list_reminders(
    pool: &PgPool,
    document_id: &str,
) -> Result<Vec<ReminderView>, AppError> {
    let rows = sqlx::query(concat!(
        reminder_select!(),
        " WHERE r.document_id = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT 100"
    ))
    .bind(document_id)
    .fetch_all(pool)
    .await?;
    rows.iter().map(|row| reminder_view(row, false)).collect()
}

pub async fn send_reminder(
    pool: &PgPool,
    access: &DeliveryAccess,
    document_id: &str,
    request: ReminderRequest,
) -> Result<ReminderView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let key = request.idempotency_key.trim().to_owned();
    let recipient_email = normalize_recipient(&request.recipient_email)?;
    RecipientSnapshot {
        email: recipient_email.clone(),
        display_name: None,
    }
    .validate()
    .map_err(|_| AppError::validation("Enter a valid email address for the recipient."))?;
    let message = normalize_message(request.message.as_deref())?;
    let request_hash = hash_payload(&serde_json::json!({
        "operation": "invoice_payment_reminder.create",
        "business_id": access.business_id,
        "document_id": document_id,
        "recipient_email": recipient_email,
        "message": message,
    }));
    let actor_id = access.actor_id.as_str();
    let defaults = load_pdf_selection(pool).await?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("invoice-reminder-key:{actor_id}:{key}"))
        .execute(&mut *tx)
        .await?;
    let replay: Option<(String, String, String)> = sqlx::query_as(
        "SELECT id, document_id, request_hash FROM invoice_payment_reminders
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(&key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, existing_document, existing_hash)) = replay {
        if existing_hash != request_hash || existing_document != document_id {
            return Err(AppError::idempotency_mismatch());
        }
        let row = sqlx::query(concat!(reminder_select!(), " WHERE r.id = $1"))
            .bind(&id)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        return reminder_view(&row, true);
    }
    // Serialize concurrent reminders for the same invoice and recipient so the
    // cooldown check below cannot be raced.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("invoice-reminder:{document_id}:{recipient_email}"))
        .execute(&mut *tx)
        .await?;
    lock_remindable_sale_tx(&mut tx, document_id).await?;
    let payment = live_payment_tx(&mut tx, document_id).await?;
    if payment.receivable_entries == 0 {
        return Err(not_eligible(
            "this invoice has no receivable; reminders apply to on-account invoices",
        ));
    }
    if payment.outstanding <= Decimal::ZERO || payment.payment_state == "paid" {
        return Err(not_eligible("this invoice is already paid"));
    }
    if payment.payment_state == "not_applicable" {
        return Err(not_eligible("this invoice cannot receive reminders"));
    }
    let too_soon: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM invoice_payment_reminders
          WHERE document_id = $1 AND recipient_email = $2
            AND created_at > clock_timestamp() - $3::bigint * interval '1 minute')",
    )
    .bind(document_id)
    .bind(&recipient_email)
    .bind(REMINDER_COOLDOWN_MINUTES)
    .fetch_one(&mut *tx)
    .await?;
    if too_soon {
        return Err(AppError::new(
            axum::http::StatusCode::CONFLICT,
            "reminder_too_soon",
            "A reminder was already sent to this address in the last hour.",
        ));
    }
    let canonical = load_render_document(&mut tx, document_id).await?;
    let snapshot = crate::document_delivery::snapshot_adapter::from_render_document(
        &access.business_id,
        &canonical,
    )
    .map_err(delivery_error)?;
    let text = reminder_text(
        &snapshot.business_name,
        canonical
            .customer
            .as_ref()
            .and_then(|customer| customer.name.as_deref()),
        &snapshot.document_number,
        payment.outstanding,
        payment.due_on,
        payment.business_date,
        message.as_deref(),
    );
    let reminder_id = new_id();
    let delivery = enqueue_payment_reminder(
        &mut tx,
        access,
        &snapshot,
        &DeliveryRequest {
            expected_snapshot_version: snapshot.snapshot_version,
            selection: parse_selection(&defaults.template, &defaults.paper),
            recipient: RecipientSnapshot {
                email: recipient_email.clone(),
                display_name: canonical
                    .customer
                    .as_ref()
                    .and_then(|customer| customer.name.clone())
                    .filter(|name| name.len() <= 256 && !name.chars().any(char::is_control)),
            },
            idempotency_key: format!("payment-reminder-{reminder_id}"),
        },
    )
    .await
    .map_err(delivery_error)?;
    sqlx::query(
        "INSERT INTO invoice_payment_reminders (id, business_id, document_id, delivery_id,
             recipient_email, staff_message, subject, body, outstanding_amount, due_on,
             created_by_user_id, idempotency_key, request_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    )
    .bind(&reminder_id)
    .bind(&access.business_id)
    .bind(document_id)
    .bind(&delivery.id)
    .bind(&recipient_email)
    .bind(&message)
    .bind(&text.subject)
    .bind(&text.body)
    .bind(payment.outstanding)
    .bind(payment.due_on)
    .bind(actor_id)
    .bind(&key)
    .bind(&request_hash)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'invoice_payment_reminder.create','document',$3,$4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(document_id)
    .bind(serde_json::json!({"reminder_id": reminder_id, "delivery_id": delivery.id}))
    .execute(&mut *tx)
    .await?;
    let row = sqlx::query(concat!(reminder_select!(), " WHERE r.id = $1"))
        .bind(&reminder_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    reminder_view(&row, false)
}

async fn lock_remindable_sale_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<(), AppError> {
    crate::domain::invoice_links::lock_shareable_sale_tx(tx, document_id)
        .await
        .map_err(|error| {
            if error.code == "share_link_not_eligible" {
                not_eligible("reminders apply only to posted, unreversed sale invoices")
            } else {
                error
            }
        })
}

/// Dispatch-guard step for purpose `reminder`, after the shared document,
/// authority and frozen-snapshot checks. Reads only (no source writes) and
/// returns the frozen text unchanged so both guard passes agree.
pub async fn prepare_reminder_dispatch(
    tx: &mut Transaction<'_, Postgres>,
    claim: &Claim,
) -> DeliveryResult<GuardDecision> {
    let row: Option<(String, String, String, String, Decimal)> = sqlx::query_as(
        "SELECT document_id, recipient_email, subject, body, outstanding_amount
         FROM invoice_payment_reminders WHERE delivery_id = $1",
    )
    .bind(&claim.delivery.id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((document_id, recipient, subject, body, frozen_outstanding)) = row else {
        return Ok(GuardDecision::Suppress("reminder_unavailable"));
    };
    if document_id != claim.delivery.document_id
        || !recipient.eq_ignore_ascii_case(&claim.delivery.recipient.email)
    {
        return Ok(GuardDecision::Suppress("reminder_binding_mismatch"));
    }
    let payment = live_payment_tx(tx, &document_id)
        .await
        .map_err(|_| crate::document_delivery::contract::DeliveryError::Storage)?;
    if payment.receivable_entries == 0 || payment.outstanding <= Decimal::ZERO {
        return Ok(GuardDecision::Suppress("invoice_paid"));
    }
    if payment.payment_state == "not_applicable" {
        return Ok(GuardDecision::Suppress("document_no_longer_eligible"));
    }
    if payment.outstanding != frozen_outstanding {
        return Ok(GuardDecision::Suppress("reminder_outdated"));
    }
    Ok(GuardDecision::Send(PreparedMessage {
        subject,
        text: body,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn reminder_text_states_number_outstanding_and_due_date() {
        let text = reminder_text(
            "Kawave Shop",
            Some("Acme Trading"),
            "SI-000042",
            Decimal::new(6000, 2),
            Some(day(2026, 10, 1)),
            day(2026, 10, 8),
            Some("Bank details are on the invoice."),
        );
        assert_eq!(text.subject, "Payment reminder: invoice SI-000042");
        assert!(text.body.starts_with("Dear Acme Trading,"));
        assert!(
            text.body
                .contains("invoice SI-000042 has an outstanding balance of QAR 60.00.")
        );
        assert!(text.body.contains("It was due on 01 October 2026."));
        assert!(text.body.contains("Bank details are on the invoice."));
        assert!(text.body.trim_end().ends_with("Kawave Shop"));
        let future = reminder_text(
            "Shop",
            None,
            "SI-1",
            Decimal::new(100, 0),
            Some(day(2026, 10, 9)),
            day(2026, 10, 8),
            None,
        );
        assert!(future.body.starts_with("Dear customer,"));
        assert!(future.body.contains("It is due on 09 October 2026."));
        let undated = reminder_text(
            "Shop",
            None,
            "SI-1",
            Decimal::ONE,
            None,
            day(2026, 1, 1),
            None,
        );
        assert!(!undated.body.contains("due on"));
        assert!(!text.subject.chars().any(char::is_control));
    }

    #[test]
    fn reminder_message_is_trimmed_bounded_and_newline_only() {
        assert_eq!(normalize_message(None).unwrap(), None);
        assert_eq!(normalize_message(Some("   ")).unwrap(), None);
        assert_eq!(
            normalize_message(Some(" Line one\r\nLine two ")).unwrap(),
            Some("Line one\nLine two".into())
        );
        assert!(normalize_message(Some("bell\u{7}")).is_err());
        assert!(normalize_message(Some(&"x".repeat(1001))).is_err());
        assert!(normalize_message(Some(&"x".repeat(1000))).is_ok());
    }
}

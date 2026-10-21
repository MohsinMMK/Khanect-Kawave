//! Settings › Communication emails to staff (`docs/specs/document-delivery.md`,
//! Staff notifications). A background sweep reads recent shop events and
//! queues one outbox message per event and person, only for people who turned
//! that email on, can see sales documents and have a verified email address.
//! The outbox's unique dedupe key makes each message at most once, so the
//! sweep can look back over a window without remembering a cursor. It only
//! reads posted records; nothing financial changes here.
//!
//! Legacy username accounts have no email address and get none of these.

use chrono::{DateTime, Datelike, Duration, NaiveDate, Timelike, Utc, Weekday};
use rust_decimal::Decimal;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};

use crate::auth::capabilities::Capability;
use crate::auth::extract::Role;
use crate::auth::lifecycle::{LifecycleMail, MailCtx};
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

use super::{EnqueueMessage, enqueue_email, escape_html};

const SWEEP_SECONDS: u64 = 300;
/// How far back each sweep looks for new events.
const LOOKBACK_HOURS: i64 = 24;
/// Sent messages outlive the window so retries never resend.
const MESSAGE_HOURS: i64 = 48;
/// Events per kind per business per sweep.
const EVENT_LIMIT: i64 = 50;
const PRIORITY: i16 = -1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    PaymentReceived,
    InvoiceOverdue,
    QuoteDecided,
    WeeklySummary,
}

impl Kind {
    fn slug(self) -> &'static str {
        match self {
            Self::PaymentReceived => "payment_received",
            Self::InvoiceOverdue => "invoice_overdue",
            Self::QuoteDecided => "quote_decided",
            Self::WeeklySummary => "weekly_summary",
        }
    }
}

struct Recipient {
    user_id: String,
    email: String,
    payment_received: bool,
    invoice_overdue: bool,
    quote_decided: bool,
    weekly_summary: bool,
}

impl Recipient {
    fn wants(&self, kind: Kind) -> bool {
        match kind {
            Kind::PaymentReceived => self.payment_received,
            Kind::InvoiceOverdue => self.invoice_overdue,
            Kind::QuoteDecided => self.quote_decided,
            Kind::WeeklySummary => self.weekly_summary,
        }
    }
}

struct Notice {
    kind: Kind,
    /// Stable per event: the document, quote revision or summary week.
    event_key: String,
    subject: String,
    lines: Vec<String>,
}

/// Runs until the process stops. Ticks that fail are logged and skipped.
pub async fn run_worker(state: crate::AppState) {
    let mut timer = tokio::time::interval(std::time::Duration::from_secs(SWEEP_SECONDS));
    timer.tick().await;
    loop {
        timer.tick().await;
        let LifecycleMail::Ready(mail) = state.lifecycle.resolve_mail() else {
            continue;
        };
        if let Err(error) = sweep_once(&state, &mail).await {
            tracing::warn!(code = error.code, "staff notification sweep failed");
        }
    }
}

async fn sweep_once(state: &crate::AppState, mail: &MailCtx) -> Result<(), AppError> {
    let control = crate::db::require_pool(&state.control)?;
    let businesses: Vec<(String, String)> = sqlx::query_as(
        "SELECT business_id, display_name FROM kawave_control.businesses
         WHERE status = 'ready' ORDER BY business_id",
    )
    .fetch_all(control)
    .await?;
    for (business_id, shop_name) in businesses {
        let lease = match crate::tenancy::resolve_registered_business(state, &business_id).await {
            Ok(lease) => lease,
            Err(_) => continue,
        };
        if let Err(error) = sweep_business(lease.pool(), &business_id, &shop_name, mail).await {
            tracing::warn!(
                code = error.code,
                "staff notification business sweep failed"
            );
        }
    }
    Ok(())
}

async fn recipients(pool: &PgPool, business_id: &str) -> Result<Vec<Recipient>, AppError> {
    let rows = sqlx::query(
        "SELECT u.id, u.role, i.email_normalized,
                COALESCE(p.payment_received, TRUE) AS payment_received,
                COALESCE(p.invoice_overdue, TRUE) AS invoice_overdue,
                COALESCE(p.quote_decided, TRUE) AS quote_decided,
                COALESCE(p.weekly_summary, FALSE) AS weekly_summary
         FROM users u
         JOIN kawave_control.memberships m
           ON m.identity_id = u.id AND m.business_id = $1 AND m.status = 'active'
         JOIN kawave_control.identities i
           ON i.identity_id = u.id AND i.is_active AND i.email_verified_at IS NOT NULL
         LEFT JOIN user_notification_preferences p ON p.user_id = u.id
         WHERE u.is_active
         ORDER BY u.id",
    )
    .bind(business_id)
    .fetch_all(pool)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let user_id: String = row.try_get("id")?;
        let role = Role::parse(row.try_get::<String, _>("role")?.as_str())?;
        let overrides = crate::domain::staff_permissions::load_overrides(pool, &user_id).await?;
        // Every email here names sales documents or totals.
        if !Capability::SalesDocumentRead.effective(role, &overrides) {
            continue;
        }
        out.push(Recipient {
            user_id,
            email: row.try_get("email_normalized")?,
            payment_received: row.try_get("payment_received")?,
            invoice_overdue: row.try_get("invoice_overdue")?,
            quote_decided: row.try_get("quote_decided")?,
            weekly_summary: row.try_get("weekly_summary")?,
        });
    }
    Ok(out)
}

async fn payments(pool: &PgPool) -> Result<Vec<Notice>, AppError> {
    let rows = sqlx::query(
        "SELECT d.id, d.doc_number, COALESCE(p.display_name, '') AS party,
                COALESCE((SELECT SUM(r.amount) FROM recorded_settlements r
                          WHERE r.document_id = d.id), 0) AS amount
         FROM documents d LEFT JOIN parties p ON p.id = d.party_id
         WHERE d.doc_type IN ('customer_receipt', 'customer_deposit')
           AND d.status = 'posted'
           AND d.posted_at > clock_timestamp() - make_interval(hours => $1)
         ORDER BY d.posted_at LIMIT $2",
    )
    .bind(LOOKBACK_HOURS as i32)
    .bind(EVENT_LIMIT)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            let number: String = row.try_get("doc_number")?;
            let party: String = row.try_get("party")?;
            let amount: Decimal = row.try_get("amount")?;
            let from = if party.is_empty() {
                String::new()
            } else {
                format!(" from {party}")
            };
            Ok(Notice {
                kind: Kind::PaymentReceived,
                event_key: row.try_get("id")?,
                subject: format!("Payment received{from}"),
                lines: vec![format!(
                    "QAR {} was recorded{from} on {number}.",
                    money_string(amount)
                )],
            })
        })
        .collect()
}

async fn overdue_invoices(pool: &PgPool) -> Result<Vec<Notice>, AppError> {
    // Invoices whose due date passed in the last three Qatar days and that
    // still have money open: each is reported once, the day it turns overdue
    // or soon after if the server was down.
    let rows = sqlx::query(
        "SELECT d.id, d.doc_number, COALESCE(p.display_name, '') AS party,
                MIN(s.due_on) AS due_on, SUM(s.open_amount) AS open_amount
         FROM subledger_entries s
         JOIN documents d ON d.id = s.document_id
         LEFT JOIN parties p ON p.id = s.party_id
         WHERE s.entry_kind = 'receivable' AND s.open_amount > 0 AND d.status = 'posted'
           AND s.due_on < (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date
           AND s.due_on >= (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date - 3
         GROUP BY d.id, d.doc_number, p.display_name
         HAVING SUM(s.open_amount) > 0
         ORDER BY MIN(s.due_on), d.doc_number LIMIT $1",
    )
    .bind(EVENT_LIMIT)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            let number: String = row.try_get("doc_number")?;
            let party: String = row.try_get("party")?;
            let due_on: NaiveDate = row.try_get("due_on")?;
            let open: Decimal = row.try_get("open_amount")?;
            let who = if party.is_empty() {
                String::new()
            } else {
                format!(" for {party}")
            };
            Ok(Notice {
                kind: Kind::InvoiceOverdue,
                event_key: row.try_get("id")?,
                subject: format!("Invoice {number} is overdue"),
                lines: vec![format!(
                    "Invoice {number}{who} was due on {}. QAR {} is still open.",
                    due_on.format("%d %b %Y"),
                    money_string(open)
                )],
            })
        })
        .collect()
}

async fn quote_decisions(pool: &PgPool) -> Result<Vec<Notice>, AppError> {
    // Customer answers only: staff approvals are made by the reader already.
    let rows = sqlx::query(
        "SELECT a.revision_id AS event_id, w.work_number, COALESCE(p.display_name, '') AS party,
                TRUE AS approved
         FROM quote_approval_receipts a
         JOIN sales_work_items w ON w.id = a.work_item_id
         LEFT JOIN parties p ON p.id = w.party_id
         WHERE a.actor_kind = 'customer_recipient'
           AND a.accepted_at > clock_timestamp() - make_interval(hours => $1)
         UNION ALL
         SELECT x.revision_id, w.work_number, COALESCE(p.display_name, ''), FALSE
         FROM quote_decline_receipts x
         JOIN sales_work_items w ON w.id = x.work_item_id
         LEFT JOIN parties p ON p.id = w.party_id
         WHERE x.declined_at > clock_timestamp() - make_interval(hours => $1)
         LIMIT $2",
    )
    .bind(LOOKBACK_HOURS as i32)
    .bind(EVENT_LIMIT)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            let number: String = row.try_get("work_number")?;
            let party: String = row.try_get("party")?;
            let approved: bool = row.try_get("approved")?;
            let verb = if approved { "approved" } else { "declined" };
            let who = if party.is_empty() {
                "Your customer".to_string()
            } else {
                party
            };
            Ok(Notice {
                kind: Kind::QuoteDecided,
                event_key: row.try_get("event_id")?,
                subject: format!("Quote {number} was {verb}"),
                lines: vec![format!("{who} {verb} quote {number}.")],
            })
        })
        .collect()
}

/// The Qatar week (Sunday to Saturday) a Sunday-morning summary covers, if
/// it is Sunday from 07:00 in Qatar.
fn summary_week(now: DateTime<Utc>) -> Option<NaiveDate> {
    let qatar = now + Duration::hours(3);
    (qatar.weekday() == Weekday::Sun && qatar.hour() >= 7).then(|| qatar.date_naive())
}

async fn weekly_summary(pool: &PgPool, now: DateTime<Utc>) -> Result<Option<Notice>, AppError> {
    let Some(sunday) = summary_week(now) else {
        return Ok(None);
    };
    let row = sqlx::query(
        "SELECT
            (SELECT COUNT(*) FROM documents WHERE doc_type = 'sale' AND status = 'posted'
               AND posted_at >= $1::date - 7 AND posted_at < $1::date) AS sales,
            (SELECT COALESCE(SUM(r.amount), 0) FROM recorded_settlements r
               JOIN documents d ON d.id = r.document_id
               WHERE d.doc_type IN ('customer_receipt', 'customer_deposit') AND d.status = 'posted'
                 AND d.posted_at >= $1::date - 7 AND d.posted_at < $1::date) AS received,
            (SELECT COALESCE(SUM(s.open_amount), 0) FROM subledger_entries s
               JOIN documents d ON d.id = s.document_id
               WHERE s.entry_kind = 'receivable' AND s.open_amount > 0 AND d.status = 'posted'
                 AND s.due_on < $1::date) AS overdue",
    )
    .bind(sunday)
    .fetch_one(pool)
    .await?;
    let sales: i64 = row.try_get("sales")?;
    let received: Decimal = row.try_get("received")?;
    let overdue: Decimal = row.try_get("overdue")?;
    Ok(Some(Notice {
        kind: Kind::WeeklySummary,
        event_key: sunday.to_string(),
        subject: "Your weekly summary".into(),
        lines: vec![
            format!("Sales last week: {sales}"),
            format!("Payments received: QAR {}", money_string(received)),
            format!("Overdue now: QAR {}", money_string(overdue)),
        ],
    }))
}

fn dedupe_key(business_id: &str, notice: &Notice, user_id: &str) -> String {
    let digest = Sha256::digest(
        format!(
            "{business_id}\u{1f}{}\u{1f}{}\u{1f}{user_id}",
            notice.kind.slug(),
            notice.event_key
        )
        .as_bytes(),
    );
    format!("staff-notice-{}", hex::encode(digest))
}

fn message(
    business_id: &str,
    shop_name: &str,
    notice: &Notice,
    recipient: &Recipient,
    app_url: &str,
    now: DateTime<Utc>,
) -> EnqueueMessage {
    let shop = if shop_name.trim().is_empty() {
        "Your shop"
    } else {
        shop_name.trim()
    };
    let footer = "You get this because it is turned on in Settings › Communication.";
    let mut html = format!("<p><strong>{}</strong></p>", escape_html(shop));
    let mut text = format!("{shop}\n\n");
    for line in &notice.lines {
        html.push_str(&format!("<p>{}</p>", escape_html(line)));
        text.push_str(line);
        text.push('\n');
    }
    html.push_str(&format!(
        "<p><a href=\"{}\">Open Khanect Kawave</a></p><p>{}</p>",
        escape_html(app_url),
        escape_html(footer)
    ));
    text.push_str(&format!("\n{app_url}\n\n{footer}\n"));
    EnqueueMessage {
        id: new_id(),
        recipient: recipient.email.clone(),
        subject: format!("{shop}: {}", notice.subject)
            .replace(['\r', '\n'], " ")
            .chars()
            .take(180)
            .collect(),
        html_body: html,
        text_body: text,
        dedupe_key: dedupe_key(business_id, notice, &recipient.user_id),
        purpose: format!("staff_{}", notice.kind.slug()),
        priority: PRIORITY,
        expires_at: now + Duration::hours(MESSAGE_HOURS),
        not_before: now,
    }
}

async fn sweep_business(
    pool: &PgPool,
    business_id: &str,
    shop_name: &str,
    mail: &MailCtx,
) -> Result<(), AppError> {
    let people = recipients(pool, business_id).await?;
    if people.is_empty() {
        return Ok(());
    }
    let now = Utc::now();
    let mut notices = Vec::new();
    if people.iter().any(|p| p.wants(Kind::PaymentReceived)) {
        notices.extend(payments(pool).await?);
    }
    if people.iter().any(|p| p.wants(Kind::InvoiceOverdue)) {
        notices.extend(overdue_invoices(pool).await?);
    }
    if people.iter().any(|p| p.wants(Kind::QuoteDecided)) {
        notices.extend(quote_decisions(pool).await?);
    }
    if people.iter().any(|p| p.wants(Kind::WeeklySummary)) {
        notices.extend(weekly_summary(pool, now).await?);
    }
    if notices.is_empty() {
        return Ok(());
    }
    let mut tx = pool.begin().await?;
    for notice in &notices {
        for person in people.iter().filter(|p| p.wants(notice.kind)) {
            let message = message(business_id, shop_name, notice, person, &mail.app_url, now);
            enqueue_email(&mut tx, &mail.key, &message)
                .await
                .map_err(|_| AppError::internal())?;
        }
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn person() -> Recipient {
        Recipient {
            user_id: "user-1".into(),
            email: "owner@example.test".into(),
            payment_received: true,
            invoice_overdue: false,
            quote_decided: true,
            weekly_summary: false,
        }
    }

    fn notice() -> Notice {
        Notice {
            kind: Kind::PaymentReceived,
            event_key: "doc-1".into(),
            subject: "Payment received from <Sara>".into(),
            lines: vec!["QAR 10.00 was recorded from <Sara> on R-1.".into()],
        }
    }

    #[test]
    fn dedupe_key_is_stable_per_event_and_person() {
        let a = dedupe_key("biz", &notice(), "user-1");
        assert_eq!(a, dedupe_key("biz", &notice(), "user-1"));
        assert_ne!(a, dedupe_key("biz", &notice(), "user-2"));
        assert_ne!(a, dedupe_key("other", &notice(), "user-1"));
        assert!(a.len() <= 128 && a.len() >= 8);
    }

    #[test]
    fn message_escapes_html_and_validates() {
        let now = Utc.with_ymd_and_hms(2026, 10, 20, 9, 0, 0).unwrap();
        let built = message(
            "biz",
            "Al <b>Noor</b>",
            &notice(),
            &person(),
            "https://app.example.test",
            now,
        );
        assert!(built.validate().is_ok());
        assert!(!built.html_body.contains("<Sara>"));
        assert!(built.html_body.contains("&lt;Sara&gt;"));
        assert_eq!(built.purpose, "staff_payment_received");
    }

    #[test]
    fn preferences_choose_kinds() {
        let p = person();
        assert!(p.wants(Kind::PaymentReceived));
        assert!(!p.wants(Kind::InvoiceOverdue));
        assert!(!p.wants(Kind::WeeklySummary));
    }

    #[test]
    fn weekly_summary_waits_for_sunday_morning_in_qatar() {
        // Sunday 25 Oct 2026, 03:59 UTC = 06:59 Qatar.
        let early = Utc.with_ymd_and_hms(2026, 10, 25, 3, 59, 0).unwrap();
        let morning = Utc.with_ymd_and_hms(2026, 10, 25, 4, 0, 0).unwrap();
        let monday = Utc.with_ymd_and_hms(2026, 10, 26, 6, 0, 0).unwrap();
        assert_eq!(summary_week(early), None);
        assert_eq!(summary_week(morning), NaiveDate::from_ymd_opt(2026, 10, 25));
        assert_eq!(summary_week(monday), None);
    }
}

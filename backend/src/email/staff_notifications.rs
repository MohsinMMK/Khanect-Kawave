//! Settings › Communication emails to staff (`docs/specs/document-delivery.md`,
//! Staff notifications). A background sweep reads recent shop events and
//! queues one outbox message per event and person, only for people who turned
//! that email on, can see sales documents and have a verified email address.
//! The outbox's unique dedupe key makes each message at most once, so the
//! sweep can look back over a window without remembering a cursor. The
//! window never reaches more than an hour before the process started, so a
//! first run or restart does not mail old news, and staff mail has its own
//! daily budget so it cannot use up the sign-in and invitation mail quota.
//! Each shop may use only its share of that budget, the shops that sent the
//! least go first, and overdue invoices go before other notices, so one busy
//! shop cannot crowd out the others.
//! It only reads posted records; nothing financial changes here.
//!
//! Legacy username accounts have no email address and get none of these.

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, Timelike, Utc, Weekday};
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
/// Staff messages queued per rolling 24 hours for the whole installation,
/// well under the shared lifecycle quota (`lifecycle_quota`, 100 a day) so
/// password resets and invitations always have room.
pub const DAILY_BUDGET: i64 = 40;
/// Staff messages one shop may queue per rolling 24 hours.
pub const SHOP_SHARE: i64 = 10;
/// How far before the process start a sweep may look back.
const START_GRACE_HOURS: i64 = 1;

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
    let floor = Utc::now() - Duration::hours(START_GRACE_HOURS);
    let mut timer = tokio::time::interval(std::time::Duration::from_secs(SWEEP_SECONDS));
    timer.tick().await;
    loop {
        timer.tick().await;
        let LifecycleMail::Ready(mail) = state.lifecycle.resolve_mail() else {
            continue;
        };
        if let Err(error) = sweep_once(&state, &mail, floor).await {
            tracing::warn!(code = error.code, "staff notification sweep failed");
        }
    }
}

async fn sweep_once(
    state: &crate::AppState,
    mail: &MailCtx,
    floor: DateTime<Utc>,
) -> Result<(), AppError> {
    let control = crate::db::require_pool(&state.control)?;
    // A paused shop's notices are skipped while it is paused. The shops
    // that sent the least staff mail today go first.
    let businesses: Vec<(String, String)> = sqlx::query_as(
        "SELECT b.business_id, b.display_name FROM kawave_control.businesses b
         LEFT JOIN (SELECT business_id, COUNT(*) AS used FROM kawave_control.email_outbox
                    WHERE purpose LIKE 'staff\\_%' AND created_at > now() - interval '24 hours'
                      AND business_id IS NOT NULL
                    GROUP BY business_id) u ON u.business_id = b.business_id
         WHERE b.status = 'ready' AND b.suspended_at IS NULL
         ORDER BY COALESCE(u.used, 0), b.business_id",
    )
    .fetch_all(control)
    .await?;
    for (business_id, shop_name) in businesses {
        let lease = match crate::tenancy::resolve_registered_business(state, &business_id).await {
            Ok(lease) => lease,
            Err(_) => continue,
        };
        // Amounts are written at the shop's own minor units.
        let sweep = sweep_business(lease.pool(), &business_id, &shop_name, mail, floor);
        if let Err(error) = crate::money::with_book(lease.book(), sweep).await {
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

async fn payments(
    pool: &PgPool,
    currency: &str,
    floor: DateTime<Utc>,
) -> Result<Vec<Notice>, AppError> {
    let rows = sqlx::query(
        "SELECT d.id, d.doc_number, COALESCE(p.display_name, '') AS party,
                COALESCE((SELECT SUM(r.amount) FROM recorded_settlements r
                          WHERE r.document_id = d.id), 0) AS amount
         FROM documents d LEFT JOIN parties p ON p.id = d.party_id
         WHERE d.doc_type IN ('customer_receipt', 'customer_deposit')
           AND d.status = 'posted'
           AND d.posted_at > GREATEST(clock_timestamp() - make_interval(hours => $1), $2)
         ORDER BY d.posted_at LIMIT $3",
    )
    .bind(LOOKBACK_HOURS as i32)
    .bind(floor)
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
                    "{currency} {} was recorded{from} on {number}.",
                    money_string(amount)
                )],
            })
        })
        .collect()
}

async fn overdue_invoices(
    pool: &PgPool,
    currency: &str,
    floor: DateTime<Utc>,
) -> Result<Vec<Notice>, AppError> {
    // Invoices whose due date passed in the last three shop days and that
    // still have money open: each is reported once, the day it turns overdue
    // or soon after if the server was down. Invoices that were already
    // overdue before the shop day of `floor` are old news.
    let rows = sqlx::query(
        "SELECT d.id, d.doc_number, COALESCE(p.display_name, '') AS party,
                MIN(s.due_on) AS due_on, SUM(s.open_amount) AS open_amount
         FROM subledger_entries s
         JOIN documents d ON d.id = s.document_id
         LEFT JOIN parties p ON p.id = s.party_id
         WHERE s.entry_kind = 'receivable' AND s.open_amount > 0 AND d.status = 'posted'
           AND s.due_on < (clock_timestamp() AT TIME ZONE business_time_zone())::date
           AND s.due_on >= GREATEST((clock_timestamp() AT TIME ZONE business_time_zone())::date - 3,
                                    ($1::timestamptz AT TIME ZONE business_time_zone())::date - 1)
         GROUP BY d.id, d.doc_number, p.display_name
         HAVING SUM(s.open_amount) > 0
         ORDER BY MIN(s.due_on), d.doc_number LIMIT $2",
    )
    .bind(floor)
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
                    "Invoice {number}{who} was due on {}. {currency} {} is still open.",
                    due_on.format("%d %b %Y"),
                    money_string(open)
                )],
            })
        })
        .collect()
}

async fn quote_decisions(pool: &PgPool, floor: DateTime<Utc>) -> Result<Vec<Notice>, AppError> {
    // Customer answers only: staff approvals are made by the reader already.
    let rows = sqlx::query(
        "SELECT a.revision_id AS event_id, w.work_number, COALESCE(p.display_name, '') AS party,
                TRUE AS approved
         FROM quote_approval_receipts a
         JOIN sales_work_items w ON w.id = a.work_item_id
         LEFT JOIN parties p ON p.id = w.party_id
         WHERE a.actor_kind = 'customer_recipient'
           AND a.accepted_at > GREATEST(clock_timestamp() - make_interval(hours => $1), $2)
         UNION ALL
         SELECT x.revision_id, w.work_number, COALESCE(p.display_name, ''), FALSE
         FROM quote_decline_receipts x
         JOIN sales_work_items w ON w.id = x.work_item_id
         LEFT JOIN parties p ON p.id = w.party_id
         WHERE x.declined_at > GREATEST(clock_timestamp() - make_interval(hours => $1), $2)
         LIMIT $3",
    )
    .bind(LOOKBACK_HOURS as i32)
    .bind(floor)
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

/// The shop week (Sunday to Saturday) a Sunday-morning summary covers, if
/// the shop's wall clock reads Sunday from 07:00.
fn summary_week(shop_now: NaiveDateTime) -> Option<NaiveDate> {
    (shop_now.weekday() == Weekday::Sun && shop_now.hour() >= 7).then(|| shop_now.date())
}

async fn weekly_summary(
    pool: &PgPool,
    currency: &str,
    shop_now: NaiveDateTime,
) -> Result<Option<Notice>, AppError> {
    let Some(sunday) = summary_week(shop_now) else {
        return Ok(None);
    };
    // The week runs midnight to midnight in the shop's zone, not UTC. A
    // cancelled sale or payment stays posted beside its reversal, so both are
    // left out.
    let row = sqlx::query(
        "SELECT
            (SELECT COUNT(*) FROM documents d WHERE d.doc_type = 'sale' AND d.status = 'posted'
               AND NOT EXISTS (SELECT 1 FROM documents rev
                               WHERE rev.originating_document_id = d.id
                                 AND rev.doc_type = 'reversal' AND rev.status = 'posted')
               AND d.posted_at >= ($1::date - 7)::timestamp AT TIME ZONE business_time_zone()
               AND d.posted_at < $1::date::timestamp AT TIME ZONE business_time_zone()) AS sales,
            (SELECT COALESCE(SUM(r.amount), 0) FROM recorded_settlements r
               JOIN documents d ON d.id = r.document_id
               WHERE d.doc_type IN ('customer_receipt', 'customer_deposit') AND d.status = 'posted'
                 AND NOT EXISTS (SELECT 1 FROM documents rev
                                 WHERE rev.originating_document_id = d.id
                                   AND rev.doc_type = 'reversal' AND rev.status = 'posted')
                 AND d.posted_at >= ($1::date - 7)::timestamp AT TIME ZONE business_time_zone()
                 AND d.posted_at < $1::date::timestamp AT TIME ZONE business_time_zone()) AS received,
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
            format!("Payments received: {currency} {}", money_string(received)),
            format!("Overdue now: {currency} {}", money_string(overdue)),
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
        subject: super::fit_subject(&format!("{shop}: {}", notice.subject)),
        html_body: html,
        text_body: text,
        dedupe_key: dedupe_key(business_id, notice, &recipient.user_id),
        purpose: format!("staff_{}", notice.kind.slug()),
        priority: PRIORITY,
        expires_at: now + Duration::hours(MESSAGE_HOURS),
        not_before: now,
        business_id: Some(business_id.to_string()),
    }
}

async fn sweep_business(
    pool: &PgPool,
    business_id: &str,
    shop_name: &str,
    mail: &MailCtx,
    floor: DateTime<Utc>,
) -> Result<(), AppError> {
    let people = recipients(pool, business_id).await?;
    if people.is_empty() {
        return Ok(());
    }
    let now = Utc::now();
    let (currency, shop_now) = shop_clock(pool, now).await?;
    // Overdue invoices first: they are the notices a shop most needs.
    let mut notices = Vec::new();
    if people.iter().any(|p| p.wants(Kind::InvoiceOverdue)) {
        notices.extend(overdue_invoices(pool, &currency, floor).await?);
    }
    if people.iter().any(|p| p.wants(Kind::PaymentReceived)) {
        notices.extend(payments(pool, &currency, floor).await?);
    }
    if people.iter().any(|p| p.wants(Kind::QuoteDecided)) {
        notices.extend(quote_decisions(pool, floor).await?);
    }
    if people.iter().any(|p| p.wants(Kind::WeeklySummary)) {
        notices.extend(weekly_summary(pool, &currency, shop_now).await?);
    }
    if notices.is_empty() {
        return Ok(());
    }
    let mut tx = pool.begin().await?;
    let mut budget = room(
        staff_messages_today(&mut tx).await?,
        shop_staff_messages_today(&mut tx, business_id).await?,
    );
    'notices: for notice in &notices {
        for person in people.iter().filter(|p| p.wants(notice.kind)) {
            if budget <= 0 {
                tracing::warn!("staff notification daily budget or shop share reached");
                break 'notices;
            }
            let message = message(business_id, shop_name, notice, person, &mail.app_url, now);
            // A dedupe hit queues nothing and costs nothing.
            if enqueue_email(&mut tx, &mail.key, &message)
                .await
                .map_err(|_| AppError::internal())?
            {
                budget -= 1;
            }
        }
    }
    tx.commit().await?;
    Ok(())
}

/// The shop's currency code and its wall-clock time at `now`.
async fn shop_clock(
    pool: &PgPool,
    now: DateTime<Utc>,
) -> Result<(String, NaiveDateTime), AppError> {
    Ok(sqlx::query_as(
        "SELECT business_currency(), ($1::timestamptz AT TIME ZONE business_time_zone())",
    )
    .bind(now)
    .fetch_one(pool)
    .await?)
}

/// Staff messages queued by every shop in the last 24 hours.
async fn staff_messages_today(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<i64, AppError> {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM kawave_control.email_outbox
         WHERE purpose LIKE 'staff\\_%' AND created_at > now() - interval '24 hours'",
    )
    .fetch_one(&mut **tx)
    .await?;
    Ok(count)
}

/// Staff messages one shop queued in the last 24 hours.
async fn shop_staff_messages_today(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    business_id: &str,
) -> Result<i64, AppError> {
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM kawave_control.email_outbox
         WHERE business_id = $1 AND purpose LIKE 'staff\\_%'
           AND created_at > now() - interval '24 hours'",
    )
    .bind(business_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(count)
}

/// Messages a shop may still queue: the smaller of what is left of the
/// installation's budget and of the shop's own share.
fn room(all_shops_used: i64, shop_used: i64) -> i64 {
    (DAILY_BUDGET - all_shops_used)
        .min(SHOP_SHARE - shop_used)
        .max(0)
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
    fn each_shop_keeps_to_its_share_of_the_budget() {
        assert_eq!(room(0, 0), SHOP_SHARE);
        assert_eq!(room(12, SHOP_SHARE), 0);
        assert_eq!(room(DAILY_BUDGET - 3, 0), 3);
        assert_eq!(room(DAILY_BUDGET + 5, 0), 0);
        assert_eq!(room(4, 4), SHOP_SHARE - 4);
    }

    #[test]
    fn preferences_choose_kinds() {
        let p = person();
        assert!(p.wants(Kind::PaymentReceived));
        assert!(!p.wants(Kind::InvoiceOverdue));
        assert!(!p.wants(Kind::WeeklySummary));
    }

    #[test]
    fn weekly_summary_waits_for_sunday_morning_in_the_shop() {
        let at = |day, hour, minute| {
            NaiveDate::from_ymd_opt(2026, 10, day)
                .unwrap()
                .and_hms_opt(hour, minute, 0)
                .unwrap()
        };
        // Shop wall clock: Sunday 25 Oct 2026.
        assert_eq!(summary_week(at(25, 6, 59)), None);
        assert_eq!(
            summary_week(at(25, 7, 0)),
            NaiveDate::from_ymd_opt(2026, 10, 25)
        );
        assert_eq!(summary_week(at(26, 9, 0)), None);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs Docker; cargo test staff_notifications -- --ignored --test-threads=1"]
    async fn sweep_queries_run_on_a_migrated_business() {
        let _guard = crate::test_support::LIVE_DB.lock().await;
        let postgres = crate::test_support::OwnedTestPostgres::spawn();
        let pool = postgres.migrated_pool().await;
        let floor = Utc::now() - Duration::hours(START_GRACE_HOURS);

        recipients(&pool, "legacy-public").await.unwrap();
        assert!(payments(&pool, "QAR", floor).await.unwrap().is_empty());
        assert!(
            overdue_invoices(&pool, "QAR", floor)
                .await
                .unwrap()
                .is_empty()
        );
        assert!(quote_decisions(&pool, floor).await.unwrap().is_empty());
        // Sunday 25 Oct 2026, 05:00 UTC is 08:00 in the default Qatar shop.
        let sunday = Utc.with_ymd_and_hms(2026, 10, 25, 5, 0, 0).unwrap();
        let (currency, shop_now) = shop_clock(&pool, sunday).await.unwrap();
        assert_eq!(currency, "QAR");
        assert_eq!(shop_now.hour(), 8);
        let summary = weekly_summary(&pool, &currency, shop_now)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(summary.event_key, "2026-10-25");
        assert_eq!(summary.lines[0], "Sales last week: 0");

        // Only staff notices from the last 24 hours use the budget; the
        // underscore in the prefix is literal.
        for (id, purpose, age_hours) in [
            ("staff-new", "staff_payment_received", 0),
            ("staff-old", "staff_invoice_overdue", 25),
            ("not-staff", "staffing", 0),
            ("setup", "setup", 0),
        ] {
            sqlx::query(
                "INSERT INTO kawave_control.email_outbox
                    (id, recipient, dedupe_key, purpose, expires_at, created_at)
                 VALUES ($1, 'owner@example.test', $1, $2, now() + interval '1 day',
                         now() - make_interval(hours => $3))",
            )
            .bind(id)
            .bind(purpose)
            .bind(age_hours)
            .execute(&pool)
            .await
            .unwrap();
        }
        sqlx::query(
            "INSERT INTO kawave_control.email_outbox
                (id, recipient, dedupe_key, purpose, expires_at, business_id)
             VALUES ('shop-a-1', 'owner@example.test', 'shop-a-1', 'staff_quote_decided',
                     now() + interval '1 day', 'shop-a')",
        )
        .execute(&pool)
        .await
        .unwrap();
        let mut tx = pool.begin().await.unwrap();
        assert_eq!(staff_messages_today(&mut tx).await.unwrap(), 2);
        assert_eq!(
            shop_staff_messages_today(&mut tx, "shop-a").await.unwrap(),
            1
        );
        assert_eq!(
            shop_staff_messages_today(&mut tx, "shop-b").await.unwrap(),
            0
        );
        tx.rollback().await.unwrap();

        weekly_summary_leaves_out_cancelled_documents(&pool).await;
        pool.close().await;
    }

    /// A cancelled sale or payment stays posted beside its reversal; the
    /// weekly summary counts neither.
    async fn weekly_summary_leaves_out_cancelled_documents(pool: &PgPool) {
        use crate::domain::commerce::SettlementInput;
        use crate::domain::payments::{MoneyRequest, post_customer_receipt};
        use crate::domain::reversal::{ReverseRequest, reverse_document};
        use crate::domain::sale::{SaleLineInput, SaleRequest, post_sale};

        crate::bootstrap_owner(pool, "summary_owner", "correct-horse-battery")
            .await
            .expect("summary owner");
        crate::test_support::pin_business_clock_near_noon(pool).await;
        let actor: String =
            sqlx::query_scalar("SELECT id FROM users WHERE username = 'summary_owner'")
                .fetch_one(pool)
                .await
                .expect("summary actor");
        sqlx::raw_sql(
            "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status)
             VALUES ('summary-period', 'Summary period', '1900-01-01', '2200-12-31', 'open');
             INSERT INTO parties (id, display_name, is_customer, is_supplier)
             VALUES ('summary-customer', 'Summary customer', TRUE, FALSE);",
        )
        .execute(pool)
        .await
        .expect("summary fixture");
        sqlx::query(
            "INSERT INTO services (id, name, created_by_user_id)
             VALUES ('summary-service', 'Screen fitting', $1)",
        )
        .bind(&actor)
        .execute(pool)
        .await
        .expect("summary service");
        let sale = |key: &str, price: &str| SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: key.into(),
            period_id: "summary-period".into(),
            party_id: Some("summary-customer".into()),
            memo: None,
            discount_amount: None,
            warranty_policy_id: None,
            credit_override_reason: None,
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: vec![SaleLineInput {
                kind: "service".into(),
                device_id: None,
                variant_id: None,
                service_id: Some("summary-service".into()),
                quantity: Some("1".into()),
                unit_price: price.into(),
                pack_version_id: None,
                line_amount_override: None,
                discount_amount: None,
                discount_percent: None,
                options: None,
                note: None,
            }],
            settlements: vec![SettlementInput {
                method: "on_account".into(),
                amount: price.into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
            due_on: None,
            payment_terms_days: None,
        };
        let receipt = |key: &str, amount: &str| MoneyRequest {
            commission_amount: None,
            idempotency_key: key.into(),
            period_id: "summary-period".into(),
            party_id: "summary-customer".into(),
            memo: None,
            settlements: vec![SettlementInput {
                method: "bank_transfer".into(),
                amount: amount.into(),
                terminal_reference: None,
                cash_session_id: None,
            }],
            allocations: None,
        };
        post_sale(pool, &actor, true, sale("summary-kept-sale", "25.00"))
            .await
            .expect("kept sale");
        let cancelled_sale = post_sale(pool, &actor, true, sale("summary-cancel-sale", "40.00"))
            .await
            .expect("sale to cancel");
        post_customer_receipt(pool, &actor, receipt("summary-kept-receipt", "30.00"))
            .await
            .expect("kept receipt");
        let cancelled_receipt =
            post_customer_receipt(pool, &actor, receipt("summary-cancel-receipt", "50.00"))
                .await
                .expect("receipt to cancel");

        // The Sunday summary whose week holds business today.
        let today: NaiveDate =
            sqlx::query_scalar("SELECT (now() AT TIME ZONE business_time_zone())::date")
                .fetch_one(pool)
                .await
                .expect("business today");
        let sunday = today + Duration::days(7 - i64::from(today.weekday().num_days_from_sunday()));
        let shop_now = sunday.and_hms_opt(8, 0, 0).expect("Sunday morning");
        let before = weekly_summary(pool, "QAR", shop_now)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(before.lines[0], "Sales last week: 2");
        assert_eq!(before.lines[1], "Payments received: QAR 80.00");

        for (key, document_id) in [
            ("summary-cancel-sale-rev", &cancelled_sale.id),
            ("summary-cancel-receipt-rev", &cancelled_receipt.id),
        ] {
            reverse_document(
                pool,
                &actor,
                document_id,
                ReverseRequest {
                    idempotency_key: key.into(),
                    period_id: "summary-period".into(),
                    memo: None,
                },
            )
            .await
            .expect("cancel");
        }
        let after = weekly_summary(pool, "QAR", shop_now)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(after.lines[0], "Sales last week: 1", "a cancelled sale");
        assert_eq!(
            after.lines[1], "Payments received: QAR 30.00",
            "a cancelled payment"
        );
    }
}

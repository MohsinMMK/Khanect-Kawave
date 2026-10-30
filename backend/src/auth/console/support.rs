//! Support requests (CON-9, `docs/specs/platform.md`, Approved Console
//! contract). A signed-in person writes to Khanect from their shop's Help
//! page; the Console lists the requests in its inbox, answers by email
//! outside the app and marks each one done. Requests are never deleted.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};

use crate::AppState;
use crate::auth::console::audit::Entry;
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin};
use crate::auth::extract::AuthUser;
use crate::db::require_pool;
use crate::domain::shop_export::ShopExport;
use crate::error::AppError;

/// Topics a person may choose; the same list as the table's check.
pub const TOPICS: &[&str] = &["question", "problem", "account", "idea"];
/// Requests one person may send in an hour.
const HOURLY_LIMIT: i64 = 5;
/// The shortest wait between two downloads of one shop's records.
const EXPORT_COOLDOWN_MINUTES: i32 = 10;
/// How long the records-download claim may wait, idle, while the ZIP is
/// built. The claim's control transaction holds the shop's download lock
/// until `record_export` commits; it lifts the request pools' 60-second
/// `crate::config::REQUEST_IDLE_IN_TRANSACTION_TIMEOUT` for that wait only.
pub const EXPORT_CLAIM_IDLE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);
/// Requests the inbox lists at once.
const INBOX_LIMIT: i64 = 200;
/// A person's own recent requests on the Help page.
const MINE_LIMIT: i64 = 20;

/// One request as its sender sees it.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct MyRequest {
    pub request_id: String,
    pub topic: String,
    pub message: String,
    pub created_at: DateTime<Utc>,
    pub done_at: Option<DateTime<Utc>>,
}

/// One request as the Console inbox lists it.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct InboxRequest {
    pub request_id: String,
    pub topic: String,
    pub message: String,
    pub page: String,
    pub created_at: DateTime<Utc>,
    pub done_at: Option<DateTime<Utc>>,
    pub done_by_name: Option<String>,
    pub business_id: String,
    pub shop_name: String,
    pub sender_name: String,
    pub sender_email: String,
}

fn checked_message(raw: &str) -> Result<String, AppError> {
    let message = raw.trim();
    let count = message.chars().count();
    if count == 0 {
        return Err(AppError::validation("Write what you need help with."));
    }
    if count > 2000 {
        return Err(AppError::validation(
            "Keep the message to 2,000 characters.",
        ));
    }
    if message
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err(AppError::validation(
            "Remove the hidden characters from the message.",
        ));
    }
    Ok(message.to_string())
}

/// The app page the person was on, kept only when it is short plain text.
fn checked_page(raw: &str) -> String {
    let page = raw.trim();
    if page.chars().count() > 200 || page.chars().any(char::is_control) {
        String::new()
    } else {
        page.to_string()
    }
}

fn managed_ids(user: &AuthUser) -> Result<(&str, &str), AppError> {
    match (user.identity_id.as_deref(), user.business_id.as_deref()) {
        (Some(identity_id), Some(business_id)) => Ok((identity_id, business_id)),
        _ => Err(AppError::validation(
            "Sign in with your email to contact Khanect support.",
        )),
    }
}

/// Send a request from the person's shop. Works while the shop waits for
/// approval and during maintenance.
pub async fn send(
    state: &AppState,
    user: &AuthUser,
    topic: &str,
    raw_message: &str,
    raw_page: &str,
) -> Result<MyRequest, AppError> {
    let (identity_id, business_id) = managed_ids(user)?;
    if !TOPICS.contains(&topic) {
        return Err(AppError::validation("Choose what your message is about."));
    }
    let message = checked_message(raw_message)?;
    let page = checked_page(raw_page);
    let control = require_pool(&state.control)?;
    let mut tx = control.begin().await?;
    // One sender at a time, so the hourly count holds under parallel sends.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended('support:' || $1, 0))")
        .bind(identity_id)
        .execute(&mut *tx)
        .await?;
    let recent: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.support_requests
         WHERE identity_id = $1 AND created_at > now() - interval '1 hour'",
    )
    .bind(identity_id)
    .fetch_one(&mut *tx)
    .await?;
    if recent >= HOURLY_LIMIT {
        return Err(AppError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "You sent several messages in the last hour. Khanect will answer them by email.",
        ));
    }
    let request = sqlx::query_as::<_, MyRequest>(
        "INSERT INTO kawave_control.support_requests
             (request_id, business_id, identity_id, topic, message, page)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING request_id, topic, message, created_at, done_at",
    )
    .bind(crate::ids::new_id())
    .bind(business_id)
    .bind(identity_id)
    .bind(topic)
    .bind(&message)
    .bind(&page)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(request)
}

/// The person's own recent requests in this shop, newest first.
pub async fn mine(state: &AppState, user: &AuthUser) -> Result<Vec<MyRequest>, AppError> {
    let (identity_id, business_id) = managed_ids(user)?;
    let control = require_pool(&state.control)?;
    Ok(sqlx::query_as::<_, MyRequest>(
        "SELECT request_id, topic, message, created_at, done_at
         FROM kawave_control.support_requests
         WHERE identity_id = $1 AND business_id = $2
         ORDER BY created_at DESC, request_id
         LIMIT $3",
    )
    .bind(identity_id)
    .bind(business_id)
    .bind(MINE_LIMIT)
    .fetch_all(control)
    .await?)
}

/// The Console inbox: `open`, `done` or everything, open requests first.
pub async fn inbox(state: &AppState, show: &str) -> Result<Vec<InboxRequest>, AppError> {
    let control = require_pool(&state.control)?;
    let show = match show {
        "" | "open" => "open",
        "done" | "all" => show,
        _ => return Err(AppError::validation("Choose open, done or all.")),
    };
    Ok(sqlx::query_as::<_, InboxRequest>(
        "SELECT r.request_id, r.topic, r.message, r.page, r.created_at, r.done_at,
                COALESCE(NULLIF(o.display_name, ''), o.email_normalized) AS done_by_name,
                r.business_id, b.display_name AS shop_name,
                i.display_name AS sender_name, i.email_normalized AS sender_email
         FROM kawave_control.support_requests r
         JOIN kawave_control.businesses b ON b.business_id = r.business_id
         JOIN kawave_control.identities i ON i.identity_id = r.identity_id
         LEFT JOIN kawave_control.console_operators o ON o.operator_id = r.done_by
         WHERE $1 = 'all' OR (r.done_at IS NULL) = ($1 = 'open')
         ORDER BY r.done_at IS NULL DESC, r.created_at DESC, r.request_id
         LIMIT $2",
    )
    .bind(show)
    .bind(INBOX_LIMIT)
    .fetch_all(control)
    .await?)
}

/// Mark a request answered. Needs no reason; a request already done
/// answers `false`.
pub async fn mark_done(
    state: &AppState,
    session: &ConsoleSession,
    request_id: &str,
    idempotency_key: &str,
) -> Result<Value, AppError> {
    let mut tx = match begin(
        state,
        session,
        request_id,
        idempotency_key,
        "support.done",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let found: Option<(String, bool)> = sqlx::query_as(
        "SELECT business_id, done_at IS NOT NULL FROM kawave_control.support_requests
         WHERE request_id = $1 FOR UPDATE",
    )
    .bind(request_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((business_id, already)) = found else {
        return Err(AppError::not_found("That request could not be found."));
    };
    if !already {
        sqlx::query(
            "UPDATE kawave_control.support_requests
             SET done_at = clock_timestamp(), done_by = $2 WHERE request_id = $1",
        )
        .bind(request_id)
        .bind(&session.operator.operator_id)
        .execute(&mut *tx)
        .await?;
    }
    let response = json!({ "done": !already });
    Entry::by(session, "support.done")
        .target("support_request", request_id)
        .business(&business_id)
        .before(json!({ "done": already }))
        .after(json!({ "done": true }))
        .response(response.clone())
        .idempotency_key(idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Claim the shop's next records download. One runs at a time per shop, so
/// two clicks cannot both pass the cooldown; the returned transaction holds
/// that lock until `record_export` commits it.
pub async fn claim_export(
    state: &AppState,
    business_id: &str,
) -> Result<Transaction<'static, Postgres>, AppError> {
    let control = require_pool(&state.control)?;
    let mut tx = control.begin().await?;
    sqlx::query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)")
        .bind(EXPORT_CLAIM_IDLE_TIMEOUT.as_millis().to_string())
        .execute(&mut *tx)
        .await?;
    let locked: bool = sqlx::query_scalar(
        "SELECT pg_try_advisory_xact_lock(hashtextextended('shop-export:' || $1, 0))",
    )
    .bind(business_id)
    .fetch_one(&mut *tx)
    .await?;
    if !locked {
        return Err(AppError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "This shop's records are being prepared. Try again in a minute.",
        ));
    }
    let recent: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.shop_exports
                        WHERE business_id = $1
                          AND created_at > now() - make_interval(mins => $2))",
    )
    .bind(business_id)
    .bind(EXPORT_COOLDOWN_MINUTES)
    .fetch_one(&mut *tx)
    .await?;
    if recent {
        return Err(AppError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "This shop's records were downloaded a few minutes ago. Try again in 10 minutes.",
        ));
    }
    Ok(tx)
}

/// Record a finished download for the Console and release the shop's lock.
pub async fn record_export(
    mut claim: Transaction<'static, Postgres>,
    business_id: &str,
    identity_id: &str,
    export: &ShopExport,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO kawave_control.shop_exports
             (export_id, business_id, identity_id, tables_count, rows_count, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(crate::ids::new_id())
    .bind(business_id)
    .bind(identity_id)
    .bind(export.tables)
    .bind(export.rows)
    .bind(export.bytes.len() as i64)
    .execute(&mut *claim)
    .await?;
    claim.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_and_pages_are_checked() {
        assert!(checked_message("  ").is_err());
        assert!(checked_message(&"a".repeat(2001)).is_err());
        assert!(checked_message("bell\u{7}").is_err());
        assert_eq!(
            checked_message(" Line one\nLine two ").unwrap(),
            "Line one\nLine two"
        );
        assert_eq!(checked_page("/sales/pos"), "/sales/pos");
        assert_eq!(checked_page("/a\nb"), "");
        assert_eq!(checked_page(&"x".repeat(201)), "");
    }
}

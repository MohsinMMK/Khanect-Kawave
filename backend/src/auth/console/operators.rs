//! Console accounts made and managed from the server (`khanect-console`).
//! There is no browser sign-up. The command never sees a password, a token
//! or the mail key: `create` and `reset-two-factor` set the account's mail
//! as due and the API's lifecycle worker mails the setup link.
//!
//! Every change takes the operator lock and writes a `command` audit row in
//! the same transaction.

use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::PgPool;

use crate::auth::console::audit::{Actor, Entry};
use crate::auth::console::session::{lock_operator_tx, revoke_all_tx};
use crate::auth::credentials::normalize_email;
use crate::error::AppError;

/// The Console time zone of an account made by the command. Shops come from
/// any country (O17), so there is no country default; the person picks
/// their zone in Console settings.
pub const COMMAND_OPERATOR_TIME_ZONE: &str = "UTC";

/// A sign-in email as stored: trimmed, lowercase and a sound address.
pub fn parse_email(raw: &str) -> Result<String, AppError> {
    let email = normalize_email(raw);
    crate::email::validate_email_address(&email)
        .map_err(|_| AppError::validation("Enter a valid email address."))?;
    if email.chars().count() > 254 {
        return Err(AppError::validation("Enter a valid email address."));
    }
    Ok(email)
}

/// A display name as stored: 1–120 characters, no control characters.
pub fn parse_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    let count = name.chars().count();
    if count == 0 || count > 120 || name.chars().any(char::is_control) {
        return Err(AppError::validation("Enter a name of 1 to 120 characters."));
    }
    Ok(name.to_string())
}

fn unknown() -> AppError {
    AppError::not_found("No Console account has that email.")
}

/// One account in `khanect-console list`. No secrets.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct OperatorListRow {
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub status: String,
    pub has_authenticator: bool,
    pub setup_mail_due: bool,
    pub created_at: DateTime<Utc>,
    pub last_sign_in_at: Option<DateTime<Utc>>,
}

/// Make a pending account and set its setup mail as due.
pub async fn create(control: &PgPool, raw_email: &str, raw_name: &str) -> Result<(), AppError> {
    let email = parse_email(raw_email)?;
    let name = parse_name(raw_name)?;
    let operator_id = crate::ids::new_id();
    let mut tx = control.begin().await?;
    let inserted = sqlx::query(
        "INSERT INTO kawave_control.console_operators
             (operator_id, email_normalized, display_name, time_zone, created_by,
              setup_mail_due_at)
         VALUES ($1, $2, $3, $4, 'command', now())
         ON CONFLICT (email_normalized) DO NOTHING",
    )
    .bind(&operator_id)
    .bind(&email)
    .bind(&name)
    .bind(COMMAND_OPERATOR_TIME_ZONE)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted == 0 {
        return Err(AppError::conflict(
            "A Console account with that email already exists.",
        ));
    }
    Entry::new(Actor::Command, "operator.create")
        .target("operator", &operator_id)
        .after(json!({ "role": "super_admin", "status": "pending" }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Every Console account, oldest first.
pub async fn list(control: &PgPool) -> Result<Vec<OperatorListRow>, AppError> {
    Ok(sqlx::query_as::<_, OperatorListRow>(
        "SELECT o.email_normalized AS email, o.display_name, o.role, o.status,
                EXISTS (SELECT 1 FROM kawave_control.console_operator_two_factor f
                        WHERE f.operator_id = o.operator_id AND f.enabled_at IS NOT NULL)
                    AS has_authenticator,
                o.setup_mail_due_at IS NOT NULL AS setup_mail_due,
                o.created_at, o.last_sign_in_at
         FROM kawave_control.console_operators o
         ORDER BY o.created_at, o.operator_id",
    )
    .fetch_all(control)
    .await?)
}

/// Lock the account with this email inside `tx`; its id and status.
async fn find_locked(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    email: &str,
) -> Result<(String, String), AppError> {
    let operator_id: String = sqlx::query_scalar(
        "SELECT operator_id FROM kawave_control.console_operators WHERE email_normalized = $1",
    )
    .bind(email)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(unknown)?;
    lock_operator_tx(tx, &operator_id).await?;
    let status: String = sqlx::query_scalar(
        "SELECT status FROM kawave_control.console_operators WHERE operator_id = $1 FOR UPDATE",
    )
    .bind(&operator_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok((operator_id, status))
}

/// End open links of an account.
async fn end_links_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    operator_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.console_setup_links SET replaced_at = now()
         WHERE operator_id = $1 AND used_at IS NULL AND replaced_at IS NULL",
    )
    .bind(operator_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Remove the authenticator, sign the account out everywhere and mail a
/// new setup link. The password stays: setup asks for it. A disabled account
/// must be enabled first.
pub async fn reset_two_factor(control: &PgPool, raw_email: &str) -> Result<(), AppError> {
    let email = parse_email(raw_email)?;
    let mut tx = control.begin().await?;
    let (operator_id, status) = find_locked(&mut tx, &email).await?;
    if status == "disabled" {
        return Err(AppError::conflict(
            "This account is turned off. Turn it on first.",
        ));
    }
    sqlx::query("DELETE FROM kawave_control.console_operator_two_factor WHERE operator_id = $1")
        .bind(&operator_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET status = 'pending', credential_version = credential_version + 1,
             setup_mail_due_at = now()
         WHERE operator_id = $1",
    )
    .bind(&operator_id)
    .execute(&mut *tx)
    .await?;
    let ended = revoke_all_tx(&mut tx, &operator_id, "credential_changed", None).await?;
    end_links_tx(&mut tx, &operator_id).await?;
    Entry::new(Actor::Command, "operator.reset_two_factor")
        .target("operator", &operator_id)
        .before(json!({ "status": status }))
        .after(json!({ "status": "pending", "sessions_ended": ended }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Turn an account off: it cannot sign in and every session ends.
/// Turning off an account that is off changes nothing.
pub async fn disable(control: &PgPool, raw_email: &str) -> Result<bool, AppError> {
    let email = parse_email(raw_email)?;
    let mut tx = control.begin().await?;
    let (operator_id, status) = find_locked(&mut tx, &email).await?;
    if status == "disabled" {
        return Ok(false);
    }
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET status = 'disabled', disabled_at = now(),
             credential_version = credential_version + 1, setup_mail_due_at = NULL
         WHERE operator_id = $1",
    )
    .bind(&operator_id)
    .execute(&mut *tx)
    .await?;
    let ended = revoke_all_tx(&mut tx, &operator_id, "disabled", None).await?;
    end_links_tx(&mut tx, &operator_id).await?;
    Entry::new(Actor::Command, "operator.disable")
        .target("operator", &operator_id)
        .before(json!({ "status": status }))
        .after(json!({ "status": "disabled", "sessions_ended": ended }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(true)
}

/// Turn an account back on. With a password and a working authenticator it
/// is active again; otherwise it is pending and gets a new setup link.
/// Returns the new status, or `None` when the account was already on.
pub async fn enable(control: &PgPool, raw_email: &str) -> Result<Option<String>, AppError> {
    let email = parse_email(raw_email)?;
    let mut tx = control.begin().await?;
    let (operator_id, status) = find_locked(&mut tx, &email).await?;
    if status != "disabled" {
        return Ok(None);
    }
    let ready: bool = sqlx::query_scalar(
        "SELECT o.password_hash IS NOT NULL AND EXISTS (
                    SELECT 1 FROM kawave_control.console_operator_two_factor f
                    WHERE f.operator_id = o.operator_id AND f.enabled_at IS NOT NULL)
         FROM kawave_control.console_operators o WHERE o.operator_id = $1",
    )
    .bind(&operator_id)
    .fetch_one(&mut *tx)
    .await?;
    let next = if ready { "active" } else { "pending" };
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET status = $2, disabled_at = NULL,
             setup_mail_due_at = CASE WHEN $2 = 'pending' THEN now() ELSE NULL END
         WHERE operator_id = $1",
    )
    .bind(&operator_id)
    .bind(next)
    .execute(&mut *tx)
    .await?;
    Entry::new(Actor::Command, "operator.enable")
        .target("operator", &operator_id)
        .before(json!({ "status": "disabled" }))
        .after(json!({ "status": next }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(Some(next.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emails_and_names_are_checked_as_stored() {
        assert_eq!(
            parse_email("  Ops@Example.QA ").expect("valid"),
            "ops@example.qa"
        );
        assert!(parse_email("not an email").is_err());
        assert!(parse_email("a@b.com\r\nBcc: x@y.com").is_err());
        assert_eq!(parse_name("  Mohsin  ").expect("valid"), "Mohsin");
        assert!(parse_name("   ").is_err());
        assert!(parse_name(&"n".repeat(121)).is_err());
        assert!(parse_name("tab\there").is_err());
    }
}

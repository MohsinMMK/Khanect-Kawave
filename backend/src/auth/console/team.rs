//! The Console team (`docs/specs/platform.md`, Console team). A Super admin
//! invites operators, changes their role and turns their account off or on.
//! An invitation is a pending account whose setup mail the API's lifecycle
//! worker sends, as `khanect-console create` does. No one changes their own
//! role or turns themself off, and the last active Super admin stays.
//!
//! Each change holds the acting operator's lock (from `begin`) and then the
//! target's, so two Super admins changing each other at the same moment may
//! meet a database deadlock; PostgreSQL ends one and it can be tried again.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::operators::{parse_email, parse_name};
use crate::auth::console::session::{ConsoleSession, lock_operator_tx, revoke_all_tx};
use crate::auth::console::shop_actions::{Begun, begin, begin_operator_change};
use crate::db::require_pool;
use crate::error::AppError;

/// One Console account on the Team page. No secrets.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct TeamMember {
    pub operator_id: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub status: String,
    pub has_authenticator: bool,
    pub created_at: DateTime<Utc>,
    pub last_sign_in_at: Option<DateTime<Utc>>,
}

pub async fn list(state: &AppState) -> Result<Vec<TeamMember>, AppError> {
    let control = require_pool(&state.control)?;
    Ok(sqlx::query_as::<_, TeamMember>(
        "SELECT o.operator_id, o.email_normalized AS email, o.display_name, o.role, o.status,
                EXISTS (SELECT 1 FROM kawave_control.console_operator_two_factor f
                        WHERE f.operator_id = o.operator_id AND f.enabled_at IS NOT NULL)
                    AS has_authenticator,
                o.created_at, o.last_sign_in_at
         FROM kawave_control.console_operators o
         ORDER BY o.status = 'disabled', lower(o.display_name), o.operator_id",
    )
    .fetch_all(control)
    .await?)
}

pub fn parse_role(raw: &str) -> Result<&'static str, AppError> {
    match raw {
        "super_admin" => Ok("super_admin"),
        "support" => Ok("support"),
        "viewer" => Ok("viewer"),
        _ => Err(AppError::validation("Choose a role.")),
    }
}

fn not_yourself() -> AppError {
    AppError::validation("Ask another Super admin to change your own account.")
}

fn last_super_admin() -> AppError {
    AppError::conflict("Keep at least one active Super admin.")
}

/// The target locked for the change: its role and status.
async fn lock_member_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
) -> Result<(String, String), AppError> {
    lock_operator_tx(tx, operator_id).await?;
    sqlx::query_as(
        "SELECT role, status FROM kawave_control.console_operators
         WHERE operator_id = $1 FOR UPDATE",
    )
    .bind(operator_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("That Console account could not be found."))
}

/// Whether an active Super admin other than `operator_id` stays. The rows
/// are locked so two changes cannot each count on the other.
async fn other_super_admin_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
) -> Result<bool, AppError> {
    let others: Vec<String> = sqlx::query_scalar(
        "SELECT operator_id FROM kawave_control.console_operators
         WHERE role = 'super_admin' AND status = 'active'
         ORDER BY operator_id FOR UPDATE",
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(others.iter().any(|id| id != operator_id))
}

/// Invite an operator: a pending account with the chosen role whose setup
/// link is mailed to them.
pub async fn invite(
    state: &AppState,
    session: &ConsoleSession,
    raw_email: &str,
    raw_name: &str,
    raw_role: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let email = parse_email(raw_email)?;
    let name = parse_name(raw_name)?;
    let role = parse_role(raw_role)?;
    let mut tx = match begin(
        state,
        session,
        "console_operators",
        &action.idempotency_key,
        "team.invite",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let operator_id = crate::ids::new_id();
    let inserted = sqlx::query(
        "INSERT INTO kawave_control.console_operators
             (operator_id, email_normalized, display_name, role, time_zone, created_by,
              setup_mail_due_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (email_normalized) DO NOTHING",
    )
    .bind(&operator_id)
    .bind(&email)
    .bind(&name)
    .bind(role)
    // There is no country default (O17): the new account starts in the
    // inviting operator's zone and can change it in Console settings.
    .bind(&session.operator.time_zone)
    .bind(&session.operator.operator_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted == 0 {
        return Err(AppError::conflict(
            "A Console account with that email already exists.",
        ));
    }
    let response = json!({ "operator_id": operator_id });
    // The target is the table `begin` checked, so a retry with the same key
    // replays this answer; the new account's id is kept in `after`.
    Entry::by(session, "team.invite")
        .target("console_operators", "console_operators")
        .reason(&action.reason)
        .after(json!({ "operator_id": operator_id, "role": role, "status": "pending" }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Change another operator's role. Their next change uses the new role.
pub async fn set_role(
    state: &AppState,
    session: &ConsoleSession,
    operator_id: &str,
    raw_role: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let role = parse_role(raw_role)?;
    if operator_id == session.operator.operator_id {
        return Err(not_yourself());
    }
    let mut tx = match begin_operator_change(
        state,
        session,
        operator_id,
        &action.idempotency_key,
        "team.role",
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let (before, status) = lock_member_tx(&mut tx, operator_id).await?;
    if before == role {
        return Err(AppError::conflict("They already have this role."));
    }
    if before == "super_admin"
        && status == "active"
        && !other_super_admin_tx(&mut tx, operator_id).await?
    {
        return Err(last_super_admin());
    }
    sqlx::query("UPDATE kawave_control.console_operators SET role = $2 WHERE operator_id = $1")
        .bind(operator_id)
        .bind(role)
        .execute(&mut *tx)
        .await?;
    let response = json!({ "role": role });
    Entry::by(session, "team.role")
        .target("operator", operator_id)
        .reason(&action.reason)
        .before(json!({ "role": before }))
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Turn another operator's account off: they cannot sign in and every
/// session and open link ends.
pub async fn disable(
    state: &AppState,
    session: &ConsoleSession,
    operator_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    if operator_id == session.operator.operator_id {
        return Err(not_yourself());
    }
    let mut tx = match begin_operator_change(
        state,
        session,
        operator_id,
        &action.idempotency_key,
        "team.disable",
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let (role, status) = lock_member_tx(&mut tx, operator_id).await?;
    if status == "disabled" {
        return Err(AppError::conflict("This account is already off."));
    }
    if role == "super_admin"
        && status == "active"
        && !other_super_admin_tx(&mut tx, operator_id).await?
    {
        return Err(last_super_admin());
    }
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET status = 'disabled', disabled_at = now(),
             credential_version = credential_version + 1, setup_mail_due_at = NULL
         WHERE operator_id = $1",
    )
    .bind(operator_id)
    .execute(&mut *tx)
    .await?;
    let ended = revoke_all_tx(&mut tx, operator_id, "disabled", None).await?;
    sqlx::query(
        "UPDATE kawave_control.console_setup_links SET replaced_at = now()
         WHERE operator_id = $1 AND used_at IS NULL AND replaced_at IS NULL",
    )
    .bind(operator_id)
    .execute(&mut *tx)
    .await?;
    let response = json!({ "status": "disabled" });
    Entry::by(session, "team.disable")
        .target("operator", operator_id)
        .reason(&action.reason)
        .before(json!({ "status": status }))
        .after(json!({ "status": "disabled", "sessions_ended": ended }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Turn an account back on. With a password and a working authenticator it
/// is active again; otherwise it is pending and gets a new setup link.
pub async fn enable(
    state: &AppState,
    session: &ConsoleSession,
    operator_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let mut tx = match begin_operator_change(
        state,
        session,
        operator_id,
        &action.idempotency_key,
        "team.enable",
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let (_, status) = lock_member_tx(&mut tx, operator_id).await?;
    if status != "disabled" {
        return Err(AppError::conflict("This account is already on."));
    }
    let ready: bool = sqlx::query_scalar(
        "SELECT o.password_hash IS NOT NULL AND EXISTS (
                    SELECT 1 FROM kawave_control.console_operator_two_factor f
                    WHERE f.operator_id = o.operator_id AND f.enabled_at IS NOT NULL)
         FROM kawave_control.console_operators o WHERE o.operator_id = $1",
    )
    .bind(operator_id)
    .fetch_one(&mut *tx)
    .await?;
    let next = if ready { "active" } else { "pending" };
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET status = $2, disabled_at = NULL,
             setup_mail_due_at = CASE WHEN $2 = 'pending' THEN now() ELSE NULL END
         WHERE operator_id = $1",
    )
    .bind(operator_id)
    .bind(next)
    .execute(&mut *tx)
    .await?;
    let response = json!({ "status": next });
    Entry::by(session, "team.enable")
        .target("operator", operator_id)
        .reason(&action.reason)
        .before(json!({ "status": "disabled" }))
        .after(response.clone())
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_are_the_three_console_roles() {
        assert_eq!(parse_role("support").expect("valid"), "support");
        assert!(parse_role("owner").is_err());
        assert!(parse_role("").is_err());
    }
}

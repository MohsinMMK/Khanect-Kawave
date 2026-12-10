//! Console help for people (CON-4, `docs/specs/platform.md`, Approved
//! Console contract): an account's sign-in (reset password, resend setup,
//! unlock, sign out, turn the authenticator off, suspend, reactivate,
//! change email) and a person's place in one shop (role, permissions,
//! remove, make owner, and the shop's pending invitations).
//!
//! Every change is a table action, as in `shop_actions`: the write limit,
//! the session rechecked under the operator lock, an earlier answer for the
//! same key replayed, then the change, one `console_audit` row and any email
//! in the same transaction. Account changes run on the control pool; shop
//! changes run on the shop's schema-pinned pool through the same rules as
//! Settings › Team (`domain::business_access`). Lock order: operator, the
//! address lock(s), the people's credential locks, then business rows.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction};
use crate::auth::console::canonical_business_id;
use crate::auth::console::mail::{self, PersonNotice};
use crate::auth::console::session::ConsoleSession;
use crate::auth::console::shop_actions::{Begun, begin, begin_on, mail_off, owner_emails_tx};
use crate::auth::lifecycle::{self, MailCtx};
use crate::domain::business_access::{self as access, ConsoleChange, MemberRecord};
use crate::error::AppError;
use crate::tenancy::RegisteredBusinessLease;

/// A person id as stored: a canonical UUID. Anything else is not found.
fn canonical_person_id(raw: &str) -> Result<String, AppError> {
    match uuid::Uuid::parse_str(raw) {
        Ok(id) if id.to_string() == raw => Ok(raw.to_string()),
        _ => Err(AppError::not_found("Person not found.")),
    }
}

fn nothing_pending() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "nothing_pending",
        "This person has no setup waiting.",
    )
}

fn console_mail(state: &AppState) -> Result<MailCtx, AppError> {
    state.lifecycle.resolve_console_mail().ok_or_else(mail_off)
}

/// Tell one address, when Console mail works.
async fn tell_tx(
    state: &AppState,
    tx: &mut Transaction<'_, Postgres>,
    recipient: &str,
    notice: PersonNotice<'_>,
) -> Result<(), AppError> {
    if let Some(mail) = state.lifecycle.resolve_console_mail() {
        mail::queue_person_notice_tx(tx, &mail, recipient, notice).await?;
    }
    Ok(())
}

/// Tell the person and the shop's owners, once each.
async fn tell_shop_tx(
    state: &AppState,
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    person_email: &str,
    notice: PersonNotice<'_>,
) -> Result<(), AppError> {
    let Some(mail) = state.lifecycle.resolve_console_mail() else {
        return Ok(());
    };
    let mut recipients = vec![person_email.to_string()];
    for owner in owner_emails_tx(tx, business_id).await? {
        if !recipients.contains(&owner) {
            recipients.push(owner);
        }
    }
    for recipient in recipients {
        mail::queue_person_notice_tx(tx, &mail, &recipient, notice).await?;
    }
    Ok(())
}

/// Sessions the person has open in any shop, ended now.
async fn end_sessions_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<u64, AppError> {
    Ok(sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp()
         WHERE identity_id = $1 AND revoked_at IS NULL",
    )
    .bind(identity_id)
    .execute(&mut **tx)
    .await?
    .rows_affected())
}

fn audit_entry<'a>(
    session: &'a ConsoleSession,
    action: &'static str,
    identity_id: &'a str,
    table: &'a TableAction,
) -> Entry<'a> {
    Entry::by(session, action)
        .target("person", identity_id)
        .reason(&table.reason)
        .idempotency_key(&table.idempotency_key)
}

macro_rules! open_or_replay {
    ($begun:expr) => {
        match $begun.await? {
            Begun::Replayed(earlier) => return Ok(earlier),
            Begun::Open(tx) => tx,
        }
    };
}

// ---------------------------------------------------------------------------
// The account

/// Email a password reset link. Needs Console mail.
pub async fn reset_password(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mail = console_mail(state)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.reset_password",
        false
    ));
    lifecycle::console_send_reset_tx(&mut tx, &mail, &id).await?;
    let response = json!({ "sent": true });
    audit_entry(session, "person.reset_password", &id, action)
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Send a fresh setup link for a signup still waiting on its email.
pub async fn resend_setup(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mail = console_mail(state)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.resend_setup",
        false
    ));
    if lifecycle::console_resend_setup_tx(&mut tx, &mail, &id)
        .await?
        .is_none()
    {
        // An expired signup was just marked expired; keep that.
        tx.commit().await?;
        return Err(nothing_pending());
    }
    let response = json!({ "sent": true });
    audit_entry(session, "person.resend_setup", &id, action)
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Clear wrong password tries and a locked authenticator. Console sign-in
/// throttles are a different account and stay as they are.
pub async fn unlock(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.unlock",
        false
    ));
    let email = lifecycle::console_lock_person_tx(&mut tx, &id).await?;
    let factor = sqlx::query(
        "UPDATE kawave_control.identity_two_factor
         SET failed_attempts = 0, locked_until = NULL
         WHERE identity_id = $1 AND (failed_attempts > 0 OR locked_until IS NOT NULL)",
    )
    .bind(&id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    // Shop sign-in keys are "{ip}\n{email}"; compare the tail exactly (an
    // `_` in an email would be a LIKE wildcard).
    let throttles = sqlx::query(
        "DELETE FROM kawave_control.login_throttle
         WHERE right(throttle_key, char_length($1) + 1) = E'\\n' || $1
           AND throttle_key NOT LIKE 'console:%'",
    )
    .bind(&email)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let unlocked = factor + throttles > 0;
    let response = json!({ "unlocked": unlocked });
    audit_entry(session, "person.unlock", &id, action)
        .after(json!({ "authenticator_cleared": factor > 0, "throttles_cleared": throttles }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if unlocked {
        tell_tx(state, &mut tx, &email, PersonNotice::Unlocked).await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// End every session the person has, in every shop.
pub async fn sign_out(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.sign_out",
        false
    ));
    let email = lifecycle::console_lock_person_tx(&mut tx, &id).await?;
    let ended = end_sessions_tx(&mut tx, &id).await?;
    let response = json!({ "sessions_ended": ended });
    audit_entry(session, "person.sign_out", &id, action)
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if ended > 0 {
        tell_tx(state, &mut tx, &email, PersonNotice::SignedOut).await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Turn the person's authenticator off (they lost the phone). Their
/// sessions end; they sign in with the password and set it up again.
pub async fn reset_authenticator(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.reset_two_factor",
        true
    ));
    let email = lifecycle::console_lock_person_tx(&mut tx, &id).await?;
    let removed =
        sqlx::query("DELETE FROM kawave_control.identity_two_factor WHERE identity_id = $1")
            .bind(&id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    let mut ended = 0;
    if removed > 0 {
        sqlx::query(
            "UPDATE kawave_control.identities SET credential_version = credential_version + 1
             WHERE identity_id = $1",
        )
        .bind(&id)
        .execute(&mut *tx)
        .await?;
        ended = end_sessions_tx(&mut tx, &id).await?;
        lifecycle::revoke_all_live_caps_tx(&mut tx, &id).await?;
    }
    let response = json!({ "reset": removed > 0, "sessions_ended": ended });
    audit_entry(session, "person.reset_two_factor", &id, action)
        .before(json!({ "two_factor": removed > 0 }))
        .after(json!({ "two_factor": false }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if removed > 0 {
        tell_tx(state, &mut tx, &email, PersonNotice::AuthenticatorReset).await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Shops the person alone keeps open as owner, locked in business order.
async fn sole_owner_shops_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<Vec<String>, AppError> {
    let shops: Vec<(String, String)> = sqlx::query_as(
        "SELECT b.business_id, b.display_name
         FROM kawave_control.businesses b
         JOIN kawave_control.memberships m ON m.business_id = b.business_id
         WHERE m.identity_id = $1 AND m.canonical_role = 'admin' AND m.status = 'active'
           AND b.status = 'ready' AND b.closed_at IS NULL
         ORDER BY b.business_id
         FOR UPDATE OF b",
    )
    .bind(identity_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut alone = Vec::new();
    for (business_id, name) in shops {
        let others: i64 = sqlx::query_scalar(concat!(
            "SELECT count(*) FROM kawave_control.memberships m
             JOIN kawave_control.identities i ON i.identity_id = m.identity_id
             WHERE m.business_id = $1 AND m.identity_id <> $2
               AND m.canonical_role = 'admin' AND m.status = 'active'
               AND m.actor_user_id = m.identity_id AND i.is_active AND ",
            crate::credential_ready_sql!("i.")
        ))
        .bind(&business_id)
        .bind(identity_id)
        .fetch_one(&mut **tx)
        .await?;
        if others == 0 {
            alone.push(name);
        }
    }
    Ok(alone)
}

/// Pause the whole account: no sign-in to any shop, sessions and links
/// end. Refused while the person is the only owner of an open shop.
pub async fn suspend(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.suspend",
        true
    ));
    let email = lifecycle::console_lock_person_tx(&mut tx, &id).await?;
    let active: bool = sqlx::query_scalar(
        "SELECT is_active FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(&id)
    .fetch_one(&mut *tx)
    .await?;
    let mut ended = 0;
    if active {
        let alone = sole_owner_shops_tx(&mut tx, &id).await?;
        if let Some(shop) = alone.first() {
            return Err(AppError::new(
                axum::http::StatusCode::CONFLICT,
                "last_active_admin",
                format!(
                    "This person is the only owner of {shop}. Make someone else an owner first."
                ),
            ));
        }
        sqlx::query(
            "UPDATE kawave_control.identities
             SET is_active = FALSE, credential_version = credential_version + 1
             WHERE identity_id = $1",
        )
        .bind(&id)
        .execute(&mut *tx)
        .await?;
        ended = end_sessions_tx(&mut tx, &id).await?;
        lifecycle::revoke_all_live_caps_tx(&mut tx, &id).await?;
    }
    let response = json!({ "suspended": active, "sessions_ended": ended });
    audit_entry(session, "person.suspend", &id, action)
        .before(json!({ "active": active }))
        .after(json!({ "active": false }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if active {
        tell_tx(
            state,
            &mut tx,
            &email,
            PersonNotice::Suspended {
                reason: &action.reason,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Let a paused account sign in again.
pub async fn reactivate(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.reactivate",
        true
    ));
    let email = lifecycle::console_lock_person_tx(&mut tx, &id).await?;
    let reactivated = sqlx::query(
        "UPDATE kawave_control.identities SET is_active = TRUE
         WHERE identity_id = $1 AND NOT is_active",
    )
    .bind(&id)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;
    let response = json!({ "reactivated": reactivated });
    audit_entry(session, "person.reactivate", &id, action)
        .after(json!({ "active": true }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if reactivated {
        tell_tx(state, &mut tx, &email, PersonNotice::Reactivated).await?;
    }
    tx.commit().await?;
    Ok(response)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmailChangeRequest {
    pub new_email: String,
    pub reason: String,
    pub idempotency_key: String,
}

/// Start moving the account to a new email: a confirm link goes to the new
/// inbox and the old address is told. Nothing changes until it is opened.
pub async fn change_email(
    state: &AppState,
    session: &ConsoleSession,
    raw_identity_id: &str,
    request: EmailChangeRequest,
) -> Result<Value, AppError> {
    let id = canonical_person_id(raw_identity_id)?;
    let action = TableAction::parse(&request.reason, &request.idempotency_key)?;
    let mail = console_mail(state)?;
    let mut tx = open_or_replay!(begin(
        state,
        session,
        &id,
        &action.idempotency_key,
        "person.email_change",
        true
    ));
    let (old, new) =
        lifecycle::console_start_email_change_tx(&mut tx, &mail, &id, &request.new_email).await?;
    let response = json!({ "sent": true });
    audit_entry(session, "person.email_change", &id, &action)
        .before(json!({ "email": old }))
        .after(json!({ "pending_email": new }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    mail::queue_person_notice_tx(
        &mut tx,
        &mail,
        &old,
        PersonNotice::EmailChangeRequested { new_email: &new },
    )
    .await?;
    tx.commit().await?;
    Ok(response)
}

// ---------------------------------------------------------------------------
// A person's place in one shop

async fn shop_lease(
    state: &AppState,
    business_id: &str,
) -> Result<RegisteredBusinessLease, AppError> {
    crate::tenancy::resolve_registered_business(state, business_id)
        .await
        .map_err(|error| {
            if error.code == "not_found" {
                AppError::not_found("Shop not found.")
            } else {
                error
            }
        })
}

async fn shop_name_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
) -> Result<String, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT display_name FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_one(&mut **tx)
    .await?)
}

fn change<'a>(session: &'a ConsoleSession, action: &'a TableAction) -> ConsoleChange<'a> {
    ConsoleChange {
        operator_id: &session.operator.operator_id,
        operator_name: &session.operator.display_name,
        reason: &action.reason,
        idempotency_key: &action.idempotency_key,
        owner_handover: false,
    }
}

fn person_name(record: &MemberRecord) -> &str {
    if record.display_name.trim().is_empty() {
        &record.email
    } else {
        &record.display_name
    }
}

fn member_json(record: &MemberRecord) -> Value {
    serde_json::to_value(record).unwrap_or(Value::Null)
}

/// Lock the shop with `participants` plus its oldest owner, checking that
/// owner did not change while the locks were taken. Returns the owner.
async fn lock_shop_with_owner_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    schema: &str,
    participants: &[&str],
) -> Result<String, AppError> {
    let (owner, _) = access::console_owner_tx(tx, business_id).await?;
    let mut ids = participants.to_vec();
    ids.push(&owner);
    access::console_lock_shop_tx(tx, business_id, schema, &ids).await?;
    let (live, _) = access::console_owner_tx(tx, business_id).await?;
    if live != owner {
        return Err(AppError::conflict("This shop just changed. Try again."));
    }
    Ok(owner)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RoleRequest {
    pub role: String,
    /// The job under that role; unchanged (or the new role's own) when left out.
    #[serde(default)]
    pub job: Option<String>,
    pub expected_membership_version: i32,
    pub reason: String,
    pub idempotency_key: String,
}

/// Change a person's role in a shop (not to or from owner: that is
/// `make_owner`, or a role change on an owner with another owner left).
pub async fn change_role(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    raw_identity_id: &str,
    request: RoleRequest,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let id = canonical_person_id(raw_identity_id)?;
    let action = TableAction::parse(&request.reason, &request.idempotency_key)?;
    let lease = shop_lease(state, &business_id).await?;
    let mut tx = open_or_replay!(begin_on(
        state,
        lease.pool(),
        session,
        &id,
        &action.idempotency_key,
        "member.role",
        true
    ));
    access::console_lock_shop_tx(&mut tx, &business_id, lease.schema(), &[&id]).await?;
    let before = access::console_member_tx(&mut tx, &business_id, &id).await?;
    let changed =
        before.role != request.role || request.job.as_ref().is_some_and(|job| *job != before.job);
    let after = if changed {
        access::console_change_member_tx(
            &mut tx,
            &business_id,
            &id,
            Some(&request.role),
            request.job.as_deref(),
            None,
            request.expected_membership_version,
            &change(session, &action),
        )
        .await?
        .1
    } else {
        if before.membership_version != request.expected_membership_version {
            return Err(AppError::version_conflict(before.membership_version));
        }
        access::console_member_tx(&mut tx, &business_id, &id).await?
    };
    let response = json!({ "changed": changed, "member": member_json(&after) });
    audit_entry(session, "member.role", &id, &action)
        .business(&business_id)
        .before(
            json!({ "role": before.role, "job": before.job, "version": before.membership_version }),
        )
        .after(json!({ "role": after.role, "job": after.job, "version": after.membership_version }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if changed {
        let shop = shop_name_tx(&mut tx, &business_id).await?;
        tell_shop_tx(
            state,
            &mut tx,
            &business_id,
            &after.email,
            PersonNotice::ShopRole {
                shop: &shop,
                person: person_name(&after),
                role: &after.job,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionsRequest {
    pub overrides: BTreeMap<String, bool>,
    pub expected_permissions_version: i32,
    pub reason: String,
    pub idempotency_key: String,
}

/// Replace a person's permission adjustments in a shop. The shop's oldest
/// owner is stored as the author; the audit rows say the Console did it.
pub async fn set_permissions(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    raw_identity_id: &str,
    request: PermissionsRequest,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let id = canonical_person_id(raw_identity_id)?;
    let action = TableAction::parse(&request.reason, &request.idempotency_key)?;
    let lease = shop_lease(state, &business_id).await?;
    let mut tx = open_or_replay!(begin_on(
        state,
        lease.pool(),
        session,
        &id,
        &action.idempotency_key,
        "member.permissions",
        true
    ));
    let owner = lock_shop_with_owner_tx(&mut tx, &business_id, lease.schema(), &[&id]).await?;
    let person = access::console_member_tx(&mut tx, &business_id, &id).await?;
    let view = crate::domain::staff_permissions::replace_console_tx(
        &mut tx,
        &business_id,
        &owner,
        &id,
        &request.overrides,
        request.expected_permissions_version,
        &change(session, &action),
    )
    .await?;
    let view = serde_json::to_value(view).map_err(|_| AppError::internal())?;
    let response = json!({ "permissions": view });
    audit_entry(session, "member.permissions", &id, &action)
        .business(&business_id)
        .after(json!({ "overrides": request.overrides }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    let shop = shop_name_tx(&mut tx, &business_id).await?;
    tell_shop_tx(
        state,
        &mut tx,
        &business_id,
        &person.email,
        PersonNotice::ShopPermissions {
            shop: &shop,
            person: person_name(&person),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(response)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VersionedAction {
    pub expected_version: i32,
    pub reason: String,
    pub idempotency_key: String,
}

/// Take a person out of a shop. Their past records stay; the last owner
/// cannot be removed.
pub async fn remove(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    raw_identity_id: &str,
    request: VersionedAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let id = canonical_person_id(raw_identity_id)?;
    let action = TableAction::parse(&request.reason, &request.idempotency_key)?;
    let lease = shop_lease(state, &business_id).await?;
    let mut tx = open_or_replay!(begin_on(
        state,
        lease.pool(),
        session,
        &id,
        &action.idempotency_key,
        "member.remove",
        true
    ));
    access::console_lock_shop_tx(&mut tx, &business_id, lease.schema(), &[&id]).await?;
    let before = access::console_member_tx(&mut tx, &business_id, &id).await?;
    let removed = before.status != "revoked";
    if removed {
        access::console_change_member_tx(
            &mut tx,
            &business_id,
            &id,
            None,
            None,
            Some("revoked"),
            request.expected_version,
            &change(session, &action),
        )
        .await?;
    }
    let response = json!({ "removed": removed });
    audit_entry(session, "member.remove", &id, &action)
        .business(&business_id)
        .before(json!({ "status": before.status, "role": before.role }))
        .after(json!({ "status": "revoked" }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if removed {
        let shop = shop_name_tx(&mut tx, &business_id).await?;
        tell_shop_tx(
            state,
            &mut tx,
            &business_id,
            &before.email,
            PersonNotice::ShopRemoved {
                shop: &shop,
                person: person_name(&before),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FormerOwner {
    pub identity_id: String,
    pub role: String,
    #[serde(default)]
    pub job: Option<String>,
    pub expected_membership_version: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MakeOwnerRequest {
    pub expected_membership_version: i32,
    /// An owner who steps down to this role in the same change.
    pub former_owner: Option<FormerOwner>,
    pub reason: String,
    pub idempotency_key: String,
}

/// Make an active person an owner, optionally moving a current owner to
/// another role in the same change (an owner who left the business).
pub async fn make_owner(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    raw_identity_id: &str,
    request: MakeOwnerRequest,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let id = canonical_person_id(raw_identity_id)?;
    let action = TableAction::parse(&request.reason, &request.idempotency_key)?;
    let former = match &request.former_owner {
        Some(former) => {
            let former_id = canonical_person_id(&former.identity_id)?;
            if former_id == id {
                return Err(AppError::validation(
                    "Choose a different person to step down.",
                ));
            }
            if former.role == "admin" {
                return Err(AppError::validation("Choose the role they move to."));
            }
            Some((former_id, former))
        }
        None => None,
    };
    let lease = shop_lease(state, &business_id).await?;
    let mut tx = open_or_replay!(begin_on(
        state,
        lease.pool(),
        session,
        &id,
        &action.idempotency_key,
        "member.make_owner",
        true
    ));
    let mut participants = vec![id.as_str()];
    if let Some((former_id, _)) = &former {
        participants.push(former_id.as_str());
    }
    access::console_lock_shop_tx(&mut tx, &business_id, lease.schema(), &participants).await?;
    let before = access::console_member_tx(&mut tx, &business_id, &id).await?;
    if before.status != "active" {
        return Err(AppError::conflict(
            "Only someone active in this shop can be made an owner.",
        ));
    }
    let console = change(session, &action);
    let promoted = before.role != "admin";
    let after = if promoted {
        access::console_change_member_tx(
            &mut tx,
            &business_id,
            &id,
            Some("admin"),
            None,
            None,
            request.expected_membership_version,
            &ConsoleChange {
                owner_handover: former.is_some(),
                ..change(session, &action)
            },
        )
        .await?
        .1
    } else {
        if before.membership_version != request.expected_membership_version {
            return Err(AppError::version_conflict(before.membership_version));
        }
        before.clone()
    };
    let stepped_down = match &former {
        Some((former_id, former)) => {
            let current = access::console_member_tx(&mut tx, &business_id, former_id).await?;
            if current.role != "admin" || current.status != "active" {
                return Err(AppError::conflict(
                    "The person stepping down is not an owner.",
                ));
            }
            Some(
                access::console_change_member_tx(
                    &mut tx,
                    &business_id,
                    former_id,
                    Some(&former.role),
                    former.job.as_deref(),
                    None,
                    former.expected_membership_version,
                    &console,
                )
                .await?
                .1,
            )
        }
        None => None,
    };
    let response = json!({
        "changed": promoted || stepped_down.is_some(),
        "member": member_json(&after),
        "former_owner": stepped_down.as_ref().map(member_json),
    });
    audit_entry(session, "member.make_owner", &id, &action)
        .business(&business_id)
        .before(json!({ "role": before.role }))
        .after(json!({
            "role": "admin",
            "former_owner": stepped_down.as_ref().map(|record| json!({
                "identity_id": record.identity_id,
                "role": record.role,
            })),
        }))
        .response(response.clone())
        .write_tx(&mut tx)
        .await?;
    if promoted {
        let shop = shop_name_tx(&mut tx, &business_id).await?;
        tell_shop_tx(
            state,
            &mut tx,
            &business_id,
            &after.email,
            PersonNotice::ShopOwner {
                shop: &shop,
                person: person_name(&after),
            },
        )
        .await?;
    }
    if let Some(record) = &stepped_down {
        let shop = shop_name_tx(&mut tx, &business_id).await?;
        tell_shop_tx(
            state,
            &mut tx,
            &business_id,
            &record.email,
            PersonNotice::ShopRole {
                shop: &shop,
                person: person_name(record),
                role: &record.role,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Resend (`resend`) or cancel a shop's pending invitation, issued again
/// from the shop's oldest owner.
async fn reissue_invitation(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    invitation_id: &str,
    request: VersionedAction,
    resend: bool,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    if invitation_id.is_empty() || invitation_id.len() > 64 {
        return Err(AppError::not_found("Invitation not found."));
    }
    let action = TableAction::parse(&request.reason, &request.idempotency_key)?;
    let mail = if resend {
        Some(console_mail(state)?)
    } else {
        None
    };
    let lease = shop_lease(state, &business_id).await?;
    let audit_action = if resend {
        "invite.resend"
    } else {
        "invite.revoke"
    };
    let mut tx = open_or_replay!(begin_on(
        state,
        lease.pool(),
        session,
        invitation_id,
        &action.idempotency_key,
        audit_action,
        false
    ));
    let (recipient, email) =
        access::console_invitation_probe(lease.pool(), &business_id, invitation_id).await?;
    access::console_lock_address_tx(&mut tx, &email).await?;
    lock_shop_with_owner_tx(&mut tx, &business_id, lease.schema(), &[&recipient]).await?;
    let record = access::console_reissue_invitation_tx(
        &mut tx,
        &business_id,
        invitation_id,
        &recipient,
        request.expected_version,
        mail.as_ref(),
        &change(session, &action),
    )
    .await?;
    let record = serde_json::to_value(record).map_err(|_| AppError::internal())?;
    let response = json!({ "invitation": record });
    Entry::by(session, audit_action)
        .target("invitation", invitation_id)
        .business(&business_id)
        .reason(&action.reason)
        .after(json!({ "invitation": record }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

pub async fn resend_invitation(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    invitation_id: &str,
    request: VersionedAction,
) -> Result<Value, AppError> {
    reissue_invitation(
        state,
        session,
        raw_business_id,
        invitation_id,
        request,
        true,
    )
    .await
}

pub async fn revoke_invitation(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    invitation_id: &str,
    request: VersionedAction,
) -> Result<Value, AppError> {
    reissue_invitation(
        state,
        session,
        raw_business_id,
        invitation_id,
        request,
        false,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn person_ids_are_canonical_uuids() {
        let id = "8a4f2a8e-1d0b-4c38-9a6f-3a2f0c1e7b55";
        assert_eq!(canonical_person_id(id).unwrap(), id);
        for wrong in [
            "",
            "8A4F2A8E-1D0B-4C38-9A6F-3A2F0C1E7B55",
            "8a4f2a8e1d0b4c389a6f3a2f0c1e7b55",
            "not-a-person",
        ] {
            assert_eq!(canonical_person_id(wrong).unwrap_err().code, "not_found");
        }
    }
}

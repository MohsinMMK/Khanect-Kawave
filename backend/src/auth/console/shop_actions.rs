//! Console changes to one shop (CON-3, `docs/specs/platform.md`, Every
//! change): decline, ask for details, resend the approver email, suspend,
//! reactivate, close, ask the owner to export, retry a failed creation, the
//! Internal tag and notes.
//!
//! Each change follows `approve_shop`: the per-operator write limit, one
//! control transaction with the session rechecked under the operator lock,
//! an earlier result for the same idempotency key replayed, the shop row
//! locked, then the change, one `console_audit` row and any owner email in
//! the same transaction. A change that does not apply (a shop that is not
//! waiting, already paused, and so on) answers `false` and changes nothing.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};

use crate::AppState;
use crate::auth::console::audit::{Entry, TableAction, replay_tx};
use crate::auth::console::canonical_business_id;
use crate::auth::console::mail::{self, ShopNotice};
use crate::auth::console::session::{self, ConsoleSession, recheck_tx};
use crate::auth::rate_limit::reserve_console_write;
use crate::auth::shop_access;
use crate::db::require_pool;
use crate::error::AppError;

/// The most notes one shop lists.
const NOTE_LIST_LIMIT: i64 = 200;

pub(super) fn mail_off() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "mail_off",
        "Email is not set up, so nothing was sent.",
    )
}

pub(super) enum Begun {
    Replayed(Value),
    Open(Transaction<'static, Postgres>),
}

/// Open one Console change: the operator's role allowed to make `action`,
/// the write limit, the session rechecked under the operator lock (with a
/// code in the last 10 minutes when `code_again`) and the role checked
/// again as it is now, then an earlier answer for the same key.
pub(super) async fn begin(
    state: &AppState,
    session: &ConsoleSession,
    target_id: &str,
    idempotency_key: &str,
    action: &'static str,
    code_again: bool,
) -> Result<Begun, AppError> {
    let control = require_pool(&state.control)?;
    begin_on(
        state,
        control,
        session,
        target_id,
        idempotency_key,
        action,
        code_again,
    )
    .await
}

/// `begin` with the transaction on `pool`: a shop's schema-pinned pool for
/// a change inside the shop (its control tables are the same database).
pub(super) async fn begin_on(
    state: &AppState,
    pool: &PgPool,
    session: &ConsoleSession,
    target_id: &str,
    idempotency_key: &str,
    action: &'static str,
    code_again: bool,
) -> Result<Begun, AppError> {
    open(
        state,
        pool,
        session,
        target_id,
        idempotency_key,
        action,
        code_again,
        None,
    )
    .await
}

/// `begin` for a change to another operator's account (role, off, on). Both
/// operators' locks are taken in one stable order (lowest id first) before
/// the session recheck, so two Super admins changing each other at once
/// never deadlock: the second waits, then its recheck refuses it clearly
/// (`404` when its own session was ended, `403` when it lost the role).
pub(super) async fn begin_operator_change(
    state: &AppState,
    session: &ConsoleSession,
    operator_id: &str,
    idempotency_key: &str,
    action: &'static str,
) -> Result<Begun, AppError> {
    let control = require_pool(&state.control)?;
    open(
        state,
        control,
        session,
        operator_id,
        idempotency_key,
        action,
        true,
        Some(operator_id),
    )
    .await
}

async fn open(
    state: &AppState,
    pool: &PgPool,
    session: &ConsoleSession,
    target_id: &str,
    idempotency_key: &str,
    action: &'static str,
    code_again: bool,
    other_operator: Option<&str>,
) -> Result<Begun, AppError> {
    session::require_role(&session.operator.role, action)?;
    if code_again && !session.stepped_up() {
        return Err(session::step_up_required());
    }
    let control = require_pool(&state.control)?;
    reserve_console_write(control, &session.operator.operator_id).await?;
    let mut tx = pool.begin().await?;
    if let Some(other) = other_operator {
        let mut both = [session.operator.operator_id.as_str(), other];
        both.sort_unstable();
        for operator_id in both {
            session::lock_operator_tx(&mut tx, operator_id).await?;
        }
        sqlx::query(
            "SELECT operator_id FROM kawave_control.console_operators
             WHERE operator_id = ANY($1) ORDER BY operator_id FOR UPDATE",
        )
        .bind(&both[..])
        .execute(&mut *tx)
        .await?;
    }
    // Advisory transaction locks are re-entrant, so the recheck's own
    // operator lock below adds nothing when both are already held.
    let role = recheck_tx(&mut tx, session, code_again).await?;
    session::require_role(&role, action)?;
    if let Some(earlier) = replay_tx(
        &mut tx,
        &session.operator.operator_id,
        session.request_hash.as_deref(),
        idempotency_key,
        action,
        target_id,
    )
    .await?
    {
        return Ok(Begun::Replayed(earlier));
    }
    Ok(Begun::Open(tx))
}

/// The shop row, locked for the change.
#[derive(sqlx::FromRow)]
pub(super) struct LockedShop {
    pub(super) shop_name: String,
    pub(super) status: String,
    pub(super) access_status: String,
    pub(super) waiting: bool,
    pub(super) suspended: bool,
    pub(super) closed: bool,
    pub(super) internal: bool,
    pub(super) rerequest_count: i32,
}

pub(super) async fn lock_shop_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
) -> Result<LockedShop, AppError> {
    sqlx::query_as::<_, LockedShop>(
        "SELECT display_name AS shop_name, status, access_status,
                access_status = 'pending' AND access_requested_at IS NOT NULL AS waiting,
                suspended_at IS NOT NULL AS suspended, closed_at IS NOT NULL AS closed,
                internal, access_rerequest_count AS rerequest_count
         FROM kawave_control.businesses WHERE business_id = $1 FOR UPDATE",
    )
    .bind(business_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Shop not found."))
}

/// The shop's active owners with active accounts, oldest first.
pub(crate) async fn owner_emails_tx(
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
) -> Result<Vec<String>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT i.email_normalized
         FROM kawave_control.memberships m
         JOIN kawave_control.identities i ON i.identity_id = m.identity_id
         WHERE m.business_id = $1 AND m.canonical_role = 'admin'
           AND m.status = 'active' AND i.is_active
         ORDER BY m.created_at, m.identity_id",
    )
    .bind(business_id)
    .fetch_all(&mut **tx)
    .await?)
}

pub(super) async fn tell_owners_tx(
    state: &AppState,
    tx: &mut Transaction<'_, Postgres>,
    business_id: &str,
    shop_name: &str,
    notice: ShopNotice,
    message: &str,
    can_ask_again: bool,
) -> Result<(), AppError> {
    let Some(mail) = state.lifecycle.resolve_console_mail() else {
        return Ok(());
    };
    for owner in owner_emails_tx(tx, business_id).await? {
        mail::queue_shop_notice_tx(tx, &mail, &owner, shop_name, notice, message, can_ask_again)
            .await?;
    }
    Ok(())
}

/// Turn a waiting shop down with a reason its owner reads. The owner may
/// fix the details and ask again once; a second decline is final.
pub async fn decline_shop(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.decline",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    let declined =
        shop.waiting && shop_access::decline_tx(&mut tx, &business_id, &action.reason).await?;
    let can_ask_again = shop.rerequest_count < shop_access::MAX_REREQUESTS;
    let response = json!({ "declined": declined, "can_ask_again": declined && can_ask_again });
    Entry::by(session, "shop.decline")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "access_status": shop.access_status, "waiting": shop.waiting }))
        .after(json!({ "access_status": if declined { "declined" } else { "unchanged" } }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    if declined {
        tell_owners_tx(
            state,
            &mut tx,
            &business_id,
            &shop.shop_name,
            ShopNotice::Declined,
            &action.reason,
            can_ask_again,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Email the owner of a waiting shop a question (the reason field). The
/// shop keeps waiting, marked with when it was asked.
pub async fn ask_for_details(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mail = state
        .lifecycle
        .resolve_console_mail()
        .ok_or_else(mail_off)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.ask_details",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    let owners = if shop.waiting {
        owner_emails_tx(&mut tx, &business_id).await?
    } else {
        Vec::new()
    };
    let asked = !owners.is_empty();
    if asked {
        sqlx::query(
            "UPDATE kawave_control.businesses SET access_info_requested_at = clock_timestamp()
             WHERE business_id = $1",
        )
        .bind(&business_id)
        .execute(&mut *tx)
        .await?;
    }
    let response = json!({ "asked": asked });
    Entry::by(session, "shop.ask_details")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "waiting": shop.waiting }))
        .after(json!({ "owners_emailed": owners.len() }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    for owner in &owners {
        mail::queue_shop_notice_tx(
            &mut tx,
            &mail,
            owner,
            &shop.shop_name,
            ShopNotice::DetailsRequested,
            &action.reason,
            false,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Mint a new approval link and code for a waiting shop and email them to
/// the approver, so the old ones stop working.
pub async fn resend_approver_email(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mail = state.lifecycle.approver_mail().ok_or_else(|| {
        AppError::new(
            axum::http::StatusCode::CONFLICT,
            "mail_off",
            "No approver email or mail is set up, so nothing was sent.",
        )
    })?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.resend_approver",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    let sent = shop.waiting && shop_access::remint_tx(&mut tx, &business_id, &mail).await?;
    let response = json!({ "sent": sent });
    Entry::by(session, "shop.resend_approver")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "waiting": shop.waiting }))
        .after(json!({ "new_code": sent }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Pause a shop: nobody signs in or reaches a staff route, every session
/// in it ends in the same transaction, and its data is untouched.
pub async fn suspend_shop(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.suspend",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    let mut ended = 0_u64;
    if !shop.suspended {
        sqlx::query(
            "UPDATE kawave_control.businesses
             SET suspended_at = clock_timestamp(), suspended_reason = $2
             WHERE business_id = $1",
        )
        .bind(&business_id)
        .bind(&action.reason)
        .execute(&mut *tx)
        .await?;
        ended = sqlx::query(
            "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp()
             WHERE business_id = $1 AND revoked_at IS NULL",
        )
        .bind(&business_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    }
    let suspended = !shop.suspended;
    let response = json!({ "suspended": suspended, "sessions_ended": ended });
    Entry::by(session, "shop.suspend")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "suspended": shop.suspended }))
        .after(json!({ "suspended": true, "sessions_ended": ended }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    if suspended {
        tell_owners_tx(
            state,
            &mut tx,
            &business_id,
            &shop.shop_name,
            ShopNotice::Suspended,
            &action.reason,
            false,
        )
        .await?;
    }
    tx.commit().await?;
    state.integrations.known.forget_shop(&business_id);
    Ok(response)
}

/// Clear a suspension; people sign in again on their next request. A
/// closed shop stays closed.
pub async fn reactivate_shop(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.reactivate",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    if shop.closed {
        return Err(AppError::conflict(
            "This shop is closed, so it cannot open again from the Console.",
        ));
    }
    if shop.suspended {
        sqlx::query(
            "UPDATE kawave_control.businesses SET suspended_at = NULL, suspended_reason = NULL
             WHERE business_id = $1",
        )
        .bind(&business_id)
        .execute(&mut *tx)
        .await?;
    }
    let response = json!({ "reactivated": shop.suspended });
    Entry::by(session, "shop.reactivate")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "suspended": shop.suspended }))
        .after(json!({ "suspended": false }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    if shop.suspended {
        tell_owners_tx(
            state,
            &mut tx,
            &business_id,
            &shop.shop_name,
            ShopNotice::Reactivated,
            "",
            false,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(response)
}

/// Refused close: only a suspended shop can be closed (`docs/specs/platform.md`,
/// Close shop), so closing is always the second, deliberate step.
fn shop_not_suspended() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "shop_not_suspended",
        "Suspend the shop before closing it.",
    )
}

/// Close a shop for good: it stays suspended, every session ends, and its
/// records are kept and never deleted. Only a suspended shop closes, and the
/// operator types the shop's name to confirm. A closed shop does not open
/// again from the Console.
pub async fn close_shop(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    confirm_name: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.close",
        true,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    if !shop.suspended && !shop.closed {
        return Err(shop_not_suspended());
    }
    if confirm_name.trim() != shop.shop_name.trim() {
        return Err(AppError::validation(
            "Type the shop's name exactly to close it.",
        ));
    }
    let mut ended = 0_u64;
    if !shop.closed {
        sqlx::query(
            "UPDATE kawave_control.businesses
             SET closed_at = clock_timestamp(),
                 suspended_at = COALESCE(suspended_at, clock_timestamp()),
                 suspended_reason = $2
             WHERE business_id = $1",
        )
        .bind(&business_id)
        .bind(&action.reason)
        .execute(&mut *tx)
        .await?;
        ended = sqlx::query(
            "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp()
             WHERE business_id = $1 AND revoked_at IS NULL",
        )
        .bind(&business_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        crate::ai::keys::forget_closed_shop(&mut tx, &business_id).await?;
        crate::integrations::apps::forget_closed_shop(&mut tx, &business_id).await?;
    }
    let closed = !shop.closed;
    let response = json!({ "closed": closed, "sessions_ended": ended });
    Entry::by(session, "shop.close")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "closed": shop.closed, "suspended": shop.suspended }))
        .after(json!({ "closed": true, "suspended": true, "sessions_ended": ended }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    if closed {
        tell_owners_tx(
            state,
            &mut tx,
            &business_id,
            &shop.shop_name,
            ShopNotice::Closed,
            &action.reason,
            false,
        )
        .await?;
    }
    tx.commit().await?;
    state.integrations.known.forget_shop(&business_id);
    Ok(response)
}

/// Email the shop's owners to download their records (Settings, Your data),
/// usually before the shop closes. The reason is the message they read.
pub async fn offer_export(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    if state.lifecycle.resolve_console_mail().is_none() {
        return Err(mail_off());
    }
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.offer_export",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    if shop.closed {
        return Err(AppError::conflict(
            "This shop is closed, so its owners cannot sign in to download their records.",
        ));
    }
    let owners = owner_emails_tx(&mut tx, &business_id).await?.len();
    let response = json!({ "sent": owners > 0, "owners": owners });
    Entry::by(session, "shop.offer_export")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .after(json!({ "owners": owners }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tell_owners_tx(
        state,
        &mut tx,
        &business_id,
        &shop.shop_name,
        ShopNotice::ExportOffered,
        &action.reason,
        false,
    )
    .await?;
    tx.commit().await?;
    Ok(response)
}

/// Rerun creation for a shop whose setup failed. Needs no reason. The
/// rerun runs outside a transaction (it builds the shop's schema), so the
/// key is checked before and again when the result is recorded.
pub async fn retry_creation(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    idempotency_key: &str,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::unavailable)?;
    let failed = {
        let mut tx = match begin(
            state,
            session,
            &business_id,
            idempotency_key,
            "shop.retry_creation",
            false,
        )
        .await?
        {
            Begun::Replayed(earlier) => return Ok(earlier),
            Begun::Open(tx) => tx,
        };
        let shop = lock_shop_tx(&mut tx, &business_id).await?;
        tx.rollback().await?;
        shop.status == "failed"
    };
    let control = require_pool(&state.control)?;
    let (status, last_error) = if failed {
        crate::auth::lifecycle::retry_failed_creation(control, &state.tenants, &base, &business_id)
            .await?
    } else {
        sqlx::query_as(
            "SELECT status, last_error FROM kawave_control.businesses WHERE business_id = $1",
        )
        .bind(&business_id)
        .fetch_one(control)
        .await?
    };
    let response = json!({ "retried": failed, "status": status, "last_error": last_error });
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    if let Some(earlier) = replay_tx(
        &mut tx,
        &session.operator.operator_id,
        session.request_hash.as_deref(),
        idempotency_key,
        "shop.retry_creation",
        &business_id,
    )
    .await?
    {
        return Ok(earlier);
    }
    Entry::by(session, "shop.retry_creation")
        .target("business", &business_id)
        .business(&business_id)
        .before(json!({ "status": if failed { "failed" } else { "not_failed" } }))
        .after(json!({ "status": status }))
        .response(response.clone())
        .idempotency_key(idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Tag or untag the owner's own test shop. Internal shops are left out of
/// counts and trends.
pub async fn set_internal(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    internal: bool,
    action: &TableAction,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        &action.idempotency_key,
        "shop.set_internal",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let shop = lock_shop_tx(&mut tx, &business_id).await?;
    if shop.internal != internal {
        sqlx::query("UPDATE kawave_control.businesses SET internal = $2 WHERE business_id = $1")
            .bind(&business_id)
            .bind(internal)
            .execute(&mut *tx)
            .await?;
    }
    let response = json!({ "internal": internal });
    Entry::by(session, "shop.set_internal")
        .target("business", &business_id)
        .business(&business_id)
        .reason(&action.reason)
        .before(json!({ "internal": shop.internal }))
        .after(json!({ "internal": internal }))
        .response(response.clone())
        .idempotency_key(&action.idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// A private note on a shop, newest pinned first.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct ShopNote {
    pub note_id: String,
    pub body: String,
    pub pinned: bool,
    pub author_name: String,
    pub created_at: DateTime<Utc>,
}

macro_rules! note_select {
    () => {
        "SELECT n.note_id, n.body, n.pinned,
                COALESCE(NULLIF(o.display_name, ''), o.email_normalized) AS author_name,
                n.created_at
         FROM kawave_control.console_shop_notes n
         JOIN kawave_control.console_operators o ON o.operator_id = n.author_operator_id"
    };
}

pub async fn list_notes(
    state: &AppState,
    raw_business_id: &str,
) -> Result<Vec<ShopNote>, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let control = require_pool(&state.control)?;
    let known: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.businesses WHERE business_id = $1)",
    )
    .bind(&business_id)
    .fetch_one(control)
    .await?;
    if !known {
        return Err(AppError::not_found("Shop not found."));
    }
    Ok(sqlx::query_as::<_, ShopNote>(concat!(
        note_select!(),
        " WHERE n.business_id = $1
          ORDER BY n.pinned DESC, n.created_at DESC, n.note_id LIMIT $2"
    ))
    .bind(&business_id)
    .bind(NOTE_LIST_LIMIT)
    .fetch_all(control)
    .await?)
}

fn note_body(raw: &str) -> Result<String, AppError> {
    let body = raw.trim();
    let chars = body.chars().count();
    if chars == 0 {
        return Err(AppError::validation("Write the note."));
    }
    if chars > 2000 || body.chars().any(|c| c.is_control() && c != '\n') {
        return Err(AppError::validation("Keep the note to 2000 characters."));
    }
    Ok(body.to_string())
}

/// Add a note. Audited with its ID and length, never its text.
pub async fn add_note(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    raw_body: &str,
    idempotency_key: &str,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let body = note_body(raw_body)?;
    let mut tx = match begin(
        state,
        session,
        &business_id,
        idempotency_key,
        "shop.note",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    lock_shop_tx(&mut tx, &business_id).await?;
    let note_id = crate::ids::new_id();
    sqlx::query(
        "INSERT INTO kawave_control.console_shop_notes (note_id, business_id, author_operator_id, body)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(&note_id)
    .bind(&business_id)
    .bind(&session.operator.operator_id)
    .bind(&body)
    .execute(&mut *tx)
    .await?;
    let response = json!({ "note_id": note_id });
    Entry::by(session, "shop.note")
        .target("business", &business_id)
        .business(&business_id)
        .after(json!({ "note_id": note_id, "length": body.chars().count() }))
        .response(response.clone())
        .idempotency_key(idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

/// Pin or unpin a note; nothing else about a note changes.
pub async fn pin_note(
    state: &AppState,
    session: &ConsoleSession,
    raw_business_id: &str,
    note_id: &str,
    pinned: bool,
    idempotency_key: &str,
) -> Result<Value, AppError> {
    let business_id = canonical_business_id(raw_business_id)?;
    let mut tx = match begin(
        state,
        session,
        note_id,
        idempotency_key,
        "shop.note_pin",
        false,
    )
    .await?
    {
        Begun::Replayed(earlier) => return Ok(earlier),
        Begun::Open(tx) => tx,
    };
    let before: Option<bool> = sqlx::query_scalar(
        "SELECT pinned FROM kawave_control.console_shop_notes
         WHERE note_id = $1 AND business_id = $2 FOR UPDATE",
    )
    .bind(note_id)
    .bind(&business_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(before) = before else {
        return Err(AppError::not_found("Note not found."));
    };
    if before != pinned {
        sqlx::query("UPDATE kawave_control.console_shop_notes SET pinned = $2 WHERE note_id = $1")
            .bind(note_id)
            .bind(pinned)
            .execute(&mut *tx)
            .await?;
    }
    let response = json!({ "pinned": pinned });
    Entry::by(session, "shop.note_pin")
        .target("note", note_id)
        .business(&business_id)
        .before(json!({ "pinned": before }))
        .after(json!({ "pinned": pinned }))
        .response(response.clone())
        .idempotency_key(idempotency_key)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(response)
}

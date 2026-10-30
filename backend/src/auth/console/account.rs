//! A Console operator's own account: sign-in and sign-out, the setup link,
//! step-up, Profile and Security (`docs/specs/platform.md`, Approved Console
//! contract, Sign-in and sessions).
//!
//! Password work (Argon2) always runs before a transaction or lock is
//! taken; the transaction then rechecks what it read. Own profile and
//! security writes need the CSRF token, the per-operator write limit and an
//! audit row, but no reason or idempotency key: they change only the
//! operator's own account. Security alerts go out after the commit and never
//! undo a change.

use std::net::IpAddr;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::AppState;
use crate::auth::console::audit::{Actor, Entry};
use crate::auth::console::factor::{self, Which};
use crate::auth::console::mail::{self, Alert};
use crate::auth::console::operators::{parse_email, parse_name};
use crate::auth::console::session::{
    self, ConsoleSession, NewConsoleSession, RequestFacts, console_key, issue_tx, lock_operator_tx,
    recheck_tx, revoke_all_tx,
};
use crate::auth::credentials::{
    hash_managed_password_async, normalize_email, validate_email_shape, verify_managed_bounded,
    verify_managed_or_dummy_async,
};
use crate::auth::rate_limit::{
    clear_login_failures, give_back_if_busy, reserve_console_write, reserve_login_attempt,
    throttle_public_route,
};
use crate::auth::session::hash_token;
use crate::auth::two_factor::{new_recovery_codes, otpauth_uri_for, two_factor_required};
use crate::db::require_pool;
use crate::domain::catalog_media::{BinaryImage, decode_raster_image};
use crate::error::AppError;

/// Matches the `console_operator_photos_size_valid` check.
pub const PHOTO_MAX_BYTES: usize = 128 * 1024;
/// Sign-in history rows Security shows.
const HISTORY_LIMIT: i64 = 20;

fn current_password_wrong() -> AppError {
    AppError::new(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "current_password_wrong",
        "That password is not right.",
    )
}

fn link_invalid() -> AppError {
    AppError::new(
        axum::http::StatusCode::NOT_FOUND,
        "console_link_invalid",
        "This link has expired or was already used. Ask for a new one.",
    )
}

fn email_key(email: &str) -> String {
    format!("console:email\n{email}")
}

fn ip_key(ip: Option<IpAddr>) -> String {
    let ip = ip
        .map(|addr| addr.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    format!("console:ip\n{ip}")
}

/// Write one audit row on its own (failed sign-ins, which change nothing).
async fn audit_alone(control: &PgPool, entry: Entry<'_>) -> Result<(), AppError> {
    let mut tx = control.begin().await?;
    entry.write_tx(&mut tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Every own write: the control pool, after the per-operator write limit.
async fn write_pool<'a>(
    state: &'a AppState,
    session: &ConsoleSession,
) -> Result<&'a PgPool, AppError> {
    let control = require_pool(&state.control)?;
    reserve_console_write(control, &session.operator.operator_id).await?;
    Ok(control)
}

// ---------------------------------------------------------------------------
// Me

/// The signed-in operator as the Console screens need them.
#[derive(Debug, Clone, Serialize)]
pub struct Me {
    pub operator_id: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub locale: String,
    pub time_zone: String,
    pub theme: String,
    /// Changes with the photo, so browsers fetch the new one; `None` without.
    pub photo_version: Option<String>,
    pub session_expires_at: DateTime<Utc>,
    pub stepped_up_until: Option<DateTime<Utc>>,
    /// Whether Console email can send (changing the email needs it).
    pub mail_available: bool,
    pub notifications: Notifications,
}

/// Which Console emails the operator gets (`mail::send_console_notices`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, sqlx::FromRow)]
pub struct Notifications {
    pub new_shop: bool,
    pub long_wait: bool,
    pub failed_email: bool,
    pub daily_summary: bool,
}

/// A change to some of the operator's email choices.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NotificationsPatch {
    pub new_shop: Option<bool>,
    pub long_wait: Option<bool>,
    pub failed_email: Option<bool>,
    pub daily_summary: Option<bool>,
}

pub async fn me(state: &AppState, session: &ConsoleSession) -> Result<Me, AppError> {
    let control = require_pool(&state.control)?;
    let photo_version: Option<String> = sqlx::query_scalar(
        "SELECT left(sha256, 16) FROM kawave_control.console_operator_photos
         WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .fetch_optional(control)
    .await?;
    let notifications = sqlx::query_as::<_, Notifications>(
        "SELECT notify_new_shop AS new_shop, notify_long_wait AS long_wait,
                notify_failed_email AS failed_email, notify_daily_summary AS daily_summary
         FROM kawave_control.console_operators WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .fetch_one(control)
    .await?;
    let operator = &session.operator;
    Ok(Me {
        operator_id: operator.operator_id.clone(),
        email: operator.email.clone(),
        display_name: operator.display_name.clone(),
        role: operator.role.clone(),
        locale: operator.locale.clone(),
        time_zone: operator.time_zone.clone(),
        theme: operator.theme.clone(),
        photo_version,
        session_expires_at: session.expires_at,
        stepped_up_until: session.stepped_up_until(),
        mail_available: state.lifecycle.resolve_console_mail().is_some(),
        notifications,
    })
}

// ---------------------------------------------------------------------------
// Sign-in, sign-out, step-up

/// Sign in with email, password and an authenticator or recovery code.
/// Both throttle keys are reserved before any password work. A wrong email
/// or password and a pending or disabled account are all `401
/// unauthenticated`; a right password with no code is `401
/// two_factor_required` and makes no session.
pub async fn sign_in(
    state: &AppState,
    facts: &RequestFacts,
    raw_email: &str,
    password: &str,
    code: Option<&str>,
) -> Result<NewConsoleSession, AppError> {
    let key = console_key(state)?;
    let control = require_pool(&state.control)?;
    let email = normalize_email(raw_email);
    let email_throttle = email_key(&email);
    let ip_throttle = ip_key(facts.ip);
    reserve_login_attempt(control, &email_throttle).await?;
    reserve_login_attempt(control, &ip_throttle).await?;

    let failed = |operator_id: Option<String>, step: &'static str| {
        let facts = facts.clone();
        async move {
            let mut entry = Entry::new(Actor::System, "sign_in.failed")
                .after(json!({ "step": step }))
                .request(facts.device.as_deref(), facts.ip);
            if let Some(id) = operator_id.as_deref() {
                entry = entry.target("operator", id);
            }
            audit_alone(control, entry).await
        }
    };

    // A busy password checker (`503`) judged nothing: both reserved
    // attempts are given back.
    let throttles = [email_throttle.as_str(), ip_throttle.as_str()];
    if validate_email_shape(&email).is_err() {
        if let Err(error) = verify_managed_or_dummy_async(password.to_string(), None).await {
            return Err(give_back_if_busy(control, &throttles, error).await);
        }
        failed(None, "password").await?;
        return Err(AppError::unauthenticated());
    }
    let row: Option<(String, String, Option<String>, i32)> = sqlx::query_as(
        "SELECT operator_id, status, password_hash, credential_version
         FROM kawave_control.console_operators WHERE email_normalized = $1",
    )
    .bind(&email)
    .fetch_optional(control)
    .await?;
    let hash = row.as_ref().and_then(|(_, _, hash, _)| hash.clone());
    let verified = match verify_managed_or_dummy_async(password.to_string(), hash.clone()).await {
        Ok(verified) => verified,
        Err(error) => return Err(give_back_if_busy(control, &throttles, error).await),
    };
    let Some((operator_id, status, _, credential_version)) = row else {
        failed(None, "password").await?;
        return Err(AppError::unauthenticated());
    };
    if !verified || status != "active" {
        failed(Some(operator_id), "password").await?;
        return Err(AppError::unauthenticated());
    }
    let Some(code) = code.map(str::trim).filter(|code| !code.is_empty()) else {
        return Err(two_factor_required());
    };
    if let Err(error) = factor::check_enabled(control, &key, &operator_id, code).await {
        if error.status.is_client_error() {
            failed(Some(operator_id), "code").await?;
        }
        return Err(error);
    }

    let mut tx = control.begin().await?;
    lock_operator_tx(&mut tx, &operator_id).await?;
    let still: Option<bool> = sqlx::query_scalar(
        "SELECT status = 'active' AND credential_version = $2
                AND password_hash IS NOT DISTINCT FROM $3
         FROM kawave_control.console_operators WHERE operator_id = $1 FOR UPDATE",
    )
    .bind(&operator_id)
    .bind(credential_version)
    .bind(&hash)
    .fetch_optional(&mut *tx)
    .await?;
    if still != Some(true) {
        return Err(AppError::unauthenticated());
    }
    // A device this account has signed in from before sends no alert; the
    // first sign-in ever sends none either.
    let (any_before, seen_before): (bool, bool) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.console_sessions WHERE operator_id = $1),
                EXISTS (SELECT 1 FROM kawave_control.console_sessions
                        WHERE operator_id = $1 AND device_name IS NOT DISTINCT FROM $2)",
    )
    .bind(&operator_id)
    .bind(facts.device.as_deref())
    .fetch_one(&mut *tx)
    .await?;
    let issued = issue_tx(
        &mut tx,
        &operator_id,
        credential_version,
        facts.device.as_deref(),
        facts.ip,
    )
    .await?;
    sqlx::query(
        "UPDATE kawave_control.console_operators SET last_sign_in_at = now()
         WHERE operator_id = $1",
    )
    .bind(&operator_id)
    .execute(&mut *tx)
    .await?;
    let mut entry = Entry::new(Actor::Operator(&operator_id), "sign_in")
        .request(facts.device.as_deref(), facts.ip);
    entry.session_id = Some(&issued.session_id);
    entry.write_tx(&mut tx).await?;
    tx.commit().await?;

    if any_before && !seen_before {
        mail::send_alert(
            control,
            state.lifecycle.resolve_console_mail(),
            &email,
            Alert::NewDevice,
            facts.device.as_deref(),
        )
        .await;
    }
    clear_login_failures(control, &email_throttle).await?;
    clear_login_failures(control, &ip_throttle).await?;
    Ok(issued)
}

/// End this session. Signing out with no session changes nothing.
pub async fn sign_out(state: &AppState, session: Option<&ConsoleSession>) -> Result<(), AppError> {
    let Some(session) = session else {
        return Ok(());
    };
    let control = require_pool(&state.control)?;
    let mut tx = control.begin().await?;
    let ended = sqlx::query(
        "UPDATE kawave_control.console_sessions
         SET revoked_at = now(), revoked_reason = 'signed_out'
         WHERE session_id = $1 AND revoked_at IS NULL",
    )
    .bind(&session.session_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if ended > 0 {
        Entry::by(session, "sign_out").write_tx(&mut tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Enter a code on this session so "code again" actions work for 10 minutes.
pub async fn step_up(
    state: &AppState,
    session: &ConsoleSession,
    code: &str,
) -> Result<Option<DateTime<Utc>>, AppError> {
    let control = write_pool(state, session).await?;
    // A wrong or locked code is audited on its own, like a failed sign-in
    // (`docs/specs/platform.md`: step-up is audited).
    if let Err(error) =
        factor::check_enabled(control, &session.key, &session.operator.operator_id, code).await
    {
        if error.status.is_client_error() {
            audit_alone(control, Entry::by(session, "step_up.failed")).await?;
        }
        return Err(error);
    }
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let until: DateTime<Utc> = sqlx::query_scalar(
        "UPDATE kawave_control.console_sessions SET stepped_up_at = now()
         WHERE session_id = $1
         RETURNING stepped_up_at + make_interval(mins => $2)",
    )
    .bind(&session.session_id)
    .bind(session::STEP_UP_MINUTES as i32)
    .fetch_one(&mut *tx)
    .await?;
    Entry::by(session, "step_up").write_tx(&mut tx).await?;
    tx.commit().await?;
    Ok(Some(until))
}

// ---------------------------------------------------------------------------
// Setup link

struct SetupLink {
    link_id: String,
    operator_id: String,
    email: String,
    display_name: String,
    password_hash: Option<String>,
}

/// An open setup link for a pending operator, or `404 console_link_invalid`.
async fn find_setup_link(
    executor: impl sqlx::PgExecutor<'_>,
    token: &str,
) -> Result<SetupLink, AppError> {
    if token.is_empty() || token.len() > 256 {
        return Err(link_invalid());
    }
    let row: Option<(String, String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT l.link_id, l.operator_id, o.email_normalized, o.display_name, o.password_hash
         FROM kawave_control.console_setup_links l
         JOIN kawave_control.console_operators o ON o.operator_id = l.operator_id
         WHERE l.token_hash = $1 AND l.purpose = 'setup'
           AND l.used_at IS NULL AND l.replaced_at IS NULL AND l.expires_at > now()
           AND o.status = 'pending'",
    )
    .bind(hash_token(token))
    .fetch_optional(executor)
    .await?;
    let (link_id, operator_id, email, display_name, password_hash) =
        row.ok_or_else(link_invalid)?;
    Ok(SetupLink {
        link_id,
        operator_id,
        email,
        display_name,
        password_hash,
    })
}

#[derive(Debug, Serialize)]
pub struct SetupView {
    pub email: String,
    pub display_name: String,
    /// The password is already set (after an authenticator reset): setup
    /// asks for it instead of a new one.
    pub password_set: bool,
}

pub async fn inspect_setup(
    state: &AppState,
    facts: &RequestFacts,
    token: &str,
) -> Result<SetupView, AppError> {
    console_key(state)?;
    throttle_public_route(state, facts.ip).await?;
    let link = find_setup_link(require_pool(&state.control)?, token).await?;
    Ok(SetupView {
        email: link.email,
        display_name: link.display_name,
        password_set: link.password_hash.is_some(),
    })
}

/// What an authenticator app needs: the secret to type, and the link a QR
/// code holds.
#[derive(Debug, Serialize)]
pub struct NewAuthenticator {
    pub secret: String,
    pub otpauth_uri: String,
}

/// Setup step one: choose the password (or enter it, after a reset), then
/// get a new authenticator secret. Calling it again gives a new secret.
pub async fn setup_password(
    state: &AppState,
    facts: &RequestFacts,
    token: &str,
    password: Option<&str>,
    current_password: Option<&str>,
) -> Result<NewAuthenticator, AppError> {
    let key = console_key(state)?;
    throttle_public_route(state, facts.ip).await?;
    let control = require_pool(&state.control)?;
    let link = find_setup_link(control, token).await?;
    let new_hash = match &link.password_hash {
        Some(hash) => {
            reserve_login_attempt(control, &email_key(&link.email)).await?;
            let given = current_password.unwrap_or("").to_string();
            if !verify_managed_bounded(given, Some(hash.clone())).await? {
                return Err(current_password_wrong());
            }
            clear_login_failures(control, &email_key(&link.email)).await?;
            None
        }
        None => {
            let chosen = password.unwrap_or("").to_string();
            Some(hash_managed_password_async(chosen).await?)
        }
    };
    let secret = factor::new_secret();
    let sealed = factor::seal_secret(&key, &link.operator_id, &secret)?;

    let mut tx = control.begin().await?;
    lock_operator_tx(&mut tx, &link.operator_id).await?;
    let again = find_setup_link(&mut *tx, token).await?;
    if again.link_id != link.link_id || again.password_hash != link.password_hash {
        return Err(link_invalid());
    }
    if let Some(new_hash) = &new_hash {
        sqlx::query(
            "UPDATE kawave_control.console_operators
             SET password_hash = $2, password_set_at = now()
             WHERE operator_id = $1",
        )
        .bind(&link.operator_id)
        .bind(new_hash)
        .execute(&mut *tx)
        .await?;
    }
    // Wrong-code counts and locks carry over, so asking for a new secret
    // never clears them.
    let stored = sqlx::query(
        "INSERT INTO kawave_control.console_operator_two_factor (operator_id, sealed_secret)
         VALUES ($1, $2)
         ON CONFLICT (operator_id) DO UPDATE
         SET sealed_secret = EXCLUDED.sealed_secret, last_step = NULL, recovery_hashes = '{}'
         WHERE kawave_control.console_operator_two_factor.enabled_at IS NULL",
    )
    .bind(&link.operator_id)
    .bind(&sealed)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if stored != 1 {
        return Err(link_invalid());
    }
    Entry::new(Actor::Operator(&link.operator_id), "setup.password")
        .target("operator", &link.operator_id)
        .after(json!({ "password_chosen": new_hash.is_some() }))
        .request(facts.device.as_deref(), facts.ip)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(NewAuthenticator {
        otpauth_uri: otpauth_uri_for(factor::ISSUER, &secret, &link.email),
        secret,
    })
}

/// Setup step two: a code from the app turns the authenticator on, makes
/// the account active and spends the link. Returns the recovery codes, shown
/// once. There is no automatic sign-in: the operator signs in next.
pub async fn setup_finish(
    state: &AppState,
    facts: &RequestFacts,
    token: &str,
    code: &str,
) -> Result<Vec<String>, AppError> {
    let key = console_key(state)?;
    throttle_public_route(state, facts.ip).await?;
    let control = require_pool(&state.control)?;
    let link = find_setup_link(control, token).await?;
    if link.password_hash.is_none() {
        return Err(crate::auth::two_factor::setup_missing());
    }
    let matched = factor::check_new(control, &key, &link.operator_id, Which::Setup, code).await?;
    let (shown, hashes) = new_recovery_codes();

    let mut tx = control.begin().await?;
    lock_operator_tx(&mut tx, &link.operator_id).await?;
    let again = find_setup_link(&mut *tx, token).await?;
    if again.link_id != link.link_id || again.password_hash.is_none() {
        return Err(link_invalid());
    }
    let enabled = sqlx::query(
        "UPDATE kawave_control.console_operator_two_factor
         SET enabled_at = now(), last_step = $3, recovery_hashes = $4,
             failed_attempts = 0, locked_until = NULL
         WHERE operator_id = $1 AND enabled_at IS NULL AND sealed_secret = $2",
    )
    .bind(&link.operator_id)
    .bind(&matched.sealed)
    .bind(matched.step)
    .bind(&hashes)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if enabled != 1 {
        // A newer secret replaced the one this code was for.
        return Err(crate::auth::two_factor::two_factor_invalid());
    }
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET status = 'active', setup_mail_due_at = NULL
         WHERE operator_id = $1 AND status = 'pending'",
    )
    .bind(&link.operator_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE kawave_control.console_setup_links SET used_at = now() WHERE link_id = $1")
        .bind(&link.link_id)
        .execute(&mut *tx)
        .await?;
    Entry::new(Actor::Operator(&link.operator_id), "setup.finish")
        .target("operator", &link.operator_id)
        .after(json!({ "status": "active" }))
        .request(facts.device.as_deref(), facts.ip)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(shown)
}

// ---------------------------------------------------------------------------
// Profile

#[derive(Debug, Default, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProfilePatch {
    pub display_name: Option<String>,
    pub locale: Option<String>,
    pub time_zone: Option<String>,
    pub theme: Option<String>,
}

pub async fn update_profile(
    state: &AppState,
    session: &ConsoleSession,
    patch: ProfilePatch,
) -> Result<(), AppError> {
    let name = patch.display_name.as_deref().map(parse_name).transpose()?;
    if let Some(locale) = &patch.locale
        && !matches!(locale.as_str(), "en" | "ar")
    {
        return Err(AppError::validation("Choose English or Arabic."));
    }
    if let Some(zone) = &patch.time_zone
        && !crate::locale::is_known_zone(zone)
    {
        return Err(AppError::validation("Choose a time zone from the list."));
    }
    if let Some(theme) = &patch.theme
        && !matches!(theme.as_str(), "system" | "light" | "dark")
    {
        return Err(AppError::validation("Choose System, Light or Dark."));
    }
    let control = write_pool(state, session).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let before: (String, String, String, String) = sqlx::query_as(
        "SELECT display_name, locale, time_zone, theme
         FROM kawave_control.console_operators WHERE operator_id = $1 FOR UPDATE",
    )
    .bind(&session.operator.operator_id)
    .fetch_one(&mut *tx)
    .await?;
    let after = (
        name.clone().unwrap_or_else(|| before.0.clone()),
        patch.locale.clone().unwrap_or_else(|| before.1.clone()),
        patch.time_zone.clone().unwrap_or_else(|| before.2.clone()),
        patch.theme.clone().unwrap_or_else(|| before.3.clone()),
    );
    if after == before {
        return Ok(());
    }
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET display_name = $2, locale = $3, time_zone = $4, theme = $5
         WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .bind(&after.0)
    .bind(&after.1)
    .bind(&after.2)
    .bind(&after.3)
    .execute(&mut *tx)
    .await?;
    let shape = |value: &(String, String, String, String)| {
        json!({
            "display_name": value.0, "locale": value.1,
            "time_zone": value.2, "theme": value.3,
        })
    };
    Entry::by(session, "profile.update")
        .target("operator", &session.operator.operator_id)
        .before(shape(&before))
        .after(shape(&after))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn set_notifications(
    state: &AppState,
    session: &ConsoleSession,
    patch: NotificationsPatch,
) -> Result<Notifications, AppError> {
    let control = write_pool(state, session).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let before = sqlx::query_as::<_, Notifications>(
        "SELECT notify_new_shop AS new_shop, notify_long_wait AS long_wait,
                notify_failed_email AS failed_email, notify_daily_summary AS daily_summary
         FROM kawave_control.console_operators WHERE operator_id = $1 FOR UPDATE",
    )
    .bind(&session.operator.operator_id)
    .fetch_one(&mut *tx)
    .await?;
    let after = Notifications {
        new_shop: patch.new_shop.unwrap_or(before.new_shop),
        long_wait: patch.long_wait.unwrap_or(before.long_wait),
        failed_email: patch.failed_email.unwrap_or(before.failed_email),
        daily_summary: patch.daily_summary.unwrap_or(before.daily_summary),
    };
    if after == before {
        return Ok(after);
    }
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET notify_new_shop = $2, notify_long_wait = $3, notify_failed_email = $4,
             notify_daily_summary = $5
         WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .bind(after.new_shop)
    .bind(after.long_wait)
    .bind(after.failed_email)
    .bind(after.daily_summary)
    .execute(&mut *tx)
    .await?;
    Entry::by(session, "profile.notifications")
        .target("operator", &session.operator.operator_id)
        .before(json!(before))
        .after(json!(after))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(after)
}

pub async fn set_photo(
    state: &AppState,
    session: &ConsoleSession,
    bytes_base64: &str,
    mime: &str,
) -> Result<(), AppError> {
    let bytes = decode_raster_image(bytes_base64, mime, PHOTO_MAX_BYTES)?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let control = write_pool(state, session).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    sqlx::query(
        "INSERT INTO kawave_control.console_operator_photos (operator_id, bytes, mime, sha256)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (operator_id) DO UPDATE
         SET bytes = EXCLUDED.bytes, mime = EXCLUDED.mime, sha256 = EXCLUDED.sha256,
             updated_at = now()",
    )
    .bind(&session.operator.operator_id)
    .bind(&bytes)
    .bind(mime)
    .bind(&sha256)
    .execute(&mut *tx)
    .await?;
    Entry::by(session, "profile.photo_set")
        .target("operator", &session.operator.operator_id)
        .after(json!({ "mime": mime, "bytes": bytes.len() }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Removing a photo that is not there changes nothing.
pub async fn remove_photo(state: &AppState, session: &ConsoleSession) -> Result<(), AppError> {
    let control = write_pool(state, session).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let removed =
        sqlx::query("DELETE FROM kawave_control.console_operator_photos WHERE operator_id = $1")
            .bind(&session.operator.operator_id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    if removed > 0 {
        Entry::by(session, "profile.photo_remove")
            .target("operator", &session.operator.operator_id)
            .write_tx(&mut tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn photo(state: &AppState, session: &ConsoleSession) -> Result<BinaryImage, AppError> {
    let (bytes, mime, sha256) = sqlx::query_as::<_, (Vec<u8>, String, String)>(
        "SELECT bytes, mime, sha256 FROM kawave_control.console_operator_photos
         WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .fetch_optional(require_pool(&state.control)?)
    .await?
    .ok_or_else(|| AppError::not_found("No photo."))?;
    Ok(BinaryImage {
        bytes,
        mime,
        etag: format!("\"{sha256}\""),
    })
}

/// Read the stored password hash and check the given current password,
/// throttled like sign-in. Before any lock.
async fn check_current_password(
    control: &PgPool,
    session: &ConsoleSession,
    given: &str,
) -> Result<String, AppError> {
    reserve_login_attempt(control, &email_key(&session.operator.email)).await?;
    let hash: Option<String> = sqlx::query_scalar(
        "SELECT password_hash FROM kawave_control.console_operators WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .fetch_optional(control)
    .await?
    .flatten();
    let Some(hash) = hash else {
        return Err(session::hidden());
    };
    if !verify_managed_bounded(given.to_string(), Some(hash.clone())).await? {
        return Err(current_password_wrong());
    }
    // A right password clears the count, as at sign-in, so re-checks never
    // lock the person out of signing in.
    clear_login_failures(control, &email_key(&session.operator.email)).await?;
    Ok(hash)
}

/// End an email-change link still waiting for the person, once their
/// password or authenticator changes.
async fn end_email_change_links_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    operator_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.console_setup_links SET replaced_at = now()
         WHERE operator_id = $1 AND purpose = 'email_change'
           AND used_at IS NULL AND replaced_at IS NULL",
    )
    .bind(operator_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Mail a confirm link to the new address. Nothing changes until it is
/// opened. `503` while Console mail is off.
pub async fn start_email_change(
    state: &AppState,
    session: &ConsoleSession,
    raw_email: &str,
    current_password: &str,
) -> Result<(), AppError> {
    let mail = state
        .lifecycle
        .resolve_console_mail()
        .ok_or_else(AppError::delivery_unavailable)?;
    let new_email = parse_email(raw_email)?;
    if new_email == session.operator.email {
        return Err(AppError::validation("That is already your email."));
    }
    let control = write_pool(state, session).await?;
    check_current_password(control, session, current_password).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let taken: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.console_operators
                        WHERE email_normalized = $1)",
    )
    .bind(&new_email)
    .fetch_one(&mut *tx)
    .await?;
    if taken {
        return Err(AppError::conflict(
            "Another Console account uses that email.",
        ));
    }
    mail::queue_email_change_tx(&mut tx, &mail, &session.operator.operator_id, &new_email).await?;
    Entry::by(session, "profile.email_change_start")
        .target("operator", &session.operator.operator_id)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// Open the confirm link from the new inbox: the email changes and the old
/// address is told. Public: the link is the proof.
pub async fn confirm_email_change(
    state: &AppState,
    facts: &RequestFacts,
    token: &str,
) -> Result<(), AppError> {
    console_key(state)?;
    throttle_public_route(state, facts.ip).await?;
    if token.is_empty() || token.len() > 256 {
        return Err(link_invalid());
    }
    let control = require_pool(&state.control)?;
    let found: Option<(String, String)> = sqlx::query_as(
        "SELECT l.link_id, l.operator_id FROM kawave_control.console_setup_links l
         WHERE l.token_hash = $1 AND l.purpose = 'email_change'
           AND l.used_at IS NULL AND l.replaced_at IS NULL AND l.expires_at > now()",
    )
    .bind(hash_token(token))
    .fetch_optional(control)
    .await?;
    let (link_id, operator_id) = found.ok_or_else(link_invalid)?;
    let mut tx = control.begin().await?;
    lock_operator_tx(&mut tx, &operator_id).await?;
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT l.new_email, o.email_normalized
         FROM kawave_control.console_setup_links l
         JOIN kawave_control.console_operators o ON o.operator_id = l.operator_id
         WHERE l.link_id = $1 AND l.used_at IS NULL AND l.replaced_at IS NULL
           AND l.expires_at > now() AND o.status = 'active'
         FOR UPDATE OF o",
    )
    .bind(&link_id)
    .fetch_optional(&mut *tx)
    .await?;
    let (new_email, old_email) = row.ok_or_else(link_invalid)?;
    let changed = sqlx::query(
        "UPDATE kawave_control.console_operators SET email_normalized = $2
         WHERE operator_id = $1",
    )
    .bind(&operator_id)
    .bind(&new_email)
    .execute(&mut *tx)
    .await;
    if let Err(sqlx::Error::Database(error)) = &changed
        && error.is_unique_violation()
    {
        return Err(AppError::conflict(
            "Another Console account uses that email.",
        ));
    }
    changed?;
    sqlx::query("UPDATE kawave_control.console_setup_links SET used_at = now() WHERE link_id = $1")
        .bind(&link_id)
        .execute(&mut *tx)
        .await?;
    Entry::new(Actor::Operator(&operator_id), "profile.email_change")
        .target("operator", &operator_id)
        .before(json!({ "email": old_email }))
        .after(json!({ "email": new_email }))
        .request(facts.device.as_deref(), facts.ip)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    mail::send_alert(
        control,
        state.lifecycle.resolve_console_mail(),
        &old_email,
        Alert::EmailChanged,
        None,
    )
    .await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Security

#[derive(Debug, Serialize)]
pub struct AuthenticatorState {
    pub enabled_at: Option<DateTime<Utc>>,
    pub recovery_codes_left: i32,
    pub locked_until: Option<DateTime<Utc>>,
    /// A replacement is waiting for a code from the new app.
    pub replacing: bool,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct DeviceSession {
    pub session_id: String,
    pub device_name: Option<String>,
    pub client_ip: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub current: bool,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SignInEvent {
    pub action: String,
    pub occurred_at: DateTime<Utc>,
    pub device_name: Option<String>,
    pub client_ip: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SecurityView {
    pub password_set_at: Option<DateTime<Utc>>,
    pub authenticator: AuthenticatorState,
    pub sessions: Vec<DeviceSession>,
    pub history: Vec<SignInEvent>,
    pub stepped_up_until: Option<DateTime<Utc>>,
}

pub async fn security(
    state: &AppState,
    session: &ConsoleSession,
) -> Result<SecurityView, AppError> {
    let control = require_pool(&state.control)?;
    let id = &session.operator.operator_id;
    let password_set_at: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT password_set_at FROM kawave_control.console_operators WHERE operator_id = $1",
    )
    .bind(id)
    .fetch_one(control)
    .await?;
    // Enabled at, recovery codes left, locked until, a replacement waiting.
    type FactorRow = (Option<DateTime<Utc>>, i32, Option<DateTime<Utc>>, bool);
    let factor_row: Option<FactorRow> = sqlx::query_as(
        "SELECT enabled_at, cardinality(recovery_hashes),
                    CASE WHEN locked_until > now() THEN locked_until END,
                    pending_sealed_secret IS NOT NULL
             FROM kawave_control.console_operator_two_factor WHERE operator_id = $1",
    )
    .bind(id)
    .fetch_optional(control)
    .await?;
    let (enabled_at, recovery_codes_left, locked_until, replacing) =
        factor_row.unwrap_or((None, 0, None, false));
    let sessions = sqlx::query_as::<_, DeviceSession>(
        "SELECT session_id, device_name, host(client_ip) AS client_ip, created_at,
                last_seen_at, expires_at, session_id = $2 AS current
         FROM kawave_control.console_sessions
         WHERE operator_id = $1 AND revoked_at IS NULL AND expires_at > now()
           AND last_seen_at > now() - make_interval(mins => $3)
         ORDER BY session_id = $2 DESC, last_seen_at DESC",
    )
    .bind(id)
    .bind(&session.session_id)
    .bind(session::IDLE_MINUTES as i32)
    .fetch_all(control)
    .await?;
    let history = sqlx::query_as::<_, SignInEvent>(
        "SELECT action, occurred_at, device_name, host(client_ip) AS client_ip
         FROM kawave_control.console_audit
         WHERE action IN ('sign_in', 'sign_in.failed', 'sign_out')
           AND (actor_id = $1 OR (target_kind = 'operator' AND target_id = $1))
         ORDER BY occurred_at DESC
         LIMIT $2",
    )
    .bind(id)
    .bind(HISTORY_LIMIT)
    .fetch_all(control)
    .await?;
    Ok(SecurityView {
        password_set_at,
        authenticator: AuthenticatorState {
            enabled_at,
            recovery_codes_left,
            locked_until,
            replacing,
        },
        sessions,
        history,
        stepped_up_until: session.stepped_up_until(),
    })
}

/// Change the password. Every session ends, this one too.
pub async fn change_password(
    state: &AppState,
    session: &ConsoleSession,
    current_password: &str,
    new_password: &str,
) -> Result<(), AppError> {
    let control = write_pool(state, session).await?;
    let previous = check_current_password(control, session, current_password).await?;
    let new_hash = hash_managed_password_async(new_password.to_string()).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let changed = sqlx::query(
        "UPDATE kawave_control.console_operators
         SET password_hash = $3, password_set_at = now(),
             credential_version = credential_version + 1
         WHERE operator_id = $1 AND password_hash = $2",
    )
    .bind(&session.operator.operator_id)
    .bind(&previous)
    .bind(&new_hash)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if changed != 1 {
        return Err(session::hidden());
    }
    let ended = revoke_all_tx(
        &mut tx,
        &session.operator.operator_id,
        "credential_changed",
        None,
    )
    .await?;
    end_email_change_links_tx(&mut tx, &session.operator.operator_id).await?;
    Entry::by(session, "security.password_change")
        .target("operator", &session.operator.operator_id)
        .after(json!({ "sessions_ended": ended }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    mail::send_alert(
        control,
        state.lifecycle.resolve_console_mail(),
        &session.operator.email,
        Alert::PasswordChanged,
        session.device.as_deref(),
    )
    .await;
    Ok(())
}

/// Replacing the authenticator, step one (code again): a new secret waits
/// until a code from the new app confirms it. The old app keeps working
/// until then.
pub async fn start_authenticator_replace(
    state: &AppState,
    session: &ConsoleSession,
) -> Result<NewAuthenticator, AppError> {
    if !session.stepped_up() {
        return Err(session::step_up_required());
    }
    let control = write_pool(state, session).await?;
    let secret = factor::new_secret();
    let sealed = factor::seal_secret(&session.key, &session.operator.operator_id, &secret)?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, true).await?;
    let stored = sqlx::query(
        "UPDATE kawave_control.console_operator_two_factor
         SET pending_sealed_secret = $2, pending_created_at = now()
         WHERE operator_id = $1 AND enabled_at IS NOT NULL",
    )
    .bind(&session.operator.operator_id)
    .bind(&sealed)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if stored != 1 {
        return Err(crate::auth::two_factor::not_enabled());
    }
    Entry::by(session, "security.authenticator_start")
        .target("operator", &session.operator.operator_id)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(NewAuthenticator {
        otpauth_uri: otpauth_uri_for(factor::ISSUER, &secret, &session.operator.email),
        secret,
    })
}

/// Replacing the authenticator, step two: a code from the new app swaps it
/// in and every session ends. Recovery codes stay.
pub async fn confirm_authenticator_replace(
    state: &AppState,
    session: &ConsoleSession,
    code: &str,
) -> Result<(), AppError> {
    let control = write_pool(state, session).await?;
    let matched = factor::check_new(
        control,
        &session.key,
        &session.operator.operator_id,
        Which::Pending,
        code,
    )
    .await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let swapped = sqlx::query(
        "UPDATE kawave_control.console_operator_two_factor
         SET sealed_secret = pending_sealed_secret, pending_sealed_secret = NULL,
             pending_created_at = NULL, last_step = $3,
             failed_attempts = 0, locked_until = NULL
         WHERE operator_id = $1 AND pending_sealed_secret = $2",
    )
    .bind(&session.operator.operator_id)
    .bind(&matched.sealed)
    .bind(matched.step)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if swapped != 1 {
        return Err(crate::auth::two_factor::setup_missing());
    }
    sqlx::query(
        "UPDATE kawave_control.console_operators
         SET credential_version = credential_version + 1 WHERE operator_id = $1",
    )
    .bind(&session.operator.operator_id)
    .execute(&mut *tx)
    .await?;
    let ended = revoke_all_tx(
        &mut tx,
        &session.operator.operator_id,
        "credential_changed",
        None,
    )
    .await?;
    end_email_change_links_tx(&mut tx, &session.operator.operator_id).await?;
    Entry::by(session, "security.authenticator_replace")
        .target("operator", &session.operator.operator_id)
        .after(json!({ "sessions_ended": ended }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    mail::send_alert(
        control,
        state.lifecycle.resolve_console_mail(),
        &session.operator.email,
        Alert::AuthenticatorReplaced,
        session.device.as_deref(),
    )
    .await;
    Ok(())
}

/// New recovery codes (code again); the old ones stop working.
pub async fn replace_recovery_codes(
    state: &AppState,
    session: &ConsoleSession,
) -> Result<Vec<String>, AppError> {
    if !session.stepped_up() {
        return Err(session::step_up_required());
    }
    let control = write_pool(state, session).await?;
    let (shown, hashes) = new_recovery_codes();
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, true).await?;
    let stored = sqlx::query(
        "UPDATE kawave_control.console_operator_two_factor SET recovery_hashes = $2
         WHERE operator_id = $1 AND enabled_at IS NOT NULL",
    )
    .bind(&session.operator.operator_id)
    .bind(&hashes)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if stored != 1 {
        return Err(crate::auth::two_factor::not_enabled());
    }
    Entry::by(session, "security.recovery_codes")
        .target("operator", &session.operator.operator_id)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    mail::send_alert(
        control,
        state.lifecycle.resolve_console_mail(),
        &session.operator.email,
        Alert::RecoveryCodesReplaced,
        session.device.as_deref(),
    )
    .await;
    Ok(shown)
}

/// Sign out one of this operator's sessions. Returns whether it was this
/// one, so the response clears the cookies. An unknown or ended session is
/// `404`.
pub async fn revoke_session(
    state: &AppState,
    session: &ConsoleSession,
    target_session_id: &str,
) -> Result<bool, AppError> {
    let control = write_pool(state, session).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let ended = sqlx::query(
        "UPDATE kawave_control.console_sessions
         SET revoked_at = now(), revoked_reason = 'signed_out_by_operator'
         WHERE session_id = $1 AND operator_id = $2 AND revoked_at IS NULL",
    )
    .bind(target_session_id)
    .bind(&session.operator.operator_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if ended == 0 {
        return Err(AppError::not_found("That session has already ended."));
    }
    Entry::by(session, "security.session_revoke")
        .target("session", target_session_id)
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(target_session_id == session.session_id)
}

/// Sign out every other session of this operator. Returns how many ended.
pub async fn revoke_other_sessions(
    state: &AppState,
    session: &ConsoleSession,
) -> Result<u64, AppError> {
    let control = write_pool(state, session).await?;
    let mut tx = control.begin().await?;
    recheck_tx(&mut tx, session, false).await?;
    let ended = revoke_all_tx(
        &mut tx,
        &session.operator.operator_id,
        "signed_out_by_operator",
        Some(&session.session_id),
    )
    .await?;
    Entry::by(session, "security.sessions_revoke_others")
        .target("operator", &session.operator.operator_id)
        .after(json!({ "sessions_ended": ended }))
        .write_tx(&mut tx)
        .await?;
    tx.commit().await?;
    Ok(ended)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn console_throttle_keys_stay_apart_from_shop_keys() {
        let ip: IpAddr = "203.0.113.7".parse().expect("ip");
        assert_eq!(email_key("ops@example.qa"), "console:email\nops@example.qa");
        assert_eq!(ip_key(Some(ip)), "console:ip\n203.0.113.7");
        assert_eq!(ip_key(None), "console:ip\nunknown");
        // Shop keys start with the address, never `console:`.
        assert!(
            !crate::auth::rate_limit::throttle_key(Some(ip), "ops@example.qa")
                .starts_with("console:")
        );
    }
}

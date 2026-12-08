use chrono::{Duration as ChronoDuration, Utc};
use rand::TryRng;
use rand::rngs::SysRng;
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Row, Transaction};
use subtle::ConstantTimeEq;

use crate::error::AppError;
use crate::ids::new_id;

pub const SESSION_COOKIE: &str = "khanect_session";
pub const CSRF_COOKIE: &str = "khanect_csrf";

pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    SysRng.try_fill_bytes(&mut bytes).expect("os rng");
    base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, bytes)
}

/// Marks a managed (control-plane) session token. `.` is outside the base64url
/// alphabet `random_token` uses, so no legacy session token can carry it.
pub const MANAGED_SESSION_PREFIX: &str = "km1.";

/// A new managed session token: the prefix, then 32 random bytes. The prefix
/// lets a request go straight to the managed directory instead of first
/// missing in the legacy sessions table.
pub fn managed_session_token() -> String {
    format!("{MANAGED_SESSION_PREFIX}{}", random_token())
}

/// Whether a presented session token was issued as a managed one.
pub fn is_managed_session_token(token: &str) -> bool {
    token.starts_with(MANAGED_SESSION_PREFIX)
}

pub fn hash_token(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    hex::encode(digest)
}

pub fn tokens_match(left: &str, right: &str) -> bool {
    bool::from(left.as_bytes().ct_eq(right.as_bytes()))
}

pub struct NewSession {
    pub session_id: String,
    pub raw_token: String,
    pub csrf_token: String,
}

pub async fn create_session(
    pool: &PgPool,
    user_id: &str,
    ttl: std::time::Duration,
    expected_password_hash: &str,
) -> Result<NewSession, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("user-auth:{user_id}"))
        .execute(&mut *tx)
        .await?;
    let row = sqlx::query("SELECT password_hash, is_active FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(AppError::unauthenticated)?;
    let hash: String = row.try_get("password_hash")?;
    let active: bool = row.try_get("is_active")?;
    if !active || hash != expected_password_hash {
        return Err(AppError::unauthenticated());
    }
    let id = new_id();
    let raw_token = random_token();
    let csrf_token = random_token();
    let expires_at =
        Utc::now() + ChronoDuration::from_std(ttl).unwrap_or(ChronoDuration::hours(12));
    sqlx::query(
        "INSERT INTO sessions (id, token_hash, csrf_token, user_id, expires_at)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(&id)
    .bind(hash_token(&raw_token))
    .bind(&csrf_token)
    .bind(user_id)
    .bind(expires_at)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(NewSession {
        session_id: id,
        raw_token,
        csrf_token,
    })
}

pub async fn revoke_session(pool: &PgPool, session_id: &str) -> Result<(), AppError> {
    sqlx::query("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL")
        .bind(session_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn revoke_sessions_for_user_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: &str,
) -> Result<(), AppError> {
    sqlx::query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub fn session_cookie(
    token: &str,
    max_age: i64,
    secure: bool,
) -> axum_extra::extract::cookie::Cookie<'static> {
    build_cookie(SESSION_COOKIE, token, max_age, secure, true)
}

pub fn csrf_cookie(
    token: &str,
    max_age: i64,
    secure: bool,
) -> axum_extra::extract::cookie::Cookie<'static> {
    build_cookie(CSRF_COOKIE, token, max_age, secure, false)
}

pub fn clear_session_cookies(secure: bool) -> [axum_extra::extract::cookie::Cookie<'static>; 2] {
    [
        build_cookie(SESSION_COOKIE, "", 0, secure, true),
        build_cookie(CSRF_COOKIE, "", 0, secure, false),
    ]
}

/// Lane A directory plumbing: revoke one managed session by its actual
/// directory `session_id`. Legacy `sessions` rows are untouched; the
/// control-plane directory is the sole authority for managed tokens.
pub async fn revoke_managed_session(pool: &PgPool, session_id: &str) -> Result<(), AppError> {
    crate::tenancy::revoke_managed_session(pool, session_id).await
}

fn build_cookie(
    name: &'static str,
    value: &str,
    max_age: i64,
    secure: bool,
    http_only: bool,
) -> axum_extra::extract::cookie::Cookie<'static> {
    use axum_extra::extract::cookie::{Cookie, SameSite};
    Cookie::build((name, value.to_string()))
        .path("/")
        .same_site(SameSite::Lax)
        .http_only(http_only)
        .secure(secure)
        .max_age(time::Duration::seconds(max_age))
        .build()
}

/// Days an ended (expired or signed-out) sign-in row is kept before the
/// minute sweep deletes it. Nothing a person sees reads a row this old except
/// through the newest row the sweeps below always keep.
pub const SESSION_RETENTION_DAYS: i64 = 30;

/// Deletes single-shop (legacy) sign-ins that ended more than
/// `SESSION_RETENTION_DAYS` ago, in the same bounded batches as the throttle
/// sweep. Only live sessions are ever read (sign-in check, Settings ›
/// Security), and no table points at this one.
pub async fn sweep_ended_legacy_sessions(pool: &PgPool) -> Result<u64, AppError> {
    sweep_in_batches(
        pool,
        "DELETE FROM sessions WHERE id IN (
            SELECT id FROM sessions
            WHERE expires_at < $1 OR revoked_at < $1
            LIMIT $2
            FOR UPDATE SKIP LOCKED
         )",
    )
    .await
}

/// Deletes shop and Console sign-ins that ended more than
/// `SESSION_RETENTION_DAYS` ago, always keeping the newest row of each group
/// that a screen reads without a date limit:
/// - shop sessions: the last-seen row per shop and person, so the Console's
///   shop list and member "last seen" keep their dates;
/// - Console sessions: the newest row per operator and device, so the
///   new-device sign-in alert still knows every device and whether the
///   account signed in before.
pub async fn sweep_ended_control_sessions(control: &PgPool) -> Result<u64, AppError> {
    let shops = sweep_in_batches(
        control,
        "DELETE FROM kawave_control.sessions WHERE session_id IN (
            SELECT s.session_id FROM kawave_control.sessions s
            WHERE (s.expires_at < $1 OR s.revoked_at < $1)
              AND EXISTS (
                SELECT 1 FROM kawave_control.sessions newer
                WHERE newer.business_id = s.business_id
                  AND newer.identity_id = s.identity_id
                  AND (newer.last_seen_at, newer.session_id) > (s.last_seen_at, s.session_id))
            LIMIT $2
            FOR UPDATE OF s SKIP LOCKED
         )",
    )
    .await?;
    let console = sweep_in_batches(
        control,
        "DELETE FROM kawave_control.console_sessions WHERE session_id IN (
            SELECT s.session_id FROM kawave_control.console_sessions s
            WHERE (s.expires_at < $1 OR s.revoked_at < $1)
              AND EXISTS (
                SELECT 1 FROM kawave_control.console_sessions newer
                WHERE newer.operator_id = s.operator_id
                  AND newer.device_name IS NOT DISTINCT FROM s.device_name
                  AND (newer.created_at, newer.session_id) > (s.created_at, s.session_id))
            LIMIT $2
            FOR UPDATE OF s SKIP LOCKED
         )",
    )
    .await?;
    Ok(shops + console)
}

/// Runs one retention delete (`$1` cutoff, `$2` batch size) until a batch
/// comes back short or the per-tick cap is reached.
async fn sweep_in_batches(pool: &PgPool, delete: &'static str) -> Result<u64, AppError> {
    use crate::auth::rate_limit::{THROTTLE_SWEEP_BATCH, THROTTLE_SWEEP_MAX_BATCHES};
    let mut deleted = 0;
    for _ in 0..THROTTLE_SWEEP_MAX_BATCHES {
        let cutoff = Utc::now() - ChronoDuration::days(SESSION_RETENTION_DAYS);
        let batch = sqlx::query(delete)
            .bind(cutoff)
            .bind(THROTTLE_SWEEP_BATCH)
            .execute(pool)
            .await?
            .rows_affected();
        deleted += batch;
        if batch < THROTTLE_SWEEP_BATCH as u64 {
            break;
        }
    }
    Ok(deleted)
}

#[cfg(test)]
mod managed_token_tests {
    use super::{is_managed_session_token, managed_session_token, random_token};

    #[test]
    fn managed_tokens_carry_the_prefix() {
        let token = managed_session_token();
        assert!(is_managed_session_token(&token));
        assert_eq!(token.len(), "km1.".len() + 43);
        assert_ne!(managed_session_token(), token);
    }

    #[test]
    fn legacy_tokens_never_look_managed() {
        // A legacy token is base64url without padding, which has no `.`, so
        // it can never be routed past the legacy sessions table.
        for _ in 0..256 {
            let token = random_token();
            assert!(!token.contains('.'));
            assert!(!is_managed_session_token(&token));
        }
    }
}

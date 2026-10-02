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

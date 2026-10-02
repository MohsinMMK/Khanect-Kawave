use std::net::IpAddr;

use chrono::{Duration, Utc};
use sqlx::PgPool;

use crate::config::{LOGIN_MAX_FAILURES, LOGIN_WINDOW_SECS};
use crate::error::AppError;

pub fn throttle_key(ip: Option<IpAddr>, username: &str) -> String {
    let ip = ip
        .map(|addr| addr.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    format!("{ip}\n{}", username.to_ascii_lowercase())
}

pub async fn check_login_allowed(pool: &PgPool, key: &str) -> Result<(), AppError> {
    let blocked: Option<Option<chrono::DateTime<Utc>>> =
        sqlx::query_scalar("SELECT blocked_until FROM login_throttle WHERE throttle_key = $1")
            .bind(key)
            .fetch_optional(pool)
            .await?;
    if let Some(Some(until)) = blocked
        && until > Utc::now()
    {
        return Err(AppError::rate_limited());
    }
    Ok(())
}

pub async fn record_login_failure(pool: &PgPool, key: &str) -> Result<(), AppError> {
    let now = Utc::now();
    let window = Duration::seconds(LOGIN_WINDOW_SECS);
    sqlx::query(
        "INSERT INTO login_throttle (throttle_key, failure_count, window_started_at, blocked_until)
         VALUES ($1, 1, $2, NULL)
         ON CONFLICT (throttle_key) DO UPDATE SET
            failure_count = CASE
                WHEN login_throttle.window_started_at < $3 THEN 1
                ELSE login_throttle.failure_count + 1
            END,
            window_started_at = CASE
                WHEN login_throttle.window_started_at < $3 THEN $2
                ELSE login_throttle.window_started_at
            END,
            blocked_until = CASE
                WHEN login_throttle.window_started_at < $3 THEN NULL
                WHEN login_throttle.failure_count + 1 >= $4 THEN $5
                ELSE login_throttle.blocked_until
            END",
    )
    .bind(key)
    .bind(now)
    .bind(now - window)
    .bind(LOGIN_MAX_FAILURES)
    .bind(now + window)
    .execute(pool)
    .await?;
    check_login_allowed(pool, key).await
}

pub async fn clear_login_failures(pool: &PgPool, key: &str) -> Result<(), AppError> {
    sqlx::query("DELETE FROM login_throttle WHERE throttle_key = $1")
        .bind(key)
        .execute(pool)
        .await?;
    Ok(())
}

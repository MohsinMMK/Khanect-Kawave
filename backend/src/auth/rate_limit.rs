use std::net::IpAddr;

use chrono::{Duration, Utc};
use sqlx::PgPool;

use crate::config::{LOGIN_MAX_FAILURES, LOGIN_WINDOW_SECS};
use crate::error::AppError;

/// Public invoice/quote and setup/reset redemption routes: requests allowed
/// per client IP per window. A page load makes a few requests (view, logo,
/// PDF), so this only stops floods, not ordinary use.
pub const PUBLIC_ROUTE_MAX_REQUESTS: i32 = 120;
pub const PUBLIC_ROUTE_WINDOW_SECS: i64 = 60;

pub fn throttle_key(ip: Option<IpAddr>, username: &str) -> String {
    let ip = ip
        .map(|addr| addr.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    format!("{ip}\n{}", username.to_ascii_lowercase())
}

/// Atomically count one attempt for `key` and report whether it may proceed.
///
/// One `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` both increments and
/// decides, so a parallel burst cannot read the same count (the old
/// check-then-record flow let every request in a burst through). The
/// `max_attempts`-th attempt in a window is refused and blocks the key for
/// `block_secs`; while blocked the row is left untouched. A finished window or
/// an expired block starts a fresh count.
async fn reserve_attempt(
    pool: &PgPool,
    key: &str,
    max_attempts: i32,
    window_secs: i64,
    block_secs: i64,
) -> Result<bool, AppError> {
    let now = Utc::now();
    let allowed: bool = sqlx::query_scalar(
        "INSERT INTO login_throttle AS t (throttle_key, failure_count, window_started_at, blocked_until)
         VALUES ($1, 1, $2, NULL)
         ON CONFLICT (throttle_key) DO UPDATE SET
            failure_count = CASE
                WHEN t.blocked_until > $2 THEN t.failure_count
                WHEN t.blocked_until IS NOT NULL OR t.window_started_at < $3 THEN 1
                ELSE t.failure_count + 1
            END,
            window_started_at = CASE
                WHEN t.blocked_until > $2 THEN t.window_started_at
                WHEN t.blocked_until IS NOT NULL OR t.window_started_at < $3 THEN $2
                ELSE t.window_started_at
            END,
            blocked_until = CASE
                WHEN t.blocked_until > $2 THEN t.blocked_until
                WHEN t.blocked_until IS NOT NULL OR t.window_started_at < $3 THEN NULL
                WHEN t.failure_count + 1 >= $4 THEN $5
                ELSE NULL
            END
         RETURNING t.blocked_until IS NULL",
    )
    .bind(key)
    .bind(now)
    .bind(now - Duration::seconds(window_secs))
    .bind(max_attempts)
    .bind(now + Duration::seconds(block_secs))
    .fetch_one(pool)
    .await?;
    Ok(allowed)
}

/// Reserve one login attempt before any password work. Refused attempts
/// return the generic `rate_limited` error without verifying the password.
/// A successful login clears the key (`clear_login_failures`).
pub async fn reserve_login_attempt(pool: &PgPool, key: &str) -> Result<(), AppError> {
    if reserve_attempt(
        pool,
        key,
        LOGIN_MAX_FAILURES,
        LOGIN_WINDOW_SECS,
        LOGIN_WINDOW_SECS,
    )
    .await?
    {
        Ok(())
    } else {
        Err(AppError::rate_limited())
    }
}

/// Small per-IP flood guard for unauthenticated bearer routes. Shares the
/// throttle table with login under a distinct key prefix; `pool` must be the
/// control pool so every business shares one bucket per address.
pub async fn check_public_route_rate(pool: &PgPool, ip: Option<IpAddr>) -> Result<(), AppError> {
    let ip = ip
        .map(|addr| addr.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    if reserve_attempt(
        pool,
        &format!("public-route\n{ip}"),
        PUBLIC_ROUTE_MAX_REQUESTS,
        PUBLIC_ROUTE_WINDOW_SECS,
        PUBLIC_ROUTE_WINDOW_SECS,
    )
    .await?
    {
        Ok(())
    } else {
        Err(AppError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many requests. Try again in a minute.",
        ))
    }
}

/// Handler convenience: throttle one public request by client IP using the
/// control pool (all businesses share one bucket per address).
pub async fn throttle_public_route(
    state: &crate::AppState,
    ip: Option<IpAddr>,
) -> Result<(), AppError> {
    check_public_route_rate(crate::db::require_pool(&state.control)?, ip).await
}

/// Console writes one operator may make per window (`docs/specs/platform.md`,
/// Approved Console contract). Generous for a person, a wall for a script.
pub const CONSOLE_WRITE_MAX: i32 = 60;
pub const CONSOLE_WRITE_WINDOW_SECS: i64 = 60;

/// Count one Console write for this operator; `rate_limited` past the limit.
/// `pool` is the control pool.
pub async fn reserve_console_write(pool: &PgPool, operator_id: &str) -> Result<(), AppError> {
    if reserve_attempt(
        pool,
        &format!("console-write\n{operator_id}"),
        CONSOLE_WRITE_MAX,
        CONSOLE_WRITE_WINDOW_SECS,
        CONSOLE_WRITE_WINDOW_SECS,
    )
    .await?
    {
        Ok(())
    } else {
        Err(AppError::rate_limited())
    }
}

/// Rows deleted per sweep statement, so one statement never scans or locks for long.
pub const THROTTLE_SWEEP_BATCH: i64 = 500;
/// Most batches one sweep runs; anything left waits for the next tick.
pub const THROTTLE_SWEEP_MAX_BATCHES: u32 = 20;

/// Delete throttle rows whose window and block have both expired, in bounded
/// batches. Such a row no longer changes any decision: `reserve_attempt` restarts
/// a finished window or an expired block at a fresh count, which is what a missing
/// row gives too. The window bound uses the longest window that writes to the
/// table (login), so a shorter public-route window is never cut short. Without
/// this sweep only a successful login removes a row, so failed logins and
/// public-route visits would grow the table without bound. `pool` decides the
/// table: the legacy pool sweeps the business `login_throttle`, the control pool
/// sweeps `kawave_control.login_throttle`. Returns the number of rows deleted.
pub async fn sweep_expired_login_throttle(pool: &PgPool) -> Result<u64, AppError> {
    let window_secs = LOGIN_WINDOW_SECS.max(PUBLIC_ROUTE_WINDOW_SECS);
    let mut deleted = 0;
    for _ in 0..THROTTLE_SWEEP_MAX_BATCHES {
        let now = Utc::now();
        let batch = sqlx::query(
            "DELETE FROM login_throttle
             WHERE throttle_key IN (
                SELECT throttle_key FROM login_throttle
                WHERE window_started_at < $1
                  AND (blocked_until IS NULL OR blocked_until <= $2)
                LIMIT $3
                FOR UPDATE SKIP LOCKED
             )
               AND window_started_at < $1
               AND (blocked_until IS NULL OR blocked_until <= $2)",
        )
        .bind(now - Duration::seconds(window_secs))
        .bind(now)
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

pub async fn clear_login_failures(pool: &PgPool, key: &str) -> Result<(), AppError> {
    sqlx::query("DELETE FROM login_throttle WHERE throttle_key = $1")
        .bind(key)
        .execute(pool)
        .await?;
    Ok(())
}

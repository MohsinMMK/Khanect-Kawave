use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration as StdDuration, Instant};

use chrono::{Duration, Utc};
use sqlx::PgPool;

use crate::config::{LOGIN_MAX_FAILURES, LOGIN_WINDOW_SECS};
use crate::error::AppError;

/// Public invoice/quote and setup/reset redemption routes: requests allowed
/// per client IP per window. A page load makes a few requests (view, logo,
/// PDF), so this only stops floods, not ordinary use.
pub const PUBLIC_ROUTE_MAX_REQUESTS: i32 = 120;
pub const PUBLIC_ROUTE_WINDOW_SECS: i64 = 60;

/// The client address as every throttle counts it. IPv6 counts per /64, the
/// block one home or phone gets, so one host cannot pass a limit by changing
/// its address; an IPv4 address written as IPv6 counts as that IPv4 address.
pub fn address_bucket(ip: Option<IpAddr>) -> String {
    match ip {
        None => "unknown".to_string(),
        Some(IpAddr::V4(v4)) => v4.to_string(),
        Some(IpAddr::V6(v6)) => match v6.to_ipv4_mapped() {
            Some(v4) => v4.to_string(),
            None => {
                let s = v6.segments();
                format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
            }
        },
    }
}

pub fn throttle_key(ip: Option<IpAddr>, username: &str) -> String {
    let address = address_bucket(ip);
    format!("{address}\n{}", username.to_ascii_lowercase())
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

/// Give back one reserved login attempt. Used when the server, not the
/// person, stopped the check: a `503` (every password-check slot busy, the
/// database pool full) means no guess was judged, so it must not count
/// toward that person's limit. A blocked key stays blocked, and the count
/// never goes below zero.
pub async fn release_login_attempt(pool: &PgPool, key: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE login_throttle SET failure_count = failure_count - 1
         WHERE throttle_key = $1 AND failure_count > 0 AND blocked_until IS NULL",
    )
    .bind(key)
    .execute(pool)
    .await?;
    Ok(())
}

/// True when the server could not do the work (`503`), so the attempt was
/// not judged and is given back (`release_login_attempt`).
pub fn server_was_busy(error: &AppError) -> bool {
    error.status == axum::http::StatusCode::SERVICE_UNAVAILABLE
}

/// Return `error` after giving back the attempt reserved under each of
/// `keys` when the server was busy (`server_was_busy`). A failed give-back
/// is logged and the original error still answers.
pub async fn give_back_if_busy(pool: &PgPool, keys: &[&str], error: AppError) -> AppError {
    if server_was_busy(&error) {
        for key in keys {
            if let Err(release) = release_login_attempt(pool, key).await {
                tracing::warn!(code = release.code, "login attempt give-back failed");
            }
        }
    }
    error
}

/// Failed sign-ins one client address may make per login window
/// (`LOGIN_WINDOW_SECS`), across every username. Generous for a shop of
/// people behind one connection; a wall for a script spraying usernames to
/// keep the password checker busy.
pub const LOGIN_ADDRESS_MAX_FAILURES: i32 = 30;

/// The per-address sign-in key, or `None` when the address is not a real
/// visitor's: unknown, or loopback (behind Caddy without
/// `KHANECT_TRUST_LOOPBACK_PROXY`, every visitor is 127.0.0.1, so one bucket
/// would lock everyone out). IPv6 addresses count per /64, the block one
/// home or phone gets.
pub fn login_address_key(ip: Option<IpAddr>) -> Option<String> {
    let ip = ip.filter(|ip| !ip.is_loopback() && !ip.is_unspecified())?;
    Some(format!("login-address\n{}", address_bucket(Some(ip))))
}

/// Count one sign-in attempt for this client address; `rate_limited` past
/// `LOGIN_ADDRESS_MAX_FAILURES`. The caller gives the attempt back when the
/// sign-in works or the server was busy, so only failed checks count.
/// `pool` is the control pool, so every shop shares one bucket per address.
pub async fn reserve_login_address(pool: &PgPool, key: &str) -> Result<(), AppError> {
    if reserve_attempt(
        pool,
        key,
        LOGIN_ADDRESS_MAX_FAILURES,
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
    let address = address_bucket(ip);
    if reserve_attempt(
        pool,
        &format!("public-route\n{address}"),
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

/// AI key tries per shop in 10 minutes (`docs/specs/ai.md`). The reservation
/// refuses its last one, so five tries need six.
const AI_KEY_TRY_MAX: i32 = 6;
const AI_KEY_TRY_WINDOW_SECS: i64 = 600;

/// Count one try of an AI key with its provider for one shop, in the
/// shop's own table.
pub async fn reserve_ai_key_try(pool: &PgPool, business_id: &str) -> Result<(), AppError> {
    if reserve_attempt(
        pool,
        &format!("ai-key\n{business_id}"),
        AI_KEY_TRY_MAX,
        AI_KEY_TRY_WINDOW_SECS,
        AI_KEY_TRY_WINDOW_SECS,
    )
    .await?
    {
        Ok(())
    } else {
        Err(AppError::cooldown_limited())
    }
}

/// Questions one person may send to the shop's agents in a window, counting
/// repeats and refused ones. Far above what anyone types: a real question is
/// held to 30 in 10 minutes by the question ledger.
pub const ASK_MAX: u32 = 60;
pub const ASK_WINDOW: StdDuration = StdDuration::from_secs(60);

/// Searches of their own chats one person may run in the same window, each
/// page of results counting as one. The screen sends one when typing rests,
/// and reads every loaded page again after a change.
pub const CHAT_SEARCH_MAX: u32 = 90;

/// A fixed-window count per person kept in memory, for a limit that must not
/// cost a database write. The server is one process; a restart forgets it.
#[derive(Debug, Default)]
pub struct AskThrottle {
    /// By shop and person: when the window began and how many it has.
    windows: Mutex<HashMap<(String, String), (Instant, u32)>>,
}

impl AskThrottle {
    /// Count one request, and report whether it is still within `max`.
    pub fn allow(&self, business_id: &str, person_id: &str, max: u32, now: Instant) -> bool {
        let runs = |began: Instant| now.duration_since(began) < ASK_WINDOW;
        let mut windows = self.windows.lock().unwrap_or_else(PoisonError::into_inner);
        let key = (business_id.to_owned(), person_id.to_owned());
        if let Some((_, count)) = windows.get_mut(&key).filter(|(began, _)| runs(*began)) {
            *count = count.saturating_add(1);
            return *count <= max;
        }
        // Finished windows change nothing any more, so the map holds only
        // who asked in the last minute.
        windows.retain(|_, (began, _)| runs(*began));
        windows.insert(key, (now, 1));
        true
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

/// Delete control-plane request cooldown rows (signup, resend, forgot) whose
/// `not_before` has passed, in the same bounded batches as the throttle sweep.
/// An elapsed row no longer changes any decision: `check_and_set_cooldown`
/// lets an elapsed key through exactly as it lets a missing key through.
/// Without this sweep every address and IP that ever asked for an email keeps a
/// row for good. A row whose cooldown is renewed while the sweep runs is either
/// skipped (`SKIP LOCKED`) or no longer matches the outer re-check, so a live
/// cooldown is never cut short. `control` is the control pool. Returns the number
/// of rows deleted.
pub async fn sweep_expired_cooldowns(control: &PgPool) -> Result<u64, AppError> {
    let mut deleted = 0;
    for _ in 0..THROTTLE_SWEEP_MAX_BATCHES {
        let batch = sqlx::query(
            "DELETE FROM kawave_control.request_cooldowns
             WHERE cooldown_key IN (
                SELECT cooldown_key FROM kawave_control.request_cooldowns
                WHERE not_before <= clock_timestamp()
                LIMIT $1
                FOR UPDATE SKIP LOCKED
             )
               AND not_before <= clock_timestamp()",
        )
        .bind(THROTTLE_SWEEP_BATCH)
        .execute(control)
        .await?
        .rows_affected();
        deleted += batch;
        if batch < THROTTLE_SWEEP_BATCH as u64 {
            break;
        }
    }
    Ok(deleted)
}

/// Throttle key for a signed-in person re-entering their password (password
/// change, confirm-password before a team, leave, invitation, staff
/// permission or Google change). Same table and limits as sign-in
/// (`LOGIN_MAX_FAILURES` per `LOGIN_WINDOW_SECS`), one key per person, so a
/// stolen session cannot guess the password through these routes.
/// `subject` names the person: `identity:{id}` or `user:{id}`.
pub fn reentry_key(subject: &str) -> String {
    format!("reentry\n{subject}")
}

pub async fn clear_login_failures(pool: &PgPool, key: &str) -> Result<(), AppError> {
    sqlx::query("DELETE FROM login_throttle WHERE throttle_key = $1")
        .bind(key)
        .execute(pool)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asking_is_counted_per_person_and_shop_for_a_minute() {
        let throttle = AskThrottle::default();
        let start = Instant::now();
        for _ in 0..ASK_MAX {
            assert!(throttle.allow("shop", "ann", ASK_MAX, start));
        }
        assert!(!throttle.allow("shop", "ann", ASK_MAX, start));
        assert!(
            throttle.allow("shop", "ben", ASK_MAX, start),
            "another person"
        );
        assert!(
            throttle.allow("other", "ann", ASK_MAX, start),
            "another shop"
        );
        let late = start + ASK_WINDOW - StdDuration::from_millis(1);
        assert!(!throttle.allow("shop", "ann", ASK_MAX, late));
        assert!(throttle.allow("shop", "ann", ASK_MAX, start + ASK_WINDOW));
        assert_eq!(
            throttle.windows.lock().unwrap().len(),
            1,
            "finished windows are forgotten"
        );
    }
}

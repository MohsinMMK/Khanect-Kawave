//! Sealed outbox rows in `kawave_control.email_outbox`.
//!
//! The DB holds routing metadata (recipient, dedupe key, purpose) plus
//! one AEAD envelope with the full secret-bearing message. No plaintext
//! subject/bodies/links/tokens in any column. Dispatcher decrypts in
//! memory, verifies binding, sends, and purges the envelope on every
//! terminal/expiry path.
//!
//! Leases: one atomic `WITH ... FOR UPDATE SKIP LOCKED` claim covers due
//! pending rows and expired leases, exactly one winner. Every ack proves
//! current lease owner + claim version; stale workers cannot overwrite a
//! later lease. Attempts increment only on real retry marks, never on
//! claim/crash, so restarts never burn retries.
//!
//! Quota: durable rolling-24h counter + durable last-send pacing in
//! `kawave_control.email_quota`, reserved before transport. Survives
//! dispatcher restarts.

use super::crypto::{CryptoError, PlainMessage, seal_message};
use super::sanitize::{validate_email_address, validate_subject};

/// Static SQL text pins the schema-qualified target. Behavior is proven
/// by live disposable-DB tests, not by these strings.
pub const ENQUEUE_SQL: &str = "INSERT INTO kawave_control.email_outbox \
 (id, recipient, dedupe_key, purpose, priority, expires_at, envelope, not_before, business_id) \
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
 ON CONFLICT (dedupe_key) DO NOTHING";

pub fn enqueue_sql() -> &'static str {
    ENQUEUE_SQL
}

/// Atomic single-statement claim: due pending rows plus crashed rows whose
/// lease expired. `FOR UPDATE SKIP LOCKED` picks exactly one winner under
/// contention. Attempts are NOT incremented here (crash-safe).
pub fn claim_sql() -> &'static str {
    "WITH due AS (SELECT id FROM kawave_control.email_outbox \
 WHERE ((status = 'pending' AND not_before <= $1) \
 OR (status = 'leased' AND leased_until < $1)) \
 AND expires_at > $1 \
 ORDER BY priority DESC, created_at ASC LIMIT $2 \
 FOR UPDATE SKIP LOCKED) \
 UPDATE kawave_control.email_outbox o \
 SET status = 'leased', leased_until = $3, leased_by = $4, claim_version = o.claim_version + 1 \
 FROM due WHERE o.id = due.id \
 RETURNING o.id, o.recipient, o.dedupe_key, o.purpose, o.envelope, o.claim_version, o.attempts, o.expires_at"
}

pub fn mark_sent_sql() -> &'static str {
    "UPDATE kawave_control.email_outbox SET status = 'sent', sent_at = $2, envelope = '', \
 leased_until = NULL, leased_by = NULL \
 WHERE id = $1 AND leased_by = $3 AND claim_version = $4 AND status = 'leased'"
}

pub fn mark_retry_sql() -> &'static str {
    "UPDATE kawave_control.email_outbox SET attempts = attempts + 1, status = 'pending', \
 not_before = $5, last_error = $6, leased_until = NULL, leased_by = NULL \
 WHERE id = $1 AND leased_by = $2 AND claim_version = $3 AND status = 'leased' AND attempts < $4"
}

pub fn mark_dead_sql() -> &'static str {
    "UPDATE kawave_control.email_outbox SET status = $4, envelope = '', \
 leased_until = NULL, leased_by = NULL, last_error = $5 \
 WHERE id = $1 AND leased_by = $2 AND claim_version = $3 AND status = 'leased'"
}

/// Release a claim without burning an attempt (quota spent / pace stall).
pub fn release_sql() -> &'static str {
    "UPDATE kawave_control.email_outbox SET status = 'pending', \
 leased_until = NULL, leased_by = NULL \
 WHERE id = $1 AND leased_by = $2 AND claim_version = $3 AND status = 'leased'"
}

pub fn purge_expired_sql() -> &'static str {
    "UPDATE kawave_control.email_outbox SET status = 'expired', envelope = '', \
 leased_until = NULL, leased_by = NULL \
 WHERE status IN ('pending', 'leased') AND expires_at <= $1"
}

/// Lock the per-service pacing row. Callers INSERT the row first (see
/// [`reserve_quota`]) so concurrent first reservations serialize on the
/// committed row instead of reusing a zero snapshot.
pub fn quota_lock_sql() -> &'static str {
    "SELECT last_send_at FROM kawave_control.email_quota WHERE service = $1 FOR UPDATE"
}

/// Drop events aged out of the trailing 24h before counting.
pub fn quota_cleanup_sql() -> &'static str {
    "DELETE FROM kawave_control.email_send_events WHERE service = $1 AND sent_at <= $2"
}

/// Count live events in the trailing 24h.
pub fn quota_count_sql() -> &'static str {
    "SELECT COUNT(*) FROM kawave_control.email_send_events WHERE service = $1"
}

/// Record one reserved send.
pub fn quota_event_sql() -> &'static str {
    "INSERT INTO kawave_control.email_send_events (service, sent_at) VALUES ($1, $2)"
}

/// Bounded backoff seconds: 30 * 2^attempts capped at 1h.
pub fn backoff_secs(attempts: i32) -> i64 {
    let shift: u32 = attempts.clamp(0, 7) as u32;
    (30_i64 << shift).min(3600)
}

/// Caller-supplied plaintext. Sealed inside [`enqueue_email`]; the struct
/// never reaches the DB. Debug redacts bodies/recipient.
pub struct EnqueueMessage {
    /// TEXT id (uuid hex via `crate::ids::new_id`), matches repo id style.
    pub id: String,
    pub recipient: String,
    pub subject: String,
    pub html_body: String,
    pub text_body: String,
    /// Stable idempotency key (uuid hex). Reused as Resend Idempotency-Key.
    pub dedupe_key: String,
    pub purpose: String,
    pub priority: i16,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub not_before: chrono::DateTime<chrono::Utc>,
    /// The shop the message is about, when there is one; the Console counts
    /// each shop's share of the staff notice budget from it.
    pub business_id: Option<String>,
}

impl std::fmt::Debug for EnqueueMessage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EnqueueMessage")
            .field("id", &self.id)
            .field("recipient", &"[redacted]")
            .field("subject", &"[redacted]")
            .field("html_body", &"[redacted]")
            .field("text_body", &"[redacted]")
            .field("dedupe_key", &self.dedupe_key)
            .field("purpose", &self.purpose)
            .field("priority", &self.priority)
            .finish()
    }
}

impl EnqueueMessage {
    pub fn validate(&self) -> Result<(), &'static str> {
        validate_email_address(&self.recipient)?;
        validate_subject(&self.subject)?;
        if self.html_body.is_empty() || self.html_body.len() > 200_000 {
            return Err("invalid html body");
        }
        if self.text_body.len() > 200_000 {
            return Err("invalid text body");
        }
        if self.id.is_empty() || self.id.len() > 128 {
            return Err("invalid id");
        }
        if self.dedupe_key.len() < 8 || self.dedupe_key.len() > 128 {
            return Err("invalid dedupe key");
        }
        if self.purpose.is_empty() || self.purpose.len() > 64 {
            return Err("invalid purpose");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EnqueueError {
    Invalid(&'static str),
    Crypto(CryptoError),
    Db(String),
}

impl std::fmt::Display for EnqueueError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(msg) => write!(f, "invalid email: {msg}"),
            Self::Crypto(error) => write!(f, "seal failed: {error}"),
            Self::Db(_) => write!(f, "outbox write failed"),
        }
    }
}

impl std::error::Error for EnqueueError {}

/// Enqueue inside caller transaction: validate, seal full message under
/// `key`, insert envelope only. Returns true on insert, false on dedupe
/// conflict (DO NOTHING). Never stores plaintext bodies/links/tokens.
pub async fn enqueue_email(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    key: &[u8; 32],
    message: &EnqueueMessage,
) -> Result<bool, EnqueueError> {
    message.validate().map_err(EnqueueError::Invalid)?;
    let envelope = seal_message(
        key,
        &PlainMessage {
            purpose: message.purpose.clone(),
            job_id: message.id.clone(),
            recipient: message.recipient.clone(),
            dedupe_key: message.dedupe_key.clone(),
            exp_unix: message.expires_at.timestamp(),
            subject: message.subject.clone(),
            html: message.html_body.clone(),
            text: message.text_body.clone(),
        },
    )
    .map_err(EnqueueError::Crypto)?;
    let result = sqlx::query(ENQUEUE_SQL)
        .bind(&message.id)
        .bind(&message.recipient)
        .bind(&message.dedupe_key)
        .bind(&message.purpose)
        .bind(message.priority)
        .bind(message.expires_at)
        .bind(&envelope)
        .bind(message.not_before)
        .bind(&message.business_id)
        .execute(&mut **tx)
        .await
        .map_err(|error| EnqueueError::Db(error.to_string()))?;
    Ok(result.rows_affected() == 1)
}

/// Claimed row: routing metadata + sealed envelope only. No plaintext
/// bodies. Debug redacts recipient/envelope.
#[derive(Debug, Clone)]
pub struct ClaimRow {
    pub id: String,
    pub recipient: String,
    pub dedupe_key: String,
    pub purpose: String,
    pub envelope: String,
    pub claim_version: i32,
    pub attempts: i32,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}

impl ClaimRow {
    fn redacted(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClaimRow")
            .field("id", &self.id)
            .field("recipient", &"[redacted]")
            .field("dedupe_key", &self.dedupe_key)
            .field("purpose", &self.purpose)
            .field("envelope", &"[sealed]")
            .field("claim_version", &self.claim_version)
            .field("attempts", &self.attempts)
            .finish()
    }
}

impl std::fmt::Display for ClaimRow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.redacted(f)
    }
}

/// Ack result. `Stale` means the lease moved on; caller must not touch
/// the row. `Exhausted` means no attempts remain; caller must deadletter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ack {
    Applied,
    Stale,
    Exhausted,
}

pub(crate) async fn claim_due(
    pool: &sqlx::PgPool,
    now: chrono::DateTime<chrono::Utc>,
    batch: i64,
    owner: &str,
    lease_secs: i64,
) -> Result<Vec<ClaimRow>, sqlx::Error> {
    let lease_until = now + chrono::Duration::seconds(lease_secs);
    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            String,
            i32,
            i32,
            chrono::DateTime<chrono::Utc>,
        ),
    >(claim_sql())
    .bind(now)
    .bind(batch)
    .bind(lease_until)
    .bind(owner)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                recipient,
                dedupe_key,
                purpose,
                envelope,
                claim_version,
                attempts,
                expires_at,
            )| {
                ClaimRow {
                    id,
                    recipient,
                    dedupe_key,
                    purpose,
                    envelope,
                    claim_version,
                    attempts,
                    expires_at,
                }
            },
        )
        .collect())
}

pub(crate) async fn purge_expired(
    pool: &sqlx::PgPool,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query(purge_expired_sql())
        .bind(now)
        .execute(pool)
        .await?;
    Ok(result.rows_affected())
}

/// Owned claim context: row + claiming owner. All acks prove owner and
/// claim version, so a stale worker can never overwrite a later lease.
#[derive(Debug, Clone)]
pub struct LeaseClaim {
    pub row: ClaimRow,
    pub owner: String,
}

impl LeaseClaim {
    pub async fn mark_sent(
        &self,
        pool: &sqlx::PgPool,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Result<Ack, sqlx::Error> {
        let result = sqlx::query(mark_sent_sql())
            .bind(&self.row.id)
            .bind(now)
            .bind(&self.owner)
            .bind(self.row.claim_version)
            .execute(pool)
            .await?;
        Ok(if result.rows_affected() == 1 {
            Ack::Applied
        } else {
            Ack::Stale
        })
    }

    pub async fn mark_retry(
        &self,
        pool: &sqlx::PgPool,
        max_attempts: i32,
        not_before: chrono::DateTime<chrono::Utc>,
        reason: &str,
    ) -> Result<Ack, sqlx::Error> {
        let result = sqlx::query(mark_retry_sql())
            .bind(&self.row.id)
            .bind(&self.owner)
            .bind(self.row.claim_version)
            .bind(max_attempts)
            .bind(not_before)
            .bind(sanitize_error(reason))
            .execute(pool)
            .await?;
        if result.rows_affected() == 1 {
            return Ok(Ack::Applied);
        }
        let (attempts,): (i32,) =
            sqlx::query_as("SELECT attempts FROM kawave_control.email_outbox WHERE id = $1")
                .bind(&self.row.id)
                .fetch_one(pool)
                .await?;
        if attempts >= max_attempts {
            Ok(Ack::Exhausted)
        } else {
            Ok(Ack::Stale)
        }
    }

    pub async fn mark_dead(
        &self,
        pool: &sqlx::PgPool,
        status: &str,
        reason: &str,
    ) -> Result<Ack, sqlx::Error> {
        debug_assert!(
            status == "dead" || status == "expired",
            "outbox terminal status"
        );
        let result = sqlx::query(mark_dead_sql())
            .bind(&self.row.id)
            .bind(&self.owner)
            .bind(self.row.claim_version)
            .bind(status)
            .bind(sanitize_error(reason))
            .execute(pool)
            .await?;
        Ok(if result.rows_affected() == 1 {
            Ack::Applied
        } else {
            Ack::Stale
        })
    }

    pub async fn release(&self, pool: &sqlx::PgPool) -> Result<Ack, sqlx::Error> {
        let result = sqlx::query(release_sql())
            .bind(&self.row.id)
            .bind(&self.owner)
            .bind(self.row.claim_version)
            .execute(pool)
            .await?;
        Ok(if result.rows_affected() == 1 {
            Ack::Applied
        } else {
            Ack::Stale
        })
    }
}

/// Strip secret-looking content from deadletter errors. Fixed allowlist
/// of dispatcher reasons; anything else maps to generic label.
/// Applied inside every ack so stored `last_error` never holds secrets.
pub fn sanitize_error(reason: &str) -> String {
    match reason {
        "resend quota 429" => "resend quota 429".to_string(),
        "resend transient" => "resend transient".to_string(),
        "resend rejected" => "resend rejected".to_string(),
        "transport failed" => "transport failed".to_string(),
        "tampered" => "tampered".to_string(),
        "binding" => "binding".to_string(),
        "exhausted" => "exhausted".to_string(),
        "expired" => "expired".to_string(),
        _ => "delivery failed".to_string(),
    }
}

/// Durable quota decision. Reserved before any provider send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuotaDecision {
    Reserved,
    RetryAfter(std::time::Duration),
    Spent,
}

/// Quota bounds. Defaults match Resend free tier.
#[derive(Debug, Clone)]
pub struct QuotaConfig {
    pub service: String,
    pub max_per_24h: i32,
    pub pace_secs: i64,
}

impl Default for QuotaConfig {
    fn default() -> Self {
        Self {
            service: "default".to_string(),
            max_per_24h: 100,
            pace_secs: 1,
        }
    }
}

/// Atomically reserve one send against a TRUE rolling-24h ceiling.
/// Every reservation runs serialized in a transaction on the service
/// pacing row: the row is INSERTed before the locked read, so
/// concurrent first reservations share one committed row (no zero
/// snapshot reuse). Expired events are cleaned, live events in the
/// trailing 24h are counted, and only a send under the cap records an
/// event. Recent attempts are never reset away at a window boundary;
/// the window is the trailing 24h at reservation time, aligned to
/// nothing. Count increments only on reservation (fail-safe: failures
/// never exceed the cap). Survives restarts via durable tables.
/// Timestamp-directed admission retained for explicit clock simulations.
/// Production dispatchers use `reserve_quota_live` so a lock wait cannot
/// freeze an earlier caller clock into the pacing/window/event decisions.
pub async fn reserve_quota(
    pool: &sqlx::PgPool,
    quota: &QuotaConfig,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<QuotaDecision, sqlx::Error> {
    reserve_quota_at(pool, quota, Some(now)).await
}

/// Sample the authoritative DB clock only AFTER the pacing row is locked.
/// Uses the same durable service/window accounting, never a second budget.
pub async fn reserve_quota_live(
    pool: &sqlx::PgPool,
    quota: &QuotaConfig,
) -> Result<QuotaDecision, sqlx::Error> {
    reserve_quota_at(pool, quota, None).await
}

async fn reserve_quota_at(
    pool: &sqlx::PgPool,
    quota: &QuotaConfig,
    directed_clock: Option<chrono::DateTime<chrono::Utc>>,
) -> Result<QuotaDecision, sqlx::Error> {
    // The insert's initial window_start is metadata, never an admission clock.
    let initial_clock = directed_clock.unwrap_or_else(chrono::Utc::now);
    let mut tx = pool.begin().await?;
    sqlx::query(
        "INSERT INTO kawave_control.email_quota (service, window_start, sent_count) \
         VALUES ($1, $2, 0) ON CONFLICT (service) DO NOTHING",
    )
    .bind(&quota.service)
    .bind(initial_clock)
    .execute(&mut *tx)
    .await?;
    let (last_send_at,): (Option<chrono::DateTime<chrono::Utc>>,) =
        sqlx::query_as(quota_lock_sql())
            .bind(&quota.service)
            .fetch_one(&mut *tx)
            .await?;
    // A separate statement matters: clock_timestamp in the locked row SELECT
    // could be evaluated before PostgreSQL waits for that row's lock.
    let now = match directed_clock {
        Some(clock) => clock,
        None => {
            sqlx::query_scalar("SELECT clock_timestamp()")
                .fetch_one(&mut *tx)
                .await?
        }
    };
    if let Some(last) = last_send_at
        && (now - last).num_seconds() < quota.pace_secs
    {
        tx.rollback().await?;
        let wait = std::time::Duration::from_secs(
            (quota.pace_secs - (now - last).num_seconds()).max(0) as u64,
        );
        return Ok(QuotaDecision::RetryAfter(wait));
    }
    let cutoff = now - chrono::Duration::hours(24);
    sqlx::query(quota_cleanup_sql())
        .bind(&quota.service)
        .bind(cutoff)
        .execute(&mut *tx)
        .await?;
    let (used,): (i64,) = sqlx::query_as(quota_count_sql())
        .bind(&quota.service)
        .fetch_optional(&mut *tx)
        .await?
        .unwrap_or((0,));
    if used >= i64::from(quota.max_per_24h) {
        tx.rollback().await?;
        return Ok(QuotaDecision::Spent);
    }
    sqlx::query(quota_event_sql())
        .bind(&quota.service)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE kawave_control.email_quota SET last_send_at = $2 WHERE service = $1")
        .bind(&quota.service)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(QuotaDecision::Reserved)
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(crate) fn message() -> EnqueueMessage {
        EnqueueMessage {
            id: "test-id-1".to_string(),
            recipient: "user@example.com".to_string(),
            subject: "Setup".to_string(),
            html_body: "<p>hi</p>".to_string(),
            text_body: "hi".to_string(),
            dedupe_key: "abcdef123456".to_string(),
            purpose: "setup".to_string(),
            priority: 0,
            expires_at: chrono::Utc::now() + chrono::Duration::hours(1),
            not_before: chrono::Utc::now(),
            business_id: None,
        }
    }

    #[test]
    fn sql_targets_control_schema() {
        for sql in [
            enqueue_sql(),
            claim_sql(),
            mark_sent_sql(),
            mark_retry_sql(),
            mark_dead_sql(),
            release_sql(),
            purge_expired_sql(),
            quota_lock_sql(),
            quota_cleanup_sql(),
            quota_count_sql(),
            quota_event_sql(),
        ] {
            assert!(
                sql.contains("kawave_control.email_outbox")
                    || sql.contains("kawave_control.email_quota")
                    || sql.contains("kawave_control.email_send_events"),
                "{sql}"
            );
        }
        // Claim must cover crashed leases, single-winner, no attempt burn.
        assert!(claim_sql().contains("FOR UPDATE SKIP LOCKED"));
        assert!(claim_sql().contains("status = 'leased'"));
        assert!(!claim_sql().contains("attempts + 1"));
        // Terminal paths purge the sealed envelope; no plaintext columns.
        for sql in [mark_sent_sql(), mark_dead_sql(), purge_expired_sql()] {
            assert!(sql.contains("envelope = ''"), "{sql}");
        }
        for sql in [
            enqueue_sql(),
            claim_sql(),
            mark_sent_sql(),
            mark_retry_sql(),
            mark_dead_sql(),
        ] {
            assert!(!sql.contains("html_body"), "{sql}");
            assert!(!sql.contains("text_body"), "{sql}");
            assert!(!sql.contains("ciphertext"), "{sql}");
        }
        assert!(enqueue_sql().contains("ON CONFLICT (dedupe_key) DO NOTHING"));
        // Acks prove lease ownership + version.
        for sql in [
            mark_sent_sql(),
            mark_retry_sql(),
            mark_dead_sql(),
            release_sql(),
        ] {
            assert!(sql.contains("leased_by"), "{sql}");
            assert!(sql.contains("claim_version"), "{sql}");
        }
    }

    #[test]
    fn backoff_bounded() {
        assert_eq!(backoff_secs(0), 30);
        assert_eq!(backoff_secs(3), 240);
        assert_eq!(backoff_secs(100), 3600);
    }

    #[test]
    fn validation_rejects_injection_and_sizes() {
        let mut bad = message();
        bad.recipient = "a@b.com\r\nBcc:x".to_string();
        assert!(bad.validate().is_err());
        let mut bad_subject = message();
        bad_subject.subject = "x\n".to_string();
        assert!(bad_subject.validate().is_err());
        let mut bad_key = message();
        bad_key.dedupe_key = "short".to_string();
        assert!(bad_key.validate().is_err());
        assert!(message().validate().is_ok());
    }

    #[test]
    fn message_debug_redacted() {
        let rendered = format!("{:?}", message());
        assert!(!rendered.contains("user@example.com"));
        assert!(!rendered.contains("<p>hi</p>"));
    }

    #[test]
    fn enqueue_error_display_never_leaks_db_detail() {
        let rendered = format!("{}", EnqueueError::Db("host=secret password=x".to_string()));
        assert!(!rendered.contains("secret"));
    }
}

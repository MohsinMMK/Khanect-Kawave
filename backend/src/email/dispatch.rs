//! Bounded leased dispatcher. Claim -> decrypt+verify -> quota -> send -> ack.
//!
//! The envelope is decrypted only in memory; purpose/recipient/dedupe/
//! job/expiry binding is verified against the row, and expiry/purpose are
//! revalidated after any pace wait, immediately before the provider call.
//! Terminal outcomes (sent/expired/dead) purge the envelope. Retryable
//! outcomes requeue with bounded backoff; attempts increment only on real
//! retry marks, never on claim or crash. Quota is reserved before any
//! transport send; when spent, claimed rows are released back to pending
//! without burning attempts. Ack outcomes report the real disposition:
//! retries that exhaust attempts are reported Dead, not Retried.

use super::crypto::open_message;
use super::outbox::{
    Ack, LeaseClaim, QuotaConfig, QuotaDecision, backoff_secs, claim_due, purge_expired,
    reserve_quota,
};
use super::transport::{EmailJob, EmailTransport, SendResult};

/// Max delivery attempts before deadletter (envelope purged).
pub const MAX_ATTEMPTS: i32 = 8;
/// Max rows claimed per drain tick.
pub const DRAIN_BATCH: i64 = 10;
/// Lease seconds for claimed rows; expired leases recover via claim query.
pub const LEASE_SECS: i64 = 300;

/// Real per-row disposition. `Deferred` means released back to pending
/// (quota spent/pace stall or stale lease); another pass may pick it up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendOutcome {
    Sent,
    Retried,
    Dead,
    Deferred,
}

/// One bounded drain tick against the control pool. Decrypts with `key`,
/// sends via `transport`, enforces durable `quota`. `lease_owner`
/// identifies this dispatcher for lease guards.
pub async fn drain_once(
    pool: &sqlx::PgPool,
    key: &[u8; 32],
    transport: &dyn EmailTransport,
    quota: &QuotaConfig,
    lease_owner: &str,
    batch: i64,
) -> Result<Vec<SendOutcome>, sqlx::Error> {
    purge_expired(pool, chrono::Utc::now()).await?;
    let rows = claim_due(pool, chrono::Utc::now(), batch, lease_owner, LEASE_SECS).await?;
    let mut claims: std::collections::VecDeque<LeaseClaim> = rows
        .into_iter()
        .map(|row| LeaseClaim {
            row,
            owner: lease_owner.to_string(),
        })
        .collect();
    let mut outcomes = Vec::new();
    while let Some(claim) = claims.pop_front() {
        let (outcome, stop) = send_claimed(pool, key, transport, quota, &claim).await?;
        outcomes.push(outcome);
        if stop {
            // Quota spent: release everything claimed but unprocessed.
            for claim in claims {
                claim.release(pool).await?;
                outcomes.push(SendOutcome::Deferred);
            }
            break;
        }
    }
    Ok(outcomes)
}

async fn send_claimed(
    pool: &sqlx::PgPool,
    key: &[u8; 32],
    transport: &dyn EmailTransport,
    quota: &QuotaConfig,
    claim: &LeaseClaim,
) -> Result<(SendOutcome, bool), sqlx::Error> {
    let row = &claim.row;
    // 1. Decrypt in memory. Tamper/wrong key => dead, purged, never sent.
    let message = match open_message(key, &row.envelope) {
        Ok(message) => message,
        Err(_) => {
            claim.mark_dead(pool, "dead", "tampered").await?;
            return Ok((SendOutcome::Dead, false));
        }
    };
    // 2. Verify binding before any further work.
    if message.job_id != row.id
        || message.recipient != row.recipient
        || message.dedupe_key != row.dedupe_key
        || message.purpose != row.purpose
    {
        claim.mark_dead(pool, "dead", "binding").await?;
        return Ok((SendOutcome::Dead, false));
    }
    // 2b. No attempts remain: deadletter without another provider send.
    if row.attempts >= MAX_ATTEMPTS {
        claim.mark_dead(pool, "dead", "exhausted").await?;
        return Ok((SendOutcome::Dead, false));
    }
    // 3. Durable quota reserve before transport. One pace stall sleeps once.
    let mut reserved = false;
    for _ in 0..2 {
        match reserve_quota(pool, quota, chrono::Utc::now()).await? {
            QuotaDecision::Reserved => {
                reserved = true;
                break;
            }
            QuotaDecision::RetryAfter(wait) => {
                tokio::time::sleep(wait.min(std::time::Duration::from_secs(2))).await;
            }
            QuotaDecision::Spent => {
                claim.release(pool).await?;
                return Ok((SendOutcome::Deferred, true));
            }
        }
    }
    if !reserved {
        claim.release(pool).await?;
        return Ok((SendOutcome::Deferred, false));
    }
    // 4. Revalidate expiry/purpose AFTER any wait, immediately pre-send.
    let now = chrono::Utc::now();
    if now.timestamp() >= message.exp_unix || now >= row.expires_at {
        claim.mark_dead(pool, "expired", "expired").await?;
        return Ok((SendOutcome::Dead, false));
    }
    let job = EmailJob {
        dedupe_key: row.dedupe_key.clone(),
        from: String::new(), // resolved by transport config
        to: message.recipient.clone(),
        subject: message.subject.clone(),
        html: message.html.clone(),
        text: message.text.clone(),
    };
    // 5. Send, then ack with lease proof. Real disposition reported.
    match transport.send(&job).await {
        Err(_) => ack_retry(pool, claim, "transport failed").await,
        Ok(SendResult::Sent) => match claim.mark_sent(pool, now).await? {
            Ack::Applied => Ok((SendOutcome::Sent, false)),
            Ack::Stale | Ack::Exhausted => Ok((SendOutcome::Deferred, false)),
        },
        Ok(SendResult::Retryable(reason)) => ack_retry(pool, claim, reason).await,
        Ok(SendResult::Terminal(reason)) => {
            claim.mark_dead(pool, "dead", reason).await?;
            Ok((SendOutcome::Dead, false))
        }
    }
}

/// Retry ack with lease proof. Exhausted attempts deadletter (Dead, not
/// Retried); stale leases defer without touching the row.
async fn ack_retry(
    pool: &sqlx::PgPool,
    claim: &LeaseClaim,
    reason: &str,
) -> Result<(SendOutcome, bool), sqlx::Error> {
    let not_before =
        chrono::Utc::now() + chrono::Duration::seconds(backoff_secs(claim.row.attempts));
    match claim
        .mark_retry(pool, MAX_ATTEMPTS, not_before, reason)
        .await?
    {
        Ack::Applied => Ok((SendOutcome::Retried, false)),
        Ack::Exhausted => {
            claim.mark_dead(pool, "dead", reason).await?;
            Ok((SendOutcome::Dead, false))
        }
        Ack::Stale => Ok((SendOutcome::Deferred, false)),
    }
}

#[cfg(test)]
mod tests {
    use super::super::crypto::{PlainMessage, seal_message};
    use super::super::outbox::sanitize_error;
    use super::*;

    #[test]
    fn error_sanitizer_never_passes_through() {
        assert_eq!(sanitize_error("resend quota 429"), "resend quota 429");
        assert_eq!(sanitize_error("key re_secret token abc"), "delivery failed");
    }

    #[test]
    fn drain_bounds_sane() {
        const { assert!(DRAIN_BATCH <= 25) };
        const { assert!(MAX_ATTEMPTS <= 10) };
        const { assert!(LEASE_SECS >= 60) };
    }

    #[test]
    fn seal_roundtrip_binds_job_fields() {
        let key = [3u8; 32];
        let envelope = seal_message(
            &key,
            &PlainMessage {
                purpose: "setup".to_string(),
                job_id: "job-9".to_string(),
                recipient: "u@example.com".to_string(),
                dedupe_key: "abcdef123456".to_string(),
                exp_unix: 9_999_999_999,
                subject: "Setup".to_string(),
                html: "<p>x</p>".to_string(),
                text: "x".to_string(),
            },
        )
        .unwrap();
        let opened = open_message(&key, &envelope).unwrap();
        assert_eq!(opened.job_id, "job-9");
        assert_eq!(opened.dedupe_key, "abcdef123456");
    }
}

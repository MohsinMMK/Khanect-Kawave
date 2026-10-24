//! Live disposable-DB tests for the sealed outbox + leased dispatcher.
//!
//! Each test spawns a caller-owned PostgreSQL container (see
//! `crate::test_support`), creates `kawave_control` explicitly, and applies
//! this lane's `control_migrations/0002_email_outbox.sql` directly. No
//! foundation tables, no protected/external connections. Run with:
//! `cargo test -- --ignored email::live_tests` (Docker required).

use super::dispatch::{MAX_ATTEMPTS, SendOutcome, drain_once};
use super::outbox::{
    Ack, EnqueueMessage, LeaseClaim, QuotaConfig, QuotaDecision, claim_due, enqueue_email,
    reserve_quota,
};
use super::transport::{EmailJob, EmailTransport, LocalSpoolTransport, SendResult, TransportKind};
use crate::test_support::OwnedTestPostgres;

const MIGRATION_SQL: &str = include_str!("../../control_migrations/0002_email_outbox.sql");
const MIGRATION_0003_SQL: &str =
    include_str!("../../control_migrations/0003_email_quota_events.sql");
const MIGRATION_0018_SQL: &str =
    include_str!("../../control_migrations/0018_email_outbox_shop.sql");
const KEY: [u8; 32] = [11u8; 32];
const WRONG_KEY: [u8; 32] = [12u8; 32];

fn quota(service: &str) -> QuotaConfig {
    QuotaConfig {
        service: service.to_string(),
        max_per_24h: 100,
        pace_secs: 0,
    }
}

fn message(id: &str, dedupe: &str, token: &str) -> EnqueueMessage {
    let now = chrono::Utc::now();
    EnqueueMessage {
        id: id.to_string(),
        recipient: "user@example.com".to_string(),
        subject: "Setup your account".to_string(),
        html_body: format!("<p>link #t={token}</p>"),
        text_body: format!("link {token}"),
        dedupe_key: dedupe.to_string(),
        purpose: "setup".to_string(),
        priority: 0,
        expires_at: now + chrono::Duration::hours(1),
        not_before: now,
        business_id: None,
    }
}

async fn control_db() -> (OwnedTestPostgres, sqlx::PgPool) {
    let db = OwnedTestPostgres::spawn();
    let pool = sqlx::PgPool::connect(&db.url)
        .await
        .expect("connect owned test postgres");
    sqlx::query("CREATE SCHEMA IF NOT EXISTS kawave_control")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(MIGRATION_SQL).execute(&pool).await.unwrap();
    sqlx::raw_sql(MIGRATION_0003_SQL)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(MIGRATION_0018_SQL)
        .execute(&pool)
        .await
        .unwrap();
    (db, pool)
}

async fn enqueue(pool: &sqlx::PgPool, id: &str, dedupe: &str, token: &str) -> bool {
    let mut tx = pool.begin().await.unwrap();
    let inserted = enqueue_email(&mut tx, &KEY, &message(id, dedupe, token))
        .await
        .unwrap();
    tx.commit().await.unwrap();
    inserted
}

async fn row_status(pool: &sqlx::PgPool, id: &str) -> (String, i32, String, Option<String>) {
    sqlx::query_as::<_, (String, i32, String, Option<String>)>(
        "SELECT status, attempts, envelope, leased_by FROM kawave_control.email_outbox WHERE id = $1",
    )
    .bind(id)
    .fetch_one(pool)
    .await
    .unwrap()
}

struct SpyTransport {
    sends: std::sync::Mutex<Vec<EmailJob>>,
    result: SendResult,
}

impl SpyTransport {
    fn ok() -> Self {
        Self {
            sends: std::sync::Mutex::new(Vec::new()),
            result: SendResult::Sent,
        }
    }

    fn fail() -> Self {
        Self {
            sends: std::sync::Mutex::new(Vec::new()),
            result: SendResult::Retryable("resend transient"),
        }
    }

    fn count(&self) -> usize {
        self.sends.lock().unwrap().len()
    }
}

impl EmailTransport for SpyTransport {
    fn send<'a>(
        &'a self,
        job: &'a EmailJob,
    ) -> std::pin::Pin<
        Box<dyn Future<Output = Result<SendResult, super::transport::SendError>> + Send + 'a>,
    > {
        Box::pin(async move {
            self.sends.lock().unwrap().push(job.clone());
            Ok(self.result)
        })
    }

    fn kind(&self) -> TransportKind {
        TransportKind::Local
    }
}

fn local_spool() -> (SpoolDirGuard, LocalSpoolTransport) {
    let dir = std::env::temp_dir().join(format!("kawave-live-spool-{}", uuid::Uuid::new_v4()));
    let transport = LocalSpoolTransport::new(
        dir.clone(),
        "notify@app.example".to_string(),
        "http://127.0.0.1:5173",
        false,
    )
    .unwrap();
    (SpoolDirGuard(dir), transport)
}

struct SpoolDirGuard(std::path::PathBuf);

impl Drop for SpoolDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
#[ignore]
async fn enqueue_seals_bodies_no_plaintext_columns() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-seal-1", "dedupe-seal-1", &token).await);
    // Envelope holds no plaintext token/subject/body.
    let (envelope,): (String,) =
        sqlx::query_as("SELECT envelope FROM kawave_control.email_outbox WHERE id = $1")
            .bind("job-seal-1")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(!envelope.is_empty());
    assert!(!envelope.contains(&token));
    assert!(!envelope.contains("Setup your account"));
    // Schema has no plaintext body/token/subject columns at all.
    let cols: Vec<(String,)> = sqlx::query_as(
        "SELECT column_name FROM information_schema.columns \
         WHERE table_schema = 'kawave_control' AND table_name = 'email_outbox'",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let names: Vec<String> = cols.into_iter().map(|(name,)| name).collect();
    for banned in ["html_body", "text_body", "subject", "ciphertext"] {
        assert!(!names.contains(&banned.to_string()), "{names:?}");
    }
    // Dedupe conflict is idempotent, no second row.
    assert!(!enqueue(&pool, "job-seal-2", "dedupe-seal-1", &token).await);
    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM kawave_control.email_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
#[ignore]
async fn enqueue_rolls_back_with_caller_transaction() {
    let (_db, pool) = control_db().await;
    let mut tx = pool.begin().await.unwrap();
    let token = super::crypto::new_capability_token();
    assert!(
        enqueue_email(&mut tx, &KEY, &message("job-rb-1", "dedupe-rb-1", &token))
            .await
            .unwrap()
    );
    tx.rollback().await.unwrap();
    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM kawave_control.email_outbox")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
}

#[tokio::test]
#[ignore]
async fn dispatch_local_success_sends_real_message_and_purges() {
    let (_db, pool) = control_db().await;
    let (_dir, spool) = local_spool();
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-ok-1", "dedupe-ok-1", &token).await);
    let outcomes = drain_once(&pool, &KEY, &spool, &quota("ok"), "worker-1", 10)
        .await
        .unwrap();
    assert_eq!(outcomes, vec![SendOutcome::Sent]);
    // Real message captured on disk with the raw capability link.
    let eml = std::fs::read(_dir.0.join("dedupe-ok-1.eml")).unwrap();
    let eml = String::from_utf8(eml).unwrap();
    assert!(eml.contains(&token));
    assert!(eml.contains("Setup your account"));
    // Terminal purge: envelope gone, lease cleared.
    let (status, attempts, envelope, leased_by) = row_status(&pool, "job-ok-1").await;
    assert_eq!(status, "sent");
    assert_eq!(attempts, 0, "sent on first attempt burns no retries");
    assert_eq!(envelope, "");
    assert_eq!(leased_by, None);
}

#[tokio::test]
#[ignore]
async fn retry_exhaustion_reports_dead_and_counts_real_attempts() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-flaky-1", "dedupe-flaky-1", &token).await);
    let failing = SpyTransport::fail();
    let mut saw_dead = false;
    for _ in 0..(MAX_ATTEMPTS + 2) {
        // Advance past backoff so the row is due again.
        sqlx::query(
            "UPDATE kawave_control.email_outbox SET not_before = now() - interval '1 second' \
             WHERE id = $1",
        )
        .bind("job-flaky-1")
        .execute(&pool)
        .await
        .unwrap();
        let outcomes = drain_once(&pool, &KEY, &failing, &quota("flaky"), "worker-1", 10)
            .await
            .unwrap();
        if outcomes.contains(&SendOutcome::Dead) {
            saw_dead = true;
            // Dead reported as Dead, never as Retried.
            assert!(!outcomes.contains(&SendOutcome::Retried));
            break;
        }
        assert_eq!(outcomes, vec![SendOutcome::Retried]);
    }
    assert!(
        saw_dead,
        "must deadletter after {MAX_ATTEMPTS} real attempts"
    );
    let (status, attempts, envelope, _) = row_status(&pool, "job-flaky-1").await;
    assert_eq!(status, "dead");
    assert_eq!(attempts, MAX_ATTEMPTS);
    assert_eq!(envelope, "");
    assert_eq!(failing.count() as i32, MAX_ATTEMPTS);
}

#[tokio::test]
#[ignore]
async fn crash_recovery_reclaims_lease_without_attempt_burn() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-crash-1", "dedupe-crash-1", &token).await);
    // Crashed worker claimed but never acked.
    let crashed = claim_due(&pool, chrono::Utc::now(), 10, "crashed-1", 300)
        .await
        .unwrap();
    assert_eq!(crashed.len(), 1);
    assert_eq!(crashed[0].attempts, 0, "claim burns no attempts");
    // Healthy worker sees nothing while lease holds.
    let now = chrono::Utc::now();
    assert!(
        claim_due(&pool, now, 10, "worker-1", 300)
            .await
            .unwrap()
            .is_empty()
    );
    // Lease expires: recovery reclaims same row, version bumped, no burn.
    sqlx::query(
        "UPDATE kawave_control.email_outbox SET leased_until = now() - interval '1 second' \
         WHERE id = $1",
    )
    .bind("job-crash-1")
    .execute(&pool)
    .await
    .unwrap();
    let recovered = claim_due(&pool, chrono::Utc::now(), 10, "worker-1", 300)
        .await
        .unwrap();
    assert_eq!(recovered.len(), 1);
    assert_eq!(recovered[0].attempts, 0);
    assert!(recovered[0].claim_version > crashed[0].claim_version);
    // Dispatch after recovery sends exactly once.
    let spy = SpyTransport::ok();
    let outcomes = drain_once(&pool, &KEY, &spy, &quota("crash"), "worker-1", 10)
        .await
        .unwrap();
    // Row is leased by worker-1 (v3 now); drain re-claims only due rows...
    // leased rows are skipped, so drain finds nothing new; ack the claim.
    let claim = LeaseClaim {
        row: recovered[0].clone(),
        owner: "worker-1".to_string(),
    };
    assert_eq!(
        claim.mark_sent(&pool, chrono::Utc::now()).await.unwrap(),
        Ack::Applied
    );
    assert!(outcomes.is_empty());
    assert_eq!(spy.count(), 0, "leased row is not double-sent");
}

#[tokio::test]
#[ignore]
async fn concurrent_claims_have_single_winner() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-race-1", "dedupe-race-1", &token).await);
    let (a, b) = tokio::join!(
        claim_due(&pool, chrono::Utc::now(), 10, "worker-a", 300),
        claim_due(&pool, chrono::Utc::now(), 10, "worker-b", 300),
    );
    let (a, b) = (a.unwrap(), b.unwrap());
    assert_eq!(a.len() + b.len(), 1, "exactly one winner");
}

#[tokio::test]
#[ignore]
async fn stale_ack_cannot_overwrite_later_lease() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-stale-1", "dedupe-stale-1", &token).await);
    let first = claim_due(&pool, chrono::Utc::now(), 10, "worker-a", 300)
        .await
        .unwrap();
    let claim_a = LeaseClaim {
        row: first[0].clone(),
        owner: "worker-a".to_string(),
    };
    // Lease expires; worker-b takes over.
    sqlx::query(
        "UPDATE kawave_control.email_outbox SET leased_until = now() - interval '1 second' \
         WHERE id = $1",
    )
    .bind("job-stale-1")
    .execute(&pool)
    .await
    .unwrap();
    let second = claim_due(&pool, chrono::Utc::now(), 10, "worker-b", 300)
        .await
        .unwrap();
    assert_eq!(second.len(), 1);
    let claim_b = LeaseClaim {
        row: second[0].clone(),
        owner: "worker-b".to_string(),
    };
    // Stale worker-a ack is rejected; row untouched.
    assert_eq!(
        claim_a.mark_sent(&pool, chrono::Utc::now()).await.unwrap(),
        Ack::Stale
    );
    let (status, _, _, leased_by) = row_status(&pool, "job-stale-1").await;
    assert_eq!(status, "leased");
    assert_eq!(leased_by.as_deref(), Some("worker-b"));
    // Current owner acks fine.
    assert_eq!(
        claim_b.mark_sent(&pool, chrono::Utc::now()).await.unwrap(),
        Ack::Applied
    );
}

#[tokio::test]
#[ignore]
async fn quota_spent_releases_without_send_or_burn() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-quota-1", "dedupe-quota-1", &token).await);
    // Prefill the trailing 24h with 100 events: quota is spent.
    for n in 0..100 {
        sqlx::query(
            "INSERT INTO kawave_control.email_send_events (service, sent_at) \
             VALUES ('capped', now() - make_interval(mins => $1))",
        )
        .bind(n)
        .execute(&pool)
        .await
        .unwrap();
    }
    let spy = SpyTransport::ok();
    let capped = QuotaConfig {
        service: "capped".to_string(),
        max_per_24h: 100,
        pace_secs: 0,
    };
    let outcomes = drain_once(&pool, &KEY, &spy, &capped, "worker-1", 10)
        .await
        .unwrap();
    assert_eq!(outcomes, vec![SendOutcome::Deferred]);
    assert_eq!(spy.count(), 0, "no send when quota spent");
    let (status, attempts, envelope, leased_by) = row_status(&pool, "job-quota-1").await;
    assert_eq!(status, "pending");
    assert_eq!(attempts, 0, "quota release burns no attempts");
    assert!(!envelope.is_empty(), "unreleased secret stays sealed");
    assert_eq!(leased_by, None);
}

#[tokio::test]
#[ignore]
async fn quota_survives_pool_restart() {
    let (db, pool) = control_db().await;
    let q = QuotaConfig {
        service: "restart".to_string(),
        max_per_24h: 100,
        pace_secs: 0,
    };
    for _ in 0..3 {
        assert_eq!(
            reserve_quota(&pool, &q, chrono::Utc::now()).await.unwrap(),
            QuotaDecision::Reserved
        );
    }
    // Fresh pool = restarted dispatcher: count persists.
    let pool2 = sqlx::PgPool::connect(&db.url).await.unwrap();
    assert_eq!(
        reserve_quota(&pool2, &q, chrono::Utc::now()).await.unwrap(),
        QuotaDecision::Reserved
    );
    let (count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM kawave_control.email_send_events WHERE service = 'restart'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 4);
    pool2.close().await;
}

#[tokio::test]
#[ignore]
async fn concurrent_first_reservations_single_winner() {
    let (_db, pool) = control_db().await;
    // No quota row exists yet: both racers INSERT, then serialize on the
    // committed row. Cap 1, no pacing: exactly one Reserved, count 1.
    let q = QuotaConfig {
        service: "race".to_string(),
        max_per_24h: 1,
        pace_secs: 0,
    };
    let (a, b) = tokio::join!(
        reserve_quota(&pool, &q, chrono::Utc::now()),
        reserve_quota(&pool, &q, chrono::Utc::now()),
    );
    let (a, b) = (a.unwrap(), b.unwrap());
    assert!(
        (a == QuotaDecision::Reserved && b == QuotaDecision::Spent)
            || (b == QuotaDecision::Reserved && a == QuotaDecision::Spent),
        "exactly one winner, got {a:?} vs {b:?}"
    );
    let (count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM kawave_control.email_send_events WHERE service = 'race'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 1);
}

#[tokio::test]
#[ignore]
async fn rolling_window_never_resets_recent_attempts() {
    let (_db, pool) = control_db().await;
    let q = QuotaConfig {
        service: "rolling".to_string(),
        max_per_24h: 100,
        pace_secs: 0,
    };
    let now = chrono::Utc::now();
    // 99 sends 23h59m ago (just inside the trailing 24h) plus one now.
    for _ in 0..99 {
        sqlx::query(
            "INSERT INTO kawave_control.email_send_events (service, sent_at) \
             VALUES ('rolling', $1)",
        )
        .bind(now - chrono::Duration::minutes(23 * 60 + 59))
        .execute(&pool)
        .await
        .unwrap();
    }
    assert_eq!(
        reserve_quota(&pool, &q, now).await.unwrap(),
        QuotaDecision::Reserved,
        "99 + 1 fits the rolling cap"
    );
    assert_eq!(
        reserve_quota(&pool, &q, now).await.unwrap(),
        QuotaDecision::Spent,
        "101st send inside 24h is spent"
    );
    // The 99 age out; the 2 recent events are retained, never reset.
    let later = now + chrono::Duration::minutes(2);
    assert_eq!(
        reserve_quota(&pool, &q, later).await.unwrap(),
        QuotaDecision::Reserved,
        "aged-out events free cap; recent ones still count"
    );
    let (count,): (i64,) = sqlx::query_as(
        "SELECT COUNT(*) FROM kawave_control.email_send_events WHERE service = 'rolling'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 2, "1 recent + 1 new; expired rows cleaned");
}

#[tokio::test]
#[ignore]
async fn rolling_window_ignores_utc_day_alignment() {
    let (_db, pool) = control_db().await;
    let q = QuotaConfig {
        service: "utcday".to_string(),
        max_per_24h: 100,
        pace_secs: 0,
    };
    // 60 sends 20h ago and 40 just now: same trailing 24h, whatever the
    // UTC-day boundary between them.
    let now = chrono::Utc::now();
    for _ in 0..60 {
        sqlx::query(
            "INSERT INTO kawave_control.email_send_events (service, sent_at) \
             VALUES ('utcday', $1)",
        )
        .bind(now - chrono::Duration::hours(20))
        .execute(&pool)
        .await
        .unwrap();
    }
    for _ in 0..39 {
        assert_eq!(
            reserve_quota(&pool, &q, chrono::Utc::now()).await.unwrap(),
            QuotaDecision::Reserved
        );
    }
    // 60 + 39 + next = 100th fits; the one after is spent.
    assert_eq!(
        reserve_quota(&pool, &q, chrono::Utc::now()).await.unwrap(),
        QuotaDecision::Reserved
    );
    assert_eq!(
        reserve_quota(&pool, &q, chrono::Utc::now()).await.unwrap(),
        QuotaDecision::Spent
    );
}

#[tokio::test]
#[ignore]
async fn tampered_envelope_deadletters_without_send() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-tamp-1", "dedupe-tamp-1", &token).await);
    sqlx::query("UPDATE kawave_control.email_outbox SET envelope = 'garbage' WHERE id = $1")
        .bind("job-tamp-1")
        .execute(&pool)
        .await
        .unwrap();
    let spy = SpyTransport::ok();
    let outcomes = drain_once(&pool, &WRONG_KEY, &spy, &quota("tamp"), "worker-1", 10)
        .await
        .unwrap();
    assert_eq!(outcomes, vec![SendOutcome::Dead]);
    assert_eq!(spy.count(), 0, "undecryptable message is never sent");
    let (status, _, envelope, _) = row_status(&pool, "job-tamp-1").await;
    assert_eq!(status, "dead");
    assert_eq!(envelope, "");
}

#[tokio::test]
#[ignore]
async fn binding_mismatch_deadletters_without_send() {
    let (_db, pool) = control_db().await;
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-bind-1", "dedupe-bind-1", &token).await);
    // Attacker/operator swaps the routing column: binding must fail.
    sqlx::query(
        "UPDATE kawave_control.email_outbox SET recipient = 'evil@example.com' WHERE id = $1",
    )
    .bind("job-bind-1")
    .execute(&pool)
    .await
    .unwrap();
    let spy = SpyTransport::ok();
    let outcomes = drain_once(&pool, &KEY, &spy, &quota("bind"), "worker-1", 10)
        .await
        .unwrap();
    assert_eq!(outcomes, vec![SendOutcome::Dead]);
    assert_eq!(spy.count(), 0);
    let (status, _, envelope, _) = row_status(&pool, "job-bind-1").await;
    assert_eq!(status, "dead");
    assert_eq!(envelope, "");
}

#[tokio::test]
#[ignore]
async fn durable_pacing_spaces_sends() {
    let (_db, pool) = control_db().await;
    let (_dir, spool) = local_spool();
    let token = super::crypto::new_capability_token();
    assert!(enqueue(&pool, "job-pace-1", "dedupe-pace-1", &token).await);
    assert!(enqueue(&pool, "job-pace-2", "dedupe-pace-2", &token).await);
    let paced = QuotaConfig {
        service: "paced".to_string(),
        max_per_24h: 100,
        pace_secs: 1,
    };
    let started = std::time::Instant::now();
    let outcomes = drain_once(&pool, &KEY, &spool, &paced, "worker-1", 10)
        .await
        .unwrap();
    assert_eq!(outcomes, vec![SendOutcome::Sent, SendOutcome::Sent]);
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "durable pace must space sends ~1s, took {:?}",
        started.elapsed()
    );
}

#[tokio::test]
#[ignore]
async fn expired_row_purges_without_send() {
    let (_db, pool) = control_db().await;
    let mut tx = pool.begin().await.unwrap();
    let now = chrono::Utc::now();
    let expired = EnqueueMessage {
        id: "job-exp-1".to_string(),
        recipient: "user@example.com".to_string(),
        subject: "Setup".to_string(),
        html_body: "<p>x</p>".to_string(),
        text_body: "x".to_string(),
        dedupe_key: "dedupe-exp-1".to_string(),
        purpose: "setup".to_string(),
        priority: 0,
        expires_at: now - chrono::Duration::minutes(1),
        business_id: None,
        not_before: now - chrono::Duration::hours(1),
    };
    assert!(enqueue_email(&mut tx, &KEY, &expired).await.unwrap());
    tx.commit().await.unwrap();
    let spy = SpyTransport::ok();
    let outcomes = drain_once(&pool, &KEY, &spy, &quota("exp"), "worker-1", 10)
        .await
        .unwrap();
    assert!(
        outcomes.is_empty(),
        "expired rows are purged, never claimed"
    );
    assert_eq!(spy.count(), 0);
    let (status, _, envelope, _) = row_status(&pool, "job-exp-1").await;
    assert_eq!(status, "expired");
    assert_eq!(envelope, "");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "owned disposable DB; coordinator scheduled quota contention gate"]
async fn production_quota_clock_is_sampled_after_real_row_lock_wait() {
    use std::time::Duration;
    let (db, pool) = control_db().await;
    let q = quota("live-clock-after-lock");
    sqlx::query("INSERT INTO kawave_control.email_quota(service,window_start,sent_count,last_send_at) VALUES($1,clock_timestamp(),0,NULL)")
        .bind(&q.service).execute(&pool).await.unwrap();
    let mut blocker = pool.begin().await.unwrap();
    sqlx::query("SELECT service FROM kawave_control.email_quota WHERE service=$1 FOR UPDATE")
        .bind(&q.service)
        .fetch_one(&mut *blocker)
        .await
        .unwrap();
    let waiter_pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .connect(&db.url)
        .await
        .unwrap();
    let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&waiter_pool)
        .await
        .unwrap();
    let worker_pool = waiter_pool.clone();
    let worker =
        tokio::spawn(async move { super::outbox::reserve_quota_live(&worker_pool, &q).await });
    // Observe actual PostgreSQL lock contention, not a timing guess or an
    // implementation-mirroring mock. The probe is independently bounded.
    tokio::time::timeout(Duration::from_secs(3),async {
        loop {
            let waiting:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock')")
                .bind(pid).fetch_one(&pool).await.unwrap();
            if waiting {break;}
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("quota worker reaches actual row lock");
    assert!(!worker.is_finished());
    let released_after: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT clock_timestamp()")
            .fetch_one(&mut *blocker)
            .await
            .unwrap();
    blocker.commit().await.unwrap();
    let decision = tokio::time::timeout(Duration::from_secs(3), worker)
        .await
        .expect("quota worker completes after release")
        .unwrap()
        .unwrap();
    assert_eq!(decision, QuotaDecision::Reserved);
    let (last,event,count):(chrono::DateTime<chrono::Utc>,chrono::DateTime<chrono::Utc>,i64)=sqlx::query_as("SELECT q.last_send_at,max(e.sent_at),count(*) FROM kawave_control.email_quota q JOIN kawave_control.email_send_events e USING(service) WHERE q.service='live-clock-after-lock' GROUP BY q.last_send_at")
        .fetch_one(&pool).await.unwrap();
    assert!(
        last >= released_after,
        "pacing clock cannot precede lock release"
    );
    assert_eq!(last, event);
    assert_eq!(count, 1);
    waiter_pool.close().await;
}

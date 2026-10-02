//! Owned disposable database checks; run only in the coordinator's slot.
use super::tests::{fake_pdf, fixture, selection};
use super::{
    artifact,
    contract::*,
    render::PdfRenderer,
    repository::{self, DeliveryAccess},
    service::{self, DispatchGuard, GuardDecision, PreparedMessage},
    transport::*,
};
use crate::test_support::{LIVE_DB, OwnedTestPostgres};
use sqlx::{PgPool, Row};
use std::future::Future;
use std::pin::Pin;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

struct Renderer {
    fail: bool,
}
impl PdfRenderer for Renderer {
    fn render(&self, _html: &str) -> DeliveryResult<Vec<u8>> {
        if self.fail {
            Err(DeliveryError::Render)
        } else {
            Ok(fake_pdf())
        }
    }
}
struct Guard {
    suppress: bool,
}
impl DispatchGuard for Guard {
    fn prepare<'a>(
        &'a self,
        _tx: &'a mut sqlx::Transaction<'_, sqlx::Postgres>,
        _claim: &'a repository::Claim,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<GuardDecision>> + Send + 'a>> {
        Box::pin(async move {
            Ok(if self.suppress {
                GuardDecision::Suppress("source_obsolete")
            } else {
                GuardDecision::Send(PreparedMessage {
                    subject: "Invoice fixture".into(),
                    text: "Frozen document fixture".into(),
                })
            })
        })
    }
}
struct Transport {
    outcome: TransportOutcome,
    calls: Arc<AtomicUsize>,
}
impl DocumentTransport for Transport {
    fn send<'a>(
        &'a self,
        message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async move {
            message.validate()?;
            self.calls.fetch_add(1, Ordering::SeqCst);
            Ok(self.outcome.clone())
        })
    }
}
fn access() -> DeliveryAccess {
    DeliveryAccess {
        business_id: "business_alpha".into(),
        actor_id: "actor_alpha".into(),
    }
}
fn request(key: &str) -> DeliveryRequest {
    DeliveryRequest {
        expected_snapshot_version: 1,
        selection: selection(),
        recipient: RecipientSnapshot {
            email: "fixture@example.invalid".into(),
            display_name: None,
        },
        idempotency_key: key.into(),
    }
}
async fn enqueue(pool: &PgPool, key: &str) -> DeliveryView {
    let mut tx = pool.begin().await.unwrap();
    let view = repository::enqueue(&mut tx, &access(), &fixture(), &request(key), None)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    view
}
async fn run(
    pool: &PgPool,
    outcome: TransportOutcome,
    renderer_fail: bool,
    suppress: bool,
) -> (DeliveryStatus, usize) {
    let calls = Arc::new(AtomicUsize::new(0));
    let transport = Transport {
        outcome,
        calls: calls.clone(),
    };
    let status = service::process_one(
        pool,
        "business_alpha",
        "worker_alpha",
        Arc::new(Renderer {
            fail: renderer_fail,
        }),
        &transport,
        &Guard { suppress },
    )
    .await
    .unwrap()
    .unwrap();
    (status, calls.load(Ordering::SeqCst))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned disposable PostgreSQL"]
async fn enqueue_artifacts_and_delivery_failure_boundaries() {
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    for table in [
        "document_artifacts",
        "document_deliveries",
        "document_delivery_attempts",
        "document_delivery_deadletters",
        "document_delivery_events",
        "document_delivery_retry_requests",
        "document_artifact_requests",
        "document_delivery_confirmations",
    ] {
        // CASCADE removes foreign-key refusal as an explanation; the exact
        // statement guard must reject even before any rows exist.
        let error = sqlx::query(sqlx::AssertSqlSafe(format!("TRUNCATE {table} CASCADE")))
            .execute(&pool)
            .await
            .unwrap_err();
        let database = error.as_database_error().unwrap();
        assert_eq!(database.code().as_deref(), Some("23514"));
        assert_eq!(database.message(), "immutable document delivery record");
    }
    let baseline_documents: i64 = sqlx::query_scalar("SELECT count(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    // Same-transaction rollback leaves no delivery/event source orphan.
    let mut tx = pool.begin().await.unwrap();
    repository::enqueue(&mut tx, &access(), &fixture(), &request("rollback"), None)
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM document_deliveries")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    let (one, two) = tokio::join!(enqueue(&pool, "duplicate"), enqueue(&pool, "duplicate"));
    assert_eq!(one.id, two.id);
    let mut changed = request("duplicate");
    changed.recipient.email = "other@example.invalid".into();
    let mut tx = pool.begin().await.unwrap();
    assert!(matches!(
        repository::enqueue(&mut tx, &access(), &fixture(), &changed, None).await,
        Err(DeliveryError::IdempotencyMismatch)
    ));
    tx.rollback().await.unwrap();
    let other = DeliveryAccess {
        business_id: "business_beta".into(),
        actor_id: "actor_alpha".into(),
    };
    assert!(matches!(
        repository::get(&pool, &other, &one.document_id, &one.id).await,
        Err(DeliveryError::NotFound)
    ));
    let (status, calls) = run(
        &pool,
        TransportOutcome::Accepted {
            provider_message_id: "unused".into(),
        },
        true,
        false,
    )
    .await;
    assert_eq!(status, DeliveryStatus::Retry);
    assert_eq!(calls, 0);
    sqlx::query("UPDATE document_deliveries SET retry_at=now() WHERE id=$1")
        .bind(&one.id)
        .execute(&pool)
        .await
        .unwrap();
    // A required artifact storage failure cannot degrade to an attachment-free send.
    sqlx::raw_sql("CREATE FUNCTION test_delivery_storage_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected storage failure'; END $$; CREATE TRIGGER test_delivery_storage_failure BEFORE INSERT ON document_artifacts FOR EACH ROW EXECUTE FUNCTION test_delivery_storage_failure();").execute(&pool).await.unwrap();
    let (storage_status, storage_calls) = run(
        &pool,
        TransportOutcome::Accepted {
            provider_message_id: "should_not_send".into(),
        },
        false,
        false,
    )
    .await;
    assert_eq!(storage_status, DeliveryStatus::Retry);
    assert_eq!(storage_calls, 0);
    sqlx::query("DROP TRIGGER test_delivery_storage_failure ON document_artifacts")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE document_deliveries SET retry_at=now() WHERE id=$1")
        .bind(&one.id)
        .execute(&pool)
        .await
        .unwrap();
    let (status, calls) = run(
        &pool,
        TransportOutcome::Accepted {
            provider_message_id: "provider_fixture".into(),
        },
        false,
        false,
    )
    .await;
    assert_eq!(status, DeliveryStatus::ProviderAccepted);
    assert_eq!(calls, 1);
    let accepted = repository::get(&pool, &access(), &one.document_id, &one.id)
        .await
        .unwrap();
    assert!(accepted.delivered_confirmed_at.is_none());
    assert!(accepted.provider_accepted_at.is_some());
    // Only a verified provider boundary may record confirmation. Scope and
    // event replay bind the exact accepted message; bounce survives reordering.
    let confirmation = repository::ProviderConfirmation {
        business_id: "business_alpha",
        document_id: &one.document_id,
        delivery_id: &one.id,
        provider_message_id: "provider_fixture",
        event_id: "provider_event_1",
        status: DeliveryStatus::DeliveredConfirmed,
        occurred_at: chrono::Utc::now(),
    };
    let mut tx = pool.begin().await.unwrap();
    let confirmed = repository::record_confirmation(&mut tx, &confirmation)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(confirmed.status, DeliveryStatus::DeliveredConfirmed);
    assert!(confirmed.delivered_confirmed_at.is_some());
    let mut tx = pool.begin().await.unwrap();
    let replay = repository::record_confirmation(&mut tx, &confirmation)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(replay.version, confirmed.version);
    let mut tx = pool.begin().await.unwrap();
    assert!(matches!(
        repository::record_confirmation(
            &mut tx,
            &repository::ProviderConfirmation {
                status: DeliveryStatus::Bounced,
                ..confirmation
            }
        )
        .await,
        Err(DeliveryError::IdempotencyMismatch)
    ));
    tx.rollback().await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    assert!(matches!(
        repository::record_confirmation(
            &mut tx,
            &repository::ProviderConfirmation {
                business_id: "business_beta",
                event_id: "other_business_event",
                ..confirmation
            }
        )
        .await,
        Err(DeliveryError::NotFound)
    ));
    tx.rollback().await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    repository::record_confirmation(
        &mut tx,
        &repository::ProviderConfirmation {
            event_id: "provider_bounce",
            status: DeliveryStatus::Bounced,
            ..confirmation
        },
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    let reordered = repository::record_confirmation(
        &mut tx,
        &repository::ProviderConfirmation {
            event_id: "provider_late_delivery",
            ..confirmation
        },
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(reordered.status, DeliveryStatus::Bounced);
    let artifact_id = accepted.artifact_id.clone().unwrap();
    assert!(
        artifact::download(&pool, "business_beta", &one.document_id, &artifact_id)
            .await
            .is_err()
    );
    let (metadata, bytes) =
        artifact::download(&pool, "business_alpha", &one.document_id, &artifact_id)
            .await
            .unwrap();
    assert_eq!(metadata.pdf_checksum, checksum(&bytes));
    let status_metadata =
        artifact::metadata(&pool, "business_alpha", &one.document_id, &artifact_id)
            .await
            .unwrap();
    assert_eq!(status_metadata.pdf_checksum, metadata.pdf_checksum);
    assert!(
        artifact::metadata(&pool, "business_beta", &one.document_id, &artifact_id)
            .await
            .is_err()
    );
    let mut tx = pool.begin().await.unwrap();
    let duplicate_artifact = artifact::store(&mut tx, &fixture(), &selection(), &fake_pdf())
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(duplicate_artifact.id, artifact_id);
    assert!(
        sqlx::query("UPDATE document_artifacts SET byte_length=16 WHERE id=$1")
            .bind(&artifact_id)
            .execute(&pool)
            .await
            .is_err()
    );

    let uncertain = enqueue(&pool, "uncertain").await;
    let (status, calls) = run(
        &pool,
        TransportOutcome::Uncertain {
            code: "provider_timeout",
        },
        false,
        false,
    )
    .await;
    assert_eq!(status, DeliveryStatus::Uncertain);
    assert_eq!(calls, 1);
    assert!(
        repository::claim(&pool, "business_alpha", "worker_beta", 30)
            .await
            .unwrap()
            .is_none()
    );
    let mut tx = pool.begin().await.unwrap();
    assert!(
        repository::retry(
            &mut tx,
            &access(),
            &uncertain.document_id,
            &uncertain.id,
            &RetryRequest {
                expected_delivery_version: repository::get(
                    &pool,
                    &access(),
                    &uncertain.document_id,
                    &uncertain.id
                )
                .await
                .unwrap()
                .version,
                idempotency_key: "uncertain_retry".into(),
                reason: "cannot duplicate".into()
            }
        )
        .await
        .is_err()
    );
    tx.rollback().await.unwrap();

    let pre_send = enqueue(&pool, "before_acceptance").await;
    let (status, _) = run(
        &pool,
        TransportOutcome::RetryableBeforeAcceptance {
            code: "connect_failed",
        },
        false,
        false,
    )
    .await;
    assert_eq!(status, DeliveryStatus::Retry);
    let current = repository::get(&pool, &access(), &pre_send.document_id, &pre_send.id)
        .await
        .unwrap();
    let retry = RetryRequest {
        expected_delivery_version: current.version,
        idempotency_key: "retry_key".into(),
        reason: "Known pre-send failure".into(),
    };
    let mut tx = pool.begin().await.unwrap();
    let first = repository::retry(
        &mut tx,
        &access(),
        &pre_send.document_id,
        &pre_send.id,
        &retry,
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    let replay = repository::retry(
        &mut tx,
        &access(),
        &pre_send.document_id,
        &pre_send.id,
        &retry,
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(first.version, replay.version);
    let (status, calls) = run(
        &pool,
        TransportOutcome::Accepted {
            provider_message_id: "suppressed_should_not_send".into(),
        },
        false,
        true,
    )
    .await;
    assert_eq!(status, DeliveryStatus::Suppressed);
    assert_eq!(calls, 0);
    // Shared encrypted quote envelopes survive safe retries, and terminal
    // send/suppression outcomes purge ciphertext without deleting the source.
    for (index, outcome, suppressed) in [
        (
            0,
            TransportOutcome::RetryableBeforeAcceptance {
                code: "connect_failed",
            },
            false,
        ),
        (
            1,
            TransportOutcome::Accepted {
                provider_message_id: "quote_accepted".into(),
            },
            false,
        ),
        (
            2,
            TransportOutcome::Rejected {
                code: "recipient_rejected",
            },
            false,
        ),
        (
            3,
            TransportOutcome::Uncertain {
                code: "accepted_timeout",
            },
            false,
        ),
        (
            4,
            TransportOutcome::Accepted {
                provider_message_id: "suppressed".into(),
            },
            true,
        ),
    ] {
        let request = request(&format!("quote_purge_{index}"));
        let sealed = super::sealed_notification::seal_quote_notification(
            &[7; 32],
            &fixture(),
            &request.recipient,
            "grant_alpha",
            1,
            chrono::Utc::now() + chrono::Duration::hours(1),
            super::sealed_notification::SecretNotificationBody {
                subject: "Quote".into(),
                text: "https://example.invalid/quote#fixture-secret".into(),
            },
        )
        .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let quote = repository::enqueue(&mut tx, &access(), &fixture(), &request, Some(&sealed))
            .await
            .unwrap();
        tx.commit().await.unwrap();
        let (status, _) = run(&pool, outcome, false, suppressed).await;
        let remaining: Option<String> =
            sqlx::query_scalar("SELECT sealed_notification FROM document_deliveries WHERE id=$1")
                .bind(&quote.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(remaining.is_some(), status == DeliveryStatus::Retry);
        // Keep the retry isolated from the next fixture's worker claim.
        if status == DeliveryStatus::Retry {
            sqlx::query(
                "UPDATE document_deliveries SET retry_at=now()+interval '1 day' WHERE id=$1",
            )
            .bind(&quote.id)
            .execute(&pool)
            .await
            .unwrap();
        }
    }
    let after_documents: i64 = sqlx::query_scalar("SELECT count(*) FROM documents")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(baseline_documents, after_documents);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned disposable PostgreSQL"]
async fn lease_expiry_exhaustion_and_deadletter_failure_retain_source() {
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let delivery = enqueue(&pool, "lease_key").await;
    let (first, second) = tokio::join!(
        repository::claim(&pool, "business_alpha", "worker_first", 30),
        repository::claim(&pool, "business_alpha", "worker_second", 30)
    );
    assert_eq!(
        usize::from(first.as_ref().unwrap().is_some())
            + usize::from(second.as_ref().unwrap().is_some()),
        1
    );
    let stale = first.unwrap().or(second.unwrap()).unwrap();
    sqlx::query("UPDATE document_deliveries SET lease_until=now()-interval '1 second' WHERE id=$1")
        .bind(&delivery.id)
        .execute(&pool)
        .await
        .unwrap();
    let claim = repository::claim(&pool, "business_alpha", "worker_replacement", 30)
        .await
        .unwrap()
        .unwrap();
    assert!(claim.claim_version > stale.claim_version);
    let mut tx = pool.begin().await.unwrap();
    assert!(matches!(
        repository::lock_claim(&mut tx, &stale).await,
        Err(DeliveryError::StaleLease)
    ));
    tx.rollback().await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    let attempt = repository::begin_attempt(&mut tx, &claim).await.unwrap();
    let artifact = artifact::store(&mut tx, &fixture(), &selection(), &fake_pdf())
        .await
        .unwrap();
    repository::mark_ready(
        &mut tx,
        &claim,
        &artifact.id,
        &artifact.pdf_checksum,
        &attempt,
    )
    .await
    .unwrap();
    repository::mark_dispatching(&mut tx, &claim, &attempt)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    sqlx::query("UPDATE document_deliveries SET lease_until=now()-interval '1 second' WHERE id=$1")
        .bind(&delivery.id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        repository::recover_uncertain(&pool, "business_alpha")
            .await
            .unwrap(),
        1
    );
    assert!(
        repository::claim(&pool, "business_alpha", "worker_again", 30)
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(
        repository::get(&pool, &access(), &delivery.document_id, &delivery.id)
            .await
            .unwrap()
            .status,
        DeliveryStatus::Uncertain
    );

    let failed = enqueue(&pool, "dlq_key").await;
    // Exhaust by real durable attempts; do not weaken immutable max_attempts.
    for _ in 0..7 {
        let claim = repository::claim(&pool, "business_alpha", "exhaust_worker", 30)
            .await
            .unwrap()
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let attempt = repository::begin_attempt(&mut tx, &claim).await.unwrap();
        repository::finish(
            &mut tx,
            &claim,
            &attempt,
            DeliveryStatus::Retry,
            Some("render_failed"),
            None,
            false,
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
        sqlx::query("UPDATE document_deliveries SET retry_at=now() WHERE id=$1")
            .bind(&failed.id)
            .execute(&pool)
            .await
            .unwrap();
    }
    let claim = repository::claim(&pool, "business_alpha", "exhaust_worker", 30)
        .await
        .unwrap()
        .unwrap();
    let mut tx = pool.begin().await.unwrap();
    let attempt = repository::begin_attempt(&mut tx, &claim).await.unwrap();
    tx.commit().await.unwrap();
    sqlx::raw_sql("CREATE FUNCTION test_delivery_dlq_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected DLQ failure'; END $$; CREATE TRIGGER test_delivery_dlq_failure BEFORE INSERT ON document_delivery_deadletters FOR EACH ROW EXECUTE FUNCTION test_delivery_dlq_failure();").execute(&pool).await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    assert!(
        repository::finish(
            &mut tx,
            &claim,
            &attempt,
            DeliveryStatus::Retry,
            Some("render_failed"),
            None,
            false
        )
        .await
        .is_err()
    );
    tx.rollback().await.unwrap();
    let retained = repository::get(&pool, &access(), &failed.document_id, &failed.id)
        .await
        .unwrap();
    assert_eq!(retained.attempts, 8);
    assert_ne!(retained.status, DeliveryStatus::Failed);
    let pending: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM document_delivery_attempts WHERE id=$1 AND ended_at IS NULL",
    )
    .bind(&attempt)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(pending, 1);
    sqlx::query("DROP TRIGGER test_delivery_dlq_failure ON document_delivery_deadletters")
        .execute(&pool)
        .await
        .unwrap();
    let mut tx = pool.begin().await.unwrap();
    repository::finish(
        &mut tx,
        &claim,
        &attempt,
        DeliveryStatus::Retry,
        Some("render_failed"),
        None,
        false,
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(
        repository::get(&pool, &access(), &failed.document_id, &failed.id)
            .await
            .unwrap()
            .status,
        DeliveryStatus::Failed
    );
    let row = sqlx::query(
        "SELECT count(*) AS total FROM document_delivery_deadletters WHERE delivery_id=$1",
    )
    .bind(&failed.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(row.get::<i64, _>("total"), 1);
    assert!(
        sqlx::query("DELETE FROM document_deliveries WHERE id=$1")
            .bind(&failed.id)
            .execute(&pool)
            .await
            .is_err()
    );
}

struct LockedAuthorityGuard;
impl DispatchGuard for LockedAuthorityGuard {
    fn prepare<'a>(
        &'a self,
        tx: &'a mut sqlx::Transaction<'_, sqlx::Postgres>,
        _claim: &'a repository::Claim,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<GuardDecision>> + Send + 'a>> {
        Box::pin(async move {
            let eligible: bool = sqlx::query_scalar(
                "SELECT eligible FROM delivery_test_authority WHERE id=1 FOR UPDATE",
            )
            .fetch_one(&mut **tx)
            .await?;
            Ok(if eligible {
                GuardDecision::Send(PreparedMessage {
                    subject: "Frozen fixture".into(),
                    text: "Exact fixture".into(),
                })
            } else {
                GuardDecision::Suppress("source_revoked")
            })
        })
    }
}
struct BlockedTransport {
    started: tokio::sync::Notify,
    release: tokio::sync::Notify,
    calls: AtomicUsize,
}
impl DocumentTransport for BlockedTransport {
    fn send<'a>(
        &'a self,
        message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async move {
            message.validate()?;
            self.calls.fetch_add(1, Ordering::SeqCst);
            self.started.notify_one();
            tokio::time::timeout(std::time::Duration::from_secs(10), self.release.notified())
                .await
                .map_err(|_| DeliveryError::Transport)?;
            Ok(TransportOutcome::Accepted {
                provider_message_id: "bounded-fixture-accepted".into(),
            })
        })
    }
}
struct DeferredTransport;
impl DocumentTransport for DeferredTransport {
    fn admit(
        &self,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<AdmissionDecision>> + Send + '_>> {
        Box::pin(async { Ok(AdmissionDecision::Deferred) })
    }
    fn send<'a>(
        &'a self,
        _message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async { panic!("deferred quota must not send") })
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned PostgreSQL, locked source and blocked transport fixture"]
async fn admission_defers_without_attempt_and_source_lock_survives_dispatch_ack() {
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    sqlx::query(
        "CREATE TABLE delivery_test_authority(id integer PRIMARY KEY,eligible boolean NOT NULL)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO delivery_test_authority VALUES (1,true)")
        .execute(&pool)
        .await
        .unwrap();
    let view = enqueue(&pool, "source-lock-fixture").await;
    assert!(
        service::process_one(
            &pool,
            "business_alpha",
            "worker_alpha",
            Arc::new(Renderer { fail: true }),
            &DeferredTransport,
            &LockedAuthorityGuard
        )
        .await
        .unwrap()
        .is_none()
    );
    let untouched = repository::get(&pool, &access(), &view.document_id, &view.id)
        .await
        .unwrap();
    assert_eq!(untouched.version, view.version);
    assert_eq!(untouched.attempts, 0);
    assert_eq!(untouched.status, DeliveryStatus::Queued);
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM document_delivery_attempts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    let transport = Arc::new(BlockedTransport {
        started: tokio::sync::Notify::new(),
        release: tokio::sync::Notify::new(),
        calls: AtomicUsize::new(0),
    });
    let worker_pool = pool.clone();
    let worker_transport = transport.clone();
    let worker = tokio::spawn(async move {
        service::process_one(
            &worker_pool,
            "business_alpha",
            "worker_alpha",
            Arc::new(Renderer { fail: false }),
            &*worker_transport,
            &LockedAuthorityGuard,
        )
        .await
    });
    tokio::time::timeout(
        std::time::Duration::from_secs(10),
        transport.started.notified(),
    )
    .await
    .unwrap();
    // A third connection sees the COMMITTED marker while authority is locked.
    let dispatching = repository::get(&pool, &access(), &view.document_id, &view.id)
        .await
        .unwrap();
    assert_eq!(dispatching.status, DeliveryStatus::Dispatching);
    let mutator_pool = pool.clone();
    let delivery_id = view.id.clone();
    let (pid_tx, pid_rx) = tokio::sync::oneshot::channel();
    let mutator = tokio::spawn(async move {
        let mut tx = mutator_pool.begin().await.unwrap();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        pid_tx.send(pid).unwrap();
        sqlx::query("UPDATE delivery_test_authority SET eligible=false WHERE id=1")
            .execute(&mut *tx)
            .await
            .unwrap();
        let status: String =
            sqlx::query_scalar("SELECT status FROM document_deliveries WHERE id=$1")
                .bind(delivery_id)
                .fetch_one(&mut *tx)
                .await
                .unwrap();
        tx.commit().await.unwrap();
        status
    });
    let pid = pid_rx.await.unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        loop {
            let blocked: bool = sqlx::query_scalar("SELECT cardinality(pg_blocking_pids($1))>0")
                .bind(pid)
                .fetch_one(&pool)
                .await
                .unwrap();
            if blocked {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert!(!mutator.is_finished());
    transport.release.notify_one();
    assert_eq!(
        worker.await.unwrap().unwrap(),
        Some(DeliveryStatus::ProviderAccepted)
    );
    // Revocation completes only after the provider outcome is persisted.
    assert_eq!(mutator.await.unwrap(), "provider_accepted");
    enqueue(&pool, "after-revocation").await;
    let status = service::process_one(
        &pool,
        "business_alpha",
        "worker_alpha",
        Arc::new(Renderer { fail: false }),
        &*transport,
        &LockedAuthorityGuard,
    )
    .await
    .unwrap();
    assert_eq!(status, Some(DeliveryStatus::Suppressed));
    assert_eq!(transport.calls.load(Ordering::SeqCst), 1);
    // Provider acceptance followed by failed durable acknowledgement must leave
    // the original committed marker and recover uncertain, never emit again.
    sqlx::query("UPDATE delivery_test_authority SET eligible=true WHERE id=1")
        .execute(&pool)
        .await
        .unwrap();
    let ack_view = enqueue(&pool, "failed-acknowledgement").await;
    sqlx::query("CREATE FUNCTION delivery_test_reject_ack() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_kind='provider_accepted' THEN RAISE EXCEPTION 'fixture acknowledgement failure'; END IF; RETURN NEW; END $$")
        .execute(&pool).await.unwrap();
    sqlx::query("CREATE TRIGGER delivery_test_reject_ack BEFORE INSERT ON document_delivery_events FOR EACH ROW EXECUTE FUNCTION delivery_test_reject_ack()")
        .execute(&pool).await.unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let ack_transport = Transport {
        outcome: TransportOutcome::Accepted {
            provider_message_id: "accepted-before-failed-ack".into(),
        },
        calls: calls.clone(),
    };
    assert!(
        service::process_one(
            &pool,
            "business_alpha",
            "worker_alpha",
            Arc::new(Renderer { fail: false }),
            &ack_transport,
            &LockedAuthorityGuard
        )
        .await
        .is_err()
    );
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let unacknowledged = repository::get(&pool, &access(), &ack_view.document_id, &ack_view.id)
        .await
        .unwrap();
    assert_eq!(unacknowledged.status, DeliveryStatus::Dispatching);
    assert!(unacknowledged.provider_message_id.is_none());
    sqlx::query("DROP TRIGGER delivery_test_reject_ack ON document_delivery_events")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE document_deliveries SET lease_until=now()-interval '1 second' WHERE id=$1")
        .bind(&ack_view.id)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        service::process_one(
            &pool,
            "business_alpha",
            "worker_alpha",
            Arc::new(Renderer { fail: false }),
            &ack_transport,
            &LockedAuthorityGuard
        )
        .await
        .unwrap()
        .is_none()
    );
    let recovered = repository::get(&pool, &access(), &ack_view.document_id, &ack_view.id)
        .await
        .unwrap();
    assert_eq!(recovered.status, DeliveryStatus::Uncertain);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    pool.close().await;
}

struct PausedAuthorityGuard {
    locked: tokio::sync::Notify,
    proceed: tokio::sync::Notify,
    checks: AtomicUsize,
}
impl DispatchGuard for PausedAuthorityGuard {
    fn prepare<'a>(
        &'a self,
        tx: &'a mut sqlx::Transaction<'_, sqlx::Postgres>,
        claim: &'a repository::Claim,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<GuardDecision>> + Send + 'a>> {
        Box::pin(async move {
            let decision = LockedAuthorityGuard.prepare(tx, claim).await?;
            if self.checks.fetch_add(1, Ordering::SeqCst) == 0 {
                self.locked.notify_one();
                self.proceed.notified().await;
            }
            Ok(decision)
        })
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned PostgreSQL and exact two-connection revoke/send contention"]
async fn two_connection_pool_keeps_reserved_marker_and_ack_connection() {
    use std::time::Duration;
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let observer = postgres.migrated_pool().await;
    sqlx::query(
        "CREATE TABLE delivery_test_authority(id integer PRIMARY KEY,eligible boolean NOT NULL)",
    )
    .execute(&observer)
    .await
    .unwrap();
    sqlx::query("INSERT INTO delivery_test_authority VALUES(1,true)")
        .execute(&observer)
        .await
        .unwrap();
    let pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(3))
        .connect(&postgres.url)
        .await
        .unwrap();
    let view = enqueue(&pool, "pool-two-revoke").await;
    let guard = Arc::new(PausedAuthorityGuard {
        locked: tokio::sync::Notify::new(),
        proceed: tokio::sync::Notify::new(),
        checks: AtomicUsize::new(0),
    });
    let transport = Arc::new(BlockedTransport {
        started: tokio::sync::Notify::new(),
        release: tokio::sync::Notify::new(),
        calls: AtomicUsize::new(0),
    });
    let worker_pool = pool.clone();
    let worker_guard = guard.clone();
    let worker_transport = transport.clone();
    let worker = tokio::spawn(async move {
        service::process_one(
            &worker_pool,
            "business_alpha",
            "worker_alpha",
            Arc::new(Renderer { fail: false }),
            &*worker_transport,
            &*worker_guard,
        )
        .await
    });
    tokio::time::timeout(Duration::from_secs(3), guard.locked.notified())
        .await
        .unwrap();
    assert_eq!(pool.size(), 2);
    assert_eq!(
        pool.num_idle(),
        0,
        "both connections must be reserved before authority locks"
    );
    let revoker_pool = pool.clone();
    let delivery = view.id.clone();
    let (queued_tx, queued_rx) = tokio::sync::oneshot::channel();
    let revoker = tokio::spawn(async move {
        queued_tx.send(()).unwrap();
        let mut tx = revoker_pool.begin().await.unwrap();
        sqlx::query("UPDATE delivery_test_authority SET eligible=false WHERE id=1")
            .execute(&mut *tx)
            .await
            .unwrap();
        let status: String =
            sqlx::query_scalar("SELECT status FROM document_deliveries WHERE id=$1")
                .bind(delivery)
                .fetch_one(&mut *tx)
                .await
                .unwrap();
        tx.commit().await.unwrap();
        status
    });
    queued_rx.await.unwrap();
    tokio::task::yield_now().await;
    assert!(!revoker.is_finished());
    guard.proceed.notify_one();
    tokio::time::timeout(Duration::from_secs(2), transport.started.notified())
        .await
        .unwrap();
    // Probe uses a distinct observer connection; production pool stays cap=2.
    assert_eq!(
        repository::get(&observer, &access(), &view.document_id, &view.id)
            .await
            .unwrap()
            .status,
        DeliveryStatus::Dispatching
    );
    assert!(!revoker.is_finished());
    assert_eq!(
        pool.num_idle(),
        0,
        "marker commit must not return its connection to a waiting revoker"
    );
    transport.release.notify_one();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), worker)
            .await
            .unwrap()
            .unwrap()
            .unwrap(),
        Some(DeliveryStatus::ProviderAccepted)
    );
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), revoker)
            .await
            .unwrap()
            .unwrap(),
        "provider_accepted"
    );
    enqueue(&pool, "pool-two-after-revoke").await;
    assert_eq!(
        service::process_one(
            &pool,
            "business_alpha",
            "worker_alpha",
            Arc::new(Renderer { fail: false }),
            &*transport,
            &LockedAuthorityGuard
        )
        .await
        .unwrap(),
        Some(DeliveryStatus::Suppressed)
    );
    assert_eq!(transport.calls.load(Ordering::SeqCst), 1);
    pool.close().await;
    observer.close().await;
}

struct CountingRenderer {
    calls: Arc<AtomicUsize>,
}
impl PdfRenderer for CountingRenderer {
    fn render(&self, _html: &str) -> DeliveryResult<Vec<u8>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(fake_pdf())
    }
}
struct CountingAdmissionTransport {
    admissions: AtomicUsize,
    blocked: BlockedTransport,
}
impl DocumentTransport for CountingAdmissionTransport {
    fn admit(
        &self,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<AdmissionDecision>> + Send + '_>> {
        Box::pin(async move {
            self.admissions.fetch_add(1, Ordering::SeqCst);
            DisabledTransport.admit().await
        })
    }
    fn send<'a>(
        &'a self,
        message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        self.blocked.send(message)
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned PostgreSQL two-dispatcher cap=2 admission contention"]
async fn two_dispatchers_defer_before_quota_claim_or_attempt_in_two_connection_pool() {
    use std::time::Duration;
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let observer = postgres.migrated_pool().await;
    sqlx::query(
        "CREATE TABLE delivery_test_authority(id integer PRIMARY KEY,eligible boolean NOT NULL)",
    )
    .execute(&observer)
    .await
    .unwrap();
    sqlx::query("INSERT INTO delivery_test_authority VALUES(1,true)")
        .execute(&observer)
        .await
        .unwrap();
    let pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(3))
        .connect(&postgres.url)
        .await
        .unwrap();
    let first = enqueue(&pool, "dispatcher-one").await;
    let second = enqueue(&pool, "dispatcher-two").await;
    let render_calls = Arc::new(AtomicUsize::new(0));
    let renderer = Arc::new(CountingRenderer {
        calls: render_calls.clone(),
    });
    let transport = Arc::new(CountingAdmissionTransport {
        admissions: AtomicUsize::new(0),
        blocked: BlockedTransport {
            started: tokio::sync::Notify::new(),
            release: tokio::sync::Notify::new(),
            calls: AtomicUsize::new(0),
        },
    });
    let worker_pool = pool.clone();
    let worker_transport = transport.clone();
    let worker_renderer = renderer.clone();
    let first_worker = tokio::spawn(async move {
        service::process_one(
            &worker_pool,
            "business_alpha",
            "worker_first",
            worker_renderer,
            &*worker_transport,
            &LockedAuthorityGuard,
        )
        .await
    });
    tokio::time::timeout(Duration::from_secs(3), transport.blocked.started.notified())
        .await
        .unwrap();
    assert_eq!(pool.size(), 2);
    assert_eq!(pool.num_idle(), 0);
    assert!(
        tokio::time::timeout(
            Duration::from_millis(500),
            service::process_one(
                &pool,
                "business_alpha",
                "worker_second",
                renderer.clone(),
                &*transport,
                &LockedAuthorityGuard
            )
        )
        .await
        .unwrap()
        .unwrap()
        .is_none()
    );
    assert_eq!(
        transport.admissions.load(Ordering::SeqCst),
        1,
        "busy dispatcher cannot reserve quota"
    );
    assert_eq!(transport.blocked.calls.load(Ordering::SeqCst), 1);
    assert_eq!(render_calls.load(Ordering::SeqCst), 1);
    let queued = repository::get(&observer, &access(), &second.document_id, &second.id)
        .await
        .unwrap();
    assert_eq!(queued.status, DeliveryStatus::Queued);
    assert_eq!(queued.attempts, 0);
    assert_eq!(queued.version, second.version);
    let attempts: i64 = sqlx::query_scalar("SELECT count(*) FROM document_delivery_attempts")
        .fetch_one(&observer)
        .await
        .unwrap();
    assert_eq!(attempts, 1);
    transport.blocked.release.notify_one();
    assert_eq!(
        tokio::time::timeout(Duration::from_secs(2), first_worker)
            .await
            .unwrap()
            .unwrap()
            .unwrap(),
        Some(DeliveryStatus::ProviderAccepted)
    );
    transport.blocked.release.notify_one();
    assert_eq!(
        service::process_one(
            &pool,
            "business_alpha",
            "worker_second",
            renderer,
            &*transport,
            &LockedAuthorityGuard
        )
        .await
        .unwrap(),
        Some(DeliveryStatus::ProviderAccepted)
    );
    for view in [first, second] {
        let completed = repository::get(&observer, &access(), &view.document_id, &view.id)
            .await
            .unwrap();
        assert_eq!(completed.status, DeliveryStatus::ProviderAccepted);
        assert_eq!(completed.attempts, 1);
    }
    assert_eq!(transport.admissions.load(Ordering::SeqCst), 2);
    assert_eq!(transport.blocked.calls.load(Ordering::SeqCst), 2);
    pool.close().await;
    observer.close().await;
}
struct StalledAdmissionTransport {
    started: tokio::sync::Notify,
    admissions: AtomicUsize,
    sends: AtomicUsize,
}
impl DocumentTransport for StalledAdmissionTransport {
    fn admit(
        &self,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<AdmissionDecision>> + Send + '_>> {
        Box::pin(async move {
            self.admissions.fetch_add(1, Ordering::SeqCst);
            self.started.notify_one();
            std::future::pending::<DeliveryResult<AdmissionDecision>>().await
        })
    }
    fn send<'a>(
        &'a self,
        _message: &'a DocumentMessage,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<TransportOutcome>> + Send + 'a>> {
        Box::pin(async move {
            self.sends.fetch_add(1, Ordering::SeqCst);
            Err(DeliveryError::Transport)
        })
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned PostgreSQL real stalled-admission timeout, no renderer/provider"]
async fn stalled_admission_times_out_without_claim_attempt_render_or_send() {
    use std::time::Duration;
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let view = enqueue(&pool, "stalled-admission").await;
    let render_calls = Arc::new(AtomicUsize::new(0));
    let renderer = Arc::new(CountingRenderer {
        calls: render_calls.clone(),
    });
    let transport = Arc::new(StalledAdmissionTransport {
        started: tokio::sync::Notify::new(),
        admissions: AtomicUsize::new(0),
        sends: AtomicUsize::new(0),
    });
    let worker_pool = pool.clone();
    let worker_transport = transport.clone();
    let worker_renderer = renderer.clone();
    let started = std::time::Instant::now();
    let worker = tokio::spawn(async move {
        service::process_one(
            &worker_pool,
            "business_alpha",
            "worker_stalled",
            worker_renderer,
            &*worker_transport,
            &Guard { suppress: false },
        )
        .await
    });
    tokio::time::timeout(Duration::from_secs(2), transport.started.notified())
        .await
        .unwrap();
    for after_timeout in [false, true] {
        if after_timeout {
            assert!(
                tokio::time::timeout(Duration::from_secs(7), async {
                    while !worker.is_finished() {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                })
                .await
                .is_ok()
            );
            assert!(started.elapsed() >= Duration::from_secs(5));
        }
        let untouched = repository::get(&pool, &access(), &view.document_id, &view.id)
            .await
            .unwrap();
        assert_eq!(untouched.status, DeliveryStatus::Queued);
        assert_eq!(untouched.attempts, 0);
        assert_eq!(untouched.version, view.version);
        let attempts: i64 = sqlx::query_scalar("SELECT count(*) FROM document_delivery_attempts")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(attempts, 0);
        let leased:bool=sqlx::query_scalar("SELECT lease_owner IS NOT NULL OR lease_until IS NOT NULL FROM document_deliveries WHERE id=$1").bind(&view.id).fetch_one(&pool).await.unwrap();
        assert!(!leased);
        assert_eq!(render_calls.load(Ordering::SeqCst), 0);
        assert_eq!(transport.sends.load(Ordering::SeqCst), 0);
        assert_eq!(transport.admissions.load(Ordering::SeqCst), 1);
    }
    assert!(worker.await.unwrap().unwrap().is_none());
    // The cancelled admission releases the dispatcher slot for real work.
    let sends = Arc::new(AtomicUsize::new(0));
    let accepted = Transport {
        outcome: TransportOutcome::Accepted {
            provider_message_id: "after-stalled-admission".into(),
        },
        calls: sends.clone(),
    };
    assert_eq!(
        service::process_one(
            &pool,
            "business_alpha",
            "worker_recovered",
            renderer,
            &accepted,
            &Guard { suppress: false }
        )
        .await
        .unwrap(),
        Some(DeliveryStatus::ProviderAccepted)
    );
    assert_eq!(render_calls.load(Ordering::SeqCst), 1);
    assert_eq!(sends.load(Ordering::SeqCst), 1);
    pool.close().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "coordinator slot; owned PostgreSQL snapshot history filtering before limit"]
async fn snapshot_history_filters_revision_hash_business_and_document_before_limit() {
    let _slot = LIVE_DB.lock().await;
    let postgres = OwnedTestPostgres::spawn();
    let pool = postgres.migrated_pool().await;
    let target_snapshot = fixture();
    let target_access = access();
    let target = enqueue(&pool, "history_older_target").await;

    let mut alternate_hash = target_snapshot.clone();
    alternate_hash.snapshot_checksum = "c".repeat(64);
    let mut other_document = target_snapshot.clone();
    other_document.document_id = "history_other_document".into();
    let mut other_business = target_snapshot.clone();
    other_business.business_id = "business_beta".into();
    let other_access = DeliveryAccess {
        business_id: other_business.business_id.clone(),
        actor_id: target_access.actor_id.clone(),
    };
    let mut tx = pool.begin().await.unwrap();
    for (context, snapshot, key) in [
        (&target_access, &alternate_hash, "history_alternate_hash"),
        (&target_access, &other_document, "history_other_document"),
        (&other_access, &other_business, "history_other_business"),
    ] {
        repository::enqueue(&mut tx, context, snapshot, &request(key), None)
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();

    // Newer revisions must not consume the old revision's bounded history page.
    let mut newer_snapshot = target_snapshot.clone();
    newer_snapshot.snapshot_version = 2;
    newer_snapshot.snapshot_checksum = "b".repeat(64);
    let mut tx = pool.begin().await.unwrap();
    for ordinal in 0..101 {
        let mut new_request = request(&format!("history_newer_{ordinal}"));
        new_request.expected_snapshot_version = 2;
        repository::enqueue(&mut tx, &target_access, &newer_snapshot, &new_request, None)
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();

    let generic = repository::list(&pool, &target_access, &target_snapshot.document_id)
        .await
        .unwrap();
    assert_eq!(generic.len(), 100);
    assert!(!generic.iter().any(|item| item.id == target.id));
    let scoped = repository::list_for_snapshot(
        &pool,
        &target_access,
        &target_snapshot.document_id,
        1,
        &target_snapshot.snapshot_checksum,
    )
    .await
    .unwrap();
    assert_eq!(scoped.len(), 1);
    assert_eq!(scoped[0].id, target.id);
    let recent = repository::list_for_snapshot(
        &pool,
        &target_access,
        &target_snapshot.document_id,
        2,
        &newer_snapshot.snapshot_checksum,
    )
    .await
    .unwrap();
    assert_eq!(recent.len(), 100);
    assert!(recent.iter().all(|item| item.snapshot_version == 2
        && item.snapshot_checksum == newer_snapshot.snapshot_checksum));
    assert!(
        repository::list_for_snapshot(
            &pool,
            &target_access,
            &target_snapshot.document_id,
            1,
            &"d".repeat(64)
        )
        .await
        .unwrap()
        .is_empty()
    );
    assert!(matches!(
        repository::list_for_snapshot(
            &pool,
            &target_access,
            &target_snapshot.document_id,
            -1,
            &target_snapshot.snapshot_checksum
        )
        .await,
        Err(DeliveryError::Validation(_))
    ));
    assert!(matches!(
        repository::list_for_snapshot(
            &pool,
            &target_access,
            &target_snapshot.document_id,
            1,
            "invalid_hash"
        )
        .await,
        Err(DeliveryError::Validation(_))
    ));
    pool.close().await;
}

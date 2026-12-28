use super::artifact;
use super::contract::*;
use super::render::{LogoImage, PdfRenderer, render_html_with_logo};
use super::repository::{self, Claim, DeliveryAccess};
use super::transport::{
    AdmissionDecision, DocumentMessage, DocumentTransport, TransportOutcome, VerifiedAttachment,
};
use sqlx::{Acquire, PgConnection, PgPool, Postgres, Transaction};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

/// S2 adapter loads an authorized immutable DTO. Requests never contain the
/// document body or money: the trusted source alone supplies render input.
pub trait SnapshotSource: Send + Sync {
    fn load<'a>(
        &'a self,
        pool: &'a PgPool,
        access: &'a DeliveryAccess,
        document_id: &'a str,
        expected_version: i32,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<RenderSnapshot>> + Send + 'a>>;
}

// One active dispatcher per API process, admitted before DB/quota/claim.
// Busy callers defer immediately; they do not queue, reserve quota or burn an
// attempt. The permit is released on normal return, error or cancellation.
static DISPATCH_SLOTS: std::sync::LazyLock<Arc<tokio::sync::Semaphore>> =
    std::sync::LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(1)));

static RENDER_SLOTS: std::sync::LazyLock<Arc<tokio::sync::Semaphore>> =
    std::sync::LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(1)));

pub async fn render_pdf(renderer: Arc<dyn PdfRenderer>, html: String) -> DeliveryResult<Vec<u8>> {
    let permit = tokio::time::timeout(Duration::from_secs(2), RENDER_SLOTS.clone().acquire_owned())
        .await
        .map_err(|_| DeliveryError::Render)?
        .map_err(|_| DeliveryError::Render)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        renderer.render(&html)
    })
    .await
    .map_err(|_| DeliveryError::Render)?
}

/// Loads the immutable logo asset a snapshot froze (by id and exact hash).
/// A missing or altered asset fails the render instead of omitting the logo.
pub async fn frozen_logo(
    pool: &PgPool,
    snapshot: &RenderSnapshot,
) -> DeliveryResult<Option<LogoImage>> {
    let Some(logo) = snapshot
        .issuer_presentation
        .as_ref()
        .and_then(|presentation| presentation.logo.as_ref())
    else {
        return Ok(None);
    };
    let row: Option<(String, Vec<u8>)> =
        sqlx::query_as("SELECT mime, bytes FROM business_logo_assets WHERE id=$1 AND sha256=$2")
            .bind(&logo.asset_id)
            .bind(&logo.sha256)
            .fetch_optional(pool)
            .await?;
    let Some((mime, bytes)) = row else {
        return Err(DeliveryError::Integrity);
    };
    if mime != logo.mime || checksum(&bytes) != logo.sha256 {
        return Err(DeliveryError::Integrity);
    }
    Ok(Some(LogoImage { mime, bytes }))
}

pub struct PreparedMessage {
    pub subject: String,
    pub text: String,
}
pub enum GuardDecision {
    Send(PreparedMessage),
    Suppress(&'static str),
}
/// Required shared integration boundary. Must recheck current actor/business
/// authority and document eligibility in this transaction. S3 checks and locks
/// grant/revision/expiry/recipient and decrypts S1's bound envelope here. S4
/// supplies fresh payment/dispute suppression for future authorized reminders.
/// This transaction is read/lock-only, retained across the bounded provider
/// call and rolled back afterwards. Never write source rows, lock delivery
/// rows, or assume its commit creates the dispatch marker. A separate delivery
/// transaction persists that marker first. The worker needs two pool slots.
/// No permissive default implementation is provided.
pub trait DispatchGuard: Send + Sync {
    fn prepare<'a>(
        &'a self,
        tx: &'a mut Transaction<'_, Postgres>,
        claim: &'a Claim,
    ) -> Pin<Box<dyn Future<Output = DeliveryResult<GuardDecision>> + Send + 'a>>;
}

pub async fn create_artifact(
    pool: &PgPool,
    access: &DeliveryAccess,
    source: &dyn SnapshotSource,
    renderer: Arc<dyn PdfRenderer>,
    document_id: &str,
    request: &ArtifactRequest,
) -> DeliveryResult<ArtifactView> {
    access.validate()?;
    validate_key(&request.idempotency_key)?;
    request.selection.validate()?;
    let snapshot = source
        .load(pool, access, document_id, request.expected_snapshot_version)
        .await?;
    if snapshot.business_id != access.business_id
        || snapshot.document_id != document_id
        || snapshot.snapshot_version != request.expected_snapshot_version
    {
        return Err(DeliveryError::VersionConflict);
    }
    let selection = request.selection.for_snapshot(&snapshot);
    let hash = request_hash(
        &serde_json::json!({"business_id":access.business_id,"document_id":document_id,"snapshot":snapshot,"selection":selection}),
    )?;
    if let Some(existing) =
        artifact::replay_request(pool, access, request.idempotency_key.trim(), &hash).await?
    {
        return Ok(existing);
    }
    if let Some(existing) = artifact::find(pool, &snapshot, &selection).await? {
        let mut tx = pool.begin().await?;
        artifact::record_request(
            &mut tx,
            access,
            request.idempotency_key.trim(),
            &hash,
            &existing,
        )
        .await?;
        tx.commit().await?;
        return Ok(existing);
    }
    let logo = frozen_logo(pool, &snapshot).await?;
    let html = render_html_with_logo(&snapshot, &selection, logo.as_ref())?;
    let bytes = render_pdf(renderer, html).await?;
    let mut tx = pool.begin().await?;
    let result = artifact::store(&mut tx, &snapshot, &selection, &bytes).await?;
    artifact::record_request(
        &mut tx,
        access,
        request.idempotency_key.trim(),
        &hash,
        &result,
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

pub async fn enqueue_document(
    pool: &PgPool,
    access: &DeliveryAccess,
    source: &dyn SnapshotSource,
    document_id: &str,
    request: &DeliveryRequest,
) -> DeliveryResult<DeliveryView> {
    let snapshot = source
        .load(pool, access, document_id, request.expected_snapshot_version)
        .await?;
    if snapshot.document_id != document_id {
        return Err(DeliveryError::NotFound);
    }
    let mut tx = pool.begin().await?;
    let delivery = repository::enqueue(&mut tx, access, &snapshot, request, None).await?;
    tx.commit().await?;
    Ok(delivery)
}

/// One bounded unit of work. Caller pins the pool/business via S1. A single
/// worker slot serializes Chrome processes; callers must not unbounded-spawn.
pub async fn process_one(
    pool: &PgPool,
    business_id: &str,
    owner: &str,
    renderer: Arc<dyn PdfRenderer>,
    transport: &dyn DocumentTransport,
    guard: &dyn DispatchGuard,
) -> DeliveryResult<Option<DeliveryStatus>> {
    let Ok(_dispatch_permit) = DISPATCH_SLOTS.clone().try_acquire_owned() else {
        return Ok(None);
    };
    repository::recover_uncertain(pool, business_id).await?;
    if !repository::has_due(pool, business_id).await? {
        return Ok(None);
    }
    let admission = match tokio::time::timeout(Duration::from_secs(5), transport.admit()).await {
        Ok(Ok(AdmissionDecision::Granted(admission))) => admission,
        Ok(Ok(AdmissionDecision::Deferred)) | Ok(Err(_)) | Err(_) => return Ok(None),
    };
    let Some(claim) = repository::claim(pool, business_id, owner, 300).await? else {
        return Ok(None);
    };
    let mut tx = pool.begin().await?;
    let attempt_id = repository::begin_attempt(&mut tx, &claim).await?;
    tx.commit().await?;

    let artifact_result = async {
        if let Some(id) = &claim.delivery.artifact_id {
            return artifact::download(pool, business_id, &claim.delivery.document_id, id).await;
        }
        let metadata = if let Some(existing) =
            artifact::find(pool, &claim.snapshot, &claim.selection).await?
        {
            existing
        } else {
            let logo = frozen_logo(pool, &claim.snapshot).await?;
            let html = render_html_with_logo(&claim.snapshot, &claim.selection, logo.as_ref())?;
            let bytes = render_pdf(renderer, html).await?;
            let mut tx = pool.begin().await?;
            repository::lock_claim(&mut tx, &claim).await?;
            let metadata =
                artifact::store(&mut tx, &claim.snapshot, &claim.selection, &bytes).await?;
            tx.commit().await?;
            metadata
        };
        artifact::download(pool, business_id, &claim.delivery.document_id, &metadata.id).await
    }
    .await;
    let (artifact, bytes) = match artifact_result {
        Ok(artifact) => artifact,
        Err(error) => {
            let code = match error {
                DeliveryError::Integrity => "attachment_integrity",
                DeliveryError::Render => "render_failed",
                _ => "artifact_unavailable",
            };
            return finish_result(
                pool,
                &claim,
                &attempt_id,
                DeliveryStatus::Retry,
                Some(code),
                None,
                false,
            )
            .await
            .map(Some);
        }
    };
    let attachment = VerifiedAttachment::new(
        format!("document-{}.pdf", claim.delivery.document_id),
        bytes,
        &artifact.pdf_checksum,
    )?;
    // Reserve BOTH connections before taking any authority/source lock. A
    // revoker may already occupy the other slot in a two-connection pool; in
    // that case acquisition times out without holding a lock it needs. Keep
    // the delivery connection through marker and ack instead of returning it
    // to the pool where a waiting revoker could consume it mid-dispatch.
    let (mut delivery_conn, mut guard_tx) = tokio::time::timeout(Duration::from_secs(5), async {
        let delivery_conn = pool.acquire().await?;
        let guard_tx = pool.begin().await?;
        Ok::<_, DeliveryError>((delivery_conn, guard_tx))
    })
    .await
    .map_err(|_| DeliveryError::Storage)??;
    // Keep authoritative locks through bounded transport; do not make the
    // dispatch marker depend on the lifetime of this transaction. Guards must
    // only read/lock source records, never mutate or lock delivery records.
    sqlx::query("SET LOCAL idle_in_transaction_session_timeout = '30s'")
        .execute(&mut *guard_tx)
        .await?;
    let prepared =
        match tokio::time::timeout(Duration::from_secs(5), guard.prepare(&mut guard_tx, &claim))
            .await
        {
            Ok(Ok(prepared)) => prepared,
            Ok(Err(_)) | Err(_) => {
                guard_tx.rollback().await?;
                return finish_on_connection(
                    &mut delivery_conn,
                    &claim,
                    &attempt_id,
                    DeliveryStatus::Retry,
                    Some("source_guard_unavailable"),
                    None,
                    false,
                )
                .await
                .map(Some);
            }
        };
    let prepared = match prepared {
        GuardDecision::Suppress(code) => {
            let result = tokio::time::timeout(
                Duration::from_secs(5),
                finish_on_connection(
                    &mut delivery_conn,
                    &claim,
                    &attempt_id,
                    DeliveryStatus::Suppressed,
                    Some(code),
                    None,
                    false,
                ),
            )
            .await
            .map_err(|_| DeliveryError::Transport);
            guard_tx.rollback().await?;
            return result?.map(Some);
        }
        GuardDecision::Send(prepared) => prepared,
    };
    let message = DocumentMessage {
        business_id: business_id.to_owned(),
        dedupe_key: claim.delivery.id.clone(),
        recipient: claim.delivery.recipient.clone(),
        subject: prepared.subject,
        text: prepared.text,
        attachment,
    };
    if message.validate().is_err() {
        guard_tx.rollback().await?;
        return finish_on_connection(
            &mut delivery_conn,
            &claim,
            &attempt_id,
            DeliveryStatus::Failed,
            Some("message_invalid"),
            None,
            false,
        )
        .await
        .map(Some);
    }
    // A second delivery-only transaction commits the durable emission marker
    // while the first still holds source locks. No source/authority reads or
    // locks may occur in this delivery transaction (source -> delivery order).
    tokio::time::timeout(Duration::from_secs(5), async {
        let mut delivery_tx = (&mut *delivery_conn).begin().await?;
        repository::mark_ready(
            &mut delivery_tx,
            &claim,
            &artifact.id,
            &artifact.pdf_checksum,
            &attempt_id,
        )
        .await?;
        repository::mark_dispatching(&mut delivery_tx, &claim, &attempt_id).await?;
        delivery_tx.commit().await?;
        Ok::<(), DeliveryError>(())
    })
    .await
    .map_err(|_| DeliveryError::Transport)??;
    // Marker persistence may wait. Recheck time-based eligibility after that
    // wait, under the same authority locks, immediately before emission.
    match tokio::time::timeout(Duration::from_secs(5), guard.prepare(&mut guard_tx, &claim)).await {
        Ok(Ok(GuardDecision::Send(fresh))) => {
            if fresh.subject != message.subject || fresh.text != message.text {
                return Err(DeliveryError::Integrity);
            }
        }
        decision => {
            let (status, code) = match decision {
                Ok(Ok(GuardDecision::Suppress(code))) => (DeliveryStatus::Suppressed, code),
                _ => (DeliveryStatus::Retry, "source_guard_unavailable"),
            };
            let result = tokio::time::timeout(
                Duration::from_secs(5),
                finish_on_connection(
                    &mut delivery_conn,
                    &claim,
                    &attempt_id,
                    status,
                    Some(code),
                    None,
                    false,
                ),
            )
            .await
            .map_err(|_| DeliveryError::Transport);
            guard_tx.rollback().await?;
            return result?.map(Some);
        }
    }
    // Cancellation after possible provider emission is uncertain. The same
    // durable document/key is retained for explicit provider reconciliation.
    let result = tokio::time::timeout(
        Duration::from_secs(15),
        transport.send_admitted(&message, admission),
    )
    .await;
    let (status, code, provider, local) = match result {
        Ok(Ok(TransportOutcome::Accepted {
            provider_message_id,
        })) => (
            DeliveryStatus::ProviderAccepted,
            None,
            Some(provider_message_id),
            false,
        ),
        Ok(Ok(TransportOutcome::LocalCaptured)) => (DeliveryStatus::Ready, None, None, true),
        Ok(Ok(TransportOutcome::RetryableBeforeAcceptance { code })) => {
            (DeliveryStatus::Retry, Some(code), None, false)
        }
        Ok(Ok(TransportOutcome::Rejected { code })) => {
            (DeliveryStatus::Failed, Some(code), None, false)
        }
        Ok(Ok(TransportOutcome::Uncertain { code })) => {
            (DeliveryStatus::Uncertain, Some(code), None, false)
        }
        Ok(Err(_)) | Err(_) => (
            DeliveryStatus::Uncertain,
            Some("transport_outcome_unknown"),
            None,
            false,
        ),
    };
    // Persist the outcome while source locks remain held. Failed/timeout ack
    // leaves the committed dispatch marker for uncertain recovery, never resend.
    let acknowledged = tokio::time::timeout(
        Duration::from_secs(5),
        finish_on_connection(
            &mut delivery_conn,
            &claim,
            &attempt_id,
            status,
            code,
            provider.as_deref(),
            local,
        ),
    )
    .await
    .map_err(|_| DeliveryError::Transport);
    guard_tx.rollback().await?;
    acknowledged?.map(Some)
}
async fn finish_result(
    pool: &PgPool,
    claim: &Claim,
    attempt_id: &str,
    status: DeliveryStatus,
    code: Option<&str>,
    provider: Option<&str>,
    local: bool,
) -> DeliveryResult<DeliveryStatus> {
    let mut connection = pool.acquire().await?;
    finish_on_connection(
        &mut connection,
        claim,
        attempt_id,
        status,
        code,
        provider,
        local,
    )
    .await
}
async fn finish_on_connection(
    connection: &mut PgConnection,
    claim: &Claim,
    attempt_id: &str,
    status: DeliveryStatus,
    code: Option<&str>,
    provider: Option<&str>,
    local: bool,
) -> DeliveryResult<DeliveryStatus> {
    let mut tx = connection.begin().await?;
    repository::finish(&mut tx, claim, attempt_id, status, code, provider, local).await?;
    tx.commit().await?;
    // Use the reserved connection for the resulting exhausted-retry status;
    // never acquire a third connection while authority locks remain held.
    let actual: String = sqlx::query_scalar(
        "SELECT status FROM document_deliveries WHERE business_id=$1 AND document_id=$2 AND id=$3",
    )
    .bind(&claim.business_id)
    .bind(&claim.delivery.document_id)
    .bind(&claim.delivery.id)
    .fetch_one(connection)
    .await?;
    DeliveryStatus::parse(&actual)
}

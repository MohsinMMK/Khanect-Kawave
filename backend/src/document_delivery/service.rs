use super::artifact;
use super::contract::*;
use super::render::{PdfRenderer, render_html};
use super::repository::{self, Claim, DeliveryAccess};
use super::transport::{DocumentMessage, DocumentTransport, TransportOutcome, VerifiedAttachment};
use sqlx::{PgPool, Postgres, Transaction};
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
    let hash = request_hash(
        &serde_json::json!({"business_id":access.business_id,"document_id":document_id,"snapshot":snapshot,"selection":request.selection}),
    )?;
    if let Some(existing) =
        artifact::replay_request(pool, access, request.idempotency_key.trim(), &hash).await?
    {
        return Ok(existing);
    }
    if let Some(existing) = artifact::find(pool, &snapshot, &request.selection).await? {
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
    let html = render_html(&snapshot, &request.selection)?;
    let bytes = render_pdf(renderer, html).await?;
    let mut tx = pool.begin().await?;
    let result = artifact::store(&mut tx, &snapshot, &request.selection, &bytes).await?;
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
    repository::recover_uncertain(pool, business_id).await?;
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
            let html = render_html(&claim.snapshot, &claim.selection)?;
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
    let mut tx = pool.begin().await?;
    // Shared lock order: authoritative business/source grant before delivery
    // row. Grant revision/revocation and send permission recheck share this
    // transaction with the durable dispatch marker.
    let prepared =
        match tokio::time::timeout(Duration::from_secs(5), guard.prepare(&mut tx, &claim)).await {
            Ok(Ok(prepared)) => prepared,
            Ok(Err(_)) | Err(_) => {
                // No transport call has occurred. Roll back any partial guard work
                // before scheduling bounded retry; do not strand a known pre-send
                // failure behind a five-minute lease or expose secret error text.
                tx.rollback().await?;
                return finish_result(
                    pool,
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
    repository::mark_ready(
        &mut tx,
        &claim,
        &artifact.id,
        &artifact.pdf_checksum,
        &attempt_id,
    )
    .await?;
    let prepared = match prepared {
        GuardDecision::Suppress(code) => {
            repository::finish(
                &mut tx,
                &claim,
                &attempt_id,
                DeliveryStatus::Suppressed,
                Some(code),
                None,
                false,
            )
            .await?;
            tx.commit().await?;
            return Ok(Some(DeliveryStatus::Suppressed));
        }
        GuardDecision::Send(prepared) => prepared,
    };
    let message = DocumentMessage {
        dedupe_key: claim.delivery.id.clone(),
        recipient: claim.delivery.recipient.clone(),
        subject: prepared.subject,
        text: prepared.text,
        attachment,
    };
    if message.validate().is_err() {
        tx.rollback().await?;
        return finish_result(
            pool,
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
    repository::mark_dispatching(&mut tx, &claim, &attempt_id).await?;
    tx.commit().await?;
    // Cancellation after possible provider emission is uncertain. The same
    // durable document/key is retained for explicit provider reconciliation.
    let result = tokio::time::timeout(Duration::from_secs(15), transport.send(&message)).await;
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
    finish_result(
        pool,
        &claim,
        &attempt_id,
        status,
        code,
        provider.as_deref(),
        local,
    )
    .await
    .map(Some)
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
    let mut tx = pool.begin().await?;
    repository::finish(&mut tx, claim, attempt_id, status, code, provider, local).await?;
    tx.commit().await?;
    let access = DeliveryAccess {
        business_id: claim.business_id.clone(),
        actor_id: claim.actor_id.clone(),
    };
    Ok(repository::get(
        pool,
        &access,
        &claim.delivery.document_id,
        &claim.delivery.id,
    )
    .await?
    .status)
}

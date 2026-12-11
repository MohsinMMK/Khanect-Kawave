use super::contract::*;
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Postgres, Row, Transaction};

#[derive(Debug, Clone)]
pub struct DeliveryAccess {
    pub business_id: String,
    pub actor_id: String,
}
impl DeliveryAccess {
    pub fn validate(&self) -> DeliveryResult<()> {
        if !safe_id(&self.business_id) || !safe_id(&self.actor_id) {
            return Err(DeliveryError::Forbidden);
        }
        Ok(())
    }
}
/// A lease is a fencing proof, never authority to select an arbitrary schema.
#[derive(Clone)]
pub struct Claim {
    pub delivery: DeliveryView,
    pub business_id: String,
    pub actor_id: String,
    pub owner: String,
    pub claim_version: i64,
    pub snapshot: RenderSnapshot,
    pub selection: ArtifactSelection,
    pub purpose: String,
    pub grant_id: Option<String>,
    pub quote_revision: Option<i32>,
    pub sealed_notification: Option<String>,
}
impl std::fmt::Debug for Claim {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Claim")
            .field("delivery_id", &self.delivery.id)
            .field("claim_version", &self.claim_version)
            .finish()
    }
}

fn row_view(row: &sqlx::postgres::PgRow) -> DeliveryResult<DeliveryView> {
    Ok(DeliveryView {
        id: row.try_get("id")?,
        document_id: row.try_get("document_id")?,
        snapshot_version: row.try_get("snapshot_version")?,
        snapshot_checksum: row.try_get("snapshot_checksum")?,
        artifact_id: row.try_get("artifact_id")?,
        recipient: RecipientSnapshot {
            email: row.try_get("recipient_email")?,
            display_name: row.try_get("recipient_name")?,
        },
        version: row.try_get("version")?,
        status: DeliveryStatus::parse(row.try_get("status")?)?,
        attempts: row.try_get("attempts")?,
        max_attempts: row.try_get("max_attempts")?,
        retry_at: row.try_get("retry_at")?,
        provider_message_id: row.try_get("provider_message_id")?,
        provider_accepted_at: row.try_get("provider_accepted_at")?,
        delivered_confirmed_at: row.try_get("delivered_confirmed_at")?,
        local_captured_at: row.try_get("local_captured_at")?,
        last_error_code: row.try_get("last_error_code")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}
pub async fn get(
    pool: &PgPool,
    access: &DeliveryAccess,
    document_id: &str,
    id: &str,
) -> DeliveryResult<DeliveryView> {
    access.validate()?;
    let row = sqlx::query(
        "SELECT * FROM document_deliveries WHERE business_id=$1 AND document_id=$2 AND id=$3",
    )
    .bind(&access.business_id)
    .bind(document_id)
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or(DeliveryError::NotFound)?;
    row_view(&row)
}
pub async fn list(
    pool: &PgPool,
    access: &DeliveryAccess,
    document_id: &str,
) -> DeliveryResult<Vec<DeliveryView>> {
    access.validate()?;
    let rows = sqlx::query("SELECT * FROM document_deliveries WHERE business_id=$1 AND document_id=$2 ORDER BY created_at DESC LIMIT 100").bind(&access.business_id).bind(document_id).fetch_all(pool).await?;
    rows.iter().map(row_view).collect()
}

/// History for one authorized immutable snapshot, filtered before the page cap.
/// The caller resolves the frozen source under its usual authorization checks.
/// Quotes use the offer `snapshot_hash`, not the ledger render DTO digest.
pub async fn list_for_snapshot(
    pool: &PgPool,
    access: &DeliveryAccess,
    document_id: &str,
    snapshot_version: i32,
    snapshot_checksum: &str,
) -> DeliveryResult<Vec<DeliveryView>> {
    access.validate()?;
    if !safe_id(document_id) || snapshot_version < 0 || !valid_checksum(snapshot_checksum) {
        return Err(DeliveryError::Validation("snapshot identity"));
    }
    let rows = sqlx::query(
        "SELECT * FROM document_deliveries
         WHERE business_id=$1 AND document_id=$2
           AND snapshot_version=$3 AND snapshot_checksum=$4
         ORDER BY created_at DESC, id DESC LIMIT 100",
    )
    .bind(&access.business_id)
    .bind(document_id)
    .bind(snapshot_version)
    .bind(snapshot_checksum)
    .fetch_all(pool)
    .await?;
    rows.iter().map(row_view).collect()
}

/// Enqueue in the caller's transaction, including S3 grant/revision creation.
/// The caller supplies only a server-frozen snapshot and S1-sealed payload.
/// Direct recipients never derive from mutable master data on retry.
pub async fn enqueue(
    tx: &mut Transaction<'_, Postgres>,
    access: &DeliveryAccess,
    snapshot: &RenderSnapshot,
    request: &DeliveryRequest,
    sealed: Option<&SealedNotification>,
) -> DeliveryResult<DeliveryView> {
    let purpose = if sealed.is_some() {
        "quote_approval"
    } else {
        "document"
    };
    enqueue_with_purpose(tx, access, snapshot, request, sealed, purpose).await
}

/// Staff payment reminder (R2-BB): an ordinary attached-PDF delivery with
/// purpose `reminder`. The caller records the frozen reminder text in the same
/// transaction; the dispatch guard rechecks live payment facts before sending.
pub async fn enqueue_payment_reminder(
    tx: &mut Transaction<'_, Postgres>,
    access: &DeliveryAccess,
    snapshot: &RenderSnapshot,
    request: &DeliveryRequest,
) -> DeliveryResult<DeliveryView> {
    enqueue_with_purpose(tx, access, snapshot, request, None, "reminder").await
}

async fn enqueue_with_purpose(
    tx: &mut Transaction<'_, Postgres>,
    access: &DeliveryAccess,
    snapshot: &RenderSnapshot,
    request: &DeliveryRequest,
    sealed: Option<&SealedNotification>,
    purpose: &'static str,
) -> DeliveryResult<DeliveryView> {
    if (purpose == "quote_approval") != sealed.is_some() {
        return Err(DeliveryError::Validation("delivery purpose"));
    }
    access.validate()?;
    snapshot.validate()?;
    request.selection.validate()?;
    request.recipient.validate()?;
    validate_key(&request.idempotency_key)?;
    let selection = request.selection.for_snapshot(snapshot);
    if access.business_id != snapshot.business_id {
        return Err(DeliveryError::Forbidden);
    }
    if request.expected_snapshot_version != snapshot.snapshot_version {
        return Err(DeliveryError::VersionConflict);
    }
    if let Some(notification) = sealed
        && (!safe_id(&notification.delivery_id)
            || notification.envelope.is_empty()
            || notification.envelope.len() > 400_000
            || !safe_id(&notification.grant_id)
            || notification.revision < 1)
    {
        return Err(DeliveryError::Validation("sealed notification"));
    }
    let hash = request_hash(
        &serde_json::json!({"business_id":access.business_id,"document_id":snapshot.document_id,"snapshot_version":snapshot.snapshot_version,"snapshot_checksum":snapshot.snapshot_checksum,"input_checksum":request_hash(snapshot)?,"selection":selection,"recipient":request.recipient,"purpose":purpose,"grant_id":sealed.map(|s| &s.grant_id),"quote_revision":sealed.map(|s| s.revision)}),
    )?;
    // A replay of an accepted request is never refused by the plan.
    let known: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM document_deliveries WHERE business_id=$1 AND actor_id=$2 AND idempotency_key=$3)")
        .bind(&access.business_id).bind(&access.actor_id).bind(request.idempotency_key.trim()).fetch_one(&mut **tx).await?;
    if !known {
        use crate::domain::plan_limits::{Limit, ensure_feature_here_tx, ensure_room_here_tx};
        ensure_feature_here_tx(tx, "document_email")
            .await
            .map_err(DeliveryError::Plan)?;
        ensure_room_here_tx(tx, Limit::DocumentEmails, 1)
            .await
            .map_err(DeliveryError::Plan)?;
    }
    let id = sealed
        .map(|notification| notification.delivery_id.clone())
        .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
    let inserted = sqlx::query("INSERT INTO document_deliveries (id,business_id,document_id,actor_id,idempotency_key,request_hash,snapshot_version,snapshot_checksum,render_snapshot,input_checksum,template,template_version,paper,recipient_email,recipient_name,purpose,quote_grant_id,quote_revision,sealed_notification) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (business_id,actor_id,idempotency_key) DO NOTHING")
        .bind(&id).bind(&access.business_id).bind(&snapshot.document_id).bind(&access.actor_id).bind(request.idempotency_key.trim()).bind(&hash).bind(snapshot.snapshot_version).bind(&snapshot.snapshot_checksum).bind(sqlx::types::Json(snapshot)).bind(request_hash(snapshot)?).bind(selection.template.as_str()).bind(selection.template_version).bind(selection.paper.as_str()).bind(&request.recipient.email).bind(&request.recipient.display_name).bind(purpose).bind(sealed.map(|s| &s.grant_id)).bind(sealed.map(|s| s.revision)).bind(sealed.map(|s| &s.envelope)).execute(&mut **tx).await?.rows_affected() == 1;
    let row = sqlx::query("SELECT * FROM document_deliveries WHERE business_id=$1 AND actor_id=$2 AND idempotency_key=$3").bind(&access.business_id).bind(&access.actor_id).bind(request.idempotency_key.trim()).fetch_one(&mut **tx).await?;
    if row.try_get::<String, _>("request_hash")? != hash {
        return Err(DeliveryError::IdempotencyMismatch);
    }
    let delivery = row_view(&row)?;
    if inserted {
        event(
            tx,
            &access.business_id,
            &snapshot.document_id,
            &delivery.id,
            Some(&access.actor_id),
            "delivery_requested",
            delivery.version,
        )
        .await?;
    }
    Ok(delivery)
}
pub async fn event(
    tx: &mut Transaction<'_, Postgres>,
    business: &str,
    document: &str,
    delivery: &str,
    actor: Option<&str>,
    kind: &str,
    version: i32,
) -> DeliveryResult<()> {
    sqlx::query("INSERT INTO document_delivery_events (id,business_id,document_id,delivery_id,actor_id,event_kind,version) VALUES ($1,$2,$3,$4,$5,$6,$7)").bind(uuid::Uuid::new_v4().simple().to_string()).bind(business).bind(document).bind(delivery).bind(actor).bind(kind).bind(version).execute(&mut **tx).await?;
    Ok(())
}

/// Read-only admission hint. Racing workers may spend an unused quota
/// reservation; source work is never claimed merely because quota is spent.
pub async fn has_due(pool: &PgPool, business_id: &str) -> DeliveryResult<bool> {
    if !safe_id(business_id) {
        return Err(DeliveryError::Validation("business"));
    }
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM document_deliveries WHERE business_id=$1 AND attempts<max_attempts AND ((status IN ('queued','retry','ready') AND retry_at<=now() AND (lease_until IS NULL OR lease_until<=now())) OR (status='rendering' AND lease_until<=now())))")
        .bind(business_id).fetch_one(pool).await?)
}

pub async fn claim(
    pool: &PgPool,
    business_id: &str,
    owner: &str,
    lease_seconds: i64,
) -> DeliveryResult<Option<Claim>> {
    if !safe_id(business_id) || !safe_id(owner) || !(30..=300).contains(&lease_seconds) {
        return Err(DeliveryError::Validation("lease"));
    }
    let row = sqlx::query("WITH due AS (SELECT id FROM document_deliveries WHERE business_id=$1 AND attempts<max_attempts AND ((status IN ('queued','retry','ready') AND retry_at<=now() AND (lease_until IS NULL OR lease_until<=now())) OR (status='rendering' AND lease_until<=now())) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE document_deliveries d SET status=CASE WHEN artifact_id IS NULL THEN 'rendering' ELSE 'ready' END,lease_owner=$2,lease_until=now()+$3::bigint*interval '1 second',claim_version=claim_version+1,version=version+1,updated_at=now() FROM due WHERE d.id=due.id RETURNING d.*")
        .bind(business_id).bind(owner).bind(lease_seconds).fetch_optional(pool).await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let snapshot: sqlx::types::Json<RenderSnapshot> = row.try_get("render_snapshot")?;
    let selection = ArtifactSelection {
        template: match row.try_get::<&str, _>("template")? {
            "simple" => Template::Simple,
            "detailed" => Template::Detailed,
            _ => return Err(DeliveryError::Integrity),
        },
        template_version: row.try_get("template_version")?,
        paper: match row.try_get::<&str, _>("paper")? {
            "a4" => Paper::A4,
            "a5" => Paper::A5,
            "thermal" => Paper::Thermal,
            _ => return Err(DeliveryError::Integrity),
        },
    };
    if request_hash(&snapshot.0)? != row.try_get::<String, _>("input_checksum")?
        || snapshot.0.business_id != business_id
        || snapshot.0.document_id != row.try_get::<String, _>("document_id")?
        || snapshot.0.snapshot_version != row.try_get::<i32, _>("snapshot_version")?
        || snapshot.0.snapshot_checksum != row.try_get::<String, _>("snapshot_checksum")?
    {
        return Err(DeliveryError::Integrity);
    }
    Ok(Some(Claim {
        delivery: row_view(&row)?,
        business_id: business_id.to_owned(),
        actor_id: row.try_get("actor_id")?,
        owner: owner.to_owned(),
        claim_version: row.try_get("claim_version")?,
        snapshot: snapshot.0,
        selection,
        purpose: row.try_get("purpose")?,
        grant_id: row.try_get("quote_grant_id")?,
        quote_revision: row.try_get("quote_revision")?,
        sealed_notification: row.try_get("sealed_notification")?,
    }))
}

pub async fn lock_claim(
    tx: &mut Transaction<'_, Postgres>,
    claim: &Claim,
) -> DeliveryResult<DeliveryView> {
    let row = sqlx::query("SELECT * FROM document_deliveries WHERE id=$1 AND business_id=$2 AND lease_owner=$3 AND claim_version=$4 FOR UPDATE").bind(&claim.delivery.id).bind(&claim.business_id).bind(&claim.owner).bind(claim.claim_version).fetch_optional(&mut **tx).await?.ok_or(DeliveryError::StaleLease)?;
    let observed_at: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut **tx)
        .await?;
    if row
        .try_get::<Option<DateTime<Utc>>, _>("lease_until")?
        .is_none_or(|until| until <= observed_at)
    {
        return Err(DeliveryError::StaleLease);
    }
    row_view(&row)
}
pub async fn begin_attempt(
    tx: &mut Transaction<'_, Postgres>,
    claim: &Claim,
) -> DeliveryResult<String> {
    let delivery = lock_claim(tx, claim).await?;
    if !matches!(
        delivery.status,
        DeliveryStatus::Rendering | DeliveryStatus::Ready
    ) || delivery.attempts >= delivery.max_attempts
    {
        return Err(DeliveryError::VersionConflict);
    }
    // A crashed pre-send attempt remains durable with an explicit disposition.
    sqlx::query("UPDATE document_delivery_attempts SET stage='complete',ended_at=now(),outcome='abandoned_before_send' WHERE delivery_id=$1 AND ended_at IS NULL AND send_started_at IS NULL").bind(&delivery.id).execute(&mut **tx).await?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    sqlx::query("INSERT INTO document_delivery_attempts (id,delivery_id,ordinal,claim_version,lease_owner,dedupe_key,stage) VALUES ($1,$2,$3,$4,$5,$2,'rendering')").bind(&id).bind(&delivery.id).bind(delivery.attempts+1).bind(claim.claim_version).bind(&claim.owner).execute(&mut **tx).await?;
    sqlx::query("UPDATE document_deliveries SET attempts=attempts+1 WHERE id=$1")
        .bind(&delivery.id)
        .execute(&mut **tx)
        .await?;
    Ok(id)
}
pub async fn mark_ready(
    tx: &mut Transaction<'_, Postgres>,
    claim: &Claim,
    artifact_id: &str,
    pdf_checksum: &str,
    attempt_id: &str,
) -> DeliveryResult<()> {
    lock_claim(tx, claim).await?;
    sqlx::query("UPDATE document_deliveries SET artifact_id=$2,status='ready',version=version+1,updated_at=now() WHERE id=$1").bind(&claim.delivery.id).bind(artifact_id).execute(&mut **tx).await?;
    sqlx::query("UPDATE document_delivery_attempts SET stage='ready',artifact_checksum=$2 WHERE id=$1 AND delivery_id=$3 AND ended_at IS NULL").bind(attempt_id).bind(pdf_checksum).bind(&claim.delivery.id).execute(&mut **tx).await?;
    Ok(())
}
pub async fn mark_dispatching(
    tx: &mut Transaction<'_, Postgres>,
    claim: &Claim,
    attempt_id: &str,
) -> DeliveryResult<()> {
    let delivery = lock_claim(tx, claim).await?;
    if delivery.status != DeliveryStatus::Ready || delivery.artifact_id.is_none() {
        return Err(DeliveryError::VersionConflict);
    }
    let affected = sqlx::query("UPDATE document_delivery_attempts SET stage='dispatching',send_started_at=now() WHERE id=$1 AND delivery_id=$2 AND claim_version=$3 AND lease_owner=$4 AND stage='ready' AND ended_at IS NULL").bind(attempt_id).bind(&delivery.id).bind(claim.claim_version).bind(&claim.owner).execute(&mut **tx).await?.rows_affected();
    if affected != 1 {
        return Err(DeliveryError::StaleLease);
    }
    sqlx::query("UPDATE document_deliveries SET status='dispatching',version=version+1,updated_at=now() WHERE id=$1").bind(&delivery.id).execute(&mut **tx).await?;
    event(
        tx,
        &claim.business_id,
        &delivery.document_id,
        &delivery.id,
        None,
        "delivery_dispatch_started",
        delivery.version + 1,
    )
    .await
}

/// Crash after a durable dispatch marker is uncertain. It is never claimed
/// again automatically. Recovery records the attempt without deleting work.
pub async fn recover_uncertain(pool: &PgPool, business_id: &str) -> DeliveryResult<u64> {
    let mut tx = pool.begin().await?;
    let rows = sqlx::query("UPDATE document_deliveries SET status='uncertain',sealed_notification=NULL,last_error_code='dispatch_lease_expired',lease_owner=NULL,lease_until=NULL,version=version+1,updated_at=now() WHERE business_id=$1 AND status='dispatching' AND lease_until<=now() RETURNING id,document_id,version").bind(business_id).fetch_all(&mut *tx).await?;
    for row in &rows {
        let id: String = row.try_get("id")?;
        sqlx::query("UPDATE document_delivery_attempts SET stage='complete',ended_at=now(),outcome='uncertain',error_code='dispatch_lease_expired' WHERE delivery_id=$1 AND ended_at IS NULL").bind(&id).execute(&mut *tx).await?;
        event(
            &mut tx,
            business_id,
            &row.try_get::<String, _>("document_id")?,
            &id,
            None,
            "delivery_uncertain",
            row.try_get("version")?,
        )
        .await?;
    }
    let exhausted=sqlx::query("SELECT id,document_id,version FROM document_deliveries WHERE business_id=$1 AND status IN ('rendering','ready') AND attempts>=max_attempts AND lease_until<=clock_timestamp() FOR UPDATE SKIP LOCKED").bind(business_id).fetch_all(&mut *tx).await?;
    for row in &exhausted {
        let id: String = row.try_get("id")?;
        let attempt_id:String=sqlx::query_scalar("SELECT id FROM document_delivery_attempts WHERE delivery_id=$1 AND ended_at IS NULL ORDER BY ordinal DESC LIMIT 1").bind(&id).fetch_optional(&mut *tx).await?.ok_or(DeliveryError::Integrity)?;
        sqlx::query("INSERT INTO document_delivery_deadletters(delivery_id,business_id,document_id,attempt_id,error_code) VALUES($1,$2,$3,$4,'retry_exhausted') ON CONFLICT(delivery_id) DO NOTHING").bind(&id).bind(business_id).bind(row.try_get::<String,_>("document_id")?).bind(&attempt_id).execute(&mut *tx).await?;
        sqlx::query("UPDATE document_delivery_attempts SET stage='complete',ended_at=clock_timestamp(),outcome='failed',error_code='retry_exhausted' WHERE id=$1").bind(attempt_id).execute(&mut *tx).await?;
        sqlx::query("UPDATE document_deliveries SET status='failed',sealed_notification=NULL,last_error_code='retry_exhausted',lease_owner=NULL,lease_until=NULL,version=version+1,updated_at=clock_timestamp() WHERE id=$1").bind(&id).execute(&mut *tx).await?;
        event(
            &mut tx,
            business_id,
            &row.try_get::<String, _>("document_id")?,
            &id,
            None,
            "delivery_retry_exhausted",
            row.try_get::<i32, _>("version")? + 1,
        )
        .await?;
    }
    tx.commit().await?;
    Ok((rows.len() + exhausted.len()) as u64)
}

pub async fn finish(
    tx: &mut Transaction<'_, Postgres>,
    claim: &Claim,
    attempt_id: &str,
    status: DeliveryStatus,
    code: Option<&str>,
    provider_id: Option<&str>,
    local_capture: bool,
) -> DeliveryResult<()> {
    let delivery = lock_claim(tx, claim).await?;
    if !matches!(
        status,
        DeliveryStatus::ProviderAccepted
            | DeliveryStatus::Uncertain
            | DeliveryStatus::Retry
            | DeliveryStatus::Failed
            | DeliveryStatus::Suppressed
            | DeliveryStatus::Ready
    ) {
        return Err(DeliveryError::Validation("finish status"));
    }
    if (matches!(
        status,
        DeliveryStatus::ProviderAccepted | DeliveryStatus::Uncertain
    ) || local_capture)
        && delivery.status != DeliveryStatus::Dispatching
        || (status == DeliveryStatus::ProviderAccepted && provider_id.is_none())
        || (status == DeliveryStatus::Ready && !local_capture)
        || (local_capture && status != DeliveryStatus::Ready)
    {
        return Err(DeliveryError::VersionConflict);
    }
    if provider_id
        .is_some_and(|id| id.is_empty() || id.len() > 256 || id.chars().any(char::is_control))
    {
        return Err(DeliveryError::Validation("provider message ID"));
    }
    let terminal_failure = status == DeliveryStatus::Failed
        || (status == DeliveryStatus::Retry && delivery.attempts >= delivery.max_attempts);
    let status = if terminal_failure {
        DeliveryStatus::Failed
    } else {
        status
    };
    if terminal_failure {
        // Archive first in this same transaction. Any failure rolls back the
        // status/attempt updates; source is never deleted on either outcome.
        sqlx::query("INSERT INTO document_delivery_deadletters (delivery_id,business_id,document_id,attempt_id,error_code) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (delivery_id) DO NOTHING").bind(&delivery.id).bind(&claim.business_id).bind(&delivery.document_id).bind(attempt_id).bind(code.unwrap_or("retry_exhausted")).execute(&mut **tx).await?;
    }
    let retry_at = if status == DeliveryStatus::Retry {
        Some(Utc::now() + chrono::Duration::seconds(backoff_seconds(delivery.attempts)))
    } else {
        None
    };
    sqlx::query("UPDATE document_deliveries SET status=$2,last_error_code=$3,provider_message_id=COALESCE($4,provider_message_id),provider_accepted_at=CASE WHEN $2='provider_accepted' THEN now() ELSE provider_accepted_at END,local_captured_at=CASE WHEN $5 THEN now() ELSE local_captured_at END,retry_at=$6,lease_owner=NULL,lease_until=NULL,version=version+1,updated_at=now(),sealed_notification=CASE WHEN $2 IN ('provider_accepted','suppressed','failed','uncertain') THEN NULL ELSE sealed_notification END WHERE id=$1")
        .bind(&delivery.id).bind(status.as_str()).bind(code).bind(provider_id).bind(local_capture).bind(retry_at).execute(&mut **tx).await?;
    let count = sqlx::query("UPDATE document_delivery_attempts SET stage='complete',ended_at=now(),outcome=$2,error_code=$3,provider_message_id=$4 WHERE id=$1 AND delivery_id=$5 AND claim_version=$6 AND lease_owner=$7 AND ended_at IS NULL").bind(attempt_id).bind(if local_capture { "local_captured" } else { status.as_str() }).bind(code).bind(provider_id).bind(&delivery.id).bind(claim.claim_version).bind(&claim.owner).execute(&mut **tx).await?.rows_affected();
    if count != 1 {
        return Err(DeliveryError::StaleLease);
    }
    event(
        tx,
        &claim.business_id,
        &delivery.document_id,
        &delivery.id,
        None,
        if local_capture {
            "delivery_local_captured"
        } else {
            status.as_str()
        },
        delivery.version + 1,
    )
    .await
}

pub async fn retry(
    tx: &mut Transaction<'_, Postgres>,
    access: &DeliveryAccess,
    document_id: &str,
    delivery_id: &str,
    request: &RetryRequest,
) -> DeliveryResult<DeliveryView> {
    access.validate()?;
    validate_key(&request.idempotency_key)?;
    if request.reason.trim().is_empty() || request.reason.chars().count() > 1000 {
        return Err(DeliveryError::Validation("retry reason"));
    }
    let hash = request_hash(
        &serde_json::json!({"delivery_id":delivery_id,"document_id":document_id,"expected_version":request.expected_delivery_version,"reason":request.reason}),
    )?;
    // Per-actor key lock serializes concurrent retries before checking state.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!(
            "delivery-retry:{}:{}:{}",
            access.business_id,
            access.actor_id,
            request.idempotency_key.trim()
        ))
        .execute(&mut **tx)
        .await?;
    if let Some(row) = sqlx::query("SELECT request_hash,delivery_id FROM document_delivery_retry_requests WHERE business_id=$1 AND actor_id=$2 AND idempotency_key=$3").bind(&access.business_id).bind(&access.actor_id).bind(request.idempotency_key.trim()).fetch_optional(&mut **tx).await? {
        if row.try_get::<String,_>("request_hash")? != hash || row.try_get::<String,_>("delivery_id")? != delivery_id { return Err(DeliveryError::IdempotencyMismatch); }
        let row = sqlx::query("SELECT * FROM document_deliveries WHERE business_id=$1 AND document_id=$2 AND id=$3").bind(&access.business_id).bind(document_id).bind(delivery_id).fetch_one(&mut **tx).await?; return row_view(&row);
    }
    let row = sqlx::query("SELECT * FROM document_deliveries WHERE business_id=$1 AND document_id=$2 AND id=$3 FOR UPDATE").bind(&access.business_id).bind(document_id).bind(delivery_id).fetch_optional(&mut **tx).await?.ok_or(DeliveryError::NotFound)?;
    let delivery = row_view(&row)?;
    // Uncertain, accepted, bounced and exhausted deliveries cannot be blindly
    // resent. An authorized new delivery is explicit and separately audited.
    if delivery.version != request.expected_delivery_version
        || !delivery.status.can_retry()
        || delivery.attempts >= delivery.max_attempts
        || row
            .try_get::<Option<DateTime<Utc>>, _>("lease_until")?
            .is_some_and(|until| until > Utc::now())
    {
        return Err(DeliveryError::VersionConflict);
    }
    sqlx::query("UPDATE document_deliveries SET status='retry',retry_at=now(),last_error_code=NULL,version=version+1,updated_at=now() WHERE id=$1").bind(delivery_id).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO document_delivery_retry_requests (business_id,actor_id,idempotency_key,request_hash,delivery_id,resulting_version) VALUES ($1,$2,$3,$4,$5,$6)").bind(&access.business_id).bind(&access.actor_id).bind(request.idempotency_key.trim()).bind(hash).bind(delivery_id).bind(delivery.version+1).execute(&mut **tx).await?;
    event(
        tx,
        &access.business_id,
        document_id,
        delivery_id,
        Some(&access.actor_id),
        "delivery_retry_requested",
        delivery.version + 1,
    )
    .await?;
    let row = sqlx::query("SELECT * FROM document_deliveries WHERE id=$1")
        .bind(delivery_id)
        .fetch_one(&mut **tx)
        .await?;
    row_view(&row)
}

/// Internal verified-provider boundary only. No public webhook route is
/// mounted here: S1 must verify provider signatures and resolve the registered
/// business before calling. Confirmation never means a human read the inbox.
pub struct ProviderConfirmation<'a> {
    pub business_id: &'a str,
    pub document_id: &'a str,
    pub delivery_id: &'a str,
    pub provider_message_id: &'a str,
    pub event_id: &'a str,
    pub status: DeliveryStatus,
    pub occurred_at: DateTime<Utc>,
}
pub async fn record_confirmation(
    tx: &mut Transaction<'_, Postgres>,
    confirmation: &ProviderConfirmation<'_>,
) -> DeliveryResult<DeliveryView> {
    let ProviderConfirmation {
        business_id,
        document_id,
        delivery_id,
        provider_message_id,
        event_id,
        status,
        occurred_at,
    } = *confirmation;
    if !safe_id(business_id)
        || event_id.is_empty()
        || event_id.len() > 256
        || event_id.chars().any(char::is_control)
        || !matches!(
            status,
            DeliveryStatus::DeliveredConfirmed | DeliveryStatus::Bounced
        )
    {
        return Err(DeliveryError::Validation("provider confirmation"));
    }
    let hash = request_hash(
        &serde_json::json!({"business_id":business_id,"document_id":document_id,"delivery_id":delivery_id,"provider_message_id":provider_message_id,"status":status,"occurred_at":occurred_at}),
    )?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("delivery-confirmation:{business_id}:{event_id}"))
        .execute(&mut **tx)
        .await?;
    let row=sqlx::query("SELECT * FROM document_deliveries WHERE business_id=$1 AND document_id=$2 AND id=$3 FOR UPDATE").bind(business_id).bind(document_id).bind(delivery_id).fetch_optional(&mut **tx).await?.ok_or(DeliveryError::NotFound)?;
    let delivery = row_view(&row)?;
    if delivery.provider_message_id.as_deref() != Some(provider_message_id) {
        return Err(DeliveryError::NotFound);
    }
    if let Some(existing)=sqlx::query_scalar::<_,String>("SELECT event_hash FROM document_delivery_confirmations WHERE business_id=$1 AND event_id=$2").bind(business_id).bind(event_id).fetch_optional(&mut **tx).await? {if existing!=hash {return Err(DeliveryError::IdempotencyMismatch);}return Ok(delivery);}
    if !matches!(
        delivery.status,
        DeliveryStatus::ProviderAccepted
            | DeliveryStatus::DeliveredConfirmed
            | DeliveryStatus::Bounced
    ) {
        return Err(DeliveryError::VersionConflict);
    }
    let observed_at: DateTime<Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut **tx)
        .await?;
    if occurred_at > observed_at + chrono::Duration::minutes(5)
        || delivery
            .provider_accepted_at
            .is_none_or(|accepted| occurred_at < accepted - chrono::Duration::minutes(5))
    {
        return Err(DeliveryError::Validation("confirmation time"));
    }
    sqlx::query("INSERT INTO document_delivery_confirmations(business_id,event_id,event_hash,document_id,delivery_id,provider_message_id,outcome,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)").bind(business_id).bind(event_id).bind(hash).bind(document_id).bind(delivery_id).bind(provider_message_id).bind(status.as_str()).bind(occurred_at).execute(&mut **tx).await?;
    // A later duplicate/out-of-order 'delivered' event cannot erase a bounce.
    let next = if delivery.status == DeliveryStatus::Bounced {
        DeliveryStatus::Bounced
    } else {
        status
    };
    sqlx::query("UPDATE document_deliveries SET status=$2,delivered_confirmed_at=CASE WHEN $2='delivered_confirmed' THEN COALESCE(delivered_confirmed_at,$3) ELSE delivered_confirmed_at END,version=version+1,updated_at=clock_timestamp() WHERE id=$1").bind(delivery_id).bind(next.as_str()).bind(occurred_at).execute(&mut **tx).await?;
    event(
        tx,
        business_id,
        document_id,
        delivery_id,
        None,
        next.as_str(),
        delivery.version + 1,
    )
    .await?;
    let row = sqlx::query("SELECT * FROM document_deliveries WHERE id=$1")
        .bind(delivery_id)
        .fetch_one(&mut **tx)
        .await?;
    row_view(&row)
}

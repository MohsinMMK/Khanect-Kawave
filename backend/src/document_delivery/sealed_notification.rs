//! S1 encryption reuse for S3 quote sends. Raw links exist only in memory.
use super::contract::*;
use super::repository::Claim;
use super::service::PreparedMessage;
use crate::email::{PlainMessage, open_message, seal_message};
use chrono::{DateTime, Utc};

pub struct SecretNotificationBody {
    pub subject: String,
    pub text: String,
}
impl std::fmt::Debug for SecretNotificationBody {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretNotificationBody([redacted])")
    }
}
fn binding(
    business: &str,
    document: &str,
    snapshot_version: i32,
    snapshot_checksum: &str,
    grant: &str,
    revision: i32,
    delivery: &str,
) -> DeliveryResult<String> {
    request_hash(
        &serde_json::json!({"business_id":business,"document_id":document,"snapshot_version":snapshot_version,"snapshot_checksum":snapshot_checksum,"grant_id":grant,"quote_revision":revision,"delivery_id":delivery}),
    )
}
/// S3 calls after grant creation while still holding its caller transaction,
/// then passes this value to repository::enqueue before committing either.
pub fn seal_quote_notification(
    key: &[u8; 32],
    snapshot: &RenderSnapshot,
    recipient: &RecipientSnapshot,
    grant_id: &str,
    revision: i32,
    expires_at: DateTime<Utc>,
    body: SecretNotificationBody,
) -> DeliveryResult<SealedNotification> {
    snapshot.validate()?;
    recipient.validate()?;
    if !safe_id(grant_id) || revision < 1 || expires_at <= Utc::now() {
        return Err(DeliveryError::Validation("quote notification binding"));
    }
    let delivery_id = uuid::Uuid::new_v4().simple().to_string();
    let dedupe = binding(
        &snapshot.business_id,
        &snapshot.document_id,
        snapshot.snapshot_version,
        &snapshot.snapshot_checksum,
        grant_id,
        revision,
        &delivery_id,
    )?;
    let plain = PlainMessage {
        purpose: "quote_approval".into(),
        job_id: delivery_id.clone(),
        recipient: recipient.email.clone(),
        dedupe_key: dedupe,
        exp_unix: expires_at.timestamp(),
        subject: body.subject,
        html: format!("<p>{}</p>", super::render::escape_html(&body.text)),
        text: body.text,
    };
    let envelope = seal_message(key, &plain).map_err(|_| DeliveryError::Integrity)?;
    Ok(SealedNotification {
        delivery_id,
        envelope,
        grant_id: grant_id.into(),
        revision,
    })
}
/// S3's DispatchGuard first locks and validates the current grant/revision,
/// ready business, actor and expiry; only then opens this bound envelope.
pub fn open_quote_notification(
    key: &[u8; 32],
    claim: &Claim,
    observed_at: DateTime<Utc>,
) -> DeliveryResult<PreparedMessage> {
    if claim.purpose != "quote_approval" {
        return Err(DeliveryError::Integrity);
    }
    let grant = claim.grant_id.as_deref().ok_or(DeliveryError::Integrity)?;
    let revision = claim.quote_revision.ok_or(DeliveryError::Integrity)?;
    let opened = open_message(
        key,
        claim
            .sealed_notification
            .as_deref()
            .ok_or(DeliveryError::Integrity)?,
    )
    .map_err(|_| DeliveryError::Integrity)?;
    if opened.purpose != "quote_approval"
        || opened.job_id != claim.delivery.id
        || opened.recipient != claim.delivery.recipient.email
        || opened.exp_unix <= observed_at.timestamp()
        || opened.dedupe_key
            != binding(
                &claim.business_id,
                &claim.delivery.document_id,
                claim.snapshot.snapshot_version,
                &claim.snapshot.snapshot_checksum,
                grant,
                revision,
                &claim.delivery.id,
            )?
    {
        return Err(DeliveryError::Integrity);
    }
    Ok(PreparedMessage {
        subject: opened.subject,
        text: opened.text,
    })
}

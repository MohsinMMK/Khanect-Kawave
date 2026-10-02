//! Thin adapter to S1's frozen authenticated quote-notification contract.
//! S3 supplies expiry from its locked grant; raw links exist only in memory.
use super::contract::*;
use super::repository::Claim;
use super::service::PreparedMessage;
use crate::email::{
    QuoteNotificationBinding, open_quote_notification as open_shared,
    seal_quote_notification as seal_shared,
};
use chrono::{DateTime, Utc};

pub use crate::email::QuoteNotificationContent as SecretNotificationBody;

fn binding(
    snapshot: &RenderSnapshot,
    recipient: &RecipientSnapshot,
    grant_id: &str,
    revision: i32,
    delivery_id: &str,
    expires_at: DateTime<Utc>,
) -> QuoteNotificationBinding {
    QuoteNotificationBinding {
        business_id: snapshot.business_id.clone(),
        document_id: snapshot.document_id.clone(),
        revision,
        snapshot_sha256: snapshot.snapshot_checksum.clone(),
        grant_id: grant_id.into(),
        delivery_id: delivery_id.into(),
        recipient_email: recipient.email.clone(),
        expires_unix: expires_at.timestamp(),
    }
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
    let expected = binding(
        snapshot,
        recipient,
        grant_id,
        revision,
        &delivery_id,
        expires_at,
    );
    let envelope = seal_shared(key, &expected, &body).map_err(|_| DeliveryError::Integrity)?;
    Ok(SealedNotification {
        delivery_id,
        envelope,
        grant_id: grant_id.into(),
        revision,
    })
}
/// S3's DispatchGuard first locks and validates the current grant/revision,
/// ready business and actor. Expiry comes exclusively from that locked grant;
/// observed_at is a fresh database clock after those locks, not request time.
pub fn open_quote_notification(
    key: &[u8; 32],
    claim: &Claim,
    expires_at: DateTime<Utc>,
    observed_at: DateTime<Utc>,
) -> DeliveryResult<PreparedMessage> {
    if claim.purpose != "quote_approval"
        || claim.snapshot.business_id != claim.business_id
        || claim.snapshot.document_id != claim.delivery.document_id
        || claim.snapshot.snapshot_version != claim.delivery.snapshot_version
        || claim.snapshot.snapshot_checksum != claim.delivery.snapshot_checksum
    {
        return Err(DeliveryError::Integrity);
    }
    let expected = binding(
        &claim.snapshot,
        &claim.delivery.recipient,
        claim.grant_id.as_deref().ok_or(DeliveryError::Integrity)?,
        claim.quote_revision.ok_or(DeliveryError::Integrity)?,
        &claim.delivery.id,
        expires_at,
    );
    let opened = open_shared(
        key,
        &expected,
        claim
            .sealed_notification
            .as_deref()
            .ok_or(DeliveryError::Integrity)?,
        observed_at.timestamp(),
    )
    .map_err(|_| DeliveryError::Integrity)?;
    Ok(PreparedMessage {
        subject: opened.subject,
        text: opened.text,
    })
}

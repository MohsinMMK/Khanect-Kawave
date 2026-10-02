//! Secret-bearing quote mail for S3/S5's dedicated document transport.
//! The authenticated binding is reconstructed from locked server records at
//! dispatch; ciphertext cannot move between businesses, grants or recipients.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use serde::{Deserialize, Serialize};

use super::crypto::CryptoError;
use super::validate_email_address;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuoteNotificationBinding {
    pub business_id: String,
    pub document_id: String,
    pub revision: i32,
    pub snapshot_sha256: String,
    pub grant_id: String,
    pub delivery_id: String,
    pub recipient_email: String,
    pub expires_unix: i64,
}
impl std::fmt::Debug for QuoteNotificationBinding {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("QuoteNotificationBinding([redacted])")
    }
}

/// Contains the raw approval URL in memory only. Never persist or log this.
pub struct QuoteNotificationContent {
    pub subject: String,
    pub text: String,
}
impl std::fmt::Debug for QuoteNotificationContent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("QuoteNotificationContent([redacted])")
    }
}
#[derive(Serialize, Deserialize)]
struct Envelope {
    subject: String,
    text: String,
}
fn safe_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn associated_data(binding: &QuoteNotificationBinding) -> Result<Vec<u8>, CryptoError> {
    if !safe_id(&binding.business_id)
        || !safe_id(&binding.document_id)
        || !safe_id(&binding.grant_id)
        || !safe_id(&binding.delivery_id)
        || binding.revision < 1
        || binding.expires_unix <= 0
        || binding.snapshot_sha256.len() != 64
        || !binding
            .snapshot_sha256
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        || validate_email_address(&binding.recipient_email).is_err()
    {
        return Err(CryptoError::InvalidMessage);
    }
    // Explicit domain/version/purpose separates this from lifecycle envelopes.
    serde_json::to_vec(&("kawave-notification-v1", "quote_approval", binding))
        .map_err(|_| CryptoError::InvalidMessage)
}
fn validate_content(subject: &str, text: &str) -> Result<(), CryptoError> {
    if subject.is_empty()
        || subject.len() > 200
        || subject.contains(['\r', '\n'])
        || text.is_empty()
        || text.len() > 200_000
    {
        return Err(CryptoError::InvalidMessage);
    }
    Ok(())
}

pub fn seal_quote_notification(
    key: &[u8; 32],
    binding: &QuoteNotificationBinding,
    content: &QuoteNotificationContent,
) -> Result<String, CryptoError> {
    let aad = associated_data(binding)?;
    validate_content(&content.subject, &content.text)?;
    let plain = serde_json::to_vec(&Envelope {
        subject: content.subject.clone(),
        text: content.text.clone(),
    })
    .map_err(|_| CryptoError::InvalidMessage)?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::InvalidKey)?;
    let nonce_bytes: [u8; 12] = rand::random();
    let nonce = Nonce::try_from(nonce_bytes.as_slice()).map_err(|_| CryptoError::Tampered)?;
    let encrypted = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: &plain,
                aad: &aad,
            },
        )
        .map_err(|_| CryptoError::Tampered)?;
    let mut packed = Vec::with_capacity(12 + encrypted.len());
    packed.extend_from_slice(&nonce_bytes);
    packed.extend_from_slice(&encrypted);
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(packed))
}

/// Call only after S3's locked grant/revision/recipient guard succeeds. Pass
/// live database time read after acquiring those locks, not request start time.
pub fn open_quote_notification(
    key: &[u8; 32],
    expected: &QuoteNotificationBinding,
    sealed: &str,
    observed_unix: i64,
) -> Result<QuoteNotificationContent, CryptoError> {
    let aad = associated_data(expected)?;
    if expected.expires_unix <= observed_unix {
        return Err(CryptoError::Expired);
    }
    if sealed.len() > 400_000 {
        return Err(CryptoError::Tampered);
    }
    let packed = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(sealed)
        .map_err(|_| CryptoError::Tampered)?;
    if packed.len() < 28 {
        return Err(CryptoError::Tampered);
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::InvalidKey)?;
    let nonce = Nonce::try_from(&packed[..12]).map_err(|_| CryptoError::Tampered)?;
    let plain = cipher
        .decrypt(
            &nonce,
            Payload {
                msg: &packed[12..],
                aad: &aad,
            },
        )
        .map_err(|_| CryptoError::Tampered)?;
    let envelope: Envelope = serde_json::from_slice(&plain).map_err(|_| CryptoError::Tampered)?;
    validate_content(&envelope.subject, &envelope.text)?;
    Ok(QuoteNotificationContent {
        subject: envelope.subject,
        text: envelope.text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn binding() -> QuoteNotificationBinding {
        QuoteNotificationBinding {
            business_id: "business-one".into(),
            document_id: "quote-one".into(),
            revision: 2,
            snapshot_sha256: "a".repeat(64),
            grant_id: "grant-one".into(),
            delivery_id: "delivery-one".into(),
            recipient_email: "fictional@example.test".into(),
            expires_unix: 200,
        }
    }
    fn content() -> QuoteNotificationContent {
        QuoteNotificationContent {
            subject: "Quotation ready".into(),
            text: "Review https://example.test/quote#raw-secret-token".into(),
        }
    }
    #[test]
    fn sealed_quote_roundtrip_and_debug_never_expose_capability() {
        let b = binding();
        let c = content();
        let sealed = seal_quote_notification(&[7; 32], &b, &c).unwrap();
        let opened = open_quote_notification(&[7; 32], &b, &sealed, 100).unwrap();
        assert_eq!(opened.text, c.text);
        assert!(!sealed.contains("raw-secret-token"));
        for debug in [format!("{b:?}"), format!("{c:?}"), format!("{opened:?}")] {
            assert!(!debug.contains("raw-secret-token"));
            assert!(!debug.contains("fictional@"));
        }
    }
    #[test]
    fn every_server_binding_rejects_ciphertext_transplant() {
        let original = binding();
        let sealed = seal_quote_notification(&[7; 32], &original, &content()).unwrap();
        for index in 0..8 {
            let mut changed = original.clone();
            match index {
                0 => changed.business_id.push('x'),
                1 => changed.document_id.push('x'),
                2 => changed.revision += 1,
                3 => changed.snapshot_sha256 = "b".repeat(64),
                4 => changed.grant_id.push('x'),
                5 => changed.delivery_id.push('x'),
                6 => changed.recipient_email = "other@example.test".into(),
                _ => changed.expires_unix += 1,
            }
            assert!(matches!(
                open_quote_notification(&[7; 32], &changed, &sealed, 100),
                Err(CryptoError::Tampered)
            ));
        }
    }
    #[test]
    fn expiry_wrong_key_tamper_and_lifecycle_ciphertext_fail_closed() {
        let b = binding();
        let sealed = seal_quote_notification(&[7; 32], &b, &content()).unwrap();
        assert!(matches!(
            open_quote_notification(&[7; 32], &b, &sealed, 200),
            Err(CryptoError::Expired)
        ));
        assert!(matches!(
            open_quote_notification(&[8; 32], &b, &sealed, 100),
            Err(CryptoError::Tampered)
        ));
        let mut packed = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(&sealed)
            .unwrap();
        packed[13] ^= 1;
        assert!(matches!(
            open_quote_notification(
                &[7; 32],
                &b,
                &base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(packed),
                100
            ),
            Err(CryptoError::Tampered)
        ));
        let lifecycle = super::super::seal_message(
            &[7; 32],
            &super::super::PlainMessage {
                purpose: "quote_approval".into(),
                job_id: b.delivery_id.clone(),
                recipient: b.recipient_email.clone(),
                dedupe_key: "delivery-key".into(),
                exp_unix: 200,
                subject: "Quote".into(),
                html: "<p>secret</p>".into(),
                text: "secret".into(),
            },
        )
        .unwrap();
        assert!(matches!(
            open_quote_notification(&[7; 32], &b, &lifecycle, 100),
            Err(CryptoError::Tampered)
        ));
    }
    #[test]
    fn content_and_identity_bounds_and_random_nonce() {
        let b = binding();
        let c = content();
        assert_ne!(
            seal_quote_notification(&[7; 32], &b, &c).unwrap(),
            seal_quote_notification(&[7; 32], &b, &c).unwrap()
        );
        let mut bad = b;
        bad.recipient_email = "bad\r\naddress@example.test".into();
        assert!(seal_quote_notification(&[7; 32], &bad, &c).is_err());
        assert!(
            seal_quote_notification(
                &[7; 32],
                &binding(),
                &QuoteNotificationContent {
                    subject: "injected\r\nheader".into(),
                    text: "body".into()
                }
            )
            .is_err()
        );
    }
}

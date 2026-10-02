//! AES-256-GCM sealed email envelopes. The full secret-bearing message
//! (subject, HTML/text bodies including raw capability links) is sealed
//! under the separately configured `KHANECT_EMAIL_OUTBOX_KEY`. The DB
//! never holds plaintext links/tokens in any column. Dispatcher decrypts
//! only in memory, verifies purpose/recipient/dedupe/job/expiry binding,
//! then sends. Purge envelope on every terminal/expiry path.
//!
//! Raw capability tokens (fragment URL, future lane-C hash matching) are
//! generated via [`new_capability_token`]; they travel inside the sealed
//! envelope only. Never confuse sealed-outbox bytes with client tokens.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use serde::{Deserialize, Serialize};

/// Sealed envelope. Binding fields must match the outbox row + plaintext
/// routing columns before any send.
///
/// NOTE: this is the DECRYPTED payload from [`open_message`]. Debug is
/// manually redacted: raw capabilities, subjects, bodies and recipient
/// must never appear in logs.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SealedMessage {
    pub purpose: String,
    pub job_id: String,
    pub recipient: String,
    pub dedupe_key: String,
    pub exp_unix: i64,
    pub subject: String,
    pub html: String,
    pub text: String,
}

impl std::fmt::Debug for SealedMessage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SealedMessage")
            .field("purpose", &self.purpose)
            .field("job_id", &self.job_id)
            .field("recipient", &"[redacted]")
            .field("dedupe_key", &self.dedupe_key)
            .field("exp_unix", &self.exp_unix)
            .field("subject", &"[redacted]")
            .field("html", &"[redacted]")
            .field("text", &"[redacted]")
            .finish()
    }
}

/// Plaintext message supplied by the caller at enqueue time. Sealed
/// inside [`seal_message`]; never written to the DB as-is.
pub struct PlainMessage {
    pub purpose: String,
    pub job_id: String,
    pub recipient: String,
    pub dedupe_key: String,
    pub exp_unix: i64,
    pub subject: String,
    pub html: String,
    pub text: String,
}

impl std::fmt::Debug for PlainMessage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PlainMessage")
            .field("purpose", &self.purpose)
            .field("job_id", &self.job_id)
            .field("recipient", &"[redacted]")
            .field("dedupe_key", &self.dedupe_key)
            .field("exp_unix", &self.exp_unix)
            .field("subject", &"[redacted]")
            .field("html", &"[redacted]")
            .field("text", &"[redacted]")
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CryptoError {
    InvalidKey,
    Expired,
    Tampered,
    Purpose,
    InvalidMessage,
}

impl std::fmt::Display for CryptoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidKey => write!(f, "invalid encryption key"),
            Self::Expired => write!(f, "message expired"),
            Self::Tampered => write!(f, "message invalid"),
            Self::Purpose => write!(f, "message purpose mismatch"),
            Self::InvalidMessage => write!(f, "invalid message"),
        }
    }
}

impl std::error::Error for CryptoError {}

/// Raw random capability for fragment URLs (43 base64url chars, 256 bits).
/// Caller embeds it in the link, renders bodies, then enqueues (sealed).
/// Lane C will match it against a hash-only token table; the outbox never
/// stores it in plaintext.
pub fn new_capability_token() -> String {
    use base64::Engine;
    let bytes: [u8; 32] = rand::random();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// Seal the full message. Bounds checked before encryption.
pub fn seal_message(key: &[u8; 32], message: &PlainMessage) -> Result<String, CryptoError> {
    if message.purpose.is_empty() || message.purpose.len() > 64 {
        return Err(CryptoError::InvalidMessage);
    }
    if message.job_id.is_empty() || message.job_id.len() > 128 {
        return Err(CryptoError::InvalidMessage);
    }
    if message.dedupe_key.len() < 8 || message.dedupe_key.len() > 128 {
        return Err(CryptoError::InvalidMessage);
    }
    if message.subject.is_empty() || message.subject.len() > 200 {
        return Err(CryptoError::InvalidMessage);
    }
    if message.html.is_empty() || message.html.len() > 200_000 || message.text.len() > 200_000 {
        return Err(CryptoError::InvalidMessage);
    }
    let sealed = SealedMessage {
        purpose: message.purpose.clone(),
        job_id: message.job_id.clone(),
        recipient: message.recipient.clone(),
        dedupe_key: message.dedupe_key.clone(),
        exp_unix: message.exp_unix,
        subject: message.subject.clone(),
        html: message.html.clone(),
        text: message.text.clone(),
    };
    let plain = serde_json::to_vec(&sealed).map_err(|_| CryptoError::InvalidMessage)?;
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::InvalidKey)?;
    let nonce_bytes: [u8; 12] = rand::random();
    let nonce = Nonce::try_from(nonce_bytes.as_slice()).map_err(|_| CryptoError::Tampered)?;
    let ciphertext = cipher
        .encrypt(&nonce, plain.as_ref())
        .map_err(|_| CryptoError::Tampered)?;
    let mut packed = Vec::with_capacity(12 + ciphertext.len());
    packed.extend_from_slice(&nonce_bytes);
    packed.extend_from_slice(&ciphertext);
    Ok(base64_url_encode(&packed))
}

/// Decrypt envelope. Wrong key/tamper map to `Tampered` (no oracle
/// detail). Binding against the row happens in the dispatcher, not here.
pub fn open_message(key: &[u8; 32], sealed: &str) -> Result<SealedMessage, CryptoError> {
    let packed = base64_url_decode(sealed).ok_or(CryptoError::Tampered)?;
    if packed.len() < 12 + 16 + 10 {
        return Err(CryptoError::Tampered);
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::InvalidKey)?;
    let nonce = Nonce::try_from(&packed[..12]).map_err(|_| CryptoError::Tampered)?;
    let plain = cipher
        .decrypt(&nonce, &packed[12..])
        .map_err(|_| CryptoError::Tampered)?;
    serde_json::from_slice(&plain).map_err(|_| CryptoError::Tampered)
}

fn base64_url_encode(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn base64_url_decode(raw: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    if raw.len() > 300_000 {
        return None;
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw.trim())
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(fill: u8) -> [u8; 32] {
        [fill; 32]
    }

    fn message() -> PlainMessage {
        PlainMessage {
            purpose: "setup".to_string(),
            job_id: "job-1".to_string(),
            recipient: "user@example.com".to_string(),
            dedupe_key: "abcdef123456".to_string(),
            exp_unix: 1_600,
            subject: "Setup".to_string(),
            html: "<p>link #t=tok-1</p>".to_string(),
            text: "link tok-1".to_string(),
        }
    }

    #[test]
    fn roundtrip_seals_full_bodies() {
        let sealed = seal_message(&key(1), &message()).unwrap();
        // Ciphertext reveals no plaintext link/token/body.
        assert!(!sealed.contains("tok-1"));
        assert!(!sealed.contains("Setup"));
        let opened = open_message(&key(1), &sealed).unwrap();
        assert_eq!(opened.html, "<p>link #t=tok-1</p>");
        assert_eq!(opened.subject, "Setup");
    }

    #[test]
    fn opened_envelope_debug_hides_payload() {
        // P1 repro: format the DECRYPTED fixture envelope, not only
        // the enqueue/plain wrappers. Raw capability, subject, bodies
        // and recipient must not appear.
        let sealed = seal_message(&key(1), &message()).unwrap();
        let opened = open_message(&key(1), &sealed).unwrap();
        assert_eq!(opened.html, "<p>link #t=tok-1</p>");
        let rendered = format!("{opened:?}");
        assert!(!rendered.contains("tok-1"), "{rendered}");
        assert!(!rendered.contains("Setup"), "{rendered}");
        assert!(!rendered.contains("<p>"), "{rendered}");
        assert!(!rendered.contains("user@example.com"), "{rendered}");
        assert!(!rendered.contains("link"), "{rendered}");
    }

    #[test]
    fn tamper_and_wrong_key_fail_without_oracle() {
        let sealed = seal_message(&key(1), &message()).unwrap();
        assert_eq!(open_message(&key(9), &sealed), Err(CryptoError::Tampered));
        let mut tampered = sealed.clone();
        tampered.replace_range(10..11, "A");
        if tampered == sealed {
            tampered.replace_range(10..11, "B");
        }
        assert_eq!(open_message(&key(1), &tampered), Err(CryptoError::Tampered));
        assert!(!sealed.contains('\n'));
    }

    #[test]
    fn oversize_bodies_rejected_before_encrypt() {
        let mut bad = message();
        bad.html = "x".repeat(200_001);
        assert_eq!(
            seal_message(&key(1), &bad),
            Err(CryptoError::InvalidMessage)
        );
    }

    #[test]
    fn nonces_differ() {
        let a = seal_message(&key(1), &message()).unwrap();
        let b = seal_message(&key(1), &message()).unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn capability_token_is_256bit_base64url() {
        let token = new_capability_token();
        assert_eq!(token.len(), 43);
        assert!(
            token
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        );
        assert_ne!(token, new_capability_token());
    }

    #[test]
    fn plaintext_debug_redacted() {
        let rendered = format!("{:?}", message());
        assert!(!rendered.contains("tok-1"));
        assert!(!rendered.contains("user@example.com"));
        assert!(!rendered.contains("Setup"));
    }
}

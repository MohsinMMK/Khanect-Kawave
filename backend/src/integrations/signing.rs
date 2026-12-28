//! Standard Webhooks 1.0 (`v1`): how a receiver knows a request is ours.
//! <https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md>
use aws_lc_rs::hmac;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;

use crate::auth::two_factor::random_bytes;

const PREFIX: &str = "whsec_";
/// How far a sender's clock may be from ours, either way.
pub(crate) const TOLERANCE_SECONDS: i64 = 300;

pub(crate) fn new_secret() -> String {
    format!("{PREFIX}{}", STANDARD.encode(random_bytes::<32>()))
}

/// The key inside a secret: what follows the prefix, decoded.
pub(crate) fn key_of(secret: &str) -> Option<Vec<u8>> {
    let encoded = secret.strip_prefix(PREFIX).unwrap_or(secret);
    STANDARD.decode(encoded).ok().filter(|key| !key.is_empty())
}

pub(super) fn signed_content(id: &str, timestamp: i64, body: &[u8]) -> Vec<u8> {
    let mut content = format!("{id}.{timestamp}.").into_bytes();
    content.extend_from_slice(body);
    content
}

/// The `webhook-signature` header: one signature for each secret that works.
pub(crate) fn signature(
    secrets: &[String],
    id: &str,
    timestamp: i64,
    body: &[u8],
) -> Option<String> {
    let content = signed_content(id, timestamp, body);
    let signatures = secrets
        .iter()
        .map(|secret| {
            let key = hmac::Key::new(hmac::HMAC_SHA256, &key_of(secret)?);
            Some(format!(
                "v1,{}",
                STANDARD.encode(hmac::sign(&key, &content))
            ))
        })
        .collect::<Option<Vec<_>>>()?;
    (!signatures.is_empty()).then(|| signatures.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The vectors published with the Rust and JavaScript libraries and in
    /// Svix's documentation.
    #[test]
    fn signs_what_the_published_libraries_sign() {
        for (secret, id, at, body, expected) in [
            (
                "whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD",
                "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk",
                1_649_367_553,
                r#"{"email":"test@example.com","username":"test_user"}"#,
                "v1,tZ1I4/hDygAJgO5TYxiSd6Sd0kDW6hPenDe+bTa3Kkw=",
            ),
            (
                "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
                "msg_p5jXN8AQM9LWM0D4loKWxJek",
                1_614_265_330,
                r#"{"test": 2432232314}"#,
                "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
            ),
            (
                "whsec_plJ3nmyCDGBKInavdOK15jsl",
                "msg_loFOjxBNrRLzqYUf",
                1_731_705_121,
                r#"{"event_type":"ping","data":{"success":true}}"#,
                "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
            ),
        ] {
            let secrets = [secret.to_string()];
            assert_eq!(
                signature(&secrets, id, at, body.as_bytes()).as_deref(),
                Some(expected)
            );
        }
    }

    #[test]
    fn both_secrets_sign_while_one_replaces_the_other() {
        let secrets = [new_secret(), new_secret()];
        assert_ne!(secrets[0], secrets[1]);
        assert_eq!(key_of(&secrets[0]).unwrap().len(), 32);
        let both = signature(&secrets, "evt_1", 1, b"{}").unwrap();
        assert_eq!(both.split(' ').count(), 2);
        assert_eq!(
            both.split(' ').next().unwrap(),
            signature(&secrets[..1], "evt_1", 1, b"{}").unwrap()
        );
        assert_eq!(signature(&[], "evt_1", 1, b"{}"), None);
        assert_eq!(signature(&["whsec_%".into()], "evt_1", 1, b"{}"), None);
    }
}

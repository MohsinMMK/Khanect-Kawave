//! Console authenticator (`docs/specs/platform.md`, Approved Console
//! contract). The same RFC 6238 codes and recovery codes as shop two-factor
//! (`auth::two_factor`), with two differences: it is never optional, and the
//! secret is sealed with AES-256-GCM under `KHANECT_CONSOLE_TOTP_KEY` with
//! the operator id as associated data, so a sealed secret copied onto
//! another operator's row does not open.
//!
//! Wrong codes are counted on the pool, outside any caller transaction, so a
//! rolled-back request still counts. Five in a row lock the code step for 15
//! minutes.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use sqlx::PgPool;

use crate::auth::two_factor::{
    LOCK_MINUTES, MAX_FAILED_ATTEMPTS, SECRET_BYTES, TypedCode, base32_encode, matching_step,
    now_unix, parse_code, random_bytes, recovery_hash, two_factor_invalid, two_factor_locked,
};
use crate::error::AppError;

/// The key that seals authenticator secrets. Unset: the Console is off.
pub const KEY_ENV: &str = "KHANECT_CONSOLE_TOTP_KEY";
/// How the entry is named in the operator's authenticator app, apart from
/// any shop account in the same app.
pub const ISSUER: &str = "Khanect Console";
const NONCE_BYTES: usize = 12;

/// Read the Console key: STANDARD base64 of 32 bytes. `Ok(None)` when unset.
/// The error never echoes the value.
pub fn key_from_value(raw: Option<&str>) -> Result<Option<[u8; 32]>, String> {
    named_key_from_value(KEY_ENV, raw)
}

/// `key_from_value` for the key in another environment variable.
pub(crate) fn named_key_from_value(
    name: &str,
    raw: Option<&str>,
) -> Result<Option<[u8; 32]>, String> {
    let Some(raw) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|_| format!("invalid {name} (base64)"))?;
    let key: [u8; 32] = bytes
        .try_into()
        .map_err(|_| format!("invalid {name} (need 32 bytes)"))?;
    Ok(Some(key))
}

/// A fresh base32 secret for an authenticator app.
pub fn new_secret() -> String {
    base32_encode(&random_bytes::<SECRET_BYTES>())
}

/// Seal a secret for one operator: base64url(nonce || ciphertext).
pub fn seal_secret(key: &[u8; 32], operator_id: &str, secret: &str) -> Result<String, AppError> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| AppError::internal())?;
    let nonce_bytes = random_bytes::<NONCE_BYTES>();
    let nonce = Nonce::try_from(&nonce_bytes[..]).map_err(|_| AppError::internal())?;
    let sealed = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: secret.as_bytes(),
                aad: operator_id.as_bytes(),
            },
        )
        .map_err(|_| AppError::internal())?;
    let mut packed = Vec::with_capacity(NONCE_BYTES + sealed.len());
    packed.extend_from_slice(&nonce_bytes);
    packed.extend_from_slice(&sealed);
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(packed))
}

/// Open a sealed secret. A wrong key, operator or damaged value is an
/// internal error: it means the key changed, never something the person did.
pub fn open_secret(key: &[u8; 32], operator_id: &str, sealed: &str) -> Result<String, AppError> {
    let packed = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(sealed)
        .map_err(|_| AppError::internal())?;
    if packed.len() <= NONCE_BYTES {
        return Err(AppError::internal());
    }
    let (nonce_bytes, ciphertext) = packed.split_at(NONCE_BYTES);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| AppError::internal())?;
    let nonce = Nonce::try_from(nonce_bytes).map_err(|_| AppError::internal())?;
    let plain = cipher
        .decrypt(
            &nonce,
            Payload {
                msg: ciphertext,
                aad: operator_id.as_bytes(),
            },
        )
        .map_err(|_| {
            tracing::error!("an authenticator secret did not open; was the key changed?");
            AppError::internal()
        })?;
    String::from_utf8(plain).map_err(|_| AppError::internal())
}

/// Which new secret `check_new` checks a code against (the working one is
/// `check_enabled`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Which {
    /// The authenticator being set up, before its first code.
    Setup,
    /// A replacement waiting for a code from the new app.
    Pending,
}

/// A good app code: its time step and the sealed secret it matched, so the
/// caller can store the step and swap the secret only if nothing changed.
#[derive(Debug)]
pub struct MatchedCode {
    pub step: i64,
    pub sealed: String,
}

/// Count one wrong code; the fifth in a row locks the code step.
async fn count_wrong(pool: &PgPool, operator_id: &str) -> Result<AppError, AppError> {
    let locked: Option<Option<bool>> = sqlx::query_scalar(
        "UPDATE kawave_control.console_operator_two_factor SET
             failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0
                                    ELSE failed_attempts + 1 END,
             locked_until = CASE WHEN failed_attempts + 1 >= $2
                                 THEN now() + make_interval(mins => $3)
                                 ELSE locked_until END
         WHERE operator_id = $1
         RETURNING locked_until > now()",
    )
    .bind(operator_id)
    .bind(MAX_FAILED_ATTEMPTS)
    .bind(LOCK_MINUTES)
    .fetch_optional(pool)
    .await?;
    Ok(if locked.flatten() == Some(true) {
        two_factor_locked()
    } else {
        two_factor_invalid()
    })
}

/// Check and spend a code from the working authenticator: an app code
/// records its step (a code at or before the last used step is refused) and
/// a recovery code is removed. A good code clears the wrong-code count.
/// `two_factor_invalid` when the operator has no working authenticator.
pub async fn check_enabled(
    pool: &PgPool,
    key: &[u8; 32],
    operator_id: &str,
    code: &str,
) -> Result<(), AppError> {
    let row: Option<(String, bool)> = sqlx::query_as(
        "SELECT sealed_secret, COALESCE(locked_until > now(), FALSE)
         FROM kawave_control.console_operator_two_factor
         WHERE operator_id = $1 AND enabled_at IS NOT NULL",
    )
    .bind(operator_id)
    .fetch_optional(pool)
    .await?;
    let sealed = match row {
        None => return Err(two_factor_invalid()),
        Some((_, true)) => return Err(two_factor_locked()),
        Some((sealed, false)) => sealed,
    };
    let used: Option<i32> = match parse_code(code) {
        Some(TypedCode::App(digits)) => {
            let secret = open_secret(key, operator_id, &sealed)?;
            match matching_step(&secret, &digits, now_unix()) {
                None => None,
                Some(step) => {
                    sqlx::query_scalar(
                        "UPDATE kawave_control.console_operator_two_factor
                         SET last_step = $2, failed_attempts = 0, locked_until = NULL
                         WHERE operator_id = $1 AND enabled_at IS NOT NULL
                           AND sealed_secret = $3
                           AND (last_step IS NULL OR last_step < $2)
                           AND (locked_until IS NULL OR locked_until <= now())
                         RETURNING 1",
                    )
                    .bind(operator_id)
                    .bind(step)
                    .bind(&sealed)
                    .fetch_optional(pool)
                    .await?
                }
            }
        }
        Some(TypedCode::Recovery(compact)) => {
            sqlx::query_scalar(
                "UPDATE kawave_control.console_operator_two_factor
                 SET recovery_hashes = array_remove(recovery_hashes, $2),
                     failed_attempts = 0, locked_until = NULL
                 WHERE operator_id = $1 AND enabled_at IS NOT NULL
                   AND $2 = ANY(recovery_hashes)
                   AND (locked_until IS NULL OR locked_until <= now())
                 RETURNING 1",
            )
            .bind(operator_id)
            .bind(recovery_hash(&compact))
            .fetch_optional(pool)
            .await?
        }
        None => None,
    };
    match used {
        Some(_) => Ok(()),
        None => Err(count_wrong(pool, operator_id).await?),
    }
}

/// Check an app code against the authenticator being set up or the waiting
/// replacement, without spending it: the caller stores the step and swaps
/// the secret in its own transaction, guarded on `MatchedCode::sealed`.
/// Recovery codes never count here. A wrong code counts toward the lock.
pub async fn check_new(
    pool: &PgPool,
    key: &[u8; 32],
    operator_id: &str,
    which: Which,
    code: &str,
) -> Result<MatchedCode, AppError> {
    let sql = match which {
        Which::Setup => {
            "SELECT sealed_secret, COALESCE(locked_until > now(), FALSE)
             FROM kawave_control.console_operator_two_factor
             WHERE operator_id = $1 AND enabled_at IS NULL"
        }
        Which::Pending => {
            "SELECT pending_sealed_secret, COALESCE(locked_until > now(), FALSE)
             FROM kawave_control.console_operator_two_factor
             WHERE operator_id = $1 AND enabled_at IS NOT NULL
               AND pending_sealed_secret IS NOT NULL"
        }
    };
    let row: Option<(String, bool)> = sqlx::query_as(sql)
        .bind(operator_id)
        .fetch_optional(pool)
        .await?;
    let sealed = match row {
        None => return Err(crate::auth::two_factor::setup_missing()),
        Some((_, true)) => return Err(two_factor_locked()),
        Some((sealed, false)) => sealed,
    };
    let step = match parse_code(code) {
        Some(TypedCode::App(digits)) => {
            let secret = open_secret(key, operator_id, &sealed)?;
            matching_step(&secret, &digits, now_unix())
        }
        _ => None,
    };
    match step {
        Some(step) => Ok(MatchedCode { step, sealed }),
        None => Err(count_wrong(pool, operator_id).await?),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [7; 32];

    #[test]
    fn the_key_is_read_without_echoing_it() {
        assert_eq!(key_from_value(None), Ok(None));
        assert_eq!(key_from_value(Some("  ")), Ok(None));
        let good = base64::engine::general_purpose::STANDARD.encode(KEY);
        assert_eq!(key_from_value(Some(&good)), Ok(Some(KEY)));
        let short = base64::engine::general_purpose::STANDARD.encode([1u8; 16]);
        let error = key_from_value(Some(&short)).expect_err("16 bytes");
        assert!(error.contains("32 bytes") && !error.contains(&short));
        let error = key_from_value(Some("not base64!")).expect_err("not base64");
        assert!(error.contains(KEY_ENV) && !error.contains("not base64!"));
    }

    #[test]
    fn a_sealed_secret_opens_only_for_its_operator_and_key() {
        let secret = new_secret();
        let sealed = seal_secret(&KEY, "op-1", &secret).expect("seal");
        assert!((40..=200).contains(&sealed.len()), "fits the column check");
        assert!(!sealed.contains(&secret));
        assert_eq!(open_secret(&KEY, "op-1", &sealed).expect("open"), secret);
        assert!(open_secret(&KEY, "op-2", &sealed).is_err());
        assert!(open_secret(&[8; 32], "op-1", &sealed).is_err());
        // A fresh nonce every time.
        assert_ne!(seal_secret(&KEY, "op-1", &secret).expect("seal"), sealed);
    }

    #[test]
    fn the_app_entry_names_the_console() {
        let uri = crate::auth::two_factor::otpauth_uri_for(ISSUER, &new_secret(), "ops@example.qa");
        assert!(uri.starts_with("otpauth://totp/Khanect%20Console:ops@example.qa?"));
        assert!(uri.contains("issuer=Khanect%20Console"));
    }
}

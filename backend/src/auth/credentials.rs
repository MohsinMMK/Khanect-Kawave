//! C1 canonical credential authority: email normalization, the shared
//! new-password policy, Argon2id helpers, and the canonical
//! credential lock/transaction helpers reused by login issuance (C1) and
//! later token-authorized reset/setup (C2).
//!
//! Lock order (consistent everywhere, prevents reset/change vs login
//! issuing post-revocation old-version sessions):
//!
//! 0. `lifecycle-email:{normalized_email}` advisory transaction lock
//!    (C2 issuance paths: signup/resend/forgot serialization).
//! 1. `identity-auth:{identity_id}` advisory transaction lock
//!    (same key for login issuance, password change, and C2 reset/setup).
//! 2. `kawave_control.identities` row (`FOR UPDATE`).
//! 3. `kawave_control.memberships` row (read).
//! 4. `kawave_control.sessions` rows (insert/revoke).
//! 5. Tenant actor-projection recheck (read-only, lease-pinned pool).
//!
//! Legacy self-service password change serializes on the pre-existing
//! `user-auth:{user_id}` advisory key shared with legacy login session
//! creation (`auth::session::create_session`), so a concurrent old-password
//! login cannot keep a valid session after the change.
//!
//! Password policy: at least 15 characters counted in Unicode scalars,
//! at most 256 scalars (generous bound, DoS cap on Argon2id input), no
//! control characters, no composition or periodic-rotation rules.
//! Verification accepts existing hashes of any length; only newly chosen
//! passwords are validated. This is the single new-password validator for
//! managed flows and self-service change; the pre-existing legacy
//! admin-reset floor in `domain::users` is untouched by C1.

use sqlx::{Postgres, Transaction};

use crate::auth::password::{hash_password, verify_password, verify_password_or_dummy};
use crate::error::AppError;

/// Minimum new-password length in Unicode scalar values.
pub const MANAGED_PASSWORD_MIN_CHARS: usize = 15;
/// Generous maximum new-password length in Unicode scalar values.
pub const MANAGED_PASSWORD_MAX_CHARS: usize = 256;

/// Advisory-lock key serializing credential mutation vs session issuance
/// for one canonical identity. Shared by C1 login/change and C2 reset/setup.
pub fn credential_lock_key(identity_id: &str) -> String {
    format!("identity-auth:{identity_id}")
}

/// Normalize a canonical email identifier: trim outer whitespace and
/// lowercase. Dots/pluses are preserved verbatim (no Gmail-style folding).
pub fn normalize_email(raw: &str) -> String {
    raw.trim().to_lowercase()
}

/// True when the login identifier slot carries a canonical email (managed
/// path). Email identifiers never fall through to legacy username login.
pub fn is_email_identifier(identifier: &str) -> bool {
    identifier.contains('@')
}

/// Basic normalized-email shape check. Generic failures only; callers map
/// to `unauthenticated` without distinguishing unknown vs malformed.
pub fn validate_email_shape(normalized: &str) -> Result<(), AppError> {
    if normalized.len() < 3 || normalized.len() > 320 {
        return Err(AppError::unauthenticated());
    }
    let mut parts = normalized.split('@');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(local), Some(domain), None) if !local.is_empty() && !domain.is_empty() => Ok(()),
        _ => Err(AppError::unauthenticated()),
    }
}

/// Shared new-password validator for managed credentials and self-service
/// change (also the C2 reset/setup contract). Counts Unicode scalars, not
/// bytes or graphemes, so multi-byte passwords are not under-counted.
pub fn validate_managed_password(password: &str) -> Result<(), AppError> {
    let count = password.chars().count();
    if !(MANAGED_PASSWORD_MIN_CHARS..=MANAGED_PASSWORD_MAX_CHARS).contains(&count) {
        return Err(AppError::validation(
            "password must be between 15 and 256 characters",
        ));
    }
    if password.chars().any(|ch| ch.is_control()) {
        return Err(AppError::validation("password contains invalid characters"));
    }
    Ok(())
}

/// Argon2id hash for a newly chosen password (validates first).
pub fn hash_managed_password(password: &str) -> Result<String, AppError> {
    validate_managed_password(password)?;
    hash_password(password)
}

/// Argon2id verification against a stored canonical hash.
pub fn verify_managed_password(password: &str, password_hash: &str) -> bool {
    verify_password(password, password_hash)
}

/// Verification with dummy-hash cover when no stored hash exists (unknown
/// or ineligible identity): burns comparable Argon2id work, returns false.
pub fn verify_managed_or_dummy(password: &str, password_hash: Option<&str>) -> bool {
    verify_password_or_dummy(password, password_hash)
}

/// Real concurrency bound for Argon2id work. `spawn_blocking` alone is
/// not a small-KDF bound (its pool is large); every async hash/verify
/// below holds one of these permits across the blocking computation, and
/// the permit travels INTO the blocking closure so it stays held until
/// the work finishes even if the requesting future is cancelled.
pub const KDF_MAX_CONCURRENT: usize = 4;

static KDF_SEMAPHORE: std::sync::LazyLock<std::sync::Arc<tokio::sync::Semaphore>> =
    std::sync::LazyLock::new(|| {
        std::sync::Arc::new(tokio::sync::Semaphore::new(KDF_MAX_CONCURRENT))
    });

/// Finite fail-closed KDF queue wait. Saturation surfaces `saturated`
/// (503) instead of queueing unboundedly.
pub const KDF_ACQUIRE_TIMEOUT_SECS: u64 = 30;

/// Test-visible permit gauge: proves the bound holds and permits return
/// after cancellation. Not an admission decision point.
#[cfg(test)]
pub(crate) fn kdf_available_permits() -> usize {
    KDF_SEMAPHORE.available_permits()
}

/// Acquire one KDF permit. `OwnedSemaphorePermit` is held by the blocking
/// thread (not the awaiting future) through request cancellation.
async fn kdf_permit() -> Result<tokio::sync::OwnedSemaphorePermit, AppError> {
    match tokio::time::timeout(
        std::time::Duration::from_secs(KDF_ACQUIRE_TIMEOUT_SECS),
        std::sync::Arc::clone(&KDF_SEMAPHORE).acquire_owned(),
    )
    .await
    {
        Ok(Ok(permit)) => Ok(permit),
        _ => Err(AppError::saturated()),
    }
}

/// Bounded async Argon2id hash: permit-gated, then blocking pool. The
/// permit is retained by the blocking work through request cancellation.
pub async fn hash_managed_password_async(password: String) -> Result<String, AppError> {
    let permit = kdf_permit().await?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        hash_managed_password(&password)
    })
    .await
    .map_err(|_| AppError::internal())?
}

/// Bounded async verification (dummy cover when `None`), permit-gated
/// with the permit retained by the blocking work through cancellation.
/// Permit saturation fails closed as `false` (generic authentication
/// miss on pre-auth paths; the hash path above still surfaces 503).
pub async fn verify_managed_or_dummy_async(
    password: String,
    password_hash: Option<String>,
) -> bool {
    let permit = match kdf_permit().await {
        Ok(permit) => permit,
        Err(_) => return false,
    };
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        verify_managed_or_dummy(&password, password_hash.as_deref())
    })
    .await
    .unwrap_or(false)
}

/// Take the canonical credential advisory lock inside the caller's
/// transaction. Lock order position 1; never held across network I/O.
pub async fn acquire_credential_lock_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(credential_lock_key(identity_id))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Replace the canonical credential inside the caller's transaction:
/// recheck current password, validate + hash the new one, bump
/// `credential_version`, stamp `password_set_at`, and revoke ALL sessions
/// for the identity (every business) so the caller must sign in again.
/// The caller holds `acquire_credential_lock_tx` first (lock order 1);
/// this takes the identities row lock (order 2) then sessions (order 4).
/// Returns the new credential version.
pub async fn change_managed_credential_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
    current_password: &str,
    new_password: &str,
    notice: Option<&PasswordNotice>,
) -> Result<i32, AppError> {
    let row: Option<(String, i32, bool)> = sqlx::query_as(
        "SELECT password_hash, credential_version, is_active
         FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE",
    )
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((stored_hash, version, active)) = row else {
        return Err(AppError::unauthenticated());
    };
    if !active {
        return Err(AppError::unauthenticated());
    }
    // Wrong current password stays generic: same status as unknown identity.
    if stored_hash.is_empty() || stored_hash == "!" {
        verify_managed_or_dummy(current_password, None);
        return Err(AppError::unauthenticated());
    }
    if !verify_managed_password(current_password, &stored_hash) {
        return Err(AppError::unauthenticated());
    }
    let new_hash = hash_managed_password(new_password)?;
    let updated: Option<i32> = sqlx::query_scalar(
        "UPDATE kawave_control.identities
         SET password_hash = $2, credential_version = credential_version + 1,
             password_set_at = now()
         WHERE identity_id = $1 RETURNING credential_version",
    )
    .bind(identity_id)
    .bind(&new_hash)
    .fetch_optional(&mut **tx)
    .await?;
    let _ = version;
    let new_version = updated.ok_or_else(AppError::unauthenticated)?;
    revoke_all_identity_sessions_tx(&mut *tx, identity_id).await?;
    // Outstanding lifecycle capabilities die with the credential, exactly
    // like reset: inspect/redeem must agree the old version is invalid.
    sqlx::query(
        "UPDATE kawave_control.lifecycle_caps SET revoked_at = clock_timestamp()
         WHERE identity_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL",
    )
    .bind(identity_id)
    .execute(&mut **tx)
    .await?;
    if let Some(notice) = notice {
        enqueue_password_notice_tx(&mut *tx, notice).await?;
    }
    Ok(new_version)
}

/// Revoke every session of an identity (all businesses) in the caller's
/// transaction. Used by credential change; C2 reset reuses it.
#[allow(dead_code)]
pub async fn revoke_all_identity_sessions_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = now()
         WHERE identity_id = $1 AND revoked_at IS NULL",
    )
    .bind(identity_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Sealed security-notice context for credential changes. Built by the
/// caller only when lifecycle delivery is configured; `None` means
/// disabled mail and queues nothing (explicitly reported, never faked).
#[derive(Clone)]
pub struct PasswordNotice {
    pub key: [u8; 32],
    pub from: String,
    pub email: String,
    pub display_name: String,
}

impl std::fmt::Debug for PasswordNotice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PasswordNotice")
            .field("key", &"[redacted 32 bytes]")
            .field("from", &self.from)
            .field("email", &"[redacted]")
            .field("display_name", &"[redacted]")
            .finish()
    }
}

/// Enqueue an encrypted `notice`-purpose password-changed mail inside the
/// caller's transaction. Sealed envelope only; never raw secrets.
/// Returns true when queued. Errors map to generic internal (no leaks).
pub async fn enqueue_password_notice_tx(
    tx: &mut Transaction<'_, Postgres>,
    notice: &PasswordNotice,
) -> Result<bool, AppError> {
    use crate::email::{EnqueueMessage, enqueue_email};
    use crate::email::{escape_html, validate_email_address};
    validate_email_address(&notice.email).map_err(|_| AppError::internal())?;
    let name = escape_html(notice.display_name.trim());
    let tx_label = if name.is_empty() {
        "your account".to_string()
    } else {
        name
    };
    let html = format!(
        "<p>The password for {} ({}) was just changed. If this was not you, contact your business admin immediately.</p>",
        tx_label,
        escape_html(notice.email.as_str()),
    );
    let text = format!(
        "The password for {} ({}) was just changed. If this was not you, contact your business admin immediately.",
        notice.display_name.trim(),
        notice.email,
    );
    let id = crate::ids::new_id();
    let message = EnqueueMessage {
        id: id.clone(),
        recipient: notice.email.clone(),
        subject: "Your Khanect Kawave password was changed".to_string(),
        html_body: html,
        text_body: text,
        dedupe_key: id.clone(),
        purpose: "notice".to_string(),
        priority: 0,
        expires_at: chrono::Utc::now() + chrono::Duration::hours(24),
        not_before: chrono::Utc::now(),
    };
    enqueue_email(tx, &notice.key, &message)
        .await
        .map_err(|_| AppError::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn kdf_permits_bound_and_survive_cancellation() {
        // Bound holds at exactly four.
        assert_eq!(kdf_available_permits(), KDF_MAX_CONCURRENT);
        // Abort an in-flight hash: the blocking thread retains its permit
        // through cancellation and returns it on completion.
        let victim = tokio::spawn(hash_managed_password_async(
            "cancelled before completion password".to_string(),
        ));
        // Let it acquire the permit and enter Argon2id.
        let start = std::time::Instant::now();
        while kdf_available_permits() == KDF_MAX_CONCURRENT {
            assert!(
                start.elapsed() < std::time::Duration::from_secs(10),
                "hash task must take a permit"
            );
            tokio::task::yield_now().await;
        }
        victim.abort();
        let _ = victim.await;
        // Permit returns even though the requester went away.
        let start = std::time::Instant::now();
        while kdf_available_permits() != KDF_MAX_CONCURRENT {
            assert!(
                start.elapsed() < std::time::Duration::from_secs(15),
                "permit must return after cancellation"
            );
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        // Bound still enforced and functional afterwards.
        assert!(
            hash_managed_password_async("post-cancel password works".to_string())
                .await
                .is_ok()
        );
        assert_eq!(kdf_available_permits(), KDF_MAX_CONCURRENT);
    }

    #[test]
    fn email_normalization_trims_and_lowercases() {
        assert_eq!(
            normalize_email("  Fixture@Example.COM  "),
            "fixture@example.com"
        );
        // No dot folding: plus tags preserved.
        assert_eq!(
            normalize_email("Fixture+Shop@Example.com"),
            "fixture+shop@example.com"
        );
    }

    #[test]
    fn email_identifier_detection_routes_managed_only() {
        assert!(is_email_identifier("user@example.com"));
        assert!(!is_email_identifier("owner"));
        assert!(!is_email_identifier("till_user"));
    }

    #[test]
    fn email_shape_rejects_malformed() {
        assert!(validate_email_shape("fixture@example.com").is_ok());
        assert!(validate_email_shape("a@b").is_ok());
        assert!(validate_email_shape("no-at-sign").is_err());
        assert!(validate_email_shape("@nodomain").is_err());
        assert!(validate_email_shape("nolocal@").is_err());
        assert!(validate_email_shape("a@b@c").is_err());
    }

    #[test]
    fn managed_password_counts_unicode_scalars() {
        // 14 scalars rejected even though the UTF-8 byte length exceeds 15.
        assert!(validate_managed_password("0123456789abcd").is_err());
        assert!(validate_managed_password("pässwörd-ünïcödé-✓").is_ok());
        let fourteen_multibyte = "é".repeat(14);
        assert_eq!(fourteen_multibyte.chars().count(), 14);
        assert!(validate_managed_password(&fourteen_multibyte).is_err());
        assert!(validate_managed_password(&format!("{fourteen_multibyte}✓")).is_ok());
        // Control characters rejected; composition/periodic rules absent.
        assert!(validate_managed_password("valid-length-but-\nnewline12").is_err());
        assert!(validate_managed_password("alllowercasepassword").is_ok());
        assert!(validate_managed_password("123456789012345").is_ok());
        // Generous upper bound enforced.
        assert!(validate_managed_password(&"x".repeat(256)).is_ok());
        assert!(validate_managed_password(&"x".repeat(257)).is_err());
    }

    #[test]
    fn managed_hash_roundtrip_never_contains_plaintext() {
        let password = "correct horse battery staple ✓";
        let hash = hash_managed_password(password).unwrap();
        assert!(verify_managed_password(password, &hash));
        assert!(!verify_managed_password("wrong password here!", &hash));
        assert!(!hash.contains("battery"));
        assert!(!verify_managed_or_dummy("anything-at-all-15+", None));
    }

    #[test]
    fn credential_lock_key_stable_per_identity() {
        let id = uuid::Uuid::new_v4().to_string();
        assert_eq!(credential_lock_key(&id), format!("identity-auth:{id}"));
        assert_ne!(credential_lock_key(&id), credential_lock_key("other"));
    }
}

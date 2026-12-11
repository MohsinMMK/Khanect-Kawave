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

#[cfg(test)]
use crate::auth::password::verify_password;
use crate::auth::password::{hash_password, verify_password_or_dummy};
use crate::error::AppError;

/// Minimum new-password length in Unicode scalar values.
pub const MANAGED_PASSWORD_MIN_CHARS: usize = 15;
/// Generous maximum new-password length in Unicode scalar values.
pub const MANAGED_PASSWORD_MAX_CHARS: usize = 256;

/// The one "credential ready" predicate for a `kawave_control.identities`
/// row: a verified email plus at least one usable sign-in method (a set
/// password, or a linked external identity such as Google). Expands to a
/// SQL string literal for `concat!`. The argument is the row qualifier
/// including the trailing dot (`"i."`, or `"kawave_control.identities."`
/// when the table has no alias) so the link subquery never resolves
/// `identity_id` against its own table.
#[macro_export]
macro_rules! credential_ready_sql {
    ($row:literal) => {
        concat!(
            "(", $row, "email_verified_at IS NOT NULL AND ((",
            $row, "password_hash <> '' AND ", $row, "password_hash <> '!' AND ",
            $row, "password_set_at IS NOT NULL) OR EXISTS (SELECT 1 FROM kawave_control.identity_links cr_link WHERE cr_link.identity_id = ",
            $row, "identity_id)))"
        )
    };
}

/// True when the identity row has a usable password (not merely a verified
/// email). Same qualifier rule as `credential_ready_sql!`.
#[macro_export]
macro_rules! password_ready_sql {
    ($row:literal) => {
        concat!(
            "(",
            $row,
            "password_hash <> '' AND ",
            $row,
            "password_hash <> '!' AND ",
            $row,
            "password_set_at IS NOT NULL)"
        )
    };
}

/// True when a stored hash is a real Argon2id credential rather than the
/// empty or locked (`!`) "no password" markers.
pub fn has_usable_password_hash(hash: &str) -> bool {
    !hash.is_empty() && hash != "!"
}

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
            "The password must be 15 to 256 characters long.",
        ));
    }
    if password.chars().any(|ch| ch.is_control()) {
        return Err(AppError::validation(
            "The password contains characters that are not allowed.",
        ));
    }
    Ok(())
}

/// Argon2id hash for a newly chosen password (validates first).
pub fn hash_managed_password(password: &str) -> Result<String, AppError> {
    validate_managed_password(password)?;
    hash_password(password)
}

/// Argon2id verification against a stored canonical hash.
#[cfg(test)]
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
async fn run_bounded_kdf<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let permit = kdf_permit().await?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    })
    .await
    .map_err(|_| AppError::internal())?
}
pub async fn hash_managed_password_async(password: String) -> Result<String, AppError> {
    run_bounded_kdf(move || hash_managed_password(&password)).await
}

/// Bounded async Argon2id hash with no password policy of its own, for the
/// legacy staff create and admin-reset paths (`domain::users`), which check
/// their own floor with `validate_new_password` first. Same permit and
/// blocking pool as every other hash, so these routes cannot stall the
/// request threads or skip the queue.
pub async fn hash_password_bounded(password: String) -> Result<String, AppError> {
    run_bounded_kdf(move || hash_password(&password)).await
}

/// Bounded async verification (dummy cover when `None`), permit-gated
/// with the permit retained by the blocking work through cancellation.
/// Permit saturation is `503 pool_saturated`, never a miss: sign-in gives
/// the reserved attempt back (`rate_limit::give_back_if_busy`), so a busy
/// checker cannot lock a person out (BE-10).
pub async fn verify_managed_or_dummy_async(
    password: String,
    password_hash: Option<String>,
) -> Result<bool, AppError> {
    verify_managed_bounded(password, password_hash).await
}

/// Authenticated callers preserve saturation as 503 rather than reporting a
/// valid current password as incorrect. All work retains the same permit.
pub async fn verify_managed_bounded(
    password: String,
    password_hash: Option<String>,
) -> Result<bool, AppError> {
    run_bounded_kdf(move || Ok(verify_managed_or_dummy(&password, password_hash.as_deref()))).await
}

/// Verify a signed-in person's password re-entry under the per-person
/// failed-attempt throttle (`rate_limit::reentry_key`): the attempt is
/// reserved first, a right password clears the count, a wrong one keeps it,
/// and a busy checker (`503`) gives it back. Too many wrong tries answer
/// `429 rate_limited` before any password work.
pub async fn verify_reentry_bounded(
    pool: &sqlx::PgPool,
    subject: &str,
    password: String,
    password_hash: String,
) -> Result<bool, AppError> {
    use crate::auth::rate_limit::{
        clear_login_failures, give_back_if_busy, reentry_key, reserve_login_attempt,
    };
    let key = reentry_key(subject);
    reserve_login_attempt(pool, &key).await?;
    match verify_managed_bounded(password, Some(password_hash)).await {
        Ok(true) => {
            clear_login_failures(pool, &key).await?;
            Ok(true)
        }
        Ok(false) => Ok(false),
        Err(error) => Err(give_back_if_busy(pool, &[&key], error).await),
    }
}

/// A single-shop person's password re-entry; returns the checked hash so a
/// caller can see it is still the saved one.
pub async fn verify_legacy_password(
    pool: &sqlx::PgPool,
    user_id: &str,
    password: &str,
) -> Result<String, AppError> {
    let row: Option<(String, bool)> =
        sqlx::query_as("SELECT password_hash, is_active FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(pool)
            .await?;
    let Some((hash, true)) = row else {
        return Err(AppError::unauthenticated());
    };
    let subject = format!("user:{user_id}");
    if !verify_reentry_bounded(pool, &subject, password.to_owned(), hash.clone()).await? {
        return Err(AppError::unauthenticated());
    }
    Ok(hash)
}

/// The signed-in person's own password, asked again in Settings; a wrong one
/// is `unauthenticated` and counts toward their re-entry limit.
pub async fn verify_own_password(
    state: &crate::AppState,
    user: &crate::auth::extract::AuthUser,
    password: &str,
) -> Result<(), AppError> {
    use crate::tenancy::TenantSelection;
    match (&user.tenant, user.identity_id.as_deref()) {
        (TenantSelection::Managed(_), Some(identity_id)) => {
            let control = crate::db::require_pool(&state.control)?;
            crate::auth::google_account::verify_password_for_link(control, identity_id, password)
                .await
        }
        (TenantSelection::Managed(_), None) => Err(AppError::unauthenticated()),
        (TenantSelection::Legacy, _) => {
            let pool = user.tenant_pool(state)?;
            verify_legacy_password(&pool, &user.id, password)
                .await
                .map(drop)
        }
    }
}

/// Unforgeable prepared proof: expensive work completes before a transaction
/// or authority lock is held. Private fields prevent bypassing preparation.
pub struct VerifiedCredentialChange {
    identity_id: String,
    credential_version: i32,
    previous_hash: String,
    new_hash: String,
}

pub async fn prepare_credential_change(
    control: &sqlx::PgPool,
    identity_id: &str,
    current_password: &str,
    new_password: &str,
) -> Result<VerifiedCredentialChange, AppError> {
    validate_managed_password(new_password)?;
    let row: Option<(String,i32,bool)> = sqlx::query_as(
        "SELECT password_hash,credential_version,is_active FROM kawave_control.identities WHERE identity_id=$1")
        .bind(identity_id).fetch_optional(control).await?;
    let Some((hash, version, true)) = row else {
        return Err(AppError::unauthenticated());
    };
    if hash.is_empty()
        || hash == "!"
        || !verify_reentry_bounded(
            control,
            &format!("identity:{identity_id}"),
            current_password.into(),
            hash.clone(),
        )
        .await?
    {
        return Err(AppError::unauthenticated());
    }
    let new_hash = hash_managed_password_async(new_password.into()).await?;
    Ok(VerifiedCredentialChange {
        identity_id: identity_id.into(),
        credential_version: version,
        previous_hash: hash,
        new_hash,
    })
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
/// recheck the prepared credential/session proof, bump
/// `credential_version`, stamp `password_set_at`, and revoke ALL sessions
/// for the identity (every business) so the caller must sign in again.
/// The caller holds `acquire_credential_lock_tx` first (lock order 1);
/// this takes the identities row lock (order 2) then sessions (order 4).
/// Returns the new credential version.
pub async fn change_managed_credential_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
    current_session_id: &str,
    proof: &VerifiedCredentialChange,
    notice: Option<&PasswordNotice>,
) -> Result<i32, AppError> {
    let row: Option<(String,i32,bool)> = sqlx::query_as(
        "SELECT password_hash,credential_version,is_active FROM kawave_control.identities WHERE identity_id=$1 FOR UPDATE")
        .bind(identity_id).fetch_optional(&mut **tx).await?;
    let Some((hash, version, true)) = row else {
        return Err(AppError::unauthenticated());
    };
    if proof.identity_id != identity_id
        || proof.credential_version != version
        || proof.previous_hash != hash
    {
        return Err(AppError::unauthenticated());
    }
    // Authentication may have completed before reset/revoke/member removal.
    // Recheck the presenter at the command's linearization point.
    let live: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM kawave_control.sessions s
         JOIN kawave_control.memberships m ON m.business_id=s.business_id AND m.identity_id=s.identity_id
         JOIN kawave_control.businesses b ON b.business_id=s.business_id
         WHERE s.session_id=$1 AND s.identity_id=$2 AND s.actor_user_id=$2
           AND s.credential_version=$3 AND s.membership_version=m.membership_version
           AND m.actor_user_id=$2 AND m.status='active' AND b.status='ready'
           AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp())")
        .bind(current_session_id).bind(identity_id).bind(version).fetch_one(&mut **tx).await?;
    if !live {
        return Err(AppError::unauthenticated());
    }
    let new_version: i32 = sqlx::query_scalar(
        "UPDATE kawave_control.identities SET password_hash=$2,credential_version=credential_version+1,
         password_set_at=clock_timestamp() WHERE identity_id=$1 RETURNING credential_version")
        .bind(identity_id).bind(&proof.new_hash).fetch_one(&mut **tx).await?;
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
        business_id: None,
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
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    #[ignore = "30 second forced KDF deadline; run serially in scheduled S1 slot"]
    async fn kdf_forced_maximum_saturation_timeout_and_cancel_recovery() {
        assert_eq!(kdf_available_permits(), KDF_MAX_CONCURRENT);
        let gate = std::sync::Arc::new((std::sync::Mutex::new(false), std::sync::Condvar::new()));
        struct Release(std::sync::Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>);
        impl Drop for Release {
            fn drop(&mut self) {
                *self.0.0.lock().unwrap() = true;
                self.0.1.notify_all();
            }
        }
        let release = Release(gate.clone());
        let entered = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..KDF_MAX_CONCURRENT {
            let (gate, entered) = (gate.clone(), entered.clone());
            handles.push(tokio::spawn(run_bounded_kdf(move || {
                entered.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let mut ready = gate.0.lock().unwrap();
                while !*ready {
                    ready = gate.1.wait(ready).unwrap();
                }
                drop(ready);
                hash_managed_password("held bounded KDF fixture password")
            })));
        }
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while entered.load(std::sync::atomic::Ordering::SeqCst) != KDF_MAX_CONCURRENT {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("four actual blocking workers enter");
        assert_eq!(kdf_available_permits(), 0);
        handles[0].abort(); // canceled request does not free active work's permit
        let start = std::time::Instant::now();
        let (hash, verify) = tokio::join!(
            hash_managed_password_async("fifth KDF cannot start yet".into()),
            verify_managed_bounded("no sixth KDF either".into(), None)
        );
        let hash_error = hash.unwrap_err();
        let verify_error = verify.unwrap_err();
        assert_eq!(hash_error.code, "pool_saturated");
        assert_eq!(verify_error.code, "pool_saturated");
        assert_eq!(
            hash_error.status,
            axum::http::StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            verify_error.status,
            axum::http::StatusCode::SERVICE_UNAVAILABLE
        );
        assert!(start.elapsed() >= std::time::Duration::from_secs(KDF_ACQUIRE_TIMEOUT_SECS));
        assert_eq!(kdf_available_permits(), 0);
        // Release every blocking worker before assertions can strand it.
        drop(release);
        for handle in handles {
            let _ = handle.await;
        }
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            while kdf_available_permits() != KDF_MAX_CONCURRENT {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("all KDF permits recover");
        assert!(
            hash_managed_password_async("post saturation fixture password".into())
                .await
                .is_ok()
        );
        assert_eq!(kdf_available_permits(), KDF_MAX_CONCURRENT);
    }
}

//! Google on a signed-in account: link from Profile, unlink, and set a
//! first password for a Google-only account.
//!
//! Every change runs under the identity's credential lock, then the
//! identity row lock, matching `docs/specs/platform.md`. Unlink and
//! password-set change how the person signs in, so they bump the
//! credential version and end every session, exactly like a password
//! change. Linking adds a method without removing one, so sessions stay.

use sqlx::{PgPool, Postgres, Transaction};

use crate::auth::credentials::{
    PasswordNotice, acquire_credential_lock_tx, enqueue_password_notice_tx,
    has_usable_password_hash, hash_managed_password_async, revoke_all_identity_sessions_tx,
};
use crate::auth::google::{
    ConsumedFlow, Failure, GoogleIdentity, consume_confirmation_tx, consume_fresh_sign_in_tx,
};
use crate::error::AppError;

/// How the person signs in today. Reported by `/api/auth/me`.
#[derive(Debug, Clone, Copy, serde::Serialize)]
pub struct SignInMethods {
    pub password: bool,
    pub google: bool,
}

pub async fn sign_in_methods(pool: &PgPool, identity_id: &str) -> Result<SignInMethods, AppError> {
    let row: Option<(bool, bool)> = sqlx::query_as(concat!(
        "SELECT ",
        crate::password_ready_sql!(""),
        ", EXISTS (SELECT 1 FROM kawave_control.identity_links l
                   WHERE l.identity_id = identities.identity_id AND l.provider = 'google')
           FROM kawave_control.identities WHERE identity_id = $1"
    ))
    .bind(identity_id)
    .fetch_optional(pool)
    .await?;
    let (password, google) = row.ok_or_else(AppError::unauthenticated)?;
    Ok(SignInMethods { password, google })
}

/// Proof for unlinking: the current password, or a Google confirmation.
pub enum UnlinkProof {
    Password(String),
    Google(String),
}

struct LockedIdentity {
    password_hash: String,
    password_ready: bool,
    credential_version: i32,
    google_subject: Option<String>,
}

/// Credential lock, then identity row lock. Inactive reads as signed out.
async fn lock_identity_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<LockedIdentity, AppError> {
    acquire_credential_lock_tx(tx, identity_id).await?;
    let row: Option<(String, bool, i32, bool)> = sqlx::query_as(concat!(
        "SELECT password_hash, ",
        crate::password_ready_sql!(""),
        ", credential_version, is_active
           FROM kawave_control.identities WHERE identity_id = $1 FOR UPDATE"
    ))
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((password_hash, password_ready, credential_version, true)) = row else {
        return Err(AppError::unauthenticated());
    };
    let google_subject: Option<String> = sqlx::query_scalar(
        "SELECT subject FROM kawave_control.identity_links
          WHERE identity_id = $1 AND provider = 'google'",
    )
    .bind(identity_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(LockedIdentity {
        password_hash,
        password_ready,
        credential_version,
        google_subject,
    })
}

/// The presenting session is still live for this identity at this
/// credential version (same rule as a password change).
async fn require_live_session_tx(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
    identity_id: &str,
    credential_version: i32,
) -> Result<(), AppError> {
    let live: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM kawave_control.sessions s
         JOIN kawave_control.memberships m ON m.business_id=s.business_id AND m.identity_id=s.identity_id
         JOIN kawave_control.businesses b ON b.business_id=s.business_id
         WHERE s.session_id=$1 AND s.identity_id=$2 AND s.actor_user_id=$2
           AND s.credential_version=$3 AND s.membership_version=m.membership_version
           AND m.actor_user_id=$2 AND m.status='active' AND b.status='ready'
           AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp())",
    )
    .bind(session_id)
    .bind(identity_id)
    .bind(credential_version)
    .fetch_one(&mut **tx)
    .await?;
    if live {
        Ok(())
    } else {
        Err(AppError::unauthenticated())
    }
}

/// Bump the credential version, end every session and outstanding
/// lifecycle link, as a credential change does.
async fn retire_credentials_tx(
    tx: &mut Transaction<'_, Postgres>,
    identity_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.identities SET credential_version = credential_version + 1
          WHERE identity_id = $1",
    )
    .bind(identity_id)
    .execute(&mut **tx)
    .await?;
    revoke_all_identity_sessions_tx(tx, identity_id).await?;
    sqlx::query(
        "UPDATE kawave_control.lifecycle_caps SET revoked_at = clock_timestamp()
         WHERE identity_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL",
    )
    .bind(identity_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Before a link flow starts: the person proves the current password.
/// Only accounts with a password link from Profile.
pub async fn verify_password_for_link(
    pool: &PgPool,
    identity_id: &str,
    current_password: &str,
) -> Result<(), AppError> {
    if current_password.is_empty() || current_password.len() > 2048 {
        return Err(AppError::unauthenticated());
    }
    let hash: Option<String> = sqlx::query_scalar(
        "SELECT password_hash FROM kawave_control.identities
          WHERE identity_id = $1 AND is_active",
    )
    .bind(identity_id)
    .fetch_optional(pool)
    .await?;
    let Some(hash) = hash.filter(|hash| has_usable_password_hash(hash)) else {
        return Err(AppError::unauthenticated());
    };
    if !crate::auth::credentials::verify_reentry_bounded(
        pool,
        &format!("identity:{identity_id}"),
        current_password.to_string(),
        hash,
    )
    .await?
    {
        return Err(AppError::unauthenticated());
    }
    Ok(())
}

/// Callback for a `link` flow: attach the verified Google account to the
/// identity that started it, if that session is still live. Any Google
/// email may be linked here; the password step-up already proved the
/// person. Nothing is overwritten.
pub async fn complete_link(
    pool: &PgPool,
    flow: &ConsumedFlow,
    google: &GoogleIdentity,
) -> Result<Result<(), Failure>, AppError> {
    let (Some(identity_id), Some(session_id)) =
        (flow.identity_id.as_deref(), flow.session_id.as_deref())
    else {
        return Ok(Err(Failure::Expired));
    };
    let mut tx = pool.begin().await?;
    let locked = match lock_identity_tx(&mut tx, identity_id).await {
        Ok(locked) => locked,
        Err(error) if error.is_auth_failure() => return Ok(Err(Failure::Expired)),
        Err(error) => return Err(error),
    };
    match require_live_session_tx(&mut tx, session_id, identity_id, locked.credential_version).await
    {
        Ok(()) => {}
        Err(error) if error.is_auth_failure() => return Ok(Err(Failure::Expired)),
        Err(error) => return Err(error),
    }
    match locked.google_subject.as_deref() {
        Some(subject) if subject == google.subject => return Ok(Ok(())),
        Some(_) => return Ok(Err(Failure::AlreadyLinked)),
        None => {}
    }
    if !crate::auth::google::insert_link_tx(&mut tx, identity_id, google).await? {
        return Ok(Err(Failure::AlreadyLinked));
    }
    tx.commit().await?;
    Ok(Ok(()))
}

/// Callback for a `confirm` flow: the Google account must be the one
/// linked to the identity that asked. The flow is already marked
/// verified; commands re-check the link when they spend it.
pub async fn check_confirmation_subject(
    pool: &PgPool,
    flow: &ConsumedFlow,
    google: &GoogleIdentity,
) -> Result<Result<(), Failure>, AppError> {
    let Some(identity_id) = flow.identity_id.as_deref() else {
        return Ok(Err(Failure::Expired));
    };
    let linked = crate::auth::google::linked_identity(pool, &google.subject).await?;
    if linked.as_deref() == Some(identity_id) {
        Ok(Ok(()))
    } else {
        Ok(Err(Failure::EmailMismatch))
    }
}

/// Disconnect Google. Refused while Google is the only way in. Ends every
/// session, so the caller signs in again with the password.
pub async fn unlink_google(
    pool: &PgPool,
    identity_id: &str,
    session_id: &str,
    proof: UnlinkProof,
) -> Result<(), AppError> {
    // Password work happens before any lock, then the hash is re-checked.
    let verified_hash = match &proof {
        UnlinkProof::Password(password) => {
            if password.is_empty() || password.len() > 2048 {
                return Err(AppError::unauthenticated());
            }
            let hash: Option<String> = sqlx::query_scalar(
                "SELECT password_hash FROM kawave_control.identities WHERE identity_id = $1",
            )
            .bind(identity_id)
            .fetch_optional(pool)
            .await?;
            let Some(hash) = hash.filter(|hash| has_usable_password_hash(hash)) else {
                return Err(no_password_conflict());
            };
            if !crate::auth::credentials::verify_reentry_bounded(
                pool,
                &format!("identity:{identity_id}"),
                password.clone(),
                hash.clone(),
            )
            .await?
            {
                return Err(AppError::unauthenticated());
            }
            Some(hash)
        }
        UnlinkProof::Google(confirmation) => {
            if !crate::auth::google::is_flow_id(confirmation) {
                return Err(AppError::unauthenticated());
            }
            None
        }
    };
    let mut tx = pool.begin().await?;
    let locked = lock_identity_tx(&mut tx, identity_id).await?;
    if locked.google_subject.is_none() {
        return Err(AppError::conflict(
            "Google is not connected to this account.",
        ));
    }
    if !locked.password_ready {
        return Err(no_password_conflict());
    }
    require_live_session_tx(&mut tx, session_id, identity_id, locked.credential_version).await?;
    match (&proof, verified_hash) {
        (UnlinkProof::Password(_), Some(hash)) if hash == locked.password_hash => {}
        (UnlinkProof::Google(confirmation), None) => {
            consume_confirmation_tx(&mut tx, confirmation, identity_id, session_id).await?;
        }
        _ => return Err(AppError::unauthenticated()),
    }
    sqlx::query(
        "DELETE FROM kawave_control.identity_links WHERE identity_id = $1 AND provider = 'google'",
    )
    .bind(identity_id)
    .execute(&mut *tx)
    .await?;
    retire_credentials_tx(&mut tx, identity_id).await?;
    tx.commit().await?;
    Ok(())
}

fn no_password_conflict() -> AppError {
    AppError::conflict("Set a password before you disconnect Google.")
}

fn password_exists_conflict() -> AppError {
    AppError::conflict("This account already has a password. Change it instead.")
}

/// What proves the person at this session wants a first password.
#[derive(Clone, Copy)]
pub enum FirstPasswordProof<'a> {
    /// A Google confirmation from this session.
    Google(&'a str),
    /// This session came from a Google sign-in, sign-up or invite within
    /// `FRESH_SIGN_IN_WINDOW_SECS`.
    FreshSignIn,
}

/// First password for a Google-only account. Ends every session; returns
/// the Google subject so the caller can sign this browser in again.
pub async fn set_first_password(
    pool: &PgPool,
    identity_id: &str,
    session_id: &str,
    new_password: &str,
    proof: FirstPasswordProof<'_>,
    notice: Option<&PasswordNotice>,
) -> Result<String, AppError> {
    if let FirstPasswordProof::Google(confirmation) = proof
        && !crate::auth::google::is_flow_id(confirmation)
    {
        return Err(AppError::unauthenticated());
    }
    // Cheap lock-free read first (AUTH-3): an account that already has a
    // password, or has no Google link, is refused before any hashing. The
    // locked recheck below stays the authority.
    let methods = sign_in_methods(pool, identity_id).await?;
    if methods.password {
        return Err(password_exists_conflict());
    }
    if !methods.google {
        return Err(AppError::unauthenticated());
    }
    let new_hash = hash_managed_password_async(new_password.to_string()).await?;
    let mut tx = pool.begin().await?;
    let locked = lock_identity_tx(&mut tx, identity_id).await?;
    if locked.password_ready {
        return Err(password_exists_conflict());
    }
    require_live_session_tx(&mut tx, session_id, identity_id, locked.credential_version).await?;
    match proof {
        FirstPasswordProof::Google(confirmation) => {
            consume_confirmation_tx(&mut tx, confirmation, identity_id, session_id).await?
        }
        FirstPasswordProof::FreshSignIn => {
            consume_fresh_sign_in_tx(&mut tx, identity_id, session_id).await?
        }
    }
    let subject = locked
        .google_subject
        .ok_or_else(AppError::unauthenticated)?;
    sqlx::query(
        "UPDATE kawave_control.identities
            SET password_hash = $2, password_set_at = clock_timestamp()
          WHERE identity_id = $1",
    )
    .bind(identity_id)
    .bind(&new_hash)
    .execute(&mut *tx)
    .await?;
    retire_credentials_tx(&mut tx, identity_id).await?;
    if let Some(notice) = notice {
        enqueue_password_notice_tx(&mut tx, notice).await?;
    }
    tx.commit().await?;
    Ok(subject)
}

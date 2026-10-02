//! C1 managed session authority: eligibility-gated email login issuance,
//! sanitized own-session views, authorized business switching, and the
//! transactional core of self-service password change.
//!
//! All directory writes use qualified `kawave_control.*` SQL on the control
//! pool; tenant pools are lease-pinned and used read-only for the actor
//! projection recheck. Raw tokens, hashes, keys and CSRF values never leave
//! this module except as HttpOnly cookies / header echoes owned by the HTTP
//! layer. Schemas, pools and roles are server-derived, never client input.

use serde::Serialize;
use sqlx::PgPool;

use crate::auth::credentials::{
    PasswordNotice, acquire_credential_lock_tx, change_managed_credential_tx, is_email_identifier,
    normalize_email, validate_email_shape, verify_managed_or_dummy_async,
};
use crate::auth::rate_limit::{check_login_allowed, clear_login_failures, record_login_failure};
use crate::auth::session::{NewSession, csrf_cookie, hash_token, random_token, session_cookie};
use crate::error::AppError;
use crate::ids::new_id;
use crate::tenancy::{CanonicalRole, ManagedSessionMeta};

/// Eligibility snapshot for one identity + business login attempt.
pub struct ManagedLoginTarget {
    pub identity_id: String,
    pub business_id: String,
    pub actor_user_id: String,
    pub display_name: String,
    pub email_normalized: String,
    pub password_hash: String,
    pub credential_version: i32,
    pub membership_version: i32,
    pub canonical_role: CanonicalRole,
}

/// Resolve the managed login target for a normalized email and an optional
/// explicitly requested business. Returns `None` (generic failure, no
/// reason) for unknown/ineligible identities or unauthorized businesses.
/// Email identifiers never consult the legacy user table.
pub async fn find_managed_login_target(
    control: &PgPool,
    email_normalized: &str,
    business_id: Option<&str>,
) -> Result<Option<ManagedLoginTarget>, AppError> {
    let ident: Option<(String, String, String, bool, i32, bool)> = sqlx::query_as(
        "SELECT identity_id, display_name, password_hash, is_active,
                credential_version,
                (password_hash <> '' AND password_hash <> '!') AS password_ready
         FROM kawave_control.identities
         WHERE email_normalized = $1",
    )
    .bind(email_normalized)
    .fetch_optional(control)
    .await?;
    let Some((identity_id, display_name, password_hash, active, cred_ver, pwd_ready)) = ident
    else {
        return Ok(None);
    };
    // Verified + password-ready + active, else generic miss (no oracle).
    let verified: Option<bool> = sqlx::query_scalar(
        "SELECT (email_verified_at IS NOT NULL AND password_set_at IS NOT NULL)
         FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(&identity_id)
    .fetch_optional(control)
    .await?
    .flatten();
    if !active || !pwd_ready || verified != Some(true) {
        return Ok(None);
    }
    // Candidate active memberships in ready businesses only.
    let mut members: Vec<(String, String, i32, String, String, String)> = sqlx::query_as(
        "SELECT m.business_id, m.canonical_role, m.membership_version, m.actor_user_id,
                b.display_name, b.status
         FROM kawave_control.memberships m
         JOIN kawave_control.businesses b ON b.business_id = m.business_id
         WHERE m.identity_id = $1 AND m.status = 'active'
         ORDER BY m.created_at",
    )
    .bind(&identity_id)
    .fetch_all(control)
    .await?;
    members.retain(|row| row.5 == "ready");
    if members.is_empty() {
        return Ok(None);
    }
    // Unauthorized business selection is a normal authentication miss
    // (None): the caller routes it through the common dummy-verification
    // and failure-recording path, so eligible accounts stay indistinguishable
    // from unknown ones.
    let chosen = match business_id {
        Some(requested) => match members.into_iter().find(|row| row.0 == requested) {
            Some(row) => row,
            None => return Ok(None),
        },
        None => match members.into_iter().next() {
            Some(row) => row,
            None => return Ok(None),
        },
    };
    // Actor binding: membership actor must equal the full identity id
    // (same invariant as directory session lookup).
    if chosen.3 != identity_id {
        return Ok(None);
    }
    let role = CanonicalRole::parse(&chosen.1).map_err(|_| AppError::unauthenticated())?;
    Ok(Some(ManagedLoginTarget {
        identity_id,
        business_id: chosen.0,
        actor_user_id: chosen.3,
        display_name,
        email_normalized: email_normalized.to_string(),
        password_hash,
        credential_version: cred_ver,
        membership_version: chosen.2,
        canonical_role: role,
    }))
}

/// Managed login: throttle + dummy-verification cover, eligibility,
/// password check, then version-bound session issuance under the canonical
/// credential lock. Every failure path returns generic `unauthenticated`
/// (or `rate_limited`); nothing distinguishes unknown / ineligible /
/// wrong-password / wrong-business.
pub async fn managed_login(
    control: &PgPool,
    tenant_registry: &std::sync::Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    throttle_key: &str,
    identifier: &str,
    password: &str,
    business_id: Option<&str>,
    ttl: std::time::Duration,
) -> Result<(NewSession, ManagedLoginTarget, String), AppError> {
    check_login_allowed(control, throttle_key).await?;
    // Failure recording propagates: the eighth failure in the window
    // surfaces `rate_limited` (429) and persistence failures surface
    // instead of being masked as generic misses.
    let fail = async |control: &PgPool, throttle_key: &str| -> AppError {
        if let Err(error) = record_login_failure(control, throttle_key).await {
            return error;
        }
        AppError::unauthenticated()
    };
    if !is_email_identifier(identifier) {
        verify_managed_or_dummy_async(password.to_string(), None).await;
        return Err(fail(control, throttle_key).await);
    }
    let email = normalize_email(identifier);
    if validate_email_shape(&email).is_err() {
        verify_managed_or_dummy_async(password.to_string(), None).await;
        return Err(fail(control, throttle_key).await);
    }
    let target = find_managed_login_target(control, &email, business_id).await?;
    let Some(target) = target else {
        verify_managed_or_dummy_async(password.to_string(), None).await;
        return Err(fail(control, throttle_key).await);
    };
    if !verify_managed_or_dummy_async(password.to_string(), Some(target.password_hash.clone()))
        .await
    {
        return Err(fail(control, throttle_key).await);
    }
    // Projection recheck on the lease-pinned tenant pool (read-only): the
    // local actor must exist, be active, and carry the mapped domain role.
    // A B-business lease for an A-business session fails here by binding.
    let lease = tenant_registry
        .acquire(control, base, &target.business_id)
        .await
        .map_err(|error| {
            if error.is_auth_failure() {
                AppError::unauthenticated()
            } else {
                error
            }
        })?;
    let actor: Option<(String, bool)> =
        sqlx::query_as("SELECT role, is_active FROM users WHERE id = $1")
            .bind(&target.actor_user_id)
            .fetch_optional(lease.pool())
            .await?;
    match actor {
        Some((role, true)) if role == target.canonical_role.domain_alias() => {}
        _ => {
            verify_managed_or_dummy_async(password.to_string(), None).await;
            return Err(fail(control, throttle_key).await);
        }
    }
    let issued = issue_managed_session(control, &target, &target.password_hash, ttl)
        .await
        .map_err(|error| {
            // Issuance recheck failure (concurrent change/reset) is generic;
            // infrastructure failures propagate with their own status.
            if error.is_auth_failure() {
                AppError::unauthenticated()
            } else {
                error
            }
        })?;
    clear_login_failures(control, throttle_key).await?;
    Ok((issued.session, target, issued.csrf))
}

pub struct IssuedManaged {
    pub session: NewSession,
    pub csrf: String,
}
/// Directory own-session row: (session, business, created, expires, seen).
type OwnSessionRow = (
    String,
    String,
    chrono::DateTime<chrono::Utc>,
    chrono::DateTime<chrono::Utc>,
    chrono::DateTime<chrono::Utc>,
);

/// Version-bound issuance: under the canonical credential lock, recheck the
/// live hash + both versions, then insert the directory session in the same
/// transaction. A concurrent change/reset that bumped the version or revoked
/// sessions fails here instead of minting a post-revocation session.
pub async fn issue_managed_session(
    control: &PgPool,
    target: &ManagedLoginTarget,
    expected_password_hash: &str,
    ttl: std::time::Duration,
) -> Result<IssuedManaged, AppError> {
    let mut tx = control.begin().await?;
    acquire_credential_lock_tx(&mut tx, &target.identity_id).await?;
    let live: Option<(String, i32, bool)> = sqlx::query_as(
        "SELECT password_hash, credential_version, is_active
         FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(&target.identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((live_hash, live_cred, live_active)) = live else {
        return Err(AppError::unauthenticated());
    };
    if !live_active || live_hash != expected_password_hash || live_cred != target.credential_version
    {
        return Err(AppError::unauthenticated());
    }
    let member: Option<(String, i32)> = sqlx::query_as(
        "SELECT canonical_role, membership_version
         FROM kawave_control.memberships
         WHERE business_id = $1 AND identity_id = $2 AND status = 'active'",
    )
    .bind(&target.business_id)
    .bind(&target.identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((live_role, live_mem)) = member else {
        return Err(AppError::unauthenticated());
    };
    if live_role != target.canonical_role.as_str() || live_mem != target.membership_version {
        return Err(AppError::unauthenticated());
    }
    if live_hash.is_empty() || live_hash == "!" {
        return Err(AppError::unauthenticated());
    }
    let session_id = new_id();
    let raw_token = random_token();
    let csrf_token = random_token();
    crate::tenancy::register_managed_session_tx(
        &mut tx,
        &session_id,
        &hash_token(&raw_token),
        &csrf_token,
        &target.identity_id,
        &target.business_id,
        &target.actor_user_id,
        target.credential_version,
        target.membership_version,
        ttl,
    )
    .await?;
    tx.commit().await?;
    Ok(IssuedManaged {
        session: NewSession {
            session_id,
            raw_token,
            csrf_token: csrf_token.clone(),
        },
        csrf: csrf_token,
    })
}

/// Sanitized own-session view. No token hashes, CSRF values, password
/// hashes, keys or capabilities.
#[derive(Debug, Clone, Serialize)]
pub struct OwnSessionView {
    pub session_id: String,
    pub business_id: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub expires_at: chrono::DateTime<chrono::Utc>,
    pub last_seen_at: chrono::DateTime<chrono::Utc>,
    pub current: bool,
}

pub async fn list_own_sessions(
    control: &PgPool,
    identity_id: &str,
    current_session_id: &str,
) -> Result<Vec<OwnSessionView>, AppError> {
    let rows: Vec<OwnSessionRow> = sqlx::query_as(
        "SELECT session_id, business_id, created_at, expires_at, last_seen_at
             FROM kawave_control.sessions
             WHERE identity_id = $1 AND revoked_at IS NULL AND expires_at > now()
             ORDER BY created_at DESC",
    )
    .bind(identity_id)
    .fetch_all(control)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(session_id, business_id, created_at, expires_at, last_seen_at)| {
                let current = session_id == current_session_id;
                OwnSessionView {
                    session_id,
                    business_id,
                    created_at,
                    expires_at,
                    last_seen_at,
                    current,
                }
            },
        )
        .collect())
}

/// Revoke one own session (ownership filter on session id + identity).
/// Revoking the current session is allowed; the caller clears cookies.
pub async fn revoke_own_session(
    control: &PgPool,
    identity_id: &str,
    session_id: &str,
) -> Result<bool, AppError> {
    let owned: Option<String> = sqlx::query_scalar(
        "SELECT session_id FROM kawave_control.sessions
         WHERE session_id = $1 AND identity_id = $2 AND revoked_at IS NULL",
    )
    .bind(session_id)
    .bind(identity_id)
    .fetch_optional(control)
    .await?;
    if owned.is_none() {
        return Ok(false);
    }
    crate::tenancy::revoke_managed_session(control, session_id).await?;
    Ok(true)
}

/// Authorized business view: server-derived membership + business rows.
/// No schema names, pools, versions or hashes.
#[derive(Debug, Clone, Serialize)]
pub struct AuthorizedBusinessView {
    pub business_id: String,
    pub display_name: String,
    pub role: String,
}

pub async fn list_authorized_businesses(
    control: &PgPool,
    identity_id: &str,
) -> Result<Vec<AuthorizedBusinessView>, AppError> {
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT m.business_id, b.display_name, m.canonical_role
         FROM kawave_control.memberships m
         JOIN kawave_control.businesses b ON b.business_id = m.business_id
         WHERE m.identity_id = $1 AND m.status = 'active' AND b.status = 'ready'
         ORDER BY m.created_at",
    )
    .bind(identity_id)
    .fetch_all(control)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(business_id, display_name, role)| AuthorizedBusinessView {
            business_id,
            display_name,
            role,
        })
        .collect())
}

/// Switch result: fresh tenant-bound session material for cookie rotation.
pub struct SwitchedSession {
    pub raw_token: String,
    pub csrf_token: String,
    pub meta: ManagedSessionMeta,
}

/// Authorized business switch: verify the target membership, revoke the
/// presenting session, and issue a fresh session bound to the target
/// business at its current versions. Old session + CSRF die with the
/// rotation; the caller sets the new cookies.
///
/// Lock order: credential advisory lock (position 1) → presenter session
/// row + identity/membership rows (positions 2–4) → replacement insert.
/// The presenter is revalidated INSIDE the locked transaction against the
/// live identity (ownership, unrevoked, unexpired on live `clock_timestamp()`, credential version) and
/// its original membership/business/actor/version authority; the revoke is
/// a conditional single-row transition (zero affected rows = authorization
/// failure, never success). No usable token leaves before commit.
/// Application tenancy only: isolation comes from server-resolved directory
/// rows and schema-pinned pools, not a PostgreSQL privilege boundary.
pub async fn switch_business(
    control: &PgPool,
    tenant_registry: &std::sync::Arc<crate::tenancy::TenantRegistry>,
    base: &sqlx::postgres::PgConnectOptions,
    identity_id: &str,
    current_session_id: &str,
    target_business_id: &str,
    ttl: std::time::Duration,
) -> Result<SwitchedSession, AppError> {
    // Direct membership check for the requested business (no role input).
    let member: Option<(String, i32, String)> = sqlx::query_as(
        "SELECT m.canonical_role, m.membership_version, m.actor_user_id
         FROM kawave_control.memberships m
         JOIN kawave_control.businesses b ON b.business_id = m.business_id
         WHERE m.business_id = $1 AND m.identity_id = $2
           AND m.status = 'active' AND b.status = 'ready'",
    )
    .bind(target_business_id)
    .bind(identity_id)
    .fetch_optional(control)
    .await?;
    let Some((role_str, _mem_ver, actor)) = member else {
        return Err(AppError::forbidden());
    };
    if actor != identity_id {
        return Err(AppError::forbidden());
    }
    let role = CanonicalRole::parse(&role_str).map_err(|_| AppError::forbidden())?;
    let ident: Option<(String, i32, bool)> = sqlx::query_as(
        "SELECT password_hash, credential_version, is_active
         FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity_id)
    .fetch_optional(control)
    .await?;
    let Some((stored_hash, cred_ver, active)) = ident else {
        return Err(AppError::forbidden());
    };
    if !active || stored_hash.is_empty() || stored_hash == "!" {
        return Err(AppError::forbidden());
    }
    // Projection recheck on the TARGET lease (never the presenting pool).
    let lease = tenant_registry
        .acquire(control, base, target_business_id)
        .await
        .map_err(|error| {
            if error.is_auth_failure() {
                AppError::forbidden()
            } else {
                error
            }
        })?;
    let actor_row: Option<(String, bool)> =
        sqlx::query_as("SELECT role, is_active FROM users WHERE id = $1")
            .bind(&actor)
            .fetch_optional(lease.pool())
            .await?;
    match actor_row {
        Some((r, true)) if r == role.domain_alias() => {}
        _ => return Err(AppError::forbidden()),
    }
    // Rotate under the credential lock: revalidate the presenter against
    // live rows, atomically revoke exactly that owned session, then issue
    // the target-bound replacement. Any mismatch rolls back with no token.
    let mut tx = control.begin().await?;
    acquire_credential_lock_tx(&mut tx, identity_id).await?;
    // Live identity version first: the presenter must sit on it.
    let live_cred: Option<i32> = sqlx::query_scalar(
        "SELECT credential_version FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    if live_cred != Some(cred_ver) {
        return Err(AppError::unauthenticated());
    }
    // Presenter authority: owned by this identity, unrevoked, unexpired on
    // the LIVE database clock, on the live credential version. Snapshot,
    // never trusted input. `clock_timestamp()` (not frozen `now()`) because
    // this transaction began before the credential-lock wait. `FOR UPDATE`
    // takes the presenter row lock before the final live-clock authority
    // check, so row-lock waiting cannot validate an earlier stale time.
    let presenter: Option<(String, String, String, i32, i32)> = sqlx::query_as(
        "SELECT identity_id, business_id, actor_user_id,
                credential_version, membership_version
         FROM kawave_control.sessions
         WHERE session_id = $1 AND revoked_at IS NULL
           AND expires_at > clock_timestamp()
         FOR UPDATE",
    )
    .bind(current_session_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((sess_ident, sess_biz, sess_actor, sess_cred, sess_mem)) = presenter else {
        return Err(AppError::unauthenticated());
    };
    if sess_ident != identity_id || sess_actor != identity_id || sess_cred != cred_ver {
        return Err(AppError::unauthenticated());
    }
    // Original membership/business/actor/version authority for the presenter.
    let origin: Option<(String, i32, String)> = sqlx::query_as(
        "SELECT m.canonical_role, m.membership_version, m.actor_user_id
         FROM kawave_control.memberships m
         JOIN kawave_control.businesses b ON b.business_id = m.business_id
         WHERE m.business_id = $1 AND m.identity_id = $2
           AND m.status = 'active' AND b.status = 'ready'",
    )
    .bind(&sess_biz)
    .bind(identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((_, origin_mem, origin_actor)) = origin else {
        return Err(AppError::unauthenticated());
    };
    if origin_actor != identity_id || origin_mem != sess_mem {
        return Err(AppError::unauthenticated());
    }
    // Target membership rechecked under the same lock (versions current).
    let live_target: Option<(String, i32, String)> = sqlx::query_as(
        "SELECT m.canonical_role, m.membership_version, m.actor_user_id
         FROM kawave_control.memberships m
         JOIN kawave_control.businesses b ON b.business_id = m.business_id
         WHERE m.business_id = $1 AND m.identity_id = $2
           AND m.status = 'active' AND b.status = 'ready'",
    )
    .bind(target_business_id)
    .bind(identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((live_role_str, live_mem_ver, live_actor)) = live_target else {
        return Err(AppError::forbidden());
    };
    if live_actor != identity_id {
        return Err(AppError::forbidden());
    }
    let live_role = CanonicalRole::parse(&live_role_str).map_err(|_| AppError::forbidden())?;
    // Conditional single-row transition on the live clock: zero affected
    // rows (concurrent revoke/change, or expiry between the row-locked read
    // and this consume) is failure, not success. The predicate repeats
    // presenter ID + ownership, unrevoked, unexpired-at-live-clock, and the
    // live credential version, so an expired presenter can never be
    // consumed even if the earlier read raced the clock.
    let revoked = sqlx::query(
        "UPDATE kawave_control.sessions SET revoked_at = clock_timestamp()
         WHERE session_id = $1 AND identity_id = $2 AND revoked_at IS NULL
           AND expires_at > clock_timestamp() AND credential_version = $3",
    )
    .bind(current_session_id)
    .bind(identity_id)
    .bind(cred_ver)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if revoked != 1 {
        return Err(AppError::unauthenticated());
    }
    let session_id = new_id();
    let raw_token = random_token();
    let csrf_token = random_token();
    crate::tenancy::register_managed_session_tx(
        &mut tx,
        &session_id,
        &hash_token(&raw_token),
        &csrf_token,
        identity_id,
        target_business_id,
        &live_actor,
        cred_ver,
        live_mem_ver,
        ttl,
    )
    .await?;
    tx.commit().await?;
    let (role, actor, mem_ver) = (live_role, live_actor, live_mem_ver);
    Ok(SwitchedSession {
        raw_token,
        csrf_token: csrf_token.clone(),
        meta: ManagedSessionMeta {
            session_id,
            identity_id: identity_id.to_string(),
            business_id: target_business_id.to_string(),
            actor_user_id: actor,
            canonical_role: role,
            credential_version: cred_ver,
            membership_version: mem_ver,
        },
    })
}

/// Self-service managed password change core: credential-locked replace +
/// all-session revocation. The caller clears cookies (sign in again).
/// `notice` carries the sealed-mail context when delivery is configured;
/// `None` (disabled mail, e.g. legacy change) queues nothing and reports
/// nothing falsely.
pub async fn change_managed_password(
    control: &PgPool,
    identity_id: &str,
    current_session_id: &str,
    current_password: &str,
    new_password: &str,
    notice: Option<&PasswordNotice>,
) -> Result<(), AppError> {
    let proof = crate::auth::credentials::prepare_credential_change(
        control,
        identity_id,
        current_password,
        new_password,
    )
    .await?;
    let mut tx = control.begin().await?;
    acquire_credential_lock_tx(&mut tx, identity_id).await?;
    change_managed_credential_tx(&mut tx, identity_id, current_session_id, &proof, notice).await?;
    tx.commit().await?;
    Ok(())
}

/// Cookie pair for a freshly issued managed session.
pub fn managed_session_cookies(
    raw_token: &str,
    csrf_token: &str,
    max_age: i64,
    secure: bool,
) -> [axum_extra::extract::cookie::Cookie<'static>; 2] {
    [
        session_cookie(raw_token, max_age, secure),
        csrf_cookie(csrf_token, max_age, secure),
    ]
}

/// Throttle key for managed login: IP + normalized email.
pub fn managed_throttle_key(ip: Option<std::net::IpAddr>, email_normalized: &str) -> String {
    let ip = ip
        .map(|addr| addr.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    format!("{ip}\n{}", email_normalized.to_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_throttle_key_lowercases_email() {
        let key = managed_throttle_key(None, "Fixture@Example.com");
        assert!(key.ends_with("fixture@example.com"));
        assert!(key.starts_with("unknown\n"));
    }

    #[test]
    fn session_view_serializes_without_secrets() {
        let view = OwnSessionView {
            session_id: "s".into(),
            business_id: "b".into(),
            created_at: chrono::Utc::now(),
            expires_at: chrono::Utc::now(),
            last_seen_at: chrono::Utc::now(),
            current: true,
        };
        let rendered = serde_json::to_value(&view).unwrap();
        assert!(rendered.get("token_hash").is_none());
        assert!(rendered.get("csrf_token").is_none());
        assert!(rendered.get("password_hash").is_none());
        assert_eq!(rendered["current"], true);
    }
}

//! C1 credential/session HTTP authority.
//!
//! `POST /api/auth/login` keeps the existing `{username,password}` slot:
//! identifiers containing `@` take the canonical-email (managed) path and
//! never fall through to legacy username login; all other identifiers keep
//! the private legacy path with existing passwords. An optional
//! `business_id` selects among several active memberships; when omitted the
//! earliest active membership is used and the caller can list/switch after.
//!
//! New C1 endpoints (typed contracts in `docs/api.md`):
//!
//! * `GET /api/auth/me` — backward-compatible `{id,username,role}` plus
//!   `identity` / `current_business` / `onboarding` metadata. Legacy
//!   sessions are never reported email-verified; onboarding stays
//!   explicitly incomplete (lane D owns it).
//! * `GET /api/auth/sessions` + `DELETE /api/auth/sessions/{id}` —
//!   sanitized own-session listing/revocation (no hashes, tokens, CSRF).
//!   `POST /api/auth/sessions/sign-out-others` ends every other sign-in.
//! * `GET /api/auth/businesses` + `POST /api/auth/switch` — authorized
//!   business list and rotation to a tenant-bound session + CSRF.
//!   `POST /api/auth/businesses` starts another shop owned by the caller.
//! * `GET /api/auth/businesses/{id}/logo` — the logo of one of those shops,
//!   so the shop menu shows each shop as itself.
//! * `POST /api/auth/password-change` — `{current_password,new_password}`,
//!   Origin + CSRF enforced, revokes every own session and clears cookies
//!   so the caller signs in again.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use axum_extra::extract::CookieJar;
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::credentials::{
    is_email_identifier, normalize_email, validate_managed_password, verify_managed_or_dummy_async,
};
use crate::auth::extract::{AllowAccessPending, AllowPasswordPending, AuthUser, ClientIp, Role};
use crate::auth::managed::{
    is_authorized_business, list_authorized_businesses, list_own_sessions, managed_login,
    managed_session_cookies, managed_throttle_key, revoke_other_own_sessions, revoke_own_session,
};
use crate::auth::rate_limit::{
    clear_login_failures, give_back_if_busy, login_address_key, release_login_attempt,
    reserve_login_address, reserve_login_attempt, server_was_busy, throttle_key,
};
use crate::auth::session::{
    clear_session_cookies, create_session, csrf_cookie, revoke_session, session_cookie,
};
use crate::db::require_pool;
use crate::domain::settings::ShopLocation;
use crate::domain::users::find_user_by_username;
use crate::error::AppError;
use crate::http::document_delivery::DocumentDeliveryDependencies;

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub business_id: Option<String>,
    /// Authenticator or recovery code, sent again with the password once
    /// the first attempt answered `two_factor_required`.
    #[serde(default)]
    pub code: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct IdentityMeta {
    pub kind: &'static str,
    pub email: Option<String>,
    pub email_verified: bool,
    pub display_name: Option<String>,
    /// How this person signs in: password, Google, or both.
    pub sign_in: crate::auth::google_account::SignInMethods,
}

#[derive(Debug, Serialize)]
pub struct CurrentBusinessMeta {
    pub business_id: String,
    pub display_name: Option<String>,
    /// The shop is waiting for the product owner's approval, or was
    /// declined (`docs/specs/platform.md`, Shop access).
    pub access_pending: bool,
    /// Set when Khanect declined the shop: the reason, and whether the
    /// owner may still fix the setup and ask again.
    pub access_declined: Option<AccessDeclined>,
    /// Where the shop is: dates, times and amounts follow it
    /// (`docs/policies.md`, Shop location).
    pub location: ShopLocation,
    /// Record tables open with only the name column (0107).
    pub starts_empty: bool,
}

#[derive(Debug, Serialize)]
pub struct AccessDeclined {
    pub reason: String,
    pub declined_at: chrono::DateTime<chrono::Utc>,
    pub can_ask_again: bool,
}

/// Current business name and access state from the control plane, with the
/// shop location from its settings.
async fn current_business_meta(
    control: &sqlx::PgPool,
    business_id: &str,
    settings: &crate::domain::settings::ShopSettings,
) -> Result<CurrentBusinessMeta, AppError> {
    type MetaRow = (
        String,
        bool,
        Option<String>,
        Option<chrono::DateTime<chrono::Utc>>,
        i32,
    );
    let row: Option<MetaRow> = sqlx::query_as(
        "SELECT display_name, access_status <> 'approved',
                CASE WHEN access_status = 'declined' THEN access_decline_reason END,
                access_declined_at, access_rerequest_count
         FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_optional(control)
    .await?;
    let (display_name, access_pending, access_declined) = match row {
        Some((name, pending, reason, declined_at, asked_again)) => {
            let declined = reason
                .zip(declined_at)
                .map(|(reason, declined_at)| AccessDeclined {
                    reason,
                    declined_at,
                    can_ask_again: asked_again < crate::auth::shop_access::MAX_REREQUESTS,
                });
            (Some(name), pending, declined)
        }
        None => (None, false, None),
    };
    Ok(CurrentBusinessMeta {
        business_id: business_id.to_string(),
        display_name,
        access_pending,
        access_declined,
        location: ShopLocation::from(settings),
        starts_empty: settings.starts_empty,
    })
}

#[derive(Debug, Serialize)]
pub struct OnboardingMeta {
    /// Saved business configuration completion; no operational certification.
    pub complete: bool,
    pub managed: bool,
}

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub id: String,
    pub username: String,
    pub role: Role,
    pub job: crate::auth::job::Job,
    pub capabilities: Vec<crate::auth::capabilities::Capability>,
    pub business_context: crate::auth::business_context::BusinessContext,
    pub identity: IdentityMeta,
    pub current_business: CurrentBusinessMeta,
    pub onboarding: OnboardingMeta,
    /// False when this deployment has document email off: screens hide
    /// "send by email", payment reminders and quote sending (BE-19).
    pub document_delivery_enabled: bool,
}

pub async fn login(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Extension(delivery): Extension<DocumentDeliveryDependencies>,
    jar: CookieJar,
    Json(body): Json<LoginRequest>,
) -> Result<Response, AppError> {
    let identifier = body.username.trim();
    if identifier.is_empty() || body.password.is_empty() {
        return Err(AppError::validation("Enter your username and password."));
    }
    // Per-address limit across every username (BE-10), on the control pool
    // so all shops share one bucket per address. Only a real visitor's
    // address has a key (`login_address_key`).
    let address = match (&state.control, login_address_key(ip)) {
        (crate::db::DatabaseState::Configured(control), Some(key)) => Some((control.clone(), key)),
        _ => None,
    };
    if let Some((control, key)) = &address {
        reserve_login_address(control, key).await?;
    }
    // Canonical email identifiers take the managed path exclusively and
    // never consult the legacy user table.
    let result = if is_email_identifier(identifier) {
        managed_login_response(state, ip, jar, body, delivery.delivery_enabled).await
    } else {
        legacy_login_response(state, ip, jar, &body, delivery.delivery_enabled).await
    };
    // Only a judged wrong guess counts against the address: a sign-in that
    // works, a right password waiting for its code, an account already
    // locked by its own limit (no password judged) or a busy server gives
    // the attempt back.
    if let Some((control, key)) = &address {
        let judged_miss = match &result {
            Ok(_) => false,
            Err(error) => {
                !server_was_busy(error)
                    && error.code != "two_factor_required"
                    && error.code != "rate_limited"
            }
        };
        if !judged_miss && let Err(error) = release_login_attempt(control, key).await {
            tracing::warn!(code = error.code, "login address give-back failed");
        }
    }
    result
}

async fn legacy_login_response(
    state: AppState,
    ip: Option<std::net::IpAddr>,
    jar: CookieJar,
    body: &LoginRequest,
    document_delivery_enabled: bool,
) -> Result<Response, AppError> {
    let pool = require_pool(&state.database)?;
    let username = body.username.trim();
    let key = throttle_key(ip, username);
    // Reserve the attempt atomically before any password work: a parallel
    // burst cannot all pass a stale count.
    reserve_login_attempt(pool, &key).await?;

    let found = find_user_by_username(pool, username).await?;
    let (user, hash) = match &found {
        Some((user, hash)) if user.is_active => (Some(user), Some(hash.as_str())),
        _ => (None, None),
    };
    // Argon2 runs on the blocking pool behind the shared KDF permit so a
    // login flood cannot stall the async runtime. Saturation answers 503
    // and gives the attempt back: a busy checker judged nothing.
    let ok =
        match verify_managed_or_dummy_async(body.password.clone(), hash.map(str::to_owned)).await {
            Ok(ok) => ok,
            Err(error) => return Err(give_back_if_busy(pool, &[&key], error).await),
        };
    if !ok {
        tracing::info!("login failed");
        return Err(AppError::unauthenticated());
    }
    let user = user.ok_or_else(AppError::unauthenticated)?;
    let stored_hash = hash.ok_or_else(AppError::unauthenticated)?;
    crate::auth::two_factor::check_sign_in(
        pool,
        crate::auth::two_factor::FactorOwner::Legacy(&user.id),
        body.code.as_deref(),
    )
    .await?;
    clear_login_failures(pool, &key).await?;
    let session = create_session(pool, &user.id, state.session_ttl, stored_hash).await?;
    let max_age = state.session_ttl.as_secs() as i64;
    let jar = jar
        .add(session_cookie(
            &session.raw_token,
            max_age,
            state.cookie_secure,
        ))
        .add(csrf_cookie(
            &session.csrf_token,
            max_age,
            state.cookie_secure,
        ));
    let (job, overrides) = crate::domain::staff_permissions::load_access(pool, &user.id).await?;
    let body = Json(MeResponse {
        document_delivery_enabled,
        id: user.id.clone(),
        username: user.username.clone(),
        role: user.role,
        business_context: crate::auth::business_context::BusinessContext::legacy(
            &user.id,
            &session.session_id,
            user.role,
        ),
        job,
        capabilities: crate::auth::capabilities::Capability::effective_for(job, &overrides),
        identity: IdentityMeta {
            kind: "legacy",
            email: None,
            email_verified: false,
            display_name: None,
            sign_in: crate::auth::google_account::SignInMethods {
                password: true,
                google: false,
            },
        },
        current_business: CurrentBusinessMeta {
            business_id: crate::tenancy::LEGACY_BUSINESS_ID.to_string(),
            display_name: None,
            access_pending: false,
            access_declined: None,
            location: ShopLocation::from(&crate::domain::settings::get_settings(pool).await?),
            starts_empty: false,
        },
        onboarding: OnboardingMeta {
            complete: false,
            managed: false,
        },
    });
    Ok((StatusCode::OK, jar, body).into_response())
}

async fn managed_login_response(
    state: AppState,
    ip: Option<std::net::IpAddr>,
    jar: CookieJar,
    body: LoginRequest,
    document_delivery_enabled: bool,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?.clone();
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::unauthenticated)?;
    let email = normalize_email(body.username.trim());
    let key = managed_throttle_key(ip, &email);
    let business_id = body.business_id.as_deref();
    let (session, target, _csrf) = managed_login(
        &control,
        &state.tenants,
        &base,
        &key,
        body.username.trim(),
        &body.password,
        body.code.as_deref(),
        business_id,
        state.session_ttl,
    )
    .await?;
    let max_age = state.session_ttl.as_secs() as i64;
    let mut jar = jar;
    for cookie in managed_session_cookies(
        &session.raw_token,
        &session.csrf_token,
        max_age,
        state.cookie_secure,
    ) {
        jar = jar.add(cookie);
    }
    let display_name = if target.display_name.is_empty() {
        None
    } else {
        Some(target.display_name.clone())
    };
    let lease = crate::tenancy::resolve_registered_business(&state, &target.business_id).await?;
    let settings = crate::domain::settings::get_settings(lease.pool()).await?;
    let current_business = current_business_meta(&control, &target.business_id, &settings).await?;
    let setup_complete = settings.onboarding_completed_at.is_some();
    let (job, overrides) =
        crate::domain::staff_permissions::load_access(lease.pool(), &target.actor_user_id).await?;
    let body = Json(MeResponse {
        document_delivery_enabled,
        id: target.actor_user_id.clone(),
        username: target.email_normalized.clone(),
        business_context: crate::auth::business_context::BusinessContext::managed(
            &crate::tenancy::ManagedSessionMeta {
                session_id: session.session_id.clone(),
                identity_id: target.identity_id.clone(),
                business_id: target.business_id.clone(),
                actor_user_id: target.actor_user_id.clone(),
                canonical_role: target.canonical_role,
                credential_version: target.credential_version,
                membership_version: target.membership_version,
            },
        ),
        role: Role::parse(target.canonical_role.domain_alias())?,
        job,
        capabilities: crate::auth::capabilities::Capability::effective_for(job, &overrides),
        identity: IdentityMeta {
            kind: "managed",
            email: Some(target.email_normalized.clone()),
            email_verified: true,
            display_name,
            sign_in: crate::auth::google_account::sign_in_methods(&control, &target.identity_id)
                .await?,
        },
        current_business,
        onboarding: OnboardingMeta {
            complete: setup_complete,
            managed: true,
        },
    });
    Ok((StatusCode::OK, jar, body).into_response())
}

pub async fn logout(
    State(state): State<AppState>,
    AllowPasswordPending(user): AllowPasswordPending,
    jar: CookieJar,
) -> Result<Response, AppError> {
    // Legacy and managed sessions are separate authorities, split on the
    // tenant binding (never on client input). Managed revocation targets
    // the actual directory `session_id` carried by the AuthUser.
    match &user.tenant {
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            crate::auth::session::revoke_managed_session(control, &user.session_id).await?;
        }
        crate::tenancy::TenantSelection::Legacy => {
            let pool = require_pool(&state.database)?;
            revoke_session(pool, &user.session_id).await?;
        }
    }
    state.live.end_session(&user.session_id);
    let mut jar = jar;
    for cookie in clear_session_cookies(state.cookie_secure) {
        jar = jar.add(cookie);
    }
    Ok((StatusCode::NO_CONTENT, jar).into_response())
}

pub async fn me(
    State(state): State<AppState>,
    Extension(delivery): Extension<DocumentDeliveryDependencies>,
    AllowPasswordPending(user): AllowPasswordPending,
) -> Result<Json<MeResponse>, AppError> {
    Ok(Json(
        me_response(&state, user, delivery.delivery_enabled).await?,
    ))
}

/// Session view shared by `GET /api/auth/me` and `PATCH /api/auth/profile`.
/// Capabilities are the effective set: role defaults adjusted by the
/// person's stored permission adjustments, read with this request's session.
async fn me_response(
    state: &AppState,
    user: AuthUser,
    document_delivery_enabled: bool,
) -> Result<MeResponse, AppError> {
    let business_context = crate::auth::business_context::BusinessContext::from_user(&user)?;
    let capabilities = user.capabilities();
    match &user.tenant {
        crate::tenancy::TenantSelection::Legacy => {
            let location = ShopLocation::from(
                &crate::domain::settings::get_settings(&user.tenant_pool(state)?).await?,
            );
            Ok(MeResponse {
                document_delivery_enabled,
                id: user.id,
                username: user.username,
                business_context,
                role: user.role,
                job: user.job,
                capabilities,
                identity: IdentityMeta {
                    kind: "legacy",
                    email: None,
                    email_verified: false,
                    display_name: None,
                    sign_in: crate::auth::google_account::SignInMethods {
                        password: true,
                        google: false,
                    },
                },
                current_business: CurrentBusinessMeta {
                    business_id: crate::tenancy::LEGACY_BUSINESS_ID.to_string(),
                    display_name: None,
                    access_pending: false,
                    access_declined: None,
                    location,
                    starts_empty: false,
                },
                onboarding: OnboardingMeta {
                    complete: false,
                    managed: false,
                },
            })
        }
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            let identity_id = user
                .identity_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            let business_id = user
                .business_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            let row: Option<(String, String)> = sqlx::query_as(
                "SELECT email_normalized, display_name FROM kawave_control.identities
                 WHERE identity_id = $1",
            )
            .bind(&identity_id)
            .fetch_optional(control)
            .await?;
            let (email, display_name) = row.ok_or_else(AppError::unauthenticated)?;
            let settings_pool = user.tenant_pool(state)?;
            let settings = crate::domain::settings::get_settings(&settings_pool).await?;
            let current_business = current_business_meta(control, &business_id, &settings).await?;
            let setup_complete = settings.onboarding_completed_at.is_some();
            Ok(MeResponse {
                document_delivery_enabled,
                id: user.id,
                username: email.clone(),
                business_context,
                role: user.role,
                job: user.job,
                capabilities,
                identity: IdentityMeta {
                    kind: "managed",
                    email: Some(email),
                    email_verified: true,
                    display_name: if display_name.is_empty() {
                        None
                    } else {
                        Some(display_name)
                    },
                    sign_in: crate::auth::google_account::sign_in_methods(control, &identity_id)
                        .await?,
                },
                current_business,
                onboarding: OnboardingMeta {
                    complete: setup_complete,
                    managed: true,
                },
            })
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProfileUpdateRequest {
    pub display_name: String,
}

/// Trimmed 1-80 Unicode characters, no control characters.
pub(crate) fn validate_profile_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    let length = name.chars().count();
    if length == 0 || length > 80 || name.chars().any(char::is_control) {
        return Err(AppError::validation(
            "Enter a name of 1 to 80 characters without line breaks.",
        ));
    }
    Ok(name.to_string())
}

/// `PATCH /api/auth/profile` — a managed person renames themselves. The name
/// belongs to the identity, so it shows in every shop they belong to.
/// Legacy username accounts have no profile name (403 `profile_not_editable`).
/// Origin + CSRF enforced before this handler; returns the `/me` shape.
pub async fn profile_update(
    State(state): State<AppState>,
    Extension(delivery): Extension<DocumentDeliveryDependencies>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<ProfileUpdateRequest>,
) -> Result<Json<MeResponse>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let identity_id = match (&user.tenant, user.identity_id.as_deref()) {
        (crate::tenancy::TenantSelection::Managed(_), Some(identity)) => identity.to_string(),
        _ => {
            return Err(AppError::new(
                StatusCode::FORBIDDEN,
                "profile_not_editable",
                "This sign-in has no profile name to change. Ask the owner to rename the account.",
            ));
        }
    };
    let name = validate_profile_name(&body.display_name)?;
    // One transaction on the session's lease-pinned pool: the qualified
    // identity row and this shop's audit commit together.
    let mut tx = pool.begin().await?;
    crate::auth::credentials::acquire_credential_lock_tx(&mut tx, &identity_id).await?;
    let prior: Option<String> = sqlx::query_scalar(
        "SELECT display_name FROM kawave_control.identities
         WHERE identity_id = $1 AND is_active FOR UPDATE",
    )
    .bind(&identity_id)
    .fetch_optional(&mut *tx)
    .await?;
    let prior = prior.ok_or_else(AppError::unauthenticated)?;
    if prior != name {
        sqlx::query(
            "UPDATE kawave_control.identities SET display_name = $2 WHERE identity_id = $1",
        )
        .bind(&identity_id)
        .bind(&name)
        .execute(&mut *tx)
        .await?;
        // The name is not secret, but only its length is recorded.
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'identity.profile_update', 'identity', $3, $4)",
        )
        .bind(crate::ids::new_id())
        .bind(&user.id)
        .bind(&identity_id)
        .bind(serde_json::json!({
            "business_id": user.business_id,
            "display_name_length": name.chars().count(),
        }))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Json(
        me_response(&state, user, delivery.delivery_enabled).await?,
    ))
}

#[derive(Debug, Serialize)]
pub struct SessionListResponse {
    pub sessions: Vec<crate::auth::managed::OwnSessionView>,
}

/// Legacy own-session row: (session, created, expires, seen, browser).
type LegacySessionRow = (
    String,
    chrono::DateTime<chrono::Utc>,
    chrono::DateTime<chrono::Utc>,
    chrono::DateTime<chrono::Utc>,
    Option<String>,
);

/// Sanitized own-session listing. Legacy sessions carry
/// `business_id = "legacy-public"`.
pub async fn list_sessions(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<SessionListResponse>, AppError> {
    match &user.tenant {
        crate::tenancy::TenantSelection::Legacy => {
            let pool = require_pool(&state.database)?;
            let rows: Vec<LegacySessionRow> = sqlx::query_as(
                "SELECT id, created_at, expires_at, last_seen_at, user_agent FROM sessions
                 WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
                 ORDER BY created_at DESC",
            )
            .bind(&user.id)
            .fetch_all(pool)
            .await?;
            Ok(Json(SessionListResponse {
                sessions: rows
                    .into_iter()
                    .map(
                        |(session_id, created_at, expires_at, last_seen_at, user_agent)| {
                            let current = session_id == user.session_id;
                            crate::auth::managed::OwnSessionView {
                                session_id,
                                business_id: crate::tenancy::LEGACY_BUSINESS_ID.to_string(),
                                created_at,
                                expires_at,
                                last_seen_at,
                                user_agent,
                                current,
                            }
                        },
                    )
                    .collect(),
            }))
        }
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            let identity_id = user
                .identity_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            Ok(Json(SessionListResponse {
                sessions: list_own_sessions(control, &identity_id, &user.session_id).await?,
            }))
        }
    }
}

/// Revoke one own session. Ownership is enforced on session id + caller
/// identity; foreign session ids return 404. Revoking the current session
/// clears cookies so the caller signs in again.
pub async fn revoke_session_route(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    jar: CookieJar,
    Path(session_id): Path<String>,
) -> Result<Response, AppError> {
    if session_id.is_empty() || session_id.len() > 128 {
        return Err(AppError::not_found("Sign-in not found."));
    }
    let current = session_id == user.session_id;
    let revoked = match &user.tenant {
        crate::tenancy::TenantSelection::Legacy => {
            let pool = require_pool(&state.database)?;
            let owned: Option<String> = sqlx::query_scalar(
                "SELECT id FROM sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
            )
            .bind(&session_id)
            .bind(&user.id)
            .fetch_optional(pool)
            .await?;
            if owned.is_none() {
                return Err(AppError::not_found("Sign-in not found."));
            }
            revoke_session(pool, &session_id).await?;
            true
        }
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            let identity_id = user
                .identity_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            if !revoke_own_session(control, &identity_id, &session_id).await? {
                return Err(AppError::not_found("Sign-in not found."));
            }
            true
        }
    };
    let _ = revoked;
    if current {
        let mut jar = jar;
        for cookie in clear_session_cookies(state.cookie_secure) {
            jar = jar.add(cookie);
        }
        return Ok((StatusCode::NO_CONTENT, jar).into_response());
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Debug, Serialize)]
pub struct SignOutOthersResponse {
    /// How many other sign-ins were ended.
    pub signed_out: u64,
}

/// Revoke every own session except the caller's. The current sign-in and
/// its cookies stay; repeating the call is harmless and returns 0.
pub async fn sign_out_other_sessions(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<SignOutOthersResponse>, AppError> {
    let signed_out = match &user.tenant {
        crate::tenancy::TenantSelection::Legacy => {
            let pool = require_pool(&state.database)?;
            sqlx::query(
                "UPDATE sessions SET revoked_at = now()
                 WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL AND expires_at > now()",
            )
            .bind(&user.id)
            .bind(&user.session_id)
            .execute(pool)
            .await?
            .rows_affected()
        }
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            let identity_id = user
                .identity_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            revoke_other_own_sessions(control, &identity_id, &user.session_id).await?
        }
    };
    Ok(Json(SignOutOthersResponse { signed_out }))
}

#[derive(Debug, Serialize)]
pub struct BusinessListResponse {
    pub businesses: Vec<BusinessView>,
}

#[derive(Debug, Serialize)]
pub struct BusinessView {
    pub business_id: String,
    pub display_name: Option<String>,
    pub role: String,
    /// The shop is waiting for approval, or was declined
    /// (`docs/specs/platform.md`, Shop access).
    pub access_pending: bool,
    /// The Console paused the shop (`docs/specs/platform.md`, Shop states).
    pub suspended: bool,
    pub status: crate::auth::managed::ShopStatus,
}

/// Authorized business list. Legacy callers see the single legacy business.
pub async fn list_businesses(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<BusinessListResponse>, AppError> {
    match &user.tenant {
        crate::tenancy::TenantSelection::Legacy => Ok(Json(BusinessListResponse {
            businesses: vec![BusinessView {
                business_id: crate::tenancy::LEGACY_BUSINESS_ID.to_string(),
                display_name: None,
                role: user.role.as_str().to_string(),
                access_pending: false,
                suspended: false,
                status: crate::auth::managed::ShopStatus::Open,
            }],
        })),
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            let identity_id = user
                .identity_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            let rows = list_authorized_businesses(control, &identity_id).await?;
            Ok(Json(BusinessListResponse {
                businesses: rows
                    .into_iter()
                    .map(|row| BusinessView {
                        business_id: row.business_id,
                        display_name: Some(row.display_name),
                        role: row.role,
                        access_pending: row.access_pending,
                        suspended: row.suspended,
                        status: row.status,
                    })
                    .collect(),
            }))
        }
    }
}

/// One of the caller's shops' current logo, so the shop menu shows each
/// shop by its own mark. Only shops the caller may open; 204 when the shop
/// has no logo, so the menu shows its initial without a failed request.
pub async fn business_logo(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Path(business_id): Path<String>,
    headers: axum::http::HeaderMap,
) -> Result<Response, AppError> {
    if matches!(&user.tenant, crate::tenancy::TenantSelection::Legacy) {
        return Err(AppError::not_found("Not found."));
    }
    let control = require_pool(&state.control)?;
    let identity_id = user
        .identity_id
        .clone()
        .ok_or_else(AppError::unauthenticated)?;
    if !is_authorized_business(control, &identity_id, &business_id).await? {
        return Err(AppError::not_found("Not found."));
    }
    let lease = crate::tenancy::resolve_registered_business(&state, &business_id).await?;
    match crate::domain::document_settings::find_current_logo(lease.pool()).await? {
        // A changed logo in another shop shows within five minutes.
        Some(logo) => crate::http::settings::logo_response(logo, &headers, "private, max-age=300"),
        None => Ok((
            StatusCode::NO_CONTENT,
            [(
                axum::http::header::CACHE_CONTROL,
                axum::http::HeaderValue::from_static("private, max-age=300"),
            )],
        )
            .into_response()),
    }
}

#[derive(Debug, Deserialize)]
pub struct CreateBusinessRequest {
    pub business_name: String,
}

#[derive(Debug, Serialize)]
pub struct CreateBusinessResponse {
    pub business_id: String,
}

/// A signed-in person starts another shop as its owner (owner decision,
/// 21 Oct 2026). The session stays on the current shop; the caller then
/// switches to the new one, sets it up and waits for approval there. A
/// person whose current shop still waits can start one too.
pub async fn create_business_route(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<CreateBusinessRequest>,
) -> Result<(StatusCode, Json<CreateBusinessResponse>), AppError> {
    let identity_id = user.identity_id.clone().ok_or_else(AppError::forbidden)?;
    // Legacy sessions have no account to own a second shop.
    if matches!(&user.tenant, crate::tenancy::TenantSelection::Legacy) {
        return Err(AppError::forbidden());
    }
    let control = require_pool(&state.control)?.clone();
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::forbidden)?;
    let business_id = crate::auth::lifecycle::create_shop_for_identity(
        &control,
        &state.tenants,
        &base,
        &identity_id,
        &body.business_name,
    )
    .await?;
    Ok((
        StatusCode::CREATED,
        Json(CreateBusinessResponse { business_id }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct SwitchRequest {
    pub business_id: String,
}

/// Authorized business switch: revokes the presenting session and rotates
/// to a fresh tenant-bound session + CSRF for the target business.
/// Origin + CSRF are enforced by the write-origin middleware and the
/// `AuthUser` extractor before this handler runs.
pub async fn switch_business_route(
    State(state): State<AppState>,
    Extension(delivery): Extension<DocumentDeliveryDependencies>,
    AllowAccessPending(user): AllowAccessPending,
    jar: CookieJar,
    Json(body): Json<SwitchRequest>,
) -> Result<Response, AppError> {
    let identity_id = user.identity_id.clone().ok_or_else(AppError::forbidden)?;
    if body.business_id.trim().is_empty() || body.business_id.len() > 128 {
        return Err(AppError::validation("Choose a shop."));
    }
    // Legacy sessions have no second business to switch to.
    if matches!(&user.tenant, crate::tenancy::TenantSelection::Legacy) {
        return Err(AppError::forbidden());
    }
    let control = require_pool(&state.control)?.clone();
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::forbidden)?;
    let switched = crate::auth::managed::switch_business(
        &control,
        &state.tenants,
        &base,
        &identity_id,
        &user.session_id,
        body.business_id.trim(),
        state.session_ttl,
    )
    .await?;
    state.live.end_session(&user.session_id);
    let max_age = state.session_ttl.as_secs() as i64;
    let mut jar = jar;
    for cookie in managed_session_cookies(
        &switched.raw_token,
        &switched.csrf_token,
        max_age,
        state.cookie_secure,
    ) {
        jar = jar.add(cookie);
    }
    // Display email comes from the control-plane identity row, never from
    // the local projection username (`managed-{id}`) carried by AuthUser.
    let email: String = sqlx::query_scalar(
        "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(&identity_id)
    .fetch_optional(&control)
    .await?
    .ok_or_else(AppError::unauthenticated)?;
    let lease =
        crate::tenancy::resolve_registered_business(&state, &switched.meta.business_id).await?;
    let settings = crate::domain::settings::get_settings(lease.pool()).await?;
    let current_business =
        current_business_meta(&control, &switched.meta.business_id, &settings).await?;
    let setup_complete = settings.onboarding_completed_at.is_some();
    let (job, overrides) =
        crate::domain::staff_permissions::load_access(lease.pool(), &switched.meta.actor_user_id)
            .await?;
    let body = Json(MeResponse {
        document_delivery_enabled: delivery.delivery_enabled,
        id: switched.meta.actor_user_id.clone(),
        username: email.clone(),
        business_context: crate::auth::business_context::BusinessContext::managed(&switched.meta),
        role: Role::parse(switched.meta.canonical_role.domain_alias())?,
        job,
        capabilities: crate::auth::capabilities::Capability::effective_for(job, &overrides),
        identity: IdentityMeta {
            kind: "managed",
            email: Some(email),
            email_verified: true,
            display_name: None,
            sign_in: crate::auth::google_account::sign_in_methods(
                &control,
                &switched.meta.identity_id,
            )
            .await?,
        },
        current_business,
        onboarding: OnboardingMeta {
            complete: setup_complete,
            managed: true,
        },
    });
    Ok((StatusCode::OK, jar, body).into_response())
}

#[derive(Debug, Deserialize)]
pub struct PasswordChangeRequest {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Debug, Serialize)]
pub struct PasswordChangeResponse {
    /// Always true: every own session (including the presenting one) was
    /// revoked and cookies were cleared, so the caller signs in again.
    pub signed_out: bool,
}

/// Authenticated password change: requires the current password, validates
/// the new password against the shared managed policy, revokes every own
/// session, and clears cookies. Origin + CSRF enforced before this handler.
pub async fn password_change(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    jar: CookieJar,
    Json(body): Json<PasswordChangeRequest>,
) -> Result<Response, AppError> {
    if body.current_password.is_empty() || body.new_password.is_empty() {
        return Err(AppError::validation(
            "Enter your current password and a new password.",
        ));
    }
    validate_managed_password(&body.new_password)?;
    match &user.tenant {
        crate::tenancy::TenantSelection::Legacy => {
            change_legacy_password(&state, &user, &body.current_password, &body.new_password)
                .await?;
        }
        crate::tenancy::TenantSelection::Managed(_) => {
            let control = require_pool(&state.control)?;
            let identity_id = user
                .identity_id
                .clone()
                .ok_or_else(AppError::unauthenticated)?;
            // Sealed security notice only when delivery is configured;
            // disabled mail queues nothing and reports nothing falsely.
            let notice = match state.lifecycle.resolve_mail() {
                crate::auth::lifecycle::LifecycleMail::Ready(ctx) => {
                    let row: Option<(String, String)> = sqlx::query_as(
                        "SELECT email_normalized, display_name
                         FROM kawave_control.identities WHERE identity_id = $1",
                    )
                    .bind(&identity_id)
                    .fetch_optional(control)
                    .await?;
                    row.map(
                        |(email, display_name)| crate::auth::credentials::PasswordNotice {
                            key: ctx.key,
                            from: ctx.from.clone(),
                            email,
                            display_name,
                        },
                    )
                }
                _ => None,
            };
            crate::auth::managed::change_managed_password(
                control,
                &identity_id,
                &user.session_id,
                &body.current_password,
                &body.new_password,
                notice.as_ref(),
            )
            .await?;
        }
    }
    let mut jar = jar;
    for cookie in clear_session_cookies(state.cookie_secure) {
        jar = jar.add(cookie);
    }
    Ok((
        StatusCode::OK,
        jar,
        Json(PasswordChangeResponse { signed_out: true }),
    )
        .into_response())
}

/// Public verified-lifecycle endpoints (C2). Pre-auth: no session, so no
/// CSRF; Origin is enforced by the router middleware. Every response is
/// generic on account existence; syntax errors stay 400, misconfigured
/// delivery is 503, cooldowns stay silent-generic.
#[derive(Debug, Deserialize)]
pub struct SignupRequest {
    pub email: String,
    pub password: String,
}

pub async fn signup(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<SignupRequest>,
) -> Result<Response, AppError> {
    // Signup hashes the password for each new address, so a per-IP cap keeps
    // random-email bursts from filling the hashing pool before the cooldown.
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let control = require_pool(&state.control)?;
    // The Console can block an email domain or close sign-up; closed
    // sign-up answers like a server with registration off.
    let settings = crate::auth::console::settings::current(&state).await;
    if settings.blocks_email(&crate::auth::credentials::normalize_email(&body.email)) {
        return Err(crate::auth::console::settings::email_blocked());
    }
    let mail = if settings.signup_open {
        state.lifecycle.resolve_mail()
    } else {
        crate::auth::lifecycle::LifecycleMail::Disabled
    };
    let out =
        crate::auth::lifecycle::request_signup(control, &mail, ip, &body.email, &body.password)
            .await?;
    Ok((StatusCode::ACCEPTED, Json(out)).into_response())
}

#[derive(Debug, Deserialize)]
pub struct ResendRequest {
    pub email: String,
}

pub async fn resend_setup(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<ResendRequest>,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?;
    let mail = state.lifecycle.resolve_mail();
    let out = crate::auth::lifecycle::resend_setup(control, &mail, ip, &body.email).await?;
    Ok((StatusCode::ACCEPTED, Json(out)).into_response())
}

#[derive(Debug, Deserialize)]
pub struct SetupApproveRequest {
    pub token: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct SetupApproveResponse {
    pub approved: bool,
    pub ready: bool,
    /// Session cookies were set; the client loads `/api/auth/me`.
    pub signed_in: bool,
}

/// Confirms a signup and, once the business is ready, signs the first admin
/// in (session + CSRF cookies). A business still provisioning answers
/// `signed_in: false`; the person signs in when it is ready.
pub async fn setup_approve(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Json(body): Json<SetupApproveRequest>,
) -> Result<Response, AppError> {
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let control = require_pool(&state.control)?.clone();
    let base = state
        .connect_options
        .clone()
        .ok_or_else(AppError::unavailable)?;
    let out = crate::auth::lifecycle::approve_setup(
        &control,
        &state.tenants,
        &base,
        &body.password,
        body.token.trim(),
    )
    .await?;
    // Setup is already committed (the link is used and the account exists),
    // so a failure to sign the person in is not a failed setup: they are
    // sent to the normal sign-in instead.
    let session = if out.ready {
        match crate::auth::managed::confirmed_signup_session(
            &control,
            &state.tenants,
            &base,
            &out.email,
            &out.business_id,
            state.session_ttl,
        )
        .await
        {
            Ok(session) => session,
            Err(error) => {
                tracing::warn!(
                    status = error.status.as_u16(),
                    code = error.code,
                    "setup approved but the sign-in session could not be issued"
                );
                None
            }
        }
    } else {
        None
    };
    let mut jar = jar;
    if let Some(session) = &session {
        for cookie in managed_session_cookies(
            &session.raw_token,
            &session.csrf_token,
            state.session_ttl.as_secs() as i64,
            state.cookie_secure,
        ) {
            jar = jar.add(cookie);
        }
    }
    let response = SetupApproveResponse {
        approved: out.approved,
        ready: out.ready,
        signed_in: session.is_some(),
    };
    Ok((StatusCode::OK, jar, Json(response)).into_response())
}

#[derive(Debug, Deserialize)]
pub struct ForgotRequest {
    pub email: String,
}

pub async fn forgot_password(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<ForgotRequest>,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?;
    let mail = state.lifecycle.resolve_mail();
    let out = crate::auth::lifecycle::request_reset(control, &mail, ip, &body.email).await?;
    Ok((StatusCode::ACCEPTED, Json(out)).into_response())
}

#[derive(Debug, Deserialize)]
pub struct ResetConfirmRequest {
    pub token: String,
    pub new_password: String,
}

pub async fn reset_confirm(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<ResetConfirmRequest>,
) -> Result<Response, AppError> {
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let control = require_pool(&state.control)?;
    // Security notice only when delivery is actually configured; disabled
    // mail resets the password without a notice (explicitly reported).
    let mail = state.lifecycle.resolve_mail();
    let notice = match &mail {
        crate::auth::lifecycle::LifecycleMail::Ready(ctx) => Some(ctx),
        _ => None,
    };
    let out = crate::auth::lifecycle::confirm_reset(
        control,
        notice,
        &body.new_password,
        body.token.trim(),
    )
    .await?;
    Ok((StatusCode::OK, Json(out)).into_response())
}

/// Open the confirm link a Console email change sent to the new inbox.
pub async fn email_change_confirm(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<InspectRequest>,
) -> Result<Response, AppError> {
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let control = require_pool(&state.control)?;
    let out = crate::auth::lifecycle::confirm_email_change(control, body.token.trim()).await?;
    Ok((StatusCode::OK, Json(out)).into_response())
}

#[derive(Debug, Deserialize)]
pub struct InspectRequest {
    pub token: String,
}

pub async fn inspect_capability(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<InspectRequest>,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?;
    let out = crate::auth::lifecycle::inspect_capability(control, ip, body.token.trim()).await?;
    Ok((StatusCode::OK, Json(out)).into_response())
}

/// Whether sign-up is open: the server environment, closed further by the
/// Console's sign-up settings.
pub async fn lifecycle_status(
    State(state): State<AppState>,
) -> Json<crate::auth::lifecycle::LifecycleStatus> {
    let mut status = crate::auth::lifecycle::lifecycle_status(&state.lifecycle);
    let settings = crate::auth::console::settings::current(&state).await;
    status.signup_open &= settings.signup_open;
    status.google_signup_open &= settings.google_signup_open;
    Json(status)
}

/// Legacy self-service change under the same `user-auth:{id}` advisory key
/// as legacy login session creation: a concurrent old-password login
/// rechecks the hash inside its transaction and fails after the change.
async fn change_legacy_password(
    state: &AppState,
    user: &AuthUser,
    current_password: &str,
    new_password: &str,
) -> Result<(), AppError> {
    use crate::auth::credentials::{hash_managed_password_async, verify_reentry_bounded};
    let pool = require_pool(&state.database)?;
    // Both Argon2id runs happen on the bounded blocking pool before any lock
    // is taken, so waiting for a KDF slot never holds the user row.
    let row: Option<(String, bool)> =
        sqlx::query_as("SELECT password_hash, is_active FROM users WHERE id = $1")
            .bind(&user.id)
            .fetch_optional(pool)
            .await?;
    let Some((verified_hash, true)) = row else {
        return Err(AppError::unauthenticated());
    };
    if !verify_reentry_bounded(
        pool,
        &format!("user:{}", user.id),
        current_password.to_owned(),
        verified_hash.clone(),
    )
    .await?
    {
        return Err(AppError::unauthenticated());
    }
    let new_hash = hash_managed_password_async(new_password.to_owned()).await?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("user-auth:{}", user.id))
        .execute(&mut *tx)
        .await?;
    // The checked password must still be the stored one: a change that won
    // the lock first makes this one fail as a wrong current password.
    let unchanged: Option<bool> = sqlx::query_scalar(
        "SELECT is_active AND password_hash = $2 FROM users WHERE id = $1 FOR UPDATE",
    )
    .bind(&user.id)
    .bind(&verified_hash)
    .fetch_optional(&mut *tx)
    .await?;
    if unchanged != Some(true) {
        return Err(AppError::unauthenticated());
    }
    sqlx::query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1")
        .bind(&user.id)
        .bind(&new_hash)
        .execute(&mut *tx)
        .await?;
    crate::auth::session::revoke_sessions_for_user_tx(&mut tx, &user.id).await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'user.password_change', 'user', $3, '{}'::jsonb)",
    )
    .bind(crate::ids::new_id())
    .bind(&user.id)
    .bind(&user.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

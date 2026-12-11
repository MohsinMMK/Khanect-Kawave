//! A person's own Settings: profile picture, Communication emails, onboarding
//! progress and two-factor sign-in. Every route acts on the signed-in person only; ids
//! come from the session, never the request.
use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::AppState;
use crate::auth::credentials::verify_own_password;
use crate::auth::extract::{AllowAccessPending, AuthUser};
use crate::auth::lifecycle::LifecycleMail;
use crate::auth::two_factor::{
    self, FactorOwner, TwoFactorEnabled, TwoFactorSetup, TwoFactorStatus,
};
use crate::domain::account_settings::{
    AvatarVersion, NotificationPreferences, UserAvatarWrite, add_onboarding_mark,
    clear_onboarding_tips, notification_preferences, onboarding_marks, remove_user_avatar,
    set_notification_preferences, set_user_avatar, user_avatar, users_with_avatars,
};
use crate::error::AppError;
use crate::ids::new_id;
use crate::tenancy::TenantSelection;

fn factor_owner(user: &AuthUser) -> Result<FactorOwner<'_>, AppError> {
    match &user.tenant {
        TenantSelection::Legacy => Ok(FactorOwner::Legacy(&user.id)),
        TenantSelection::Managed(_) => user
            .identity_id
            .as_deref()
            .map(FactorOwner::Managed)
            .ok_or_else(AppError::unauthenticated),
    }
}

/// The verified address of a managed account; single-shop accounts have none.
async fn verified_email(state: &AppState, user: &AuthUser) -> Result<Option<String>, AppError> {
    let (TenantSelection::Managed(_), Some(identity_id)) = (&user.tenant, &user.identity_id) else {
        return Ok(None);
    };
    crate::auth::managed::verified_identity_email(state, identity_id).await
}

/// In Settings the person is already signed in, so a wrong code is a bad
/// request (400), not a lost session (401 is kept for the login step).
fn settings_code_error(error: AppError) -> AppError {
    if error.code == "two_factor_invalid" {
        AppError {
            status: StatusCode::BAD_REQUEST,
            ..error
        }
    } else {
        error
    }
}

async fn audit_two_factor(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user: &AuthUser,
    action: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'user', $2, $4)",
    )
    .bind(new_id())
    .bind(&user.id)
    .bind(action)
    .bind(json!({}))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

// --- Profile picture -------------------------------------------------------

pub async fn own_avatar(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let pool = user.tenant_pool(&state)?;
    super::catalog_media::binary_response(user_avatar(&pool, &user.id).await?, &headers)
}

pub async fn set_own_avatar(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<UserAvatarWrite>,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    set_user_avatar(&pool, &user.id, body).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove_own_avatar(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    remove_user_avatar(&pool, &user.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// A teammate's picture, for the Team list. Any signed-in person may see it.
pub async fn staff_avatar(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let pool = user.tenant_pool(&state)?;
    super::catalog_media::binary_response(user_avatar(&pool, &id).await?, &headers)
}

#[derive(Debug, Serialize)]
pub struct AvatarDirectory {
    pub avatars: Vec<AvatarVersion>,
}

pub async fn staff_avatar_directory(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<AvatarDirectory>, AppError> {
    let pool = user.tenant_pool(&state)?;
    Ok(Json(AvatarDirectory {
        avatars: users_with_avatars(&pool).await?,
    }))
}

// --- Communication ---------------------------------------------------------

#[derive(Debug, Serialize)]
pub struct NotificationSettings {
    #[serde(flatten)]
    pub preferences: NotificationPreferences,
    /// Where the emails go; `None` when this account has no verified email.
    pub email: Option<String>,
    /// False when this account has no email or the server cannot send mail,
    /// so the page says why nothing will arrive.
    pub email_available: bool,
}

async fn notification_settings(
    state: &AppState,
    user: &AuthUser,
    preferences: NotificationPreferences,
) -> Result<NotificationSettings, AppError> {
    let email = verified_email(state, user).await?;
    let mail_ready = matches!(state.lifecycle.resolve_mail(), LifecycleMail::Ready(_));
    Ok(NotificationSettings {
        preferences,
        email_available: email.is_some() && mail_ready,
        email,
    })
}

pub async fn notifications(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<NotificationSettings>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let preferences = notification_preferences(&pool, &user.id).await?;
    Ok(Json(
        notification_settings(&state, &user, preferences).await?,
    ))
}

pub async fn set_notifications(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<NotificationPreferences>,
) -> Result<Json<NotificationSettings>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let preferences = set_notification_preferences(&pool, &user.id, body).await?;
    Ok(Json(
        notification_settings(&state, &user, preferences).await?,
    ))
}

// --- Onboarding ------------------------------------------------------------

/// The onboarding steps the signed-in person has seen in this shop.
#[derive(Debug, Serialize)]
pub struct OnboardingMarks {
    pub marks: Vec<String>,
}

pub async fn onboarding(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<OnboardingMarks>, AppError> {
    let pool = user.tenant_pool(&state)?;
    Ok(Json(OnboardingMarks {
        marks: onboarding_marks(&pool, &user.id).await?,
    }))
}

pub async fn mark_onboarding(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Path(mark): Path<String>,
) -> Result<Json<OnboardingMarks>, AppError> {
    let pool = user.tenant_pool(&state)?;
    Ok(Json(OnboardingMarks {
        marks: add_onboarding_mark(&pool, &user.id, &mark).await?,
    }))
}

pub async fn reset_onboarding(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    clear_onboarding_tips(&pool, &user.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

// --- Two-factor sign-in ----------------------------------------------------

/// Turning two-factor on asks for the password again, so a session left open
/// cannot be used to lock its owner out.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TwoFactorSetupRequest {
    pub current_password: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TwoFactorCodeRequest {
    pub code: String,
}

pub async fn two_factor_status(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<TwoFactorStatus>, AppError> {
    let pool = user.tenant_pool(&state)?;
    Ok(Json(two_factor::status(&pool, factor_owner(&user)?).await?))
}

pub async fn two_factor_setup(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<TwoFactorSetupRequest>,
) -> Result<Json<TwoFactorSetup>, AppError> {
    let pool = user.tenant_pool(&state)?;
    verify_own_password(&state, &user, &body.current_password).await?;
    let label = verified_email(&state, &user)
        .await?
        .unwrap_or_else(|| user.username.clone());
    let key = state.lifecycle.two_factor_key;
    let mut tx = pool.begin().await?;
    let setup = two_factor::begin_setup(&mut tx, factor_owner(&user)?, key, &label).await?;
    tx.commit().await?;
    Ok(Json(setup))
}

pub async fn two_factor_enable(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<TwoFactorCodeRequest>,
) -> Result<Json<TwoFactorEnabled>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let mut tx = pool.begin().await?;
    let enabled = two_factor::enable(
        &mut tx,
        factor_owner(&user)?,
        state.lifecycle.two_factor_key,
        &body.code,
    )
    .await
    .map_err(settings_code_error)?;
    audit_two_factor(&mut tx, &user, "user.two_factor_enable").await?;
    tx.commit().await?;
    Ok(Json(enabled))
}

pub async fn two_factor_disable(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<TwoFactorCodeRequest>,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    let mut tx = pool.begin().await?;
    two_factor::disable(
        &pool,
        &mut tx,
        factor_owner(&user)?,
        state.lifecycle.two_factor_key,
        &body.code,
    )
    .await
    .map_err(settings_code_error)?;
    audit_two_factor(&mut tx, &user, "user.two_factor_disable").await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn two_factor_recovery_codes(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<TwoFactorCodeRequest>,
) -> Result<Json<TwoFactorEnabled>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let mut tx = pool.begin().await?;
    let codes = two_factor::regenerate_recovery_codes(
        &pool,
        &mut tx,
        factor_owner(&user)?,
        state.lifecycle.two_factor_key,
        &body.code,
    )
    .await
    .map_err(settings_code_error)?;
    audit_two_factor(&mut tx, &user, "user.two_factor_recovery_codes").await?;
    tx.commit().await?;
    Ok(Json(codes))
}

//! Settings › Data: the activity log, import history and trash. The owner
//! and the books roles (manager, accountant) read them; a cashier does not.
use axum::extract::{Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;

use super::custom_properties;
use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::business_access::{ManagedActor, step_up};
use crate::domain::job_permissions::{
    self, Authority, JobPermissions, JobPermissionsReset, JobPermissionsWrite,
};
use crate::domain::notification_preferences::{self, Preferences, PreferencesWrite};
use crate::domain::settings_data::{
    ActivityFilter, ActivityLog, ImportHistory, Trash, activity_log, import_history, trash,
};
use crate::domain::staff_permissions::prove_legacy_owner;
use crate::error::AppError;
use crate::tenancy::TenantSelection;

/// Settings data routes (lane BE-B, 12 Dec 2026): activity log, import
/// history, trash, custom field usage and restore.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/activity-log", get(activity))
        .route("/api/imports/history", get(imports))
        .route("/api/trash", get(list_trash))
        .route(
            "/api/custom-properties/usage",
            get(custom_properties::usage),
        )
        .route(
            "/api/custom-properties/{id}/option-usage",
            get(custom_properties::option_usage_counts),
        )
        .route(
            "/api/custom-properties/{id}/restore",
            post(custom_properties::restore),
        )
        .route(
            "/api/business/job-permissions",
            get(job_permissions_read).put(job_permissions_update),
        )
        .route(
            "/api/business/job-permissions/reset",
            post(job_permissions_reset),
        )
        .route(
            "/api/notification-preferences",
            get(notifications_read).put(notifications_update),
        )
}

fn owner(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner])
}

pub(super) fn json_body<T>(
    request: Result<Json<T>, axum::extract::rejection::JsonRejection>,
) -> Result<T, AppError> {
    request.map(|Json(value)| value).map_err(|_| unreadable())
}

/// `GET /api/business/job-permissions` (owner).
pub async fn job_permissions_read(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<JobPermissions>, AppError> {
    owner(&user)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(job_permissions::read(&pool).await?))
}

/// The owner's password step-up for a job-default or AI change, proved before
/// any transaction opens: the current password, or in a managed business a
/// Google confirmation (platform spec, staff permissions).
async fn job_authority(
    user: &AuthUser,
    pool: &sqlx::PgPool,
    password: &str,
    google_confirmation: Option<&str>,
) -> Result<Authority, AppError> {
    match &user.tenant {
        TenantSelection::Managed(_) => {
            let actor = ManagedActor::from_user(user)?;
            let proof = step_up(
                &actor.control,
                &actor.meta.identity_id,
                password,
                google_confirmation,
            )
            .await?;
            Ok(Authority::Managed {
                actor: Box::new(actor),
                proof,
            })
        }
        TenantSelection::Legacy => Ok(Authority::Legacy {
            actor_id: user.id.clone(),
            stored_hash: prove_legacy_owner(pool, &user.id, password.to_string()).await?,
        }),
    }
}

/// The owner's proof. Its fields print nothing, like the key's.
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Proof {
    #[serde(default)]
    pub(super) current_password: Option<String>,
    #[serde(default)]
    pub(super) google_confirmation: Option<String>,
}

impl Proof {
    pub(super) async fn prove(
        &self,
        user: &AuthUser,
        pool: &sqlx::PgPool,
    ) -> Result<Authority, AppError> {
        job_authority(
            user,
            pool,
            self.current_password.as_deref().unwrap_or_default(),
            self.google_confirmation.as_deref(),
        )
        .await
    }
}

/// `PUT /api/business/job-permissions` (owner, password step-up).
pub async fn job_permissions_update(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<JobPermissionsWrite>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<JobPermissions>, AppError> {
    owner(&user)?;
    let pool = user.tenant_pool(&state)?;
    let write = json_body(request)?;
    let authority = job_authority(
        &user,
        &pool,
        &write.current_password,
        write.google_confirmation.as_deref(),
    )
    .await?;
    Ok(Json(
        job_permissions::update(&pool, &user.id, &authority, write).await?,
    ))
}

/// `POST /api/business/job-permissions/reset` (owner, password step-up).
pub async fn job_permissions_reset(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<JobPermissionsReset>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<JobPermissions>, AppError> {
    owner(&user)?;
    let pool = user.tenant_pool(&state)?;
    let write = json_body(request)?;
    let authority = job_authority(
        &user,
        &pool,
        &write.current_password,
        write.google_confirmation.as_deref(),
    )
    .await?;
    Ok(Json(
        job_permissions::reset(&pool, &user.id, &authority, write).await?,
    ))
}

/// `GET /api/notification-preferences`: the signed-in person's own.
pub async fn notifications_read(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Preferences>, AppError> {
    let pool = user.tenant_pool(&state)?;
    Ok(Json(notification_preferences::read(&pool, &user.id).await?))
}

/// `PUT /api/notification-preferences`.
pub async fn notifications_update(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<PreferencesWrite>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<Preferences>, AppError> {
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        notification_preferences::update(&pool, &user.id, json_body(request)?).await?,
    ))
}

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

fn unreadable() -> AppError {
    AppError::validation("This request could not be read. Reload and try again.")
}

#[derive(Debug, Deserialize)]
pub struct ActivityQuery {
    pub category: Option<String>,
    pub person: Option<String>,
    pub q: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub cursor: Option<String>,
}

/// `GET /api/activity-log`.
pub async fn activity(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<ActivityQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<ActivityLog>, AppError> {
    books(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(|_| unreadable())?;
    Ok(Json(
        activity_log(
            &pool,
            ActivityFilter {
                category: query.category,
                person: query.person,
                q: query.q,
                from: query.from,
                to: query.to,
                cursor: query.cursor,
            },
        )
        .await?,
    ))
}

/// `GET /api/imports/history`.
pub async fn imports(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<ImportHistory>, AppError> {
    books(&user)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(import_history(&pool).await?))
}

/// `GET /api/trash`.
pub async fn list_trash(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Trash>, AppError> {
    books(&user)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(trash(&pool, user.role).await?))
}

//! Settings › Data: the activity log, import history and trash. The owner
//! and the books roles (manager, accountant) read them; a cashier does not.
use axum::extract::{Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;

use super::custom_properties;
use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::settings_data::{
    ActivityFilter, ActivityLog, ImportHistory, Trash, activity_log, import_history, trash,
};
use crate::error::AppError;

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
    Ok(Json(trash(&pool).await?))
}

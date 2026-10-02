use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::reorder::{
    ReorderPolicyWrite, ReorderSuggestion, delete_policy, list_suggestions, upsert_policy,
};
use crate::error::AppError;

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<ReorderSuggestion>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(list_suggestions(&__tenant_pool).await?))
}

pub async fn upsert(
    State(state): State<AppState>,
    user: AuthUser,
    Path(variant_id): Path<String>,
    Json(request): Json<ReorderPolicyWrite>,
) -> Result<Json<ReorderSuggestion>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(
        upsert_policy(&__tenant_pool, &user.id, &variant_id, request).await?,
    ))
}

pub async fn delete(
    State(state): State<AppState>,
    user: AuthUser,
    Path(variant_id): Path<String>,
) -> Result<StatusCode, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    delete_policy(&__tenant_pool, &user.id, &variant_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

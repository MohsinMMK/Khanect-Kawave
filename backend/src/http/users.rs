use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::users::{
    CreateUserRequest, PatchUserRequest, UserListRecord, UserRecord, create_user,
    list_users_with_permissions, patch_user,
};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<UserListRecord>>, AppError> {
    // Managed actors are canonical membership projections, never local
    // password users. Keep legacy user administration separately scoped.
    if user.identity_id.is_some() {
        return Err(AppError::forbidden());
    }
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    Ok(Json(list_users_with_permissions(pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateUserRequest>,
) -> Result<(StatusCode, Json<UserRecord>), AppError> {
    // Managed actors are canonical membership projections, never local
    // password users. Keep legacy user administration separately scoped.
    if user.identity_id.is_some() {
        return Err(AppError::forbidden());
    }
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    let created = create_user(pool, &user.id, body).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn patch(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<PatchUserRequest>,
) -> Result<Json<UserRecord>, AppError> {
    // Managed actors are canonical membership projections, never local
    // password users. Keep legacy user administration separately scoped.
    if user.identity_id.is_some() {
        return Err(AppError::forbidden());
    }
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    Ok(Json(patch_user(pool, &user.id, &id, body).await?))
}

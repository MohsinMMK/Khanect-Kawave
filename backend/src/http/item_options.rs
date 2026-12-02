//! Item options (option groups such as Milk or Extras). Everyone who sells
//! reads them; changing them needs `catalog_write`.
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::item_options::{
    OptionGroup, OptionGroupWrite, OptionGroups, archive_option_group, list_option_groups,
    save_option_group,
};
use crate::error::AppError;

const EVERYONE: [Role; 3] = [Role::Owner, Role::Accountant, Role::Cashier];

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<OptionGroups>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&EVERYONE)?;
    Ok(Json(
        list_option_groups(&pool, user.can(Capability::CatalogWrite)).await?,
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<OptionGroupWrite>,
) -> Result<(StatusCode, Json<OptionGroup>), AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    Ok((
        StatusCode::CREATED,
        Json(save_option_group(&pool, &user.id, None, body).await?),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<OptionGroupWrite>,
) -> Result<Json<OptionGroup>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    Ok(Json(
        save_option_group(&pool, &user.id, Some(&id), body).await?,
    ))
}

pub async fn archive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    archive_option_group(&pool, &user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

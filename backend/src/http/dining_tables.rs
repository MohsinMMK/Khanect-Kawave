//! Settings › Tables: the shop's table plan. Staff who sell read it; people
//! who configure the shop add, change and remove tables.
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::dining_tables::{
    DiningTable, DiningTableWrite, create_dining_table, list_dining_tables, remove_dining_table,
    replace_dining_table,
};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<DiningTable>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(list_dining_tables(&pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<DiningTableWrite>,
) -> Result<(StatusCode, Json<DiningTable>), AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::BusinessConfigure)?;
    Ok((
        StatusCode::CREATED,
        Json(create_dining_table(&pool, &user.id, body).await?),
    ))
}

pub async fn replace(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<DiningTableWrite>,
) -> Result<Json<DiningTable>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::BusinessConfigure)?;
    Ok(Json(
        replace_dining_table(&pool, &user.id, &id, body).await?,
    ))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::BusinessConfigure)?;
    remove_dining_table(&pool, &user.id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

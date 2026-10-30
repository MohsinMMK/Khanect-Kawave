use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::locations::{
    CreateLocation, InventoryLocation, UpdateLocation, create_location as create_location_record,
    list_locations as list_location_records, update_location as update_location_record,
};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<InventoryLocation>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(list_location_records(&__tenant_pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateLocation>,
) -> Result<(StatusCode, Json<InventoryLocation>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    user.require_capability(Capability::StockManage)?;
    Ok((
        StatusCode::CREATED,
        Json(create_location_record(&__tenant_pool, &user.id, body).await?),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<UpdateLocation>,
) -> Result<Json<InventoryLocation>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    user.require_capability(Capability::StockManage)?;
    Ok(Json(
        update_location_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

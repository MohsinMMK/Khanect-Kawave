use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::adjustments::{
    AdjustmentSummary, AdjustmentView, StandaloneAdjustmentRequest,
    list_adjustments as list_adjustment_records,
    post_standalone_adjustment as post_adjustment_record,
};
use crate::domain::transfers::{
    CreateTransfer, TransferAction, TransferLossRequest, TransferSummary, TransferView,
    cancel_transfer as cancel_transfer_record, create_transfer as create_transfer_record,
    dispatch_transfer as dispatch_transfer_record, list_transfers as list_transfer_records,
    load_transfer as load_transfer_record, loss_transfer as loss_transfer_record,
    receive_transfer as receive_transfer_record, return_transfer as return_transfer_record,
};
use crate::error::AppError;

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

fn owner(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner])
}

pub async fn list_adjustments(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<AdjustmentSummary>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(list_adjustment_records(pool).await?))
}

pub async fn create_adjustment(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<StandaloneAdjustmentRequest>,
) -> Result<(StatusCode, Json<AdjustmentView>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    // S2=A: owner posts standalone reasoned adjustments.
    owner(&user)?;
    let pool = &__tenant_pool;
    let view = post_adjustment_record(pool, &user.id, body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

pub async fn list_transfers(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<TransferSummary>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(list_transfer_records(pool).await?))
}

pub async fn create_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateTransfer>,
) -> Result<(StatusCode, Json<TransferView>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    let pool = &__tenant_pool;
    let view = create_transfer_record(pool, &user.id, body).await?;
    Ok((StatusCode::CREATED, Json(view)))
}

pub async fn get_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<TransferView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(load_transfer_record(pool, &id).await?))
}

pub async fn cancel_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<TransferView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    let pool = &__tenant_pool;
    Ok(Json(cancel_transfer_record(pool, &user.id, &id).await?))
}

pub async fn dispatch_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<TransferAction>,
) -> Result<Json<TransferView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    let pool = &__tenant_pool;
    Ok(Json(
        dispatch_transfer_record(pool, &user.id, &id, body).await?,
    ))
}

pub async fn receive_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<TransferAction>,
) -> Result<Json<TransferView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    let pool = &__tenant_pool;
    Ok(Json(
        receive_transfer_record(pool, &user.id, &id, body).await?,
    ))
}

pub async fn return_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<TransferAction>,
) -> Result<Json<TransferView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    let pool = &__tenant_pool;
    Ok(Json(
        return_transfer_record(pool, &user.id, &id, body).await?,
    ))
}

pub async fn loss_transfer(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<TransferLossRequest>,
) -> Result<Json<TransferView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    // T2=A: only the owner may approve reasoned transit loss.
    owner(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(loss_transfer_record(pool, &user.id, &id, body).await?))
}

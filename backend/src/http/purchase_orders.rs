use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::db::require_pool;
use crate::domain::purchase_orders::{
    PurchaseOrderCreate, PurchaseOrderReceiptRequest, PurchaseOrderReceiptResult,
    PurchaseOrderSummary, PurchaseOrderTransition, PurchaseOrderUpdate, PurchaseOrderView,
    cancel_purchase_order, confirm_purchase_order, create_purchase_order, get_purchase_order,
    list_purchase_orders, receive_purchase_order, update_purchase_order,
};
use crate::error::AppError;

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<PurchaseOrderSummary>>, AppError> {
    books(&user)?;
    Ok(Json(
        list_purchase_orders(require_pool(&state.database)?).await?,
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    books(&user)?;
    Ok(Json(
        get_purchase_order(require_pool(&state.database)?, &id).await?,
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(request): Json<PurchaseOrderCreate>,
) -> Result<(StatusCode, Json<PurchaseOrderView>), AppError> {
    books(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_purchase_order(require_pool(&state.database)?, &user.id, request).await?),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderUpdate>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    books(&user)?;
    Ok(Json(
        update_purchase_order(require_pool(&state.database)?, &user.id, &id, request).await?,
    ))
}

pub async fn confirm(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderTransition>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    books(&user)?;
    Ok(Json(
        confirm_purchase_order(require_pool(&state.database)?, &user.id, &id, request).await?,
    ))
}

pub async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderTransition>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    books(&user)?;
    Ok(Json(
        cancel_purchase_order(require_pool(&state.database)?, &user.id, &id, request).await?,
    ))
}

pub async fn receive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderReceiptRequest>,
) -> Result<(StatusCode, Json<PurchaseOrderReceiptResult>), AppError> {
    books(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(receive_purchase_order(require_pool(&state.database)?, &user.id, &id, request).await?),
    ))
}

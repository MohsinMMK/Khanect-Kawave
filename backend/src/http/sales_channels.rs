//! Settings › Tables › Delivery channels. Staff who sell read them; people
//! who configure the shop add and change them. Channels are turned off,
//! never deleted, because posted sales keep a link to theirs.
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::sales_channels::{
    SalesChannel, SalesChannelWrite, create_sales_channel, list_sales_channels,
    replace_sales_channel,
};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<SalesChannel>>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(list_sales_channels(&pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SalesChannelWrite>,
) -> Result<(StatusCode, Json<SalesChannel>), AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::BusinessConfigure)?;
    Ok((
        StatusCode::CREATED,
        Json(create_sales_channel(&pool, &user.id, body).await?),
    ))
}

pub async fn replace(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<SalesChannelWrite>,
) -> Result<Json<SalesChannel>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::BusinessConfigure)?;
    Ok(Json(
        replace_sales_channel(&pool, &user.id, &id, body).await?,
    ))
}

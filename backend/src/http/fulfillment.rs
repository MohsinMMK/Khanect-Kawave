use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::fulfillment::{self, FulfillmentCreate, FulfillmentTransition};
use crate::error::AppError;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(fulfillment::list_for_sale(pool, &id).await?).unwrap(),
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<FulfillmentCreate>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::to_value(fulfillment::create(pool, &user.id, &id, body).await?).unwrap()),
    ))
}

pub async fn transition(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<FulfillmentTransition>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(fulfillment::transition(pool, &user.id, &id, body).await?).unwrap(),
    ))
}

pub async fn preview(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        serde_json::to_value(fulfillment::preview(pool, &id).await?).unwrap(),
    ))
}

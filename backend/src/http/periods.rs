use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::db::require_pool;
use crate::domain::period::{
    OpenPeriod, Period, PeriodWrite, close_period, create_period, list_open_periods, list_periods,
    reopen_period,
};
use crate::error::AppError;

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<Period>>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = require_pool(&state.database)?;
    Ok(Json(list_periods(pool).await?))
}

pub async fn list_open(
    State(state): State<AppState>,
    _user: AuthUser,
) -> Result<Json<Vec<OpenPeriod>>, AppError> {
    let pool = require_pool(&state.database)?;
    Ok(Json(list_open_periods(pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PeriodWrite>,
) -> Result<(StatusCode, Json<Period>), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = require_pool(&state.database)?;
    Ok((
        StatusCode::CREATED,
        Json(create_period(pool, &user.id, body).await?),
    ))
}

pub async fn close(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Period>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = require_pool(&state.database)?;
    Ok(Json(close_period(pool, &user.id, &id).await?))
}

pub async fn reopen(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Period>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = require_pool(&state.database)?;
    Ok(Json(reopen_period(pool, &user.id, &id).await?))
}

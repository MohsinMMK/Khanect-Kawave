use axum::Json;
use axum::extract::State;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::db::require_pool;
use crate::domain::readiness::{LocalReadiness, local_readiness};
use crate::domain::settings::{SettingsPatch, ShopSettings, get_settings, patch_settings};
use crate::error::AppError;

pub async fn get(
    State(state): State<AppState>,
    _user: AuthUser,
) -> Result<Json<ShopSettings>, AppError> {
    let pool = require_pool(&state.database)?;
    Ok(Json(get_settings(pool).await?))
}

pub async fn readiness(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<LocalReadiness>, AppError> {
    user.require_role(&[Role::Owner])?;
    let pool = require_pool(&state.database)?;
    Ok(Json(local_readiness(pool).await?))
}

pub async fn patch(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SettingsPatch>,
) -> Result<Json<ShopSettings>, AppError> {
    user.require_role(&[Role::Owner])?;
    let pool = require_pool(&state.database)?;
    Ok(Json(patch_settings(pool, &user.id, body).await?))
}

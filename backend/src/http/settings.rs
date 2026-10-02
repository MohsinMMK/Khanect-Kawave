use axum::Json;
use axum::extract::State;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::readiness::{LocalReadiness, local_readiness};
use crate::domain::settings::{SettingsPatch, ShopSettings, get_settings, patch_settings};
use crate::error::AppError;

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<ShopSettings>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    let pool = &__tenant_pool;
    Ok(Json(get_settings(pool).await?))
}

pub async fn readiness(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<LocalReadiness>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    Ok(Json(local_readiness(pool).await?))
}

pub async fn patch(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<SettingsPatch>,
) -> Result<Json<ShopSettings>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    let result = if user.identity_id.is_some() {
        crate::domain::business_setup::patch_compatible(
            &crate::domain::business_access::ManagedActor::from_user(&user)?,
            body,
        )
        .await?
    } else {
        patch_settings(pool, &user.id, body).await?
    };
    Ok(Json(result))
}

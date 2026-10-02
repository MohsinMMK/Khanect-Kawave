use crate::auth::capabilities::Capability;
use crate::domain::{
    business_access::ManagedActor,
    business_setup::{self, ConfigurationCommand},
};
use crate::{AppState, auth::extract::AuthUser, error::AppError};
use axum::{Json, extract::State};

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_setup::get(&ManagedActor::from_user(&user)?).await?,
    ))
}
pub async fn save(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ConfigurationCommand>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_setup::save(&ManagedActor::from_user(&user)?, body, false).await?,
    ))
}
pub async fn complete(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ConfigurationCommand>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_setup::save(&ManagedActor::from_user(&user)?, body, true).await?,
    ))
}

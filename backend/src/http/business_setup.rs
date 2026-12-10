use crate::auth::capabilities::Capability;
use crate::domain::{
    business_access::ManagedActor,
    business_setup::{self, ConfigurationCommand},
    business_type,
};
use crate::{AppState, auth::extract::AllowAccessPending, error::AppError};
use axum::{Json, extract::State};
use serde_json::{Value, json};

/// Every answer lists the types a shop can be, beside its saved settings.
/// Added here so a stored save receipt never freezes the list.
fn answer(mut configuration: Value) -> Json<Value> {
    configuration["business_types"] = json!(business_type::options());
    Json(configuration)
}

/// Shop setup stays open while the shop waits for access
/// (`docs/specs/platform.md`, Shop access).
pub async fn get(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<Value>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(answer(
        business_setup::get(&ManagedActor::from_user(&user)?).await?,
    ))
}
pub async fn save(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<ConfigurationCommand>,
) -> Result<Json<Value>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(answer(
        business_setup::save(&ManagedActor::from_user(&user)?, body, false).await?,
    ))
}
pub async fn complete(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<ConfigurationCommand>,
) -> Result<Json<Value>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(answer(
        business_setup::save_with_access(
            &ManagedActor::from_user(&user)?,
            body,
            true,
            state.lifecycle.approver_mail().as_ref(),
        )
        .await?,
    ))
}

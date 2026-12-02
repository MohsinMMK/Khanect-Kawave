//! Quick keys in Sell. Everyone who sells reads the shop's layout; changing
//! it needs `catalog_write` (the owner, and an accountant unless the owner
//! turned it off). A save names the version it replaces and is refused (409)
//! when the layout changed since.
use axum::Json;
use axum::extract::State;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::pos_quick_keys::{
    QuickKeys, QuickKeysSaved, QuickKeysWrite, read_quick_keys, save_quick_keys,
};
use crate::error::AppError;

const EVERYONE: [Role; 3] = [Role::Owner, Role::Accountant, Role::Cashier];

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<QuickKeys>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&EVERYONE)?;
    Ok(Json(
        read_quick_keys(&pool, user.can(Capability::CatalogWrite)).await?,
    ))
}

pub async fn save(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<QuickKeysWrite>,
) -> Result<Json<QuickKeysSaved>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_capability(Capability::CatalogWrite)?;
    Ok(Json(save_quick_keys(&pool, &user.id, body).await?))
}

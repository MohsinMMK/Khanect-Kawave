//! Saved database views. Everyone reads and saves their own views; changing
//! the views shared with the shop needs `schema_manage` (the owner, and an
//! accountant unless the owner turned it off). A save names the
//! version it replaces and is refused (409) when the set changed since.
use axum::Json;
use axum::extract::State;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::database_views::{
    ViewScope, ViewSetSaved, ViewSetWrite, ViewSets, is_purchasing_register, list_view_sets,
    save_view_set,
};
use crate::error::AppError;

const EVERYONE: [Role; 3] = [Role::Owner, Role::Accountant, Role::Cashier];

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<ViewSets>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&EVERYONE)?;
    Ok(Json(
        list_view_sets(
            &pool,
            &user.id,
            user.can(Capability::SchemaManage),
            // A cashier never opens purchasing, so its shared views are
            // not listed to them.
            user.role == Role::Cashier,
        )
        .await?,
    ))
}

pub async fn save(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ViewSetWrite>,
) -> Result<Json<ViewSetSaved>, AppError> {
    let pool = user.tenant_pool(&state)?;
    match body.scope {
        ViewScope::Personal => user.require_role(&EVERYONE)?,
        ViewScope::Shared => {
            user.require_capability(Capability::SchemaManage)?;
            // A cashier never opens purchasing, so they can't change the
            // views the shop shares there either.
            if user.role == Role::Cashier && is_purchasing_register(&body.register) {
                return Err(AppError::forbidden());
            }
        }
    }
    Ok(Json(save_view_set(&pool, &user.id, body).await?))
}

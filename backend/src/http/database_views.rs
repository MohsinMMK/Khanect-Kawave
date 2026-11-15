//! Saved database views. Everyone reads and saves their own views; the
//! owner alone changes the views shared with the shop. A save names the
//! version it replaces and is refused (409) when the set changed since.
use axum::Json;
use axum::extract::State;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::database_views::{
    ViewScope, ViewSetSaved, ViewSetWrite, ViewSets, list_view_sets, save_view_set,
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
        list_view_sets(&pool, &user.id, user.role == Role::Owner).await?,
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
        ViewScope::Shared => user.require_role(&[Role::Owner])?,
    }
    Ok(Json(save_view_set(&pool, &user.id, body).await?))
}

//! Recipes of made-to-order items. Everyone who sells reads them; changing
//! one needs the books role and `catalog_write`, like other item edits.
use axum::Json;
use axum::extract::{Path, State};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::recipes::{Recipe, RecipeWrite, get_recipe, save_recipe};
use crate::error::AppError;

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Recipe>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    Ok(Json(get_recipe(&pool, &id).await?))
}

pub async fn save(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<RecipeWrite>,
) -> Result<Json<Recipe>, AppError> {
    let pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    user.require_capability(Capability::CatalogWrite)?;
    Ok(Json(save_recipe(&pool, &user.id, &id, body).await?))
}

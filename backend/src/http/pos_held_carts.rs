//! Non-posting POS held-cart routes; linked completion stays in POST /api/sales.
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;
use sqlx::PgPool;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::held_order_moves::{MoveItems, MovedItems, move_held_items};
use crate::domain::pos_held_carts::{
    HeldCartActor, PosHeldCartCreate, PosHeldCartPage, PosHeldCartUpdate, PosHeldCartView,
    create_pos_held_cart, discard_pos_held_cart, get_pos_held_cart, list_pos_held_cart_page,
    orders_are_shared, update_pos_held_cart,
};
use crate::error::AppError;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

/// Owners, managers and accountants see every open order; so does everyone
/// who sells in a shop with tables or rooms (owner decision, 10 Dec 2026), where one
/// person takes the order and another the payment.
pub(super) async fn sees_all(user: &AuthUser, pool: &PgPool) -> Result<bool, AppError> {
    Ok(user.role != Role::Cashier || orders_are_shared(pool).await?)
}

async fn actor<'a>(user: &'a AuthUser, pool: &PgPool) -> Result<HeldCartActor<'a>, AppError> {
    Ok(HeldCartActor {
        user_id: &user.id,
        sees_all: sees_all(user, pool).await?,
    })
}

#[derive(Debug, Deserialize)]
pub struct HeldCartPageQuery {
    pub mine: Option<bool>,
    pub search: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct DiscardQuery {
    pub expected_version: i32,
}

pub async fn page(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<HeldCartPageQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<PosHeldCartPage>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(|_| {
        AppError::validation("This request could not be read. Reload and try again.")
    })?;
    Ok(Json(
        list_pos_held_cart_page(
            &pool,
            actor(&user, &pool).await?,
            query.mine.unwrap_or(false),
            query.search.as_deref(),
            query.cursor.as_deref(),
            query.limit.unwrap_or(50),
        )
        .await?,
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<PosHeldCartCreate>, axum::extract::rejection::JsonRejection>,
) -> Result<(StatusCode, Json<PosHeldCartView>), AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let Json(request) = request.map_err(|_| {
        AppError::validation("This request could not be read. Reload and try again.")
    })?;
    let view = create_pos_held_cart(&pool, actor(&user, &pool).await?, request).await?;
    state.live.orders_changed(&user);
    Ok((StatusCode::CREATED, Json(view)))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PosHeldCartView>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        get_pos_held_cart(&pool, actor(&user, &pool).await?, &id).await?,
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<PosHeldCartUpdate>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<PosHeldCartView>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let Json(request) = request.map_err(|_| {
        AppError::validation("This request could not be read. Reload and try again.")
    })?;
    let view = update_pos_held_cart(&pool, actor(&user, &pool).await?, &id, request).await?;
    state.live.orders_changed(&user);
    Ok(Json(view))
}

/// Moves items to another open order, or to a new one (move, split, merge).
pub async fn move_items(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<MoveItems>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<MovedItems>, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let Json(request) = request.map_err(|_| {
        AppError::validation("This request could not be read. Reload and try again.")
    })?;
    let moved = move_held_items(&pool, actor(&user, &pool).await?, &id, request).await?;
    state.live.orders_changed(&user);
    Ok(Json(moved))
}

pub async fn discard(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    query: Result<Query<DiscardQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<StatusCode, AppError> {
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(|_| {
        AppError::validation("This request could not be read. Reload and try again.")
    })?;
    discard_pos_held_cart(
        &pool,
        actor(&user, &pool).await?,
        &id,
        query.expected_version,
    )
    .await?;
    state.live.orders_changed(&user);
    Ok(StatusCode::NO_CONTENT)
}

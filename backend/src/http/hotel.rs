//! Hotel rooms, stays and housekeeping (0135). Staff who sell run the front
//! desk; people who configure the shop set the rooms; housekeeping sees rooms
//! and nothing else.
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::hotel_rooms::{self, Housekeeping, HousekeepingRoom, RoomSave, Rooms};
use crate::domain::hotel_stays::{self, BillThrough, StayMoveRequest, StayWrite, Stays};
use crate::error::AppError;

fn front_desk(user: &AuthUser, capability: Capability) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(capability)
}

pub async fn rooms(State(state): State<AppState>, user: AuthUser) -> Result<Json<Rooms>, AppError> {
    front_desk(&user, Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(hotel_rooms::rooms(&pool).await?))
}

pub async fn create_room(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<RoomSave>,
) -> Result<(StatusCode, Json<Rooms>), AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let pool = user.tenant_pool(&state)?;
    hotel_rooms::create_room(&pool, &user.id, body).await?;
    Ok((StatusCode::CREATED, Json(hotel_rooms::rooms(&pool).await?)))
}

pub async fn replace_room(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<RoomSave>,
) -> Result<Json<Rooms>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let pool = user.tenant_pool(&state)?;
    hotel_rooms::replace_room(&pool, &user.id, &id, body).await?;
    Ok(Json(hotel_rooms::rooms(&pool).await?))
}

pub async fn remove_room(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Rooms>, AppError> {
    user.require_capability(Capability::BusinessConfigure)?;
    let pool = user.tenant_pool(&state)?;
    hotel_rooms::remove_room(&pool, &user.id, &id).await?;
    Ok(Json(hotel_rooms::rooms(&pool).await?))
}

pub async fn housekeeping(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<HousekeepingRoom>>, AppError> {
    user.require_capability(Capability::RoomsUpdate)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(hotel_rooms::housekeeping(&pool).await?))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HousekeepingWrite {
    pub status: Housekeeping,
}

pub async fn set_housekeeping(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<HousekeepingWrite>,
) -> Result<Json<Vec<HousekeepingRoom>>, AppError> {
    user.require_capability(Capability::RoomsUpdate)?;
    let pool = user.tenant_pool(&state)?;
    hotel_rooms::set_housekeeping(&pool, &user.id, &id, body.status).await?;
    Ok(Json(hotel_rooms::housekeeping(&pool).await?))
}

#[derive(Debug, Deserialize)]
pub struct StayRange {
    pub from: NaiveDate,
    pub to: NaiveDate,
}

pub async fn stays(
    State(state): State<AppState>,
    user: AuthUser,
    Query(range): Query<StayRange>,
) -> Result<Json<Stays>, AppError> {
    front_desk(&user, Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(hotel_stays::stays(&pool, range.from, range.to).await?))
}

pub async fn book(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<StayWrite>,
) -> Result<StatusCode, AppError> {
    front_desk(&user, Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    hotel_stays::book(&pool, &user.id, user.can(Capability::PriceOverride), body).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn change(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<StayWrite>,
) -> Result<StatusCode, AppError> {
    front_desk(&user, Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let may_change_price = user.can(Capability::PriceOverride);
    hotel_stays::change(&pool, &user.id, may_change_price, &id, body).await?;
    state.live.orders_changed(&user);
    Ok(StatusCode::NO_CONTENT)
}

/// The held cart to complete in Sell, when there is one.
#[derive(Debug, Serialize)]
pub struct Bill {
    pub held_cart_id: Option<String>,
}

pub async fn move_stay(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<StayMoveRequest>,
) -> Result<Json<Bill>, AppError> {
    front_desk(&user, Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let held_cart_id = hotel_stays::move_stay(&pool, &user.id, &id, body).await?;
    state.live.orders_changed(&user);
    Ok(Json(Bill { held_cart_id }))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BillRequest {
    pub through: BillThrough,
}

pub async fn bill(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<BillRequest>,
) -> Result<Json<Bill>, AppError> {
    front_desk(&user, Capability::SalesDocumentWrite)?;
    let pool = user.tenant_pool(&state)?;
    let held_cart_id = hotel_stays::open_bill(&pool, &user.id, &id, body.through).await?;
    state.live.orders_changed(&user);
    Ok(Json(Bill {
        held_cart_id: Some(held_cart_id),
    }))
}

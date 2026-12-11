//! The kitchen screen: tickets split by station, moved new -> ready -> done.
//! Staff who read sales or work in the kitchen see the board; `kitchen_update`
//! moves tickets. Capabilities alone gate these: Kitchen holds no other.
use axum::Json;
use axum::extract::{Path, Query, State};
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::domain::kitchen::{
    KitchenBoard, KitchenTicketMove, KitchenTicketView, kitchen_board, move_kitchen_ticket,
    sale_tickets,
};
use crate::error::AppError;

pub(super) fn reads_tickets(user: &AuthUser) -> Result<(), AppError> {
    if user.can(Capability::KitchenUpdate) {
        Ok(())
    } else {
        user.require_capability(Capability::SalesDocumentRead)
    }
}

fn unreadable(_: axum::extract::rejection::QueryRejection) -> AppError {
    AppError::validation("This request could not be read. Reload and try again.")
}

#[derive(Debug, Deserialize)]
pub struct BoardQuery {
    pub station: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TicketsQuery {
    pub document_id: String,
}

pub async fn board(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<BoardQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<KitchenBoard>, AppError> {
    reads_tickets(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(unreadable)?;
    Ok(Json(kitchen_board(&pool, query.station.as_deref()).await?))
}

pub async fn tickets(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<TicketsQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<Vec<KitchenTicketView>>, AppError> {
    reads_tickets(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(unreadable)?;
    Ok(Json(sale_tickets(&pool, &query.document_id).await?))
}

pub async fn move_ticket(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<KitchenTicketMove>,
) -> Result<Json<KitchenTicketView>, AppError> {
    user.require_capability(Capability::KitchenUpdate)?;
    let pool = user.tenant_pool(&state)?;
    let ticket = move_kitchen_ticket(&pool, &user.id, &id, body).await?;
    state.live.orders_changed(&user);
    Ok(Json(ticket))
}

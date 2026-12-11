//! The kitchen screen: tickets split by station, moved new -> ready -> done.
//! Staff who read sales or work in the kitchen see the board; `kitchen_update`
//! moves tickets. Capabilities alone gate these: Kitchen holds no other.
use std::convert::Infallible;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::header::CACHE_CONTROL;
use axum::response::IntoResponse;
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::stream::{self, StreamExt};
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::domain::kitchen::{
    KitchenBoard, KitchenLineTick, KitchenTicketMove, KitchenTicketView, kitchen_board,
    move_kitchen_ticket, sale_tickets, tick_kitchen_line,
};
use crate::error::AppError;

fn reads_tickets(user: &AuthUser) -> Result<(), AppError> {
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

pub async fn tick_line(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<KitchenLineTick>,
) -> Result<Json<KitchenTicketView>, AppError> {
    user.require_capability(Capability::KitchenUpdate)?;
    let pool = user.tenant_pool(&state)?;
    let ticket = tick_kitchen_line(&pool, &user.id, &id, body).await?;
    state.live.orders_changed(&user);
    Ok(Json(ticket))
}

/// `GET /api/live/orders`: server-sent events for open orders and tickets.
/// Reads nothing from the database.
pub async fn live_orders(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<impl IntoResponse, AppError> {
    reads_tickets(&user)?;
    let live = state.live.listen(&user).ok_or_else(|| {
        AppError::new(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "live_streams_full",
            "Too many screens are open. This one refreshes by itself.",
        )
    })?;
    // The first event opens the stream through the proxy at once.
    let opened =
        stream::once(async { Ok::<_, Infallible>(Event::default().event("ready").data("1")) });
    let changes = stream::unfold(live, |mut live| async move {
        live.next()
            .await
            .map(|()| (Ok(Event::default().event("changed").data("1")), live))
    });
    Ok((
        // `no-transform`: a proxy that compresses would hold messages back.
        [(CACHE_CONTROL, "no-cache, no-transform")],
        Sse::new(opened.chain(changes)).keep_alive(KeepAlive::default()),
    ))
}

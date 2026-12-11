//! `GET /api/live/orders`: server-sent events for open orders and tickets.
use std::convert::Infallible;

use axum::extract::State;
use axum::http::header::CACHE_CONTROL;
use axum::response::IntoResponse;
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::stream::{self, StreamExt};

use crate::AppState;
use crate::auth::extract::AuthUser;
use crate::error::AppError;

pub async fn orders(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<impl IntoResponse, AppError> {
    super::kitchen::reads_tickets(&user)?;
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

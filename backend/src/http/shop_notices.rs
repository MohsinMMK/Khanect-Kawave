//! Console announcements as shops read them (`docs/specs/platform.md`,
//! Console sign-up and announcements). Any signed-in person may read the
//! notices for their shop and hide a dismissible one for themself; both
//! work during a maintenance window.
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};

use crate::auth::console::announcements::{self, ShopNotices};
use crate::auth::extract::AllowAccessPending;
use crate::{AppState, error::AppError};

pub async fn list(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<ShopNotices>, AppError> {
    Ok(Json(announcements::for_shop(&state, &user).await?))
}

pub async fn dismiss(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Path(announcement_id): Path<String>,
) -> Result<StatusCode, AppError> {
    announcements::dismiss(&state, &user, &announcement_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

//! Console routes (`docs/specs/platform.md`, Console). Thin handlers: the
//! owner check and all queries live in `auth::console`. Every route takes
//! `AllowAccessPending` so the owner's own waiting shop never locks the
//! Console; the extractor also enforces CSRF on the approve POST like every
//! other authenticated write. Non-owners get `404 not_found` everywhere.
use axum::{
    Json,
    body::Bytes,
    extract::{Path, State},
};
use serde::{Deserialize, Serialize};

use crate::auth::console::{self, ShopDetail, ShopRow};
use crate::auth::extract::AllowAccessPending;
use crate::{AppState, error::AppError};

#[derive(Serialize)]
pub struct SummaryResponse {
    pub waiting: i64,
}

#[derive(Serialize)]
pub struct ShopsResponse {
    pub shops: Vec<ShopRow>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApproveRequest {
    #[serde(default)]
    pub current_password: Option<String>,
    #[serde(default)]
    pub google_confirmation: Option<String>,
}

#[derive(Serialize)]
pub struct ApproveResponse {
    pub approved: bool,
}

/// How many shops wait for approval.
pub async fn summary(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<SummaryResponse>, AppError> {
    console::require_owner(&state, &user).await?;
    Ok(Json(SummaryResponse {
        waiting: console::waiting_count(&state).await?,
    }))
}

/// Every shop, waiting ones first.
pub async fn shops(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<ShopsResponse>, AppError> {
    console::require_owner(&state, &user).await?;
    Ok(Json(ShopsResponse {
        shops: console::list_shops(&state).await?,
    }))
}

/// One shop: setup details and people.
pub async fn shop(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Path(business_id): Path<String>,
) -> Result<Json<ShopDetail>, AppError> {
    console::require_owner(&state, &user).await?;
    Ok(Json(console::shop_detail(&state, &business_id).await?))
}

/// Let a waiting shop in. Needs the owner's password or a Google confirmation.
pub async fn approve(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Path(business_id): Path<String>,
    body: Bytes,
) -> Result<Json<ApproveResponse>, AppError> {
    let owner = console::require_owner(&state, &user).await?;
    // A malformed id is 404 before any password work.
    console::canonical_business_id(&business_id)?;
    // Parsed after the owner check, so a signed-in stranger gets the same
    // 404 for a broken body as for a good one.
    let body: ApproveRequest = serde_json::from_slice(&body)
        .map_err(|_| AppError::validation("Enter your password to approve this shop."))?;
    // Password work happens here, before any lock.
    let proof = console::prepare_step_up(
        &state,
        &owner,
        body.current_password.as_deref().unwrap_or(""),
        body.google_confirmation.as_deref(),
    )
    .await?;
    let approved = console::approve_shop(&state, &owner, &business_id, &proof).await?;
    Ok(Json(ApproveResponse { approved }))
}

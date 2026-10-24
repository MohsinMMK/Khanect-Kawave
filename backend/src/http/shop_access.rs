//! Shop access routes (`docs/specs/platform.md`, Shop access).
use axum::{Json, extract::State};
use serde::Deserialize;

use crate::auth::extract::{AllowAccessPending, ClientIp};
use crate::auth::shop_access::{self, LinkView};
use crate::db::require_pool;
use crate::{AppState, error::AppError};

#[derive(Deserialize)]
pub struct EnterCodeRequest {
    pub code: String,
}

#[derive(Deserialize)]
pub struct LinkRequest {
    pub token: String,
}

/// The waiting shop enters the code the product owner gave it.
pub async fn enter_code(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    Json(body): Json<EnterCodeRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let business_id = user.business_id.clone().ok_or_else(AppError::forbidden)?;
    if body.code.len() > 64 {
        return Err(AppError::validation("Enter the 6-digit access code."));
    }
    let control = require_pool(&state.control)?;
    shop_access::enter_code(control, &business_id, &body.code).await?;
    Ok(Json(serde_json::json!({ "access_pending": false })))
}

/// After a decline, the owner asks Khanect to look again (once). The shop
/// waits again; a second decline is final.
pub async fn ask_again(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
) -> Result<Json<serde_json::Value>, AppError> {
    let business_id = user.business_id.clone().ok_or_else(AppError::forbidden)?;
    if user.role != crate::auth::extract::Role::Owner {
        return Err(AppError::forbidden());
    }
    let control = require_pool(&state.control)?;
    let mail = state.lifecycle.approver_mail();
    shop_access::ask_again(control, &business_id, mail.as_ref()).await?;
    Ok(Json(serde_json::json!({ "access_pending": true })))
}

/// The approve page: which shop the emailed link lets in.
pub async fn inspect_link(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<LinkRequest>,
) -> Result<Json<LinkView>, AppError> {
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let control = require_pool(&state.control)?;
    Ok(Json(
        shop_access::inspect_link(control, body.token.trim()).await?,
    ))
}

/// The approve button on that page. Single use.
pub async fn approve_link(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(body): Json<LinkRequest>,
) -> Result<Json<LinkView>, AppError> {
    crate::auth::rate_limit::throttle_public_route(&state, ip).await?;
    let control = require_pool(&state.control)?;
    Ok(Json(
        shop_access::approve_link(control, body.token.trim()).await?,
    ))
}

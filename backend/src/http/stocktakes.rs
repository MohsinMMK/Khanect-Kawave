use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::stocktakes::{
    ApproveStocktake, CreateStocktake, RebaseStocktake, RecordStocktakeCounts, StocktakeSession,
    StocktakeSessionSummary, approve_and_post as approve_stocktake_record,
    create_session as create_session_record, get_session as get_session_record,
    list_sessions as list_session_records, rebase_session as rebase_session_record,
    record_counts as record_counts_record,
};
use crate::error::AppError;

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<StocktakeSessionSummary>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(list_session_records(&__tenant_pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateStocktake>,
) -> Result<(StatusCode, Json<StocktakeSession>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    Ok((
        StatusCode::CREATED,
        Json(create_session_record(&__tenant_pool, &user.id, body).await?),
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<StocktakeSession>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(get_session_record(&__tenant_pool, &id).await?))
}

pub async fn count(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<RecordStocktakeCounts>,
) -> Result<Json<StocktakeSession>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    Ok(Json(
        record_counts_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

pub async fn rebase(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<RebaseStocktake>,
) -> Result<Json<StocktakeSession>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    Ok(Json(
        rebase_session_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

pub async fn approve(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ApproveStocktake>,
) -> Result<Json<StocktakeSession>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    // S1=A: owner alone approves with mandatory reason.
    user.require_role(&[Role::Owner])?;
    Ok(Json(
        approve_stocktake_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

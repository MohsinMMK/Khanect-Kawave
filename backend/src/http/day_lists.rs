//! Till › Day: the opening and closing lists and the handover notes. Staff who
//! read sales tick and write; people who run the books set the lists.
use axum::Json;
use axum::extract::{Path, State};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::day_lists::{
    DayList, DayListWrite, DayLists, DayTaskTick, HandoverNoteWrite, add_handover_note, day_lists,
    save_day_list, tick_day_task,
};
use crate::error::AppError;

pub async fn read(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<DayLists>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(day_lists(&pool).await?))
}

pub async fn save(
    State(state): State<AppState>,
    user: AuthUser,
    Path(list): Path<DayList>,
    Json(body): Json<DayListWrite>,
) -> Result<Json<DayLists>, AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])?;
    let pool = user.tenant_pool(&state)?;
    save_day_list(&pool, &user.id, list, body).await?;
    Ok(Json(day_lists(&pool).await?))
}

pub async fn tick(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<DayTaskTick>,
) -> Result<Json<DayLists>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    tick_day_task(&pool, &user.id, &id, body).await?;
    Ok(Json(day_lists(&pool).await?))
}

pub async fn add_note(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<HandoverNoteWrite>,
) -> Result<Json<DayLists>, AppError> {
    user.require_capability(Capability::SalesDocumentRead)?;
    let pool = user.tenant_pool(&state)?;
    add_handover_note(&pool, &user.id, body).await?;
    Ok(Json(day_lists(&pool).await?))
}

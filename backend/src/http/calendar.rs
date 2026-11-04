//! The shared shop calendar. Every staff role reads and edits every event;
//! the owner removes any event and others only their own.
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::calendar::{
    AppDateAccess, CalendarEvent, CalendarEventRemove, CalendarEventRequest, CalendarRange,
    StaffNames, calendar_range, create_event, remove_event, update_event,
};
use crate::domain::calendar_activity::{
    ActivityAccess, ActivityCounts, ActivityDayPage, activity_counts, activity_day,
};
use crate::error::AppError;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

/// Names from the shop's own records: usernames in the legacy shop, member
/// display names (or emails) in a managed shop.
fn staff_names(user: &AuthUser) -> StaffNames<'_> {
    StaffNames::for_business(user.business_id.as_deref())
}

fn unreadable() -> AppError {
    AppError::validation("This request could not be read. Reload and try again.")
}

#[derive(Debug, Deserialize)]
pub struct CalendarRangeQuery {
    pub from: Option<String>,
    pub to: Option<String>,
}

pub async fn range(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<CalendarRangeQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<CalendarRange>, AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(|_| unreadable())?;
    let access = AppDateAccess::for_staff(
        user.role == Role::Cashier,
        user.can(Capability::SalesDocumentRead),
    );
    Ok(Json(
        calendar_range(
            &pool,
            staff_names(&user),
            query.from.as_deref().unwrap_or(""),
            query.to.as_deref().unwrap_or(""),
            access,
        )
        .await?,
    ))
}

/// What the viewer may read in the shop's activity, from the same roles and
/// permissions as the registers the records come from.
fn activity_access(user: &AuthUser) -> ActivityAccess {
    ActivityAccess::for_staff(
        user.role == Role::Cashier,
        user.can(Capability::SalesDocumentRead),
    )
}

/// `GET /api/calendar/activity`: how many things happened on each day of
/// `[from, to)`, by kind.
pub async fn activity(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<CalendarRangeQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<ActivityCounts>, AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(|_| unreadable())?;
    Ok(Json(
        activity_counts(
            &pool,
            query.from.as_deref().unwrap_or(""),
            query.to.as_deref().unwrap_or(""),
            activity_access(&user),
        )
        .await?,
    ))
}

#[derive(Debug, Deserialize)]
pub struct ActivityDayQuery {
    pub date: Option<String>,
    pub kind: Option<String>,
    pub cursor: Option<String>,
}

/// `GET /api/calendar/activity/day`: one page of what happened on a day,
/// newest first.
pub async fn activity_for_day(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<ActivityDayQuery>, axum::extract::rejection::QueryRejection>,
) -> Result<Json<ActivityDayPage>, AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Query(query) = query.map_err(|_| unreadable())?;
    Ok(Json(
        activity_day(
            &pool,
            staff_names(&user),
            query.date.as_deref().unwrap_or(""),
            query.kind.as_deref(),
            query.cursor.as_deref(),
            activity_access(&user),
        )
        .await?,
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<CalendarEventRequest>, axum::extract::rejection::JsonRejection>,
) -> Result<(StatusCode, Json<CalendarEvent>), AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Json(request) = request.map_err(|_| unreadable())?;
    Ok((
        StatusCode::CREATED,
        Json(create_event(&pool, staff_names(&user), &user.id, request).await?),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<CalendarEventRequest>, axum::extract::rejection::JsonRejection>,
) -> Result<Json<CalendarEvent>, AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Json(request) = request.map_err(|_| unreadable())?;
    Ok(Json(
        update_event(&pool, staff_names(&user), &user.id, &id, request).await?,
    ))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<CalendarEventRemove>, axum::extract::rejection::JsonRejection>,
) -> Result<StatusCode, AppError> {
    staff(&user)?;
    let pool = user.tenant_pool(&state)?;
    let Json(request) = request.map_err(|_| unreadable())?;
    remove_event(&pool, &user.id, user.role == Role::Owner, &id, request).await?;
    Ok(StatusCode::NO_CONTENT)
}

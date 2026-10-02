use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::db::require_pool;
use crate::domain::reservations::{
    self, ExtendRequest, ReleaseRequest, ReservationView, ReserveRequest,
};
use crate::domain::sales_work::{
    SalesWorkAccept, SalesWorkCreate, SalesWorkFulfillmentRequest, SalesWorkFulfillmentResult,
    SalesWorkSummary, SalesWorkTransition, SalesWorkUpdate, SalesWorkView, accept_sales_work,
    cancel_sales_work, create_sales_work, fulfill_sales_work_authorized, get_sales_work,
    issue_quotation, list_sales_work, list_sales_work_page, update_sales_work,
};
use crate::error::AppError;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<SalesWorkSummary>>, AppError> {
    staff(&user)?;
    Ok(Json(list_sales_work(require_pool(&state.database)?).await?))
}

#[derive(Debug, Deserialize)]
pub struct SalesWorkPageQuery {
    pub search: Option<String>,
    pub kind: Option<String>,
    pub stage: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

pub async fn page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<SalesWorkPageQuery>,
) -> Result<Json<crate::domain::sales_work::SalesWorkPage>, AppError> {
    staff(&user)?;
    Ok(Json(
        list_sales_work_page(
            require_pool(&state.database)?,
            query.search.as_deref(),
            query.kind.as_deref(),
            query.stage.as_deref(),
            query.cursor.as_deref(),
            query.limit.unwrap_or(50),
        )
        .await?,
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<SalesWorkView>, AppError> {
    staff(&user)?;
    Ok(Json(
        get_sales_work(require_pool(&state.database)?, &id).await?,
    ))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(request): Json<SalesWorkCreate>,
) -> Result<(StatusCode, Json<SalesWorkView>), AppError> {
    staff(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(
            create_sales_work(
                require_pool(&state.database)?,
                &user.id,
                user.role != Role::Cashier,
                request,
            )
            .await?,
        ),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkUpdate>,
) -> Result<Json<SalesWorkView>, AppError> {
    staff(&user)?;
    Ok(Json(
        update_sales_work(
            require_pool(&state.database)?,
            &user.id,
            user.role != Role::Cashier,
            &id,
            request,
        )
        .await?,
    ))
}

pub async fn issue(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkTransition>,
) -> Result<Json<SalesWorkView>, AppError> {
    staff(&user)?;
    Ok(Json(
        issue_quotation(require_pool(&state.database)?, &user.id, &id, request).await?,
    ))
}

pub async fn accept(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkAccept>,
) -> Result<Json<SalesWorkView>, AppError> {
    books(&user)?;
    Ok(Json(
        accept_sales_work(require_pool(&state.database)?, &user.id, &id, request).await?,
    ))
}

pub async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkTransition>,
) -> Result<Json<SalesWorkView>, AppError> {
    staff(&user)?;
    Ok(Json(
        cancel_sales_work(require_pool(&state.database)?, &user.id, &id, request).await?,
    ))
}

pub async fn fulfill(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkFulfillmentRequest>,
) -> Result<(StatusCode, Json<SalesWorkFulfillmentResult>), AppError> {
    staff(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(
            fulfill_sales_work_authorized(
                require_pool(&state.database)?,
                &user.id,
                user.role == Role::Owner,
                &id,
                request,
            )
            .await?,
        ),
    ))
}

pub async fn list_reservations(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ReservationView>>, AppError> {
    staff(&user)?;
    Ok(Json(
        reservations::list_reservations(require_pool(&state.database)?, &id).await?,
    ))
}

pub async fn reserve(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ReserveRequest>,
) -> Result<(StatusCode, Json<Vec<ReservationView>>), AppError> {
    books(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(reservations::reserve(require_pool(&state.database)?, &user.id, &id, request).await?),
    ))
}

pub async fn release_reservation(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ReleaseRequest>,
) -> Result<Json<ReservationView>, AppError> {
    books(&user)?;
    Ok(Json(
        reservations::release_reservation(require_pool(&state.database)?, &user.id, &id, request)
            .await?,
    ))
}

pub async fn extend_reservation(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ExtendRequest>,
) -> Result<Json<ReservationView>, AppError> {
    books(&user)?;
    Ok(Json(
        reservations::extend_reservation(require_pool(&state.database)?, &user.id, &id, request)
            .await?,
    ))
}

pub async fn sweep_reservations(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    books(&user)?;
    let expired = reservations::sweep_expired(require_pool(&state.database)?, &user.id).await?;
    Ok(Json(serde_json::json!({ "expired": expired })))
}

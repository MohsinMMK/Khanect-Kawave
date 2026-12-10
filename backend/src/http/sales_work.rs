use axum::Json;
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::custom_properties::{CustomRecordQuery, RecordKind, custom_query_from_raw};
use crate::domain::reservations::{
    self, ExtendRequest, ReleaseRequest, ReservationView, ReserveRequest,
};
use crate::domain::sales_work::{
    SalesWorkAccept, SalesWorkCreate, SalesWorkFilter, SalesWorkFulfillmentRequest,
    SalesWorkFulfillmentResult, SalesWorkSort, SalesWorkTotals, SalesWorkTransition,
    SalesWorkUpdate, SalesWorkView, accept_sales_work, cancel_sales_work, create_sales_work,
    fulfill_sales_work_authorized, get_sales_work, issue_quotation, list_sales_work_page,
    list_sales_work_sorted_page, sales_work_totals, update_sales_work,
};
use crate::error::AppError;

fn staff(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

#[derive(Debug, Deserialize)]
pub struct SalesWorkPageQuery {
    pub search: Option<String>,
    pub kind: Option<String>,
    pub stage: Option<String>,
    pub cursor: Option<String>,
    /// `<key>_<asc|desc>`; with `sort` or `offset` the page is offset-paged.
    pub sort: Option<String>,
    pub offset: Option<i64>,
    pub limit: Option<i64>,
    /// One customer's quotes and orders; always offset-paged.
    pub party_id: Option<String>,
}

pub async fn page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<SalesWorkPageQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<crate::domain::sales_work::SalesWorkPage>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    let limit = query.limit.unwrap_or(50);
    let party_id = query.party_id.as_deref().filter(|value| !value.is_empty());
    // An empty `sort=` reads as no sort, as on the other registers.
    let sort = query.sort.as_deref().filter(|value| !value.is_empty());
    // `cp_filter` (repeatable) and `cp_sort` by the shop's quote properties;
    // either one makes the page offset-paged.
    let custom = custom_query_from_raw(
        &__tenant_pool,
        RecordKind::Quote,
        user.role,
        raw_query.as_deref(),
    )
    .await?;
    let has_custom = custom != CustomRecordQuery::default();
    if sort.is_none() && query.offset.is_none() && party_id.is_none() && !has_custom {
        return Ok(Json(
            list_sales_work_page(
                &__tenant_pool,
                query.search.as_deref(),
                query.kind.as_deref(),
                query.stage.as_deref(),
                query.cursor.as_deref(),
                limit,
            )
            .await?,
        ));
    }
    if query.cursor.is_some() {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    let sort = match sort {
        Some(value) => SalesWorkSort::parse(value)?,
        None => SalesWorkSort::parse("date_desc")?,
    };
    Ok(Json(
        list_sales_work_sorted_page(
            &__tenant_pool,
            SalesWorkFilter {
                search: query.search.as_deref(),
                kind: query.kind.as_deref(),
                stage: query.stage.as_deref(),
                party_id,
            },
            sort,
            query.offset.unwrap_or(0),
            limit,
            &custom,
        )
        .await?,
    ))
}

#[derive(Debug, Deserialize)]
pub struct SalesWorkTotalsQuery {
    pub search: Option<String>,
    pub kind: Option<String>,
}

pub async fn totals(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<SalesWorkTotalsQuery>,
) -> Result<Json<SalesWorkTotals>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    Ok(Json(
        sales_work_totals(
            &__tenant_pool,
            query.search.as_deref(),
            query.kind.as_deref(),
        )
        .await?,
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<SalesWorkView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    Ok(Json(get_sales_work(&__tenant_pool, &id).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(request): Json<SalesWorkCreate>,
) -> Result<(StatusCode, Json<SalesWorkView>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    Ok((
        StatusCode::CREATED,
        Json(
            create_sales_work(
                &__tenant_pool,
                &user.id,
                user.can(Capability::PriceOverride),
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
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    Ok(Json(
        update_sales_work(
            &__tenant_pool,
            &user.id,
            user.can(Capability::PriceOverride),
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
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentIssue)?;
    Ok(Json(
        issue_quotation(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn accept(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkAccept>,
) -> Result<Json<SalesWorkView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(
        accept_sales_work(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkTransition>,
) -> Result<Json<SalesWorkView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentWrite)?;
    Ok(Json(
        cancel_sales_work(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn fulfill(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<SalesWorkFulfillmentRequest>,
) -> Result<(StatusCode, Json<SalesWorkFulfillmentResult>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    user.require_capability(Capability::SalesDocumentIssue)?;
    Ok((
        StatusCode::CREATED,
        Json(
            fulfill_sales_work_authorized(
                &__tenant_pool,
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
    let __tenant_pool = user.tenant_pool(&state)?;
    staff(&user)?;
    Ok(Json(
        reservations::list_reservations(&__tenant_pool, &id).await?,
    ))
}

pub async fn reserve(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ReserveRequest>,
) -> Result<(StatusCode, Json<Vec<ReservationView>>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(reservations::reserve(&__tenant_pool, &user.id, &id, request).await?),
    ))
}

pub async fn release_reservation(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ReleaseRequest>,
) -> Result<Json<ReservationView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(
        reservations::release_reservation(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn extend_reservation(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<ExtendRequest>,
) -> Result<Json<ReservationView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(
        reservations::extend_reservation(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn sweep_reservations(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let expired = reservations::sweep_expired(&__tenant_pool, &user.id).await?;
    Ok(Json(serde_json::json!({ "expired": expired })))
}

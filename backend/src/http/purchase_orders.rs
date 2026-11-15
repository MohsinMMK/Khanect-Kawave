use axum::Json;
use axum::extract::{Path, Query, RawQuery, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::custom_properties::{RecordKind, custom_query_from_raw};
use crate::domain::money_registers::RegisterSort;
use crate::domain::purchase_orders::{
    PURCHASE_ORDER_SORT_KEYS, PurchaseOrderCreate, PurchaseOrderPage, PurchaseOrderPageFilter,
    PurchaseOrderReceiptRequest, PurchaseOrderReceiptResult, PurchaseOrderRegisterStatus,
    PurchaseOrderSummary, PurchaseOrderTransition, PurchaseOrderUpdate, PurchaseOrderView,
    cancel_purchase_order, confirm_purchase_order, create_purchase_order, get_purchase_order,
    list_purchase_order_page, list_purchase_orders, purchase_order_default_sort,
    receive_purchase_order, update_purchase_order,
};
use crate::error::AppError;

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<PurchaseOrderSummary>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(list_purchase_orders(&__tenant_pool).await?))
}

#[derive(Debug, Deserialize)]
pub struct PurchaseOrderPageQuery {
    /// `draft`, `confirmed`, `partial`, `received` or `cancelled`; every
    /// order when absent.
    status: Option<String>,
    supplier_id: Option<String>,
    search: Option<String>,
    /// `<updated|number|supplier|total>_<asc|desc>`; default `updated_desc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

/// One page of the Purchase orders register, last changed first.
pub async fn page(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<PurchaseOrderPageQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<PurchaseOrderPage>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    // `cp_filter` (repeatable) and `cp_sort` by the shop's order properties.
    let custom = custom_query_from_raw(
        &__tenant_pool,
        RecordKind::PurchaseOrder,
        user.role,
        raw_query.as_deref(),
    )
    .await?;
    let status = query
        .status
        .as_deref()
        .filter(|value| !value.is_empty())
        .map(PurchaseOrderRegisterStatus::parse)
        .transpose()?;
    let sort = match query.sort.as_deref().filter(|value| !value.is_empty()) {
        Some(value) => RegisterSort::parse(value, &PURCHASE_ORDER_SORT_KEYS)?,
        None => purchase_order_default_sort(),
    };
    Ok(Json(
        list_purchase_order_page(
            &__tenant_pool,
            &PurchaseOrderPageFilter {
                status,
                supplier_id: query.supplier_id.as_deref().filter(|id| !id.is_empty()),
                search: query.search.as_deref(),
                sort,
                offset: query.offset.unwrap_or(0),
                limit: query.limit.unwrap_or(50),
                custom: &custom,
            },
        )
        .await?,
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    Ok(Json(get_purchase_order(&__tenant_pool, &id).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(request): Json<PurchaseOrderCreate>,
) -> Result<(StatusCode, Json<PurchaseOrderView>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    Ok((
        StatusCode::CREATED,
        Json(create_purchase_order(&__tenant_pool, &user.id, request).await?),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderUpdate>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    Ok(Json(
        update_purchase_order(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn confirm(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderTransition>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    Ok(Json(
        confirm_purchase_order(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderTransition>,
) -> Result<Json<PurchaseOrderView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    Ok(Json(
        cancel_purchase_order(&__tenant_pool, &user.id, &id, request).await?,
    ))
}

pub async fn receive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(request): Json<PurchaseOrderReceiptRequest>,
) -> Result<(StatusCode, Json<PurchaseOrderReceiptResult>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::PurchaseRecord)?;
    Ok((
        StatusCode::CREATED,
        Json(receive_purchase_order(&__tenant_pool, &user.id, &id, request).await?),
    ))
}

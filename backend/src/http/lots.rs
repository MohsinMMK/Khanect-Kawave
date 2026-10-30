use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::lot_register::{
    LOT_SORT_KEYS, LotRegisterFilter, LotRegisterPage, LotStatus, default_lot_sort,
    list_lot_register_page,
};
use crate::domain::lots::{
    LotSettingsWrite, attribute_legacy, ensure_lot, find_attribution_replay, get_settings,
    lot_alerts, lot_balances, normalize_lot_code, upsert_settings,
};
use crate::error::AppError;

fn books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

#[derive(Debug, Deserialize)]
pub struct LocationQuery {
    pub location_id: Option<String>,
}

pub async fn get_settings_route(
    State(state): State<AppState>,
    user: AuthUser,
    Path(variant_id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    let mut tx = pool.begin().await?;
    let settings = get_settings(&mut tx, &variant_id).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({
        "variant_id": settings.variant_id,
        "lot_tracking": settings.lot_tracking,
        "expiry_tracking": settings.expiry_tracking,
        "alert_window_days": settings.alert_window_days,
    })))
}

pub async fn put_settings_route(
    State(state): State<AppState>,
    user: AuthUser,
    Path(variant_id): Path<String>,
    Json(body): Json<LotSettingsWrite>,
) -> Result<Json<serde_json::Value>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    let pool = &__tenant_pool;
    let mut tx = pool.begin().await?;
    let settings = upsert_settings(&mut tx, &user.id, &variant_id, body).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({
        "variant_id": settings.variant_id,
        "lot_tracking": settings.lot_tracking,
        "expiry_tracking": settings.expiry_tracking,
        "alert_window_days": settings.alert_window_days,
    })))
}

pub async fn balances_route(
    State(state): State<AppState>,
    user: AuthUser,
    Path(variant_id): Path<String>,
    Query(query): Query<LocationQuery>,
) -> Result<Json<Vec<serde_json::Value>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    let mut tx = pool.begin().await?;
    let balances = lot_balances(&mut tx, &variant_id, query.location_id.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(
        balances
            .into_iter()
            .map(|balance| {
                serde_json::json!({
                    "lot_id": balance.lot_id,
                    "supplier_id": balance.supplier_id,
                    "supplier_lot_code": balance.supplier_lot_code,
                    "expiry_date": balance.expiry_date,
                    "location_id": balance.location_id,
                    "in_transit": balance.in_transit,
                    "quantity": balance.quantity,
                    "sellable": balance.sellable,
                    "quarantined": balance.quarantined,
                    "expired": balance.expired,
                })
            })
            .collect(),
    ))
}

#[derive(Debug, Deserialize)]
pub struct AttributeRequest {
    pub idempotency_key: String,
    pub location_id: String,
    pub supplier_id: String,
    pub supplier_lot_code: String,
    pub expiry_date: Option<chrono::NaiveDate>,
    pub quantity: String,
    pub reason: String,
}

pub async fn attribute_route(
    State(state): State<AppState>,
    user: AuthUser,
    Path(variant_id): Path<String>,
    Json(body): Json<AttributeRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    user.require_capability(Capability::StockManage)?;
    crate::domain::ledger::require_idempotency_key(&body.idempotency_key)?;
    // Reject >4-decimal quantities before posting: NUMERIC(20,4) columns
    // would otherwise round (releasing more quarantine than requested) or
    // raise constraint errors on smaller positive quantities.
    let quantity = crate::money::parse_quantity(&body.quantity).map_err(|_| {
        AppError::validation("Enter a quantity above zero with at most 4 decimal places.")
    })?;
    let code = normalize_lot_code(Some(&body.supplier_lot_code))?
        .ok_or_else(|| AppError::validation("Enter the batch number."))?;
    let hash = crate::domain::ledger::hash_payload(&serde_json::json!({
        "variant_id": variant_id,
        "location_id": body.location_id.trim(),
        "supplier_id": body.supplier_id.trim(),
        "supplier_lot_code": code,
        "expiry_date": body.expiry_date,
        "quantity": body.quantity.trim(),
        "reason": body.reason.trim(),
    }));
    let pool = &__tenant_pool;
    let mut tx = pool.begin().await?;
    crate::domain::stock::lock_variant_any_status(&mut tx, &variant_id).await?;
    if let Some(lot_id) =
        find_attribution_replay(&mut tx, &user.id, &body.idempotency_key, &hash).await?
    {
        tx.commit().await?;
        return Ok((
            StatusCode::OK,
            Json(serde_json::json!({ "lot_id": lot_id })),
        ));
    }
    let settings = get_settings(&mut tx, &variant_id).await?;
    if settings.expiry_tracking && body.expiry_date.is_none() {
        return Err(AppError::validation("Enter an expiry date for this item."));
    }
    let lot_id = ensure_lot(
        &mut tx,
        &user.id,
        &variant_id,
        body.supplier_id.trim(),
        &code,
        body.expiry_date,
    )
    .await?;
    attribute_legacy(
        &mut tx,
        &user.id,
        &variant_id,
        body.location_id.trim(),
        &lot_id,
        quantity,
        &body.reason,
        Some((body.idempotency_key.trim(), hash.as_str())),
    )
    .await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({ "lot_id": lot_id })),
    ))
}

pub async fn alerts_route(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<LocationQuery>,
) -> Result<Json<Vec<serde_json::Value>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    books(&user)?;
    let pool = &__tenant_pool;
    let mut tx = pool.begin().await?;
    let alerts = lot_alerts(&mut tx, query.location_id.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(
        alerts
            .into_iter()
            .map(|alert| {
                serde_json::json!({
                    "lot_id": alert.lot_id,
                    "variant_id": alert.variant_id,
                    "variant_sku": alert.variant_sku,
                    "location_id": alert.location_id,
                    "supplier_lot_code": alert.supplier_lot_code,
                    "expiry_date": alert.expiry_date,
                    "quantity": alert.quantity,
                    "status": alert.status,
                })
            })
            .collect(),
    ))
}

#[derive(Debug, Default, Deserialize)]
pub struct LotRegisterQuery {
    location_id: Option<String>,
    variant_id: Option<String>,
    id: Option<String>,
    /// `open`, `expiring`, `expired` or `empty`; every batch when absent.
    status: Option<String>,
    /// `true` leaves out batches with nothing left.
    in_stock: Option<bool>,
    search: Option<String>,
    /// `<expiry|item|batch|quantity|created>_<asc|desc>`; default `expiry_asc`.
    sort: Option<String>,
    offset: Option<i64>,
    limit: Option<i64>,
}

fn non_empty(value: &Option<String>) -> Option<&str> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// One page of the Batches & expiry register, soonest expiry first.
pub async fn register_route(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<LotRegisterQuery>,
) -> Result<Json<LotRegisterPage>, AppError> {
    let pool = user.tenant_pool(&state)?;
    books(&user)?;
    let status = non_empty(&query.status).map(LotStatus::parse).transpose()?;
    let sort = match non_empty(&query.sort) {
        Some(value) => crate::domain::money_registers::RegisterSort::parse(value, &LOT_SORT_KEYS)?,
        None => default_lot_sort(),
    };
    Ok(Json(
        list_lot_register_page(
            &pool,
            &LotRegisterFilter {
                location_id: non_empty(&query.location_id),
                variant_id: non_empty(&query.variant_id),
                id: non_empty(&query.id),
                status,
                in_stock: query.in_stock.unwrap_or(false),
                search: query.search.as_deref(),
                sort,
                offset: query.offset.unwrap_or(0),
                limit: query.limit.unwrap_or(50),
            },
        )
        .await?,
    ))
}

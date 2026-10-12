use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::pricing::{
    CustomerGroup, CustomerGroupWrite, ItemPricingView, ItemPricingWrite, PriceGroup,
    PriceGroupWrite, ResolvedPrice, create_customer_group as create_customer_group_record,
    create_price_group as create_price_group_record, get_item_pricing as get_item_pricing_record,
    list_customer_groups as list_customer_group_records,
    list_price_groups as list_price_group_records,
    replace_item_pricing as replace_item_pricing_record, resolve_price_pool,
    update_customer_group as update_customer_group_record,
    update_price_group as update_price_group_record,
};
use crate::domain::promotions::{
    PromotionPreview, PromotionPreviewRequest, PromotionSummary, PromotionView, PromotionWrite,
    create_promotion as create_promotion_record, get_promotion as get_promotion_record,
    list_promotions as list_promotion_records, preview_automatic_promotions,
    update_promotion as update_promotion_record,
};
use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct ResolveQuery {
    pub party_id: Option<String>,
    pub item_kind: String,
    pub item_id: String,
}

fn read(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

/// Books role plus the per-person `catalog_write` permission ("Add and
/// edit items and prices").
fn write(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])?;
    user.require_capability(Capability::CatalogWrite)
}

pub async fn price_groups(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<PriceGroup>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    Ok(Json(list_price_group_records(&__tenant_pool).await?))
}

pub async fn create_price_group(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PriceGroupWrite>,
) -> Result<(StatusCode, Json<PriceGroup>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_price_group_record(&__tenant_pool, &user.id, body).await?),
    ))
}

pub async fn update_price_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<PriceGroupWrite>,
) -> Result<Json<PriceGroup>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok(Json(
        update_price_group_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

pub async fn customer_groups(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<CustomerGroup>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    let mut groups = list_customer_group_records(&__tenant_pool).await?;
    if user.role == Role::Cashier {
        for group in &mut groups {
            group.credit_limit = None;
        }
    }
    Ok(Json(groups))
}

pub async fn create_customer_group(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CustomerGroupWrite>,
) -> Result<(StatusCode, Json<CustomerGroup>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_customer_group_record(&__tenant_pool, &user.id, body).await?),
    ))
}

pub async fn update_customer_group(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CustomerGroupWrite>,
) -> Result<Json<CustomerGroup>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok(Json(
        update_customer_group_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

pub async fn item_pricing(
    State(state): State<AppState>,
    user: AuthUser,
    Path((kind, id)): Path<(String, String)>,
) -> Result<Json<ItemPricingView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    Ok(Json(
        get_item_pricing_record(&__tenant_pool, &kind, &id).await?,
    ))
}

pub async fn replace_item_pricing(
    State(state): State<AppState>,
    user: AuthUser,
    Path((kind, id)): Path<(String, String)>,
    Json(body): Json<ItemPricingWrite>,
) -> Result<Json<ItemPricingView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok(Json(
        replace_item_pricing_record(&__tenant_pool, &user.id, &kind, &id, body).await?,
    ))
}

pub async fn promotions(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<PromotionSummary>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    Ok(Json(list_promotion_records(&__tenant_pool).await?))
}

pub async fn promotion(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<PromotionView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    Ok(Json(get_promotion_record(&__tenant_pool, &id).await?))
}

pub async fn create_promotion(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PromotionWrite>,
) -> Result<(StatusCode, Json<PromotionView>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_promotion_record(&__tenant_pool, &user.id, body).await?),
    ))
}

pub async fn update_promotion(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<PromotionWrite>,
) -> Result<Json<PromotionView>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    write(&user)?;
    Ok(Json(
        update_promotion_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

pub async fn promotion_preview(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PromotionPreviewRequest>,
) -> Result<Json<PromotionPreview>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    Ok(Json(
        preview_automatic_promotions(&__tenant_pool, body).await?,
    ))
}

pub async fn resolve(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ResolveQuery>,
) -> Result<Json<ResolvedPrice>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    read(&user)?;
    Ok(Json(
        resolve_price_pool(
            &__tenant_pool,
            query.party_id.as_deref(),
            &query.item_kind,
            &query.item_id,
        )
        .await?,
    ))
}

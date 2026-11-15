//! The Catalog tree's paged registers: brands, and models under a brand.

use axum::Json;
use axum::extract::{Query, RawQuery, State};
use serde::Deserialize;

use crate::AppState;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::catalog_registers::{
    BrandRegisterFilter, BrandRegisterPage, CATALOG_BRAND_SORT_KEYS, CATALOG_MODEL_SORT_KEYS,
    ModelBrandScope, ModelRegisterFilter, ModelRegisterPage, default_catalog_brand_sort,
    default_catalog_model_sort, list_brand_register_page, list_model_register_page,
};
use crate::domain::custom_properties::{RecordKind, custom_query_from_raw};
use crate::domain::money_registers::RegisterSort;
use crate::error::AppError;

/// The same people who can read `GET /api/products`.
fn catalog_read(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn non_empty(value: &Option<String>) -> Option<&str> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// `status=active` or `status=archived`; anything else is refused.
fn status_filter(value: &Option<String>) -> Result<Option<bool>, AppError> {
    match non_empty(value) {
        None => Ok(None),
        Some("active") => Ok(Some(true)),
        Some("archived") => Ok(Some(false)),
        Some(_) => Err(AppError::validation("Choose active or archived.")),
    }
}

#[derive(Debug, Deserialize)]
pub struct BrandRegisterQuery {
    pub search: Option<String>,
    pub sort: Option<String>,
    pub status: Option<String>,
    pub offset: Option<i64>,
    pub limit: Option<i64>,
}

pub async fn brands_register_route(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<BrandRegisterQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<BrandRegisterPage>, AppError> {
    let pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let sort = match non_empty(&query.sort) {
        Some(value) => RegisterSort::parse(value, &CATALOG_BRAND_SORT_KEYS)?,
        None => default_catalog_brand_sort(),
    };
    let active = status_filter(&query.status)?;
    // `cp_filter` (repeatable) and `cp_sort` by the shop's brand properties.
    let custom = custom_query_from_raw(
        &pool,
        RecordKind::CatalogBrand,
        user.role,
        raw_query.as_deref(),
    )
    .await?;
    Ok(Json(
        list_brand_register_page(
            &pool,
            &BrandRegisterFilter {
                search: query.search.as_deref(),
                custom: &custom,
                sort,
                active,
                offset: query.offset.unwrap_or(0),
                limit: query.limit.unwrap_or(50),
            },
        )
        .await?,
    ))
}

#[derive(Debug, Deserialize)]
pub struct ModelRegisterQuery {
    pub brand_id: Option<String>,
    pub unbranded: Option<bool>,
    pub search: Option<String>,
    pub sort: Option<String>,
    pub status: Option<String>,
    pub offset: Option<i64>,
    pub limit: Option<i64>,
}

pub async fn models_register_route(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<ModelRegisterQuery>,
    RawQuery(raw_query): RawQuery,
) -> Result<Json<ModelRegisterPage>, AppError> {
    let pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let brand = match (non_empty(&query.brand_id), query.unbranded.unwrap_or(false)) {
        (Some(_), true) => {
            return Err(AppError::validation(
                "Choose a brand or models without a brand, not both.",
            ));
        }
        (Some(id), false) => ModelBrandScope::Brand(id),
        (None, true) => ModelBrandScope::Unbranded,
        (None, false) => ModelBrandScope::All,
    };
    let sort = match non_empty(&query.sort) {
        Some(value) => RegisterSort::parse(value, &CATALOG_MODEL_SORT_KEYS)?,
        None => default_catalog_model_sort(),
    };
    let active = status_filter(&query.status)?;
    // `cp_filter` (repeatable) and `cp_sort` by the shop's model properties.
    let custom = custom_query_from_raw(
        &pool,
        RecordKind::CatalogProduct,
        user.role,
        raw_query.as_deref(),
    )
    .await?;
    Ok(Json(
        list_model_register_page(
            &pool,
            &ModelRegisterFilter {
                brand,
                search: query.search.as_deref(),
                custom: &custom,
                sort,
                active,
                offset: query.offset.unwrap_or(0),
                limit: query.limit.unwrap_or(50),
            },
        )
        .await?,
    ))
}

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::Deserialize;

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::catalog::{
    CatalogBaseUnit, CatalogBaseUnitCreate, CatalogBaseUnitPatch, CatalogCategory,
    CatalogCategoryPatch, CatalogCategoryWrite, Product, ProductCreate, ProductPatch, ProductTrim,
    Service, ServicePatch, ServiceWrite, TrimPatch, TrimWrite, Variant, VariantBaseUnitWrite,
    VariantPatch, VariantWrite, assign_variant_base_unit as assign_variant_base_unit_record,
    create_base_unit as create_base_unit_record, create_category as create_category_record,
    create_product as create_product_record, create_service as create_service_record,
    create_trim as create_trim_record, create_variant as create_variant_record,
    delete_trim as delete_trim_record, get_product as get_product_record,
    get_service as get_service_record, get_variant as get_variant_record,
    get_variant_by_barcode as get_variant_by_barcode_record,
    list_base_units as list_base_unit_records, list_categories as list_category_records,
    list_products as list_product_records, list_services as list_service_records,
    list_trims as list_trim_records, list_variants as list_variant_records,
    update_base_unit as update_base_unit_record, update_category as update_category_record,
    update_product as update_product_record, update_service as update_service_record,
    update_trim as update_trim_record, update_variant as update_variant_record,
};
use crate::domain::catalog_import::{
    CatalogImportCommitRequest, CatalogImportCommitResult, CatalogImportPreview,
    CatalogImportPreviewRequest, commit_import as commit_catalog_import,
    preview_import as preview_catalog_import,
};
use crate::domain::catalog_units::{
    CatalogPackVersion, ConfigureVariantUnitRequest, ConversionValidation, CreatePackRequest,
    RevisePackRequest, ValidateConversionRequest, VariantUnitProfile,
    configure_variant_unit as configure_variant_unit_record, create_pack as create_pack_record,
    list_unit_profiles as list_unit_profile_records, revise_pack as revise_pack_record,
    validate_conversion as validate_conversion_record,
};
use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct VariantQuery {
    pub product_id: Option<String>,
}

fn catalog_read(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])
}

fn catalog_books(user: &AuthUser) -> Result<(), AppError> {
    user.require_role(&[Role::Owner, Role::Accountant])
}

/// Item and price edits: books role plus the per-person `catalog_write`
/// permission (an owner may turn it off for an accountant).
fn catalog_write(user: &AuthUser) -> Result<(), AppError> {
    catalog_books(user)?;
    user.require_capability(Capability::CatalogWrite)
}

pub async fn list_variant_suppliers(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<crate::domain::catalog::VariantSupplier>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    // Purchasing history follows the existing books-role permission boundary.
    catalog_books(&user)?;
    Ok(Json(
        crate::domain::catalog::list_variant_suppliers(&__tenant_pool, &id).await?,
    ))
}

pub async fn get_variant_stock(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<crate::domain::catalog::VariantStock>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    // Quantities only, so every catalog reader may see them; cost stays books-role.
    catalog_read(&user)?;
    Ok(Json(
        crate::domain::catalog::variant_stock(&__tenant_pool, &id).await?,
    ))
}

pub async fn list_base_units(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<CatalogBaseUnit>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    Ok(Json(list_base_unit_records(&__tenant_pool).await?))
}

pub async fn create_base_unit(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CatalogBaseUnitCreate>,
) -> Result<(StatusCode, Json<CatalogBaseUnit>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_base_unit_record(&__tenant_pool, body).await?),
    ))
}

pub async fn update_base_unit(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CatalogBaseUnitPatch>,
) -> Result<Json<CatalogBaseUnit>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok(Json(
        update_base_unit_record(&__tenant_pool, &id, body).await?,
    ))
}

pub async fn list_categories(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<CatalogCategory>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    Ok(Json(list_category_records(&__tenant_pool).await?))
}

pub async fn create_category(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CatalogCategoryWrite>,
) -> Result<(StatusCode, Json<CatalogCategory>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_category_record(&__tenant_pool, body).await?),
    ))
}

pub async fn update_category(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CatalogCategoryPatch>,
) -> Result<Json<CatalogCategory>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok(Json(
        update_category_record(&__tenant_pool, &id, body).await?,
    ))
}

pub async fn preview_import(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CatalogImportPreviewRequest>,
) -> Result<Json<CatalogImportPreview>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok(Json(preview_catalog_import(&__tenant_pool, body).await?))
}

pub async fn commit_import(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CatalogImportCommitRequest>,
) -> Result<(StatusCode, Json<CatalogImportCommitResult>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(commit_catalog_import(&__tenant_pool, &user.id, body).await?),
    ))
}

pub async fn list_products(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<Product>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(list_product_records(pool).await?))
}

pub async fn get_product(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Product>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(get_product_record(pool, &id).await?))
}

pub async fn create_product(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ProductCreate>,
) -> Result<(StatusCode, Json<Product>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(create_product_record(pool, &user.id, body).await?),
    ))
}

pub async fn update_product(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ProductPatch>,
) -> Result<Json<Product>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(update_product_record(pool, &id, body).await?))
}

pub async fn list_product_trims(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<ProductTrim>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(list_trim_records(pool, &id).await?))
}

pub async fn create_product_trim(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<TrimWrite>,
) -> Result<(StatusCode, Json<ProductTrim>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(create_trim_record(pool, &id, body).await?),
    ))
}

pub async fn update_product_trim(
    State(state): State<AppState>,
    user: AuthUser,
    Path((product_id, trim_id)): Path<(String, String)>,
    Json(body): Json<TrimPatch>,
) -> Result<Json<ProductTrim>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    let existing = crate::domain::catalog::get_trim(pool, &trim_id).await?;
    if existing.product_id != product_id {
        return Err(AppError::not_found("Edition not found."));
    }
    Ok(Json(update_trim_record(pool, &trim_id, body).await?))
}

pub async fn delete_product_trim(
    State(state): State<AppState>,
    user: AuthUser,
    Path((product_id, trim_id)): Path<(String, String)>,
) -> Result<StatusCode, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    let trim = crate::domain::catalog::get_trim(pool, &trim_id).await?;
    if trim.product_id != product_id {
        return Err(AppError::not_found("Edition not found."));
    }
    delete_trim_record(pool, &trim_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_variants(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<VariantQuery>,
) -> Result<Json<Vec<Variant>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(
        list_variant_records(pool, query.product_id.as_deref()).await?,
    ))
}

pub async fn list_product_variants(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<Variant>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(list_variant_records(pool, Some(&id)).await?))
}

pub async fn create_variant(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<VariantWrite>,
) -> Result<(StatusCode, Json<Variant>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(create_variant_record(pool, &id, body).await?),
    ))
}

pub async fn get_variant(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Variant>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(get_variant_record(pool, &id).await?))
}

pub async fn get_variant_by_barcode(
    State(state): State<AppState>,
    user: AuthUser,
    Path(barcode): Path<String>,
) -> Result<Json<Variant>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(get_variant_by_barcode_record(pool, &barcode).await?))
}

pub async fn update_variant(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<VariantPatch>,
) -> Result<Json<Variant>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(update_variant_record(pool, &id, body).await?))
}

pub async fn assign_variant_base_unit(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<VariantBaseUnitWrite>,
) -> Result<Json<Variant>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok(Json(
        assign_variant_base_unit_record(&__tenant_pool, &id, body).await?,
    ))
}

pub async fn list_unit_profiles(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<VariantUnitProfile>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    Ok(Json(list_unit_profile_records(&__tenant_pool).await?))
}

pub async fn configure_variant_unit(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ConfigureVariantUnitRequest>,
) -> Result<Json<VariantUnitProfile>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok(Json(
        configure_variant_unit_record(&__tenant_pool, &user.id, &id, body).await?,
    ))
}

pub async fn create_pack(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<CreatePackRequest>,
) -> Result<(StatusCode, Json<CatalogPackVersion>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(create_pack_record(&__tenant_pool, &user.id, &id, body).await?),
    ))
}

pub async fn revise_pack(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<RevisePackRequest>,
) -> Result<(StatusCode, Json<CatalogPackVersion>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    Ok((
        StatusCode::CREATED,
        Json(revise_pack_record(&__tenant_pool, &user.id, &id, body).await?),
    ))
}

pub async fn validate_conversion(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ValidateConversionRequest>,
) -> Result<Json<ConversionValidation>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    // Validation is read-only. Cashiers may inspect configured conversions but
    // cannot configure stock precision or create/revise pack definitions.
    catalog_read(&user)?;
    Ok(Json(
        validate_conversion_record(&__tenant_pool, body).await?,
    ))
}

pub async fn list_services(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<Service>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(list_service_records(pool).await?))
}

pub async fn get_service(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Service>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_read(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(get_service_record(pool, &id).await?))
}

pub async fn create_service(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<ServiceWrite>,
) -> Result<(StatusCode, Json<Service>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(create_service_record(pool, &user.id, body).await?),
    ))
}

pub async fn update_service(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ServicePatch>,
) -> Result<Json<Service>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    catalog_write(&user)?;
    let pool = &__tenant_pool;
    Ok(Json(update_service_record(pool, &id, body).await?))
}

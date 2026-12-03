use std::collections::HashMap;
use std::str::FromStr;

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::domain::ledger::{hash_payload, require_idempotency_key};
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{parse_money, parse_quantity, quantity_string, round_money};

pub const MAX_PACK_NAME_CHARS: usize = 80;
pub const MAX_PACK_SYMBOL_CHARS: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StockPrecisionClass {
    Whole,
    Measured,
}

impl StockPrecisionClass {
    fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "whole" => Ok(Self::Whole),
            "measured" => Ok(Self::Measured),
            _ => Err(AppError::validation(
                "Choose whether the item is counted in whole units or measured.",
            )),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Whole => "whole",
            Self::Measured => "measured",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogPackVersion {
    pub id: String,
    pub pack_key: String,
    pub version: i32,
    pub variant_id: String,
    pub name: String,
    pub symbol: String,
    pub stock_numerator: String,
    pub stock_denominator: String,
    pub is_active: bool,
    pub superseded_by_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VariantUnitProfile {
    pub variant_id: String,
    pub tracking_mode: String,
    pub base_unit_id: Option<String>,
    pub base_unit_name: Option<String>,
    pub base_unit_symbol: Option<String>,
    pub stock_precision_class: Option<String>,
    pub configuration_version: i32,
    pub status: &'static str,
    pub packs: Vec<CatalogPackVersion>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ConfigureVariantUnitRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub base_unit_id: String,
    pub stock_precision_class: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreatePackRequest {
    pub idempotency_key: String,
    pub expected_variant_version: i32,
    pub name: String,
    pub symbol: String,
    pub stock_numerator: String,
    pub stock_denominator: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RevisePackRequest {
    pub idempotency_key: String,
    pub expected_variant_version: i32,
    pub name: String,
    pub symbol: String,
    pub stock_numerator: String,
    pub stock_denominator: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ValidateConversionRequest {
    pub pack_version_id: String,
    pub quantity: String,
}

#[derive(Debug, Serialize)]
pub struct ConversionValidation {
    pub pack_version_id: String,
    pub transaction_quantity: String,
    pub stock_quantity: String,
    pub stock_precision_class: String,
}

pub fn convert_stock_quantity_to_pack(
    stock_quantity: Decimal,
    stock_numerator: i64,
    stock_denominator: i64,
    precision: StockPrecisionClass,
) -> Option<Decimal> {
    if stock_quantity <= Decimal::ZERO || stock_numerator <= 0 || stock_denominator <= 0 {
        return None;
    }
    let divisor = gcd(stock_numerator, stock_denominator);
    let numerator = stock_numerator / divisor;
    let denominator = stock_denominator / divisor;
    let transaction_quantity = stock_quantity
        .checked_mul(Decimal::from(denominator))?
        .checked_div(Decimal::from(numerator))?;
    if transaction_quantity.scale() > 4 {
        return None;
    }
    convert_pack_quantity_to_stock(transaction_quantity, numerator, denominator, precision)
        .ok()
        .filter(|converted| *converted == stock_quantity)
        .map(|_| transaction_quantity)
}

fn gcd(mut left: i64, mut right: i64) -> i64 {
    while right != 0 {
        let remainder = left % right;
        left = right;
        right = remainder;
    }
    left
}

pub fn convert_pack_quantity_to_stock(
    quantity: Decimal,
    stock_numerator: i64,
    stock_denominator: i64,
    precision: StockPrecisionClass,
) -> Result<Decimal, AppError> {
    if quantity <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    if quantity.scale() > 4 {
        return Err(AppError::validation(
            "The quantity can have at most 4 decimal places.",
        ));
    }
    if stock_numerator <= 0 || stock_denominator <= 0 {
        return Err(AppError::validation("The pack size must be above zero."));
    }

    let decimal_divisor = 10_i128
        .checked_pow(quantity.scale())
        .ok_or_else(|| AppError::validation("Quantity is too large."))?;
    let ratio_numerator = i128::from(stock_numerator);
    let ratio_denominator = i128::from(stock_denominator);
    let numerator = quantity
        .mantissa()
        .checked_mul(ratio_numerator)
        .ok_or_else(|| AppError::validation("That quantity is too large."))?;
    let denominator = decimal_divisor
        .checked_mul(ratio_denominator)
        .ok_or_else(|| AppError::validation("The pack size is too large."))?;
    let target_scale = match precision {
        StockPrecisionClass::Whole => 0,
        StockPrecisionClass::Measured => 4,
    };
    let scale_multiplier = 10_i128.pow(target_scale);
    let scaled_numerator = numerator
        .checked_mul(scale_multiplier)
        .ok_or_else(|| AppError::validation("That quantity is too large."))?;
    if scaled_numerator % denominator != 0 {
        return Err(AppError::validation(
            "This quantity cannot be converted exactly into the item's unit.",
        ));
    }
    let scaled = scaled_numerator / denominator;
    let converted = Decimal::try_from_i128_with_scale(scaled, target_scale)
        .map_err(|_| AppError::validation("That quantity is too large."))?;
    if precision == StockPrecisionClass::Whole && converted.fract() != Decimal::ZERO {
        return Err(AppError::validation(
            "This pack does not make a whole number of units. Change the quantity.",
        ));
    }
    Ok(converted.normalize())
}

/// Whether `quantity` is a fraction of an item counted in whole units.
fn breaks_whole_units(quantity: Decimal, precision: Option<&str>) -> Result<bool, AppError> {
    let Some(precision) = precision else {
        return Ok(false);
    };
    Ok(
        StockPrecisionClass::parse(precision)? == StockPrecisionClass::Whole
            && quantity.fract() != Decimal::ZERO,
    )
}

fn validate_quantity_for_precision(
    quantity: Decimal,
    precision: Option<&str>,
) -> Result<(), AppError> {
    if breaks_whole_units(quantity, precision)? {
        return Err(AppError::validation(
            "This item is counted in whole units. Enter a whole number.",
        ));
    }
    Ok(())
}

pub async fn validate_stock_quantity(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    quantity: Decimal,
) -> Result<(), AppError> {
    let row = sqlx::query("SELECT stock_precision_class FROM variants WHERE id = $1 FOR SHARE")
        .bind(variant_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Item not found."))?;
    let precision: Option<String> = row.try_get("stock_precision_class")?;
    validate_quantity_for_precision(quantity, precision.as_deref())
}

/// An item's name as the catalog shows it: "Americano · Medium", or just the
/// product when the variant name adds nothing (the frontend's
/// `catalogItemTitle` follows the same rule).
fn item_title(product: &str, variant: &str) -> String {
    let product = product.trim();
    let variant = variant.trim();
    let lower_product = product.to_lowercase();
    let lower_variant = variant.to_lowercase();
    if product.is_empty() {
        variant.to_owned()
    } else if variant.is_empty() || lower_variant == lower_product {
        product.to_owned()
    } else if lower_variant.contains(&lower_product) {
        variant.to_owned()
    } else {
        format!("{product} · {variant}")
    }
}

/// `validate_stock_quantity` for a recipe line or an option choice's
/// ingredient: a recipe lists several items, so the message names the one
/// that needs a whole number ("Paper cup · Standard is counted in whole units…").
pub async fn validate_ingredient_quantity(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    quantity: Decimal,
) -> Result<(), AppError> {
    let row = sqlx::query(
        "SELECT v.stock_precision_class, p.name AS product_name, v.name AS variant_name
         FROM variants v
         JOIN products p ON p.id = v.product_id
         WHERE v.id = $1
         FOR SHARE OF v",
    )
    .bind(variant_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Item not found."))?;
    let precision: Option<String> = row.try_get("stock_precision_class")?;
    if breaks_whole_units(quantity, precision.as_deref())? {
        let product: String = row.try_get("product_name")?;
        let variant: String = row.try_get("variant_name")?;
        let name = item_title(&product, &variant);
        return Err(AppError::validation(format!(
            "{name} is counted in whole units. Enter a whole number for it."
        )));
    }
    Ok(())
}

/// Returns obey precision captured by their original document, never a later catalog change.
/// Missing precision is legacy-unconfigured history and retains its original decimal entitlement.
pub fn validate_historical_return_quantity(
    identity_snapshot: Option<&serde_json::Value>,
    quantity: Decimal,
) -> Result<(), AppError> {
    let precision = identity_snapshot
        .and_then(|snapshot| snapshot.get("stock_precision_class"))
        .and_then(serde_json::Value::as_str);
    validate_quantity_for_precision(quantity, precision)
}

pub async fn list_unit_profiles(pool: &PgPool) -> Result<Vec<VariantUnitProfile>, AppError> {
    let rows = sqlx::query(
        "SELECT v.id AS variant_id, v.tracking_mode, v.base_unit_id,
                u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                v.stock_precision_class, v.unit_configuration_version
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         ORDER BY v.sku, v.id",
    )
    .fetch_all(pool)
    .await?;
    let pack_rows = sqlx::query(
        "SELECT id, pack_key, version, variant_id, name, symbol,
                stock_numerator, stock_denominator, is_active, superseded_by_id
         FROM catalog_pack_versions
         ORDER BY variant_id, pack_key, version DESC",
    )
    .fetch_all(pool)
    .await?;
    let mut packs_by_variant: HashMap<String, Vec<CatalogPackVersion>> = HashMap::new();
    for row in pack_rows {
        let pack = map_pack(row)?;
        packs_by_variant
            .entry(pack.variant_id.clone())
            .or_default()
            .push(pack);
    }
    rows.into_iter()
        .map(|row| {
            let variant_id: String = row.try_get("variant_id")?;
            let precision: Option<String> = row.try_get("stock_precision_class")?;
            Ok(VariantUnitProfile {
                packs: packs_by_variant.remove(&variant_id).unwrap_or_default(),
                variant_id,
                tracking_mode: row.try_get("tracking_mode")?,
                base_unit_id: row.try_get("base_unit_id")?,
                base_unit_name: row.try_get("base_unit_name")?,
                base_unit_symbol: row.try_get("base_unit_symbol")?,
                status: if precision.is_some() {
                    "configured"
                } else {
                    "legacy_unconfigured"
                },
                stock_precision_class: precision,
                configuration_version: row.try_get("unit_configuration_version")?,
            })
        })
        .collect()
}

pub async fn get_unit_profile(
    pool: &PgPool,
    variant_id: &str,
) -> Result<VariantUnitProfile, AppError> {
    let row = sqlx::query(
        "SELECT v.id AS variant_id, v.tracking_mode, v.base_unit_id,
                u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                v.stock_precision_class, v.unit_configuration_version
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         WHERE v.id = $1",
    )
    .bind(variant_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Item not found."))?;
    let pack_rows = sqlx::query(
        "SELECT id, pack_key, version, variant_id, name, symbol,
                stock_numerator, stock_denominator, is_active, superseded_by_id
         FROM catalog_pack_versions
         WHERE variant_id = $1
         ORDER BY pack_key, version DESC",
    )
    .bind(variant_id)
    .fetch_all(pool)
    .await?;
    let mut packs = Vec::with_capacity(pack_rows.len());
    for row in pack_rows {
        packs.push(map_pack(row)?);
    }
    let precision: Option<String> = row.try_get("stock_precision_class")?;
    Ok(VariantUnitProfile {
        packs,
        variant_id: row.try_get("variant_id")?,
        tracking_mode: row.try_get("tracking_mode")?,
        base_unit_id: row.try_get("base_unit_id")?,
        base_unit_name: row.try_get("base_unit_name")?,
        base_unit_symbol: row.try_get("base_unit_symbol")?,
        status: if precision.is_some() {
            "configured"
        } else {
            "legacy_unconfigured"
        },
        stock_precision_class: precision,
        configuration_version: row.try_get("unit_configuration_version")?,
    })
}

pub async fn configure_variant_unit(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
    request: ConfigureVariantUnitRequest,
) -> Result<VariantUnitProfile, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let precision = StockPrecisionClass::parse(&request.stock_precision_class)?;
    let payload_hash = request_hash("configure_variant", variant_id, &request);
    let mut tx = pool.begin().await?;
    lock_mutation_key(&mut tx, actor_id, &request.idempotency_key).await?;
    if let Some(result_id) = replay_mutation(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        "configure_variant",
        &payload_hash,
    )
    .await?
    {
        tx.commit().await?;
        return get_unit_profile(pool, &result_id).await;
    }

    let row = sqlx::query(
        "SELECT tracking_mode, base_unit_id, stock_precision_class,
                unit_configuration_version
         FROM variants WHERE id = $1 FOR UPDATE",
    )
    .bind(variant_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Item not found."))?;
    let tracking_mode: String = row.try_get("tracking_mode")?;
    if tracking_mode != "quantity" {
        return Err(AppError::validation(
            "Devices are handled one at a time and cannot use packs.",
        ));
    }
    let current_version: i32 = row.try_get("unit_configuration_version")?;
    let current_base_unit_id: Option<String> = row.try_get("base_unit_id")?;
    let current_precision: Option<String> = row.try_get("stock_precision_class")?;
    require_expected_version(current_version, request.expected_version)?;
    let active: Option<bool> =
        sqlx::query_scalar("SELECT is_active FROM catalog_base_units WHERE id = $1 FOR SHARE")
            .bind(request.base_unit_id.trim())
            .fetch_optional(&mut *tx)
            .await?;
    if active != Some(true) {
        return Err(AppError::validation("Choose an active unit."));
    }
    let updated = sqlx::query(
        "UPDATE variants
         SET base_unit_id = $2, stock_precision_class = $3,
             unit_configuration_version = unit_configuration_version + 1,
             updated_at = now()
         WHERE id = $1 AND unit_configuration_version = $4",
    )
    .bind(variant_id)
    .bind(request.base_unit_id.trim())
    .bind(precision.as_str())
    .bind(request.expected_version)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() != 1 {
        return Err(AppError::conflict(
            "The unit settings changed. Reload and try again.",
        ));
    }
    write_audit(
        &mut tx,
        actor_id,
        "catalog.unit.configure",
        variant_id,
        json!({
            "before": {
                "configuration_version": current_version,
                "base_unit_id": current_base_unit_id,
                "stock_precision_class": current_precision,
            },
            "after": {
                "configuration_version": current_version + 1,
                "base_unit_id": request.base_unit_id.trim(),
                "stock_precision_class": precision.as_str(),
            },
        }),
    )
    .await?;
    record_mutation(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        "configure_variant",
        &payload_hash,
        variant_id,
    )
    .await?;
    tx.commit().await?;
    get_unit_profile(pool, variant_id).await
}

pub async fn create_pack(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
    request: CreatePackRequest,
) -> Result<CatalogPackVersion, AppError> {
    let ratio = validate_pack_write(
        &request.idempotency_key,
        &request.name,
        &request.symbol,
        &request.stock_numerator,
        &request.stock_denominator,
    )?;
    let payload_hash = request_hash("create_pack", variant_id, &request);
    let mut tx = pool.begin().await?;
    lock_mutation_key(&mut tx, actor_id, &request.idempotency_key).await?;
    if let Some(result_id) = replay_mutation(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        "create_pack",
        &payload_hash,
    )
    .await?
    {
        tx.commit().await?;
        return get_pack(pool, &result_id).await;
    }
    lock_configured_variant(&mut tx, variant_id, request.expected_variant_version).await?;
    let id = new_id();
    let pack_key = new_id();
    sqlx::query(
        "INSERT INTO catalog_pack_versions (
            id, pack_key, version, variant_id, name, symbol,
            stock_numerator, stock_denominator, created_by_user_id
         ) VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8)",
    )
    .bind(&id)
    .bind(&pack_key)
    .bind(variant_id)
    .bind(request.name.trim())
    .bind(request.symbol.trim())
    .bind(ratio.0)
    .bind(ratio.1)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    bump_variant_version(&mut tx, variant_id, request.expected_variant_version).await?;
    write_audit(
        &mut tx,
        actor_id,
        "catalog.pack.create",
        &id,
        json!({
            "variant_id": variant_id,
            "pack_key": pack_key,
            "version": 1,
            "name": request.name.trim(),
            "symbol": request.symbol.trim(),
            "stock_numerator": ratio.0.to_string(),
            "stock_denominator": ratio.1.to_string(),
        }),
    )
    .await?;
    record_mutation(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        "create_pack",
        &payload_hash,
        &id,
    )
    .await?;
    tx.commit().await?;
    get_pack(pool, &id).await
}

pub async fn revise_pack(
    pool: &PgPool,
    actor_id: &str,
    pack_version_id: &str,
    request: RevisePackRequest,
) -> Result<CatalogPackVersion, AppError> {
    let ratio = validate_pack_write(
        &request.idempotency_key,
        &request.name,
        &request.symbol,
        &request.stock_numerator,
        &request.stock_denominator,
    )?;
    let payload_hash = request_hash("revise_pack", pack_version_id, &request);
    let mut tx = pool.begin().await?;
    lock_mutation_key(&mut tx, actor_id, &request.idempotency_key).await?;
    if let Some(result_id) = replay_mutation(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        "revise_pack",
        &payload_hash,
    )
    .await?
    {
        tx.commit().await?;
        return get_pack(pool, &result_id).await;
    }
    let variant_id: String =
        sqlx::query_scalar("SELECT variant_id FROM catalog_pack_versions WHERE id = $1")
            .bind(pack_version_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Pack not found."))?;
    lock_configured_variant(&mut tx, &variant_id, request.expected_variant_version).await?;
    let current = sqlx::query(
        "SELECT pack_key, version, variant_id, name, symbol,
                stock_numerator, stock_denominator, is_active
         FROM catalog_pack_versions WHERE id = $1 FOR UPDATE",
    )
    .bind(pack_version_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Pack not found."))?;
    let is_active: bool = current.try_get("is_active")?;
    if !is_active {
        return Err(AppError::conflict(
            "Only the current version of a pack can be changed.",
        ));
    }
    let variant_id: String = current.try_get("variant_id")?;
    let pack_key: String = current.try_get("pack_key")?;
    let version: i32 = current.try_get("version")?;
    let prior_name: String = current.try_get("name")?;
    let prior_symbol: String = current.try_get("symbol")?;
    let prior_numerator: i64 = current.try_get("stock_numerator")?;
    let prior_denominator: i64 = current.try_get("stock_denominator")?;
    let next_id = new_id();
    sqlx::query(
        "INSERT INTO catalog_pack_versions (
            id, pack_key, version, variant_id, name, symbol,
            stock_numerator, stock_denominator, is_active, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,$9)",
    )
    .bind(&next_id)
    .bind(&pack_key)
    .bind(version + 1)
    .bind(&variant_id)
    .bind(request.name.trim())
    .bind(request.symbol.trim())
    .bind(ratio.0)
    .bind(ratio.1)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE catalog_pack_versions
         SET is_active = FALSE, superseded_by_id = $2 WHERE id = $1",
    )
    .bind(pack_version_id)
    .bind(&next_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE catalog_pack_versions SET is_active = TRUE WHERE id = $1")
        .bind(&next_id)
        .execute(&mut *tx)
        .await?;
    bump_variant_version(&mut tx, &variant_id, request.expected_variant_version).await?;
    write_audit(
        &mut tx,
        actor_id,
        "catalog.pack.revise",
        &next_id,
        json!({
            "variant_id": variant_id,
            "pack_key": pack_key,
            "version": version + 1,
            "supersedes": pack_version_id,
            "before": {
                "id": pack_version_id,
                "version": version,
                "name": prior_name,
                "symbol": prior_symbol,
                "stock_numerator": prior_numerator.to_string(),
                "stock_denominator": prior_denominator.to_string(),
            },
            "after": {
                "id": next_id,
                "version": version + 1,
                "name": request.name.trim(),
                "symbol": request.symbol.trim(),
                "stock_numerator": ratio.0.to_string(),
                "stock_denominator": ratio.1.to_string(),
            },
        }),
    )
    .await?;
    record_mutation(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        "revise_pack",
        &payload_hash,
        &next_id,
    )
    .await?;
    tx.commit().await?;
    get_pack(pool, &next_id).await
}

pub async fn validate_conversion(
    pool: &PgPool,
    request: ValidateConversionRequest,
) -> Result<ConversionValidation, AppError> {
    let row = sqlx::query(
        "SELECT p.id, p.stock_numerator, p.stock_denominator, p.is_active,
                v.stock_precision_class
         FROM catalog_pack_versions p
         JOIN variants v ON v.id = p.variant_id
         WHERE p.id = $1",
    )
    .bind(request.pack_version_id.trim())
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Pack not found."))?;
    if !row.try_get::<bool, _>("is_active")? {
        return Err(AppError::validation("This pack is no longer in use."));
    }
    let precision_value: Option<String> = row.try_get("stock_precision_class")?;
    let precision = StockPrecisionClass::parse(
        precision_value
            .as_deref()
            .ok_or_else(|| AppError::validation("This item has no unit set up yet."))?,
    )?;
    let quantity = parse_quantity(&request.quantity)
        .map_err(|_| AppError::validation("The quantity can have at most 4 decimal places."))?;
    let stock_numerator: i64 = row.try_get("stock_numerator")?;
    let stock_denominator: i64 = row.try_get("stock_denominator")?;
    let converted =
        convert_pack_quantity_to_stock(quantity, stock_numerator, stock_denominator, precision)?;
    Ok(ConversionValidation {
        pack_version_id: request.pack_version_id,
        transaction_quantity: quantity_string(quantity),
        stock_quantity: quantity_string(converted),
        stock_precision_class: precision.as_str().to_owned(),
    })
}

fn validate_pack_write(
    idempotency_key: &str,
    name: &str,
    symbol: &str,
    numerator: &str,
    denominator: &str,
) -> Result<(i64, i64), AppError> {
    require_idempotency_key(idempotency_key)?;
    if name.trim().is_empty() || name.trim().chars().count() > MAX_PACK_NAME_CHARS {
        return Err(AppError::validation(
            "The pack name must be 1 to 80 characters.",
        ));
    }
    if symbol.trim().is_empty() || symbol.trim().chars().count() > MAX_PACK_SYMBOL_CHARS {
        return Err(AppError::validation(
            "The pack symbol must be 1 to 20 characters.",
        ));
    }
    let numerator = i64::from_str(numerator.trim())
        .map_err(|_| AppError::validation("The pack size must be a whole number above zero."))?;
    let denominator = i64::from_str(denominator.trim())
        .map_err(|_| AppError::validation("The pack size must be a whole number above zero."))?;
    if numerator <= 0 || denominator <= 0 {
        return Err(AppError::validation("The pack size must be above zero."));
    }
    Ok((numerator, denominator))
}

async fn lock_configured_variant(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    let row = sqlx::query(
        "SELECT tracking_mode, base_unit_id, stock_precision_class, unit_configuration_version
         FROM variants WHERE id = $1 FOR UPDATE",
    )
    .bind(variant_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Item not found."))?;
    if row.try_get::<String, _>("tracking_mode")? != "quantity" {
        return Err(AppError::validation(
            "Devices are handled one at a time and cannot use packs.",
        ));
    }
    if row.try_get::<Option<String>, _>("base_unit_id")?.is_none()
        || row
            .try_get::<Option<String>, _>("stock_precision_class")?
            .is_none()
    {
        return Err(AppError::validation(
            "Set the item's unit and how it is counted before adding packs.",
        ));
    }
    require_expected_version(row.try_get("unit_configuration_version")?, expected_version)
}

fn require_expected_version(current: i32, expected: i32) -> Result<(), AppError> {
    if current != expected {
        return Err(AppError::conflict(
            "The unit settings changed. Reload and try again.",
        ));
    }
    Ok(())
}

async fn bump_variant_version(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    let result = sqlx::query(
        "UPDATE variants SET unit_configuration_version = unit_configuration_version + 1,
             updated_at = now()
         WHERE id = $1 AND unit_configuration_version = $2",
    )
    .bind(variant_id)
    .bind(expected_version)
    .execute(&mut **tx)
    .await?;
    if result.rows_affected() != 1 {
        return Err(AppError::conflict(
            "The unit settings changed. Reload and try again.",
        ));
    }
    Ok(())
}

async fn lock_mutation_key(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("catalog-unit:{actor_id}:{}", key.trim()))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn replay_mutation(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    operation: &str,
    payload_hash: &str,
) -> Result<Option<String>, AppError> {
    let existing = sqlx::query(
        "SELECT operation, payload_hash, result_entity_id
         FROM catalog_unit_mutations
         WHERE actor_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key.trim())
    .fetch_optional(&mut **tx)
    .await?;
    let Some(existing) = existing else {
        return Ok(None);
    };
    if existing.try_get::<String, _>("operation")? != operation
        || existing.try_get::<String, _>("payload_hash")? != payload_hash
    {
        return Err(AppError::idempotency_mismatch());
    }
    Ok(Some(existing.try_get("result_entity_id")?))
}

async fn record_mutation(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    operation: &str,
    payload_hash: &str,
    result_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO catalog_unit_mutations (
            actor_user_id, idempotency_key, operation, payload_hash, result_entity_id
         ) VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(actor_id)
    .bind(key.trim())
    .bind(operation)
    .bind(payload_hash)
    .bind(result_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'catalog_unit',$4,$5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(entity_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn request_hash<T: Serialize>(operation: &str, target: &str, request: &T) -> String {
    hash_payload(&json!({
        "operation": operation,
        "target": target,
        "request": request,
    }))
}

async fn get_pack(pool: &PgPool, id: &str) -> Result<CatalogPackVersion, AppError> {
    let row = sqlx::query(
        "SELECT id, pack_key, version, variant_id, name, symbol,
                stock_numerator, stock_denominator, is_active, superseded_by_id
         FROM catalog_pack_versions WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Pack not found."))?;
    map_pack(row)
}

#[derive(Debug, Clone)]
pub struct PackPostingSnapshot {
    pub pack_version_id: String,
    pub pack_key: String,
    pub version: i32,
    pub name: String,
    pub symbol: String,
    pub stock_numerator: String,
    pub stock_denominator: String,
    pub transaction_quantity: String,
    pub transaction_unit_cost: String,
}

#[derive(Debug, Clone)]
pub struct QuantityIntakeResolution {
    pub stock_quantity: Decimal,
    pub document_unit_cost: Decimal,
    pub line_amount: Decimal,
    pub pack: Option<PackPostingSnapshot>,
}

pub async fn resolve_quantity_intake(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    quantity: &str,
    unit_cost: &str,
    pack_version_id: Option<&str>,
) -> Result<QuantityIntakeResolution, AppError> {
    let entered_quantity = parse_quantity(quantity)
        .map_err(|_| AppError::validation("The quantity can have at most 4 decimal places."))?;
    if entered_quantity <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    let entered_cost = parse_money(unit_cost).map_err(|_| {
        AppError::validation(format!(
            "The cost can have {}.",
            crate::money::decimal_places_rule()
        ))
    })?;
    if entered_cost < Decimal::ZERO {
        return Err(AppError::validation(
            "The cost per unit cannot be below zero.",
        ));
    }
    let entered_cost = round_money(entered_cost);
    let pack_id = pack_version_id
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let Some(pack_id) = pack_id else {
        validate_stock_quantity(tx, variant_id, entered_quantity).await?;
        let line_amount = round_money(entered_quantity * entered_cost);
        return Ok(QuantityIntakeResolution {
            stock_quantity: entered_quantity,
            document_unit_cost: entered_cost,
            line_amount,
            pack: None,
        });
    };

    sqlx::query("SELECT id FROM variants WHERE id = $1 FOR SHARE")
        .bind(variant_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Item not found."))?;
    let row = sqlx::query(
        "SELECT p.id, p.pack_key, p.version, p.variant_id, p.name, p.symbol,
                p.stock_numerator, p.stock_denominator, v.stock_precision_class
         FROM catalog_pack_versions p
         JOIN variants v ON v.id = p.variant_id
         WHERE p.id = $1
         FOR SHARE OF p, v",
    )
    .bind(pack_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Pack not found."))?;
    let pack_variant_id: String = row.try_get("variant_id")?;
    if pack_variant_id != variant_id {
        return Err(AppError::validation(
            "This pack does not belong to this item.",
        ));
    }
    let precision_value: Option<String> = row.try_get("stock_precision_class")?;
    let precision = StockPrecisionClass::parse(
        precision_value
            .as_deref()
            .ok_or_else(|| AppError::validation("This item has no unit set up yet."))?,
    )?;
    let stock_numerator: i64 = row.try_get("stock_numerator")?;
    let stock_denominator: i64 = row.try_get("stock_denominator")?;
    let stock_quantity = convert_pack_quantity_to_stock(
        entered_quantity,
        stock_numerator,
        stock_denominator,
        precision,
    )?;
    let line_amount = round_money(entered_quantity * entered_cost);
    if stock_quantity <= Decimal::ZERO {
        return Err(AppError::validation("The quantity must be above zero."));
    }
    let document_unit_cost = round_money(line_amount / stock_quantity);
    Ok(QuantityIntakeResolution {
        stock_quantity,
        document_unit_cost,
        line_amount,
        pack: Some(PackPostingSnapshot {
            pack_version_id: row.try_get("id")?,
            pack_key: row.try_get("pack_key")?,
            version: row.try_get("version")?,
            name: row.try_get("name")?,
            symbol: row.try_get("symbol")?,
            stock_numerator: stock_numerator.to_string(),
            stock_denominator: stock_denominator.to_string(),
            transaction_quantity: quantity_string(entered_quantity),
            transaction_unit_cost: crate::money::money_string(entered_cost),
        }),
    })
}

pub fn merge_pack_identity(
    mut identity: serde_json::Value,
    pack: &PackPostingSnapshot,
) -> serde_json::Value {
    if let Some(object) = identity.as_object_mut() {
        object.insert("pack_version_id".into(), json!(pack.pack_version_id));
        object.insert("pack_key".into(), json!(pack.pack_key));
        object.insert("pack_version".into(), json!(pack.version));
        object.insert("pack_name".into(), json!(pack.name));
        object.insert("pack_symbol".into(), json!(pack.symbol));
        object.insert("stock_numerator".into(), json!(pack.stock_numerator));
        object.insert("stock_denominator".into(), json!(pack.stock_denominator));
        object.insert(
            "transaction_quantity".into(),
            json!(pack.transaction_quantity),
        );
        object.insert(
            "transaction_unit_cost".into(),
            json!(pack.transaction_unit_cost),
        );
    }
    identity
}

pub fn stock_only_pack_identity(mut identity: serde_json::Value) -> serde_json::Value {
    if let Some(object) = identity.as_object_mut() {
        object.remove("transaction_quantity");
        object.remove("transaction_unit_cost");
        object.remove("transaction_unit_price");
    }
    identity
}

pub fn snapshot_has_pack(snapshot: Option<&serde_json::Value>) -> bool {
    snapshot
        .and_then(|value| value.get("pack_version_id"))
        .and_then(|value| value.as_str())
        .is_some()
}

pub fn allocated_remaining_value(
    return_qty: Decimal,
    remaining_qty: Decimal,
    remaining_amount: Decimal,
) -> Result<Decimal, AppError> {
    if return_qty <= Decimal::ZERO || remaining_qty <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    if return_qty > remaining_qty {
        return Err(AppError::conflict(
            "You cannot return more than was on the original document.",
        ));
    }
    if return_qty == remaining_qty {
        return Ok(round_money(remaining_amount));
    }
    Ok(round_money(remaining_amount * return_qty / remaining_qty))
}

fn map_pack(row: sqlx::postgres::PgRow) -> Result<CatalogPackVersion, AppError> {
    Ok(CatalogPackVersion {
        id: row.try_get("id")?,
        pack_key: row.try_get("pack_key")?,
        version: row.try_get("version")?,
        variant_id: row.try_get("variant_id")?,
        name: row.try_get("name")?,
        symbol: row.try_get("symbol")?,
        stock_numerator: row.try_get::<i64, _>("stock_numerator")?.to_string(),
        stock_denominator: row.try_get::<i64, _>("stock_denominator")?.to_string(),
        is_active: row.try_get("is_active")?,
        superseded_by_id: row.try_get("superseded_by_id")?,
    })
}

#[cfg(test)]
mod tests {
    use super::{
        StockPrecisionClass, convert_pack_quantity_to_stock, item_title,
        validate_historical_return_quantity, validate_quantity_for_precision,
    };
    use rust_decimal::Decimal;
    use std::str::FromStr;

    #[test]
    fn item_title_matches_the_catalog_name() {
        assert_eq!(item_title("Americano", "Medium"), "Americano · Medium");
        assert_eq!(
            item_title("Orange juice", "Standard"),
            "Orange juice · Standard"
        );
        assert_eq!(item_title("Paper cup", " paper cup "), "Paper cup");
        assert_eq!(item_title("Paper cup", ""), "Paper cup");
        assert_eq!(item_title("Cup", "Large cup"), "Large cup");
    }

    #[test]
    fn box_of_twelve_converts_exactly_to_whole_stock() {
        let result = convert_pack_quantity_to_stock(
            Decimal::from_str("2").unwrap(),
            12,
            1,
            StockPrecisionClass::Whole,
        )
        .unwrap();
        assert_eq!(result, Decimal::from(24));
    }

    #[test]
    fn allocation_can_preserve_zero_cent_partial_until_final_exhaustion() {
        use super::allocated_remaining_value;
        assert_eq!(
            allocated_remaining_value(Decimal::ONE, Decimal::from(10), Decimal::new(1, 2)).unwrap(),
            Decimal::ZERO
        );
        assert_eq!(
            allocated_remaining_value(Decimal::ONE, Decimal::ONE, Decimal::new(1, 2)).unwrap(),
            Decimal::new(1, 2)
        );
    }

    #[test]
    fn measured_conversion_preserves_four_decimal_exactness() {
        let result = convert_pack_quantity_to_stock(
            Decimal::from_str("0.125").unwrap(),
            1,
            1,
            StockPrecisionClass::Measured,
        )
        .unwrap();
        assert_eq!(result, Decimal::from_str("0.125").unwrap());
    }

    #[test]
    fn whole_stock_rejects_fractional_result() {
        assert!(
            convert_pack_quantity_to_stock(
                Decimal::from_str("0.5").unwrap(),
                1,
                1,
                StockPrecisionClass::Whole,
            )
            .is_err()
        );
    }

    #[test]
    fn direct_whole_stock_rejects_fractional_quantity() {
        assert!(
            validate_quantity_for_precision(Decimal::from_str("0.5").unwrap(), Some("whole"))
                .is_err()
        );
        assert!(
            validate_quantity_for_precision(Decimal::from_str("0.5").unwrap(), Some("measured"))
                .is_ok()
        );
    }

    #[test]
    fn historical_return_precision_uses_origin_snapshot() {
        let fractional = Decimal::from_str("0.5").unwrap();
        assert!(validate_historical_return_quantity(None, fractional).is_ok());
        assert!(
            validate_historical_return_quantity(
                Some(&serde_json::json!({"stock_precision_class": null})),
                fractional,
            )
            .is_ok()
        );
        assert!(
            validate_historical_return_quantity(
                Some(&serde_json::json!({"stock_precision_class": "whole"})),
                fractional,
            )
            .is_err()
        );
        assert!(
            validate_historical_return_quantity(
                Some(&serde_json::json!({"stock_precision_class": "measured"})),
                fractional,
            )
            .is_ok()
        );
    }

    #[test]
    fn measured_stock_rejects_nonrepresentable_result() {
        assert!(
            convert_pack_quantity_to_stock(Decimal::ONE, 1, 3, StockPrecisionClass::Measured,)
                .is_err()
        );
    }

    #[test]
    fn invalid_ratio_is_rejected() {
        assert!(
            convert_pack_quantity_to_stock(Decimal::ONE, 0, 1, StockPrecisionClass::Measured,)
                .is_err()
        );
    }

    #[test]
    fn last_remaining_return_keeps_the_original_line_amount() {
        let remaining = super::allocated_remaining_value(
            Decimal::from_str("1").unwrap(),
            Decimal::from_str("1").unwrap(),
            Decimal::from_str("200.00").unwrap(),
        )
        .unwrap();
        assert_eq!(remaining, Decimal::from_str("200.00").unwrap());
        let partial = super::allocated_remaining_value(
            Decimal::from_str("12").unwrap(),
            Decimal::from_str("24").unwrap(),
            Decimal::from_str("200.00").unwrap(),
        )
        .unwrap();
        assert_eq!(partial, Decimal::from_str("100.00").unwrap());
    }
}

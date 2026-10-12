use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

#[derive(Debug, Serialize)]
pub struct Product {
    pub id: String,
    pub name: String,
    pub brand: String,
    pub brand_id: Option<String>,
    pub brand_name: Option<String>,
    pub brand_has_logo: bool,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub attributes: Vec<CatalogAttribute>,
    pub notes: String,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct ProductCreate {
    pub name: String,
    pub brand: Option<String>,
    pub brand_id: Option<String>,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub attributes: Vec<CatalogAttribute>,
    pub notes: Option<String>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct ProductPatch {
    pub name: Option<String>,
    pub brand: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub brand_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub category_id: Option<Option<String>>,
    pub attributes: Option<Vec<CatalogAttribute>>,
    pub notes: Option<String>,
    pub is_active: Option<bool>,
}

fn deserialize_optional_nullable<'de, D>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize, Serialize, Clone, PartialEq, Eq)]
pub struct CatalogAttribute {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Serialize)]
pub struct VariantSupplier {
    pub supplier_id: String,
    pub supplier_name: String,
    pub receipt_count: i64,
    pub last_received_at: String,
}

/// Receiving links a SKU to its actual suppliers without duplicating catalog
/// items or silently changing the explicitly configured reorder preference.
pub async fn list_variant_suppliers(
    pool: &PgPool,
    variant_id: &str,
) -> Result<Vec<VariantSupplier>, AppError> {
    get_variant(pool, variant_id).await?;
    let rows = sqlx::query(
        "SELECT p.id AS supplier_id, p.display_name AS supplier_name,
                COUNT(DISTINCT d.id) AS receipt_count,
                MAX(d.posted_at) AS last_received_at
         FROM document_lines dl
         JOIN documents d ON d.id = dl.document_id
         JOIN parties p ON p.id = d.party_id
         WHERE dl.variant_id = $1 AND d.doc_type = 'supplier_purchase'
           AND d.status = 'posted'
           AND NOT EXISTS (SELECT 1 FROM documents reversal
               WHERE reversal.originating_document_id = d.id
                 AND reversal.doc_type = 'reversal' AND reversal.status = 'posted')
         GROUP BY p.id, p.display_name
         ORDER BY MAX(d.posted_at) DESC, p.id",
    )
    .bind(variant_id)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(VariantSupplier {
                supplier_id: row.try_get("supplier_id")?,
                supplier_name: row.try_get("supplier_name")?,
                receipt_count: row.try_get("receipt_count")?,
                last_received_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("last_received_at")?
                    .to_rfc3339(),
            })
        })
        .collect()
}

#[derive(Debug, Serialize)]
pub struct VariantLocationStock {
    pub location_id: String,
    pub location_name: String,
    pub is_current: bool,
    pub quantity: String,
}

#[derive(Debug, Serialize)]
pub struct VariantStock {
    pub variant_id: String,
    pub base_unit_symbol: Option<String>,
    /// Sum of `locations`; excludes stock moving between locations.
    pub total: String,
    pub in_transit: String,
    pub locations: Vec<VariantLocationStock>,
}

/// Quantity on hand per location for a quantity-tracked item. Quantities only:
/// value and average cost stay in the books-role stock valuation report, so
/// every staff role may read this. Devices are counted one by one on Devices.
pub async fn variant_stock(pool: &PgPool, variant_id: &str) -> Result<VariantStock, AppError> {
    let variant = get_variant(pool, variant_id).await?;
    if variant.tracking_mode != "quantity" {
        return Err(AppError::validation(
            "This item is tracked by IMEI or serial number. See its devices on Devices.",
        ));
    }
    let rows = sqlx::query(
        "SELECT l.id, l.name, COALESCE(l.id = s.current_location_id, FALSE) AS is_current,
                SUM(e.quantity) AS quantity
         FROM stock_cost_events e
         JOIN inventory_locations l ON l.id = e.location_id
         LEFT JOIN shop_settings s ON s.id = 1
         WHERE e.variant_id = $1 AND e.device_id IS NULL
         GROUP BY l.id, l.name, s.current_location_id
         HAVING SUM(e.quantity) <> 0
         ORDER BY is_current DESC, l.name, l.id",
    )
    .bind(variant_id)
    .fetch_all(pool)
    .await?;
    let mut total = rust_decimal::Decimal::ZERO;
    let mut in_transit = rust_decimal::Decimal::ZERO;
    let mut locations = Vec::new();
    for row in rows {
        let location_id: String = row.try_get("id")?;
        let quantity: rust_decimal::Decimal = row.try_get("quantity")?;
        if location_id == super::adjustments::TRANSIT_LOCATION_ID {
            in_transit = quantity;
            continue;
        }
        total += quantity;
        locations.push(VariantLocationStock {
            location_id,
            location_name: row.try_get("name")?,
            is_current: row.try_get("is_current")?,
            quantity: crate::money::quantity_string(quantity),
        });
    }
    Ok(VariantStock {
        variant_id: variant.id,
        base_unit_symbol: variant.base_unit_symbol,
        total: crate::money::quantity_string(total),
        in_transit: crate::money::quantity_string(in_transit),
        locations,
    })
}

#[derive(Debug, Serialize)]
pub struct CatalogCategory {
    pub id: String,
    pub name: String,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CatalogCategoryWrite {
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct CatalogBaseUnit {
    pub id: String,
    pub name: String,
    pub symbol: String,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CatalogBaseUnitCreate {
    pub name: String,
    pub symbol: String,
}

#[derive(Debug, Deserialize)]
pub struct CatalogBaseUnitPatch {
    pub is_active: bool,
}

#[derive(Debug, Serialize)]
pub struct Variant {
    pub id: String,
    pub product_id: String,
    pub trim_id: Option<String>,
    pub trim_name: Option<String>,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub tracking_mode: String,
    pub condition_default: String,
    pub required_identifier_kind: Option<String>,
    pub base_unit_id: Option<String>,
    pub base_unit_name: Option<String>,
    pub base_unit_symbol: Option<String>,
    pub base_selling_price: Option<String>,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct VariantWrite {
    pub sku: String,
    #[serde(default)]
    pub barcode: Option<String>,
    pub name: String,
    pub tracking_mode: String,
    pub condition_default: String,
    pub required_identifier_kind: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub base_unit_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub trim_id: Option<Option<String>>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct VariantBaseUnitWrite {
    pub base_unit_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Service {
    pub id: String,
    pub name: String,
    pub notes: String,
    pub base_selling_price: Option<String>,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct ServiceWrite {
    pub name: String,
    pub notes: Option<String>,
    pub is_active: Option<bool>,
}

fn require_name(name: &str, field: &str) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return Err(AppError::validation(format!(
            "The {field} must be 1 to 200 characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct SellVariant {
    pub id: String,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub tracking_mode: String,
    pub base_selling_price: Option<String>,
    pub base_unit_symbol: Option<String>,
    pub is_active: bool,
}

#[derive(Debug, Serialize)]
pub struct SellService {
    pub id: String,
    pub name: String,
    pub is_active: bool,
}

pub async fn list_sell_variants(pool: &PgPool) -> Result<Vec<SellVariant>, AppError> {
    let rows = sqlx::query(
        "SELECT v.id, v.sku, v.barcode, v.name, v.tracking_mode, v.base_selling_price,
                u.symbol AS base_unit_symbol
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         WHERE v.is_active
         ORDER BY v.sku",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(SellVariant {
                id: row.try_get("id")?,
                sku: row.try_get("sku")?,
                barcode: row.try_get("barcode")?,
                name: row.try_get("name")?,
                tracking_mode: row.try_get("tracking_mode")?,
                base_selling_price: row
                    .try_get::<Option<rust_decimal::Decimal>, _>("base_selling_price")?
                    .map(money_string),
                base_unit_symbol: row.try_get("base_unit_symbol")?,
                is_active: true,
            })
        })
        .collect()
}

pub async fn list_sell_services(pool: &PgPool) -> Result<Vec<SellService>, AppError> {
    let rows = sqlx::query("SELECT id, name FROM services WHERE is_active ORDER BY name")
        .fetch_all(pool)
        .await?;
    rows.into_iter()
        .map(|row| {
            Ok(SellService {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                is_active: true,
            })
        })
        .collect()
}

pub async fn list_products(pool: &PgPool) -> Result<Vec<Product>, AppError> {
    let rows = sqlx::query("SELECT p.id, p.name, p.brand, p.brand_id, b.name AS brand_name, (b.logo IS NOT NULL) AS brand_has_logo, p.category_id, c.name AS category_name, p.attributes, p.notes, p.is_active FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN catalog_categories c ON c.id = p.category_id ORDER BY p.name")
        .fetch_all(pool)
        .await?;
    rows.into_iter().map(map_product).collect()
}

pub async fn create_product(
    pool: &PgPool,
    actor_id: &str,
    write: ProductCreate,
) -> Result<Product, AppError> {
    require_name(&write.name, "name")?;
    validate_category(pool, write.category_id.as_deref()).await?;
    if write.brand_id.is_some() && write.brand.is_some() {
        return Err(AppError::validation(
            "Choose an existing brand or enter a new one, not both.",
        ));
    }
    let attributes = normalize_attributes(write.attributes)?;
    let (brand_id, brand) =
        resolve_brand(pool, write.brand_id.as_deref(), write.brand.as_deref()).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO products (id, name, brand, brand_id, category_id, attributes, notes, is_active, created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(&id)
    .bind(write.name.trim())
    .bind(&brand)
    .bind(brand_id)
    .bind(write.category_id.as_deref())
    .bind(json!(attributes))
    .bind(write.notes.as_deref().unwrap_or(""))
    .bind(write.is_active.unwrap_or(true))
    .bind(actor_id)
    .execute(pool)
    .await?;
    get_product(pool, &id).await
}

pub async fn get_product(pool: &PgPool, id: &str) -> Result<Product, AppError> {
    let row = sqlx::query("SELECT p.id, p.name, p.brand, p.brand_id, b.name AS brand_name, (b.logo IS NOT NULL) AS brand_has_logo, p.category_id, c.name AS category_name, p.attributes, p.notes, p.is_active FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN catalog_categories c ON c.id = p.category_id WHERE p.id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Product not found."))?;
    map_product(row)
}

pub async fn update_product(
    pool: &PgPool,
    id: &str,
    write: ProductPatch,
) -> Result<Product, AppError> {
    if let Some(name) = write.name.as_deref() {
        require_name(name, "name")?;
    }
    if let Some(category_id) = write.category_id.as_ref() {
        validate_category(pool, category_id.as_deref()).await?;
    }
    if write.brand_id.is_some() && write.brand.is_some() {
        return Err(AppError::validation(
            "Choose an existing brand or enter a new one, not both.",
        ));
    }
    let attributes = write.attributes.map(normalize_attributes).transpose()?;
    if write.brand_id == Some(None) {
        return Err(AppError::validation("A product must keep its brand."));
    }
    let resolved = if write.brand.is_some() || write.brand_id.is_some() {
        Some(
            resolve_brand(
                pool,
                write.brand_id.as_ref().and_then(|value| value.as_deref()),
                write.brand.as_deref(),
            )
            .await?,
        )
    } else {
        None
    };
    let brand_value = resolved.as_ref().map(|(_, name)| name.as_str());
    let brand_id_value = resolved.as_ref().and_then(|(id, _)| id.as_deref());
    let result = sqlx::query(
        "UPDATE products SET name = COALESCE($2, name), brand = COALESCE($3, brand),
         brand_id = CASE WHEN $9 OR $10 THEN $11 ELSE brand_id END,
         category_id = CASE WHEN $4 THEN $5 ELSE category_id END,
         attributes = COALESCE($6, attributes), notes = COALESCE($7, notes),
         is_active = COALESCE($8, is_active), updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(write.name.as_deref().map(str::trim))
    .bind(brand_value)
    .bind(write.category_id.is_some())
    .bind(
        write
            .category_id
            .as_ref()
            .and_then(|value| value.as_deref()),
    )
    .bind(attributes.map(|value| json!(value)))
    .bind(write.notes.as_deref())
    .bind(write.is_active)
    .bind(write.brand.is_some())
    .bind(write.brand_id.is_some())
    .bind(brand_id_value)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Product not found."));
    }
    get_product(pool, id).await
}

pub(crate) fn normalize_attributes(
    attributes: Vec<CatalogAttribute>,
) -> Result<Vec<CatalogAttribute>, AppError> {
    if attributes.len() > 20 {
        return Err(AppError::validation(
            "A product can have at most 20 attributes.",
        ));
    }
    let mut names = std::collections::HashSet::new();
    let mut normalized = Vec::with_capacity(attributes.len());
    for attribute in attributes {
        require_name(&attribute.name, "attribute name")?;
        require_name(&attribute.value, "attribute value")?;
        if !names.insert(attribute.name.trim().to_lowercase()) {
            return Err(AppError::validation(
                "Each attribute name can only be used once.",
            ));
        }
        normalized.push(CatalogAttribute {
            name: attribute.name.trim().to_owned(),
            value: attribute.value.trim().to_owned(),
        });
    }
    Ok(normalized)
}

pub async fn list_categories(pool: &PgPool) -> Result<Vec<CatalogCategory>, AppError> {
    let rows = sqlx::query("SELECT id, name, is_active FROM catalog_categories ORDER BY name")
        .fetch_all(pool)
        .await?;
    rows.into_iter().map(map_category).collect()
}

pub async fn create_category(
    pool: &PgPool,
    write: CatalogCategoryWrite,
) -> Result<CatalogCategory, AppError> {
    require_name(&write.name, "category name")?;
    let id = new_id();
    sqlx::query("INSERT INTO catalog_categories (id, name) VALUES ($1, $2)")
        .bind(&id)
        .bind(write.name.trim())
        .execute(pool)
        .await?;
    get_category(pool, &id).await
}

async fn get_category(pool: &PgPool, id: &str) -> Result<CatalogCategory, AppError> {
    let row = sqlx::query("SELECT id, name, is_active FROM catalog_categories WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Category not found."))?;
    map_category(row)
}

async fn validate_category(pool: &PgPool, category_id: Option<&str>) -> Result<(), AppError> {
    let Some(category_id) = category_id else {
        return Ok(());
    };
    let active =
        sqlx::query_scalar::<_, bool>("SELECT is_active FROM catalog_categories WHERE id = $1")
            .bind(category_id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::validation("Choose an active category."))?;
    if !active {
        return Err(AppError::validation("Choose an active category."));
    }
    Ok(())
}

fn require_base_unit_value(value: &str, field: &str, max: usize) -> Result<(), AppError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max {
        return Err(AppError::validation(format!(
            "The {field} must be 1 to {max} characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(())
}

pub async fn list_base_units(pool: &PgPool) -> Result<Vec<CatalogBaseUnit>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, symbol, is_active
         FROM catalog_base_units ORDER BY lower(name), id",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_base_unit).collect()
}

pub async fn create_base_unit(
    pool: &PgPool,
    write: CatalogBaseUnitCreate,
) -> Result<CatalogBaseUnit, AppError> {
    require_base_unit_value(&write.name, "unit name", 80)?;
    require_base_unit_value(&write.symbol, "unit symbol", 20)?;
    let id = new_id();
    sqlx::query("INSERT INTO catalog_base_units (id, name, symbol) VALUES ($1, $2, $3)")
        .bind(&id)
        .bind(write.name.trim())
        .bind(write.symbol.trim())
        .execute(pool)
        .await?;
    get_base_unit(pool, &id).await
}

pub async fn update_base_unit(
    pool: &PgPool,
    id: &str,
    write: CatalogBaseUnitPatch,
) -> Result<CatalogBaseUnit, AppError> {
    if !write.is_active {
        let referenced = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM variants WHERE base_unit_id = $1)",
        )
        .bind(id)
        .fetch_one(pool)
        .await?;
        if referenced {
            return Err(AppError::conflict(
                "A unit that items use cannot be turned off.",
            ));
        }
    }
    let result = sqlx::query(
        "UPDATE catalog_base_units SET is_active = $2, updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(write.is_active)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Unit not found."));
    }
    get_base_unit(pool, id).await
}

async fn get_base_unit(pool: &PgPool, id: &str) -> Result<CatalogBaseUnit, AppError> {
    let row =
        sqlx::query("SELECT id, name, symbol, is_active FROM catalog_base_units WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::not_found("Unit not found."))?;
    map_base_unit(row)
}

async fn validate_active_base_unit(pool: &PgPool, id: &str) -> Result<(), AppError> {
    let active =
        sqlx::query_scalar::<_, bool>("SELECT is_active FROM catalog_base_units WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::validation("Choose an active unit."))?;
    if !active {
        return Err(AppError::validation("Choose an active unit."));
    }
    Ok(())
}

async fn variant_has_quantity_history(pool: &PgPool, id: &str) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM stock_cost_events WHERE variant_id = $1)
             OR EXISTS (SELECT 1 FROM document_lines WHERE variant_id = $1)",
    )
    .bind(id)
    .fetch_one(pool)
    .await?)
}

pub async fn list_variants(
    pool: &PgPool,
    product_id: Option<&str>,
) -> Result<Vec<Variant>, AppError> {
    let rows = if let Some(product_id) = product_id {
        sqlx::query(
            "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                    v.condition_default, v.required_identifier_kind, v.base_unit_id,
                    u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                    v.base_selling_price, v.is_active
             FROM variants v
             LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
             LEFT JOIN product_trims t ON t.id = v.trim_id
             WHERE v.product_id = $1 ORDER BY v.sku",
        )
        .bind(product_id)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query(
            "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                    v.condition_default, v.required_identifier_kind, v.base_unit_id,
                    u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                    v.base_selling_price, v.is_active
             FROM variants v
             LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
             LEFT JOIN product_trims t ON t.id = v.trim_id
             ORDER BY v.sku",
        )
        .fetch_all(pool)
        .await?
    };
    rows.into_iter().map(map_variant).collect()
}

pub async fn create_variant(
    pool: &PgPool,
    product_id: &str,
    write: VariantWrite,
) -> Result<Variant, AppError> {
    let _ = get_product(pool, product_id).await?;
    let (tracking_mode, required_kind) = validate_variant(&write)?;
    let base_unit_id = write
        .base_unit_id
        .as_ref()
        .and_then(|value| value.as_deref());
    if tracking_mode == "serialized" && base_unit_id.is_some() {
        return Err(AppError::validation("Devices cannot have a unit."));
    }
    if let Some(base_unit_id) = base_unit_id {
        validate_active_base_unit(pool, base_unit_id).await?;
    }
    let barcode = normalize_barcode(write.barcode.as_deref())?;
    let trim_id = write.trim_id.as_ref().and_then(|value| value.as_deref());
    if let Some(trim_id) = trim_id {
        validate_trim(pool, product_id, trim_id).await?;
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO variants (
            id, product_id, trim_id, sku, barcode, name, tracking_mode, condition_default,
            required_identifier_kind, base_unit_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    )
    .bind(&id)
    .bind(product_id)
    .bind(trim_id)
    .bind(write.sku.trim())
    .bind(barcode)
    .bind(write.name.trim())
    .bind(tracking_mode)
    .bind(write.condition_default.as_str())
    .bind(required_kind)
    .bind(base_unit_id)
    .execute(pool)
    .await?;
    get_variant(pool, &id).await
}

pub async fn get_variant(pool: &PgPool, id: &str) -> Result<Variant, AppError> {
    let row = sqlx::query(
        "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                v.condition_default, v.required_identifier_kind, v.base_unit_id,
                u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                v.base_selling_price, v.is_active
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         LEFT JOIN product_trims t ON t.id = v.trim_id
         WHERE v.id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Item not found."))?;
    map_variant(row)
}

pub async fn get_variant_by_barcode(pool: &PgPool, barcode: &str) -> Result<Variant, AppError> {
    let barcode = normalize_barcode(Some(barcode))?
        .ok_or_else(|| AppError::validation("Enter a barcode."))?;
    let row = sqlx::query(
        "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                v.condition_default, v.required_identifier_kind, v.base_unit_id,
                u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                v.base_selling_price, v.is_active
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         LEFT JOIN product_trims t ON t.id = v.trim_id
         WHERE v.barcode = $1",
    )
    .bind(barcode)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("No item has this barcode."))?;
    map_variant(row)
}

pub async fn update_variant(
    pool: &PgPool,
    id: &str,
    write: VariantWrite,
) -> Result<Variant, AppError> {
    let (tracking_mode, required_kind) = validate_variant(&write)?;
    let current = sqlx::query("SELECT tracking_mode, base_unit_id FROM variants WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Item not found."))?;
    use sqlx::Row;
    let current_tracking_mode: String = current.try_get("tracking_mode")?;
    let current_base_unit_id: Option<String> = current.try_get("base_unit_id")?;
    let desired_base_unit_id = write
        .base_unit_id
        .as_ref()
        .map(|value| value.as_deref())
        .unwrap_or(current_base_unit_id.as_deref());
    if tracking_mode == "serialized" && desired_base_unit_id.is_some() {
        return Err(AppError::validation("Devices cannot have a unit."));
    }
    let has_history = if tracking_mode != current_tracking_mode
        || desired_base_unit_id != current_base_unit_id.as_deref()
    {
        variant_has_quantity_history(pool, id).await?
    } else {
        false
    };
    if tracking_mode != current_tracking_mode && has_history {
        return Err(AppError::conflict(
            "How an item is tracked cannot change once it has stock or sales history.",
        ));
    }
    if desired_base_unit_id != current_base_unit_id.as_deref() {
        if has_history {
            return Err(AppError::conflict(
                "The unit cannot change once the item has stock or sales history.",
            ));
        }
        if let Some(base_unit_id) = desired_base_unit_id {
            validate_active_base_unit(pool, base_unit_id).await?;
        }
    }
    let barcode = normalize_barcode(write.barcode.as_deref())?;
    let current_trim_id: Option<String> =
        sqlx::query_scalar("SELECT trim_id FROM variants WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .flatten();
    let desired_trim_id: Option<&str> = match write.trim_id.as_ref() {
        Some(inner) => {
            if let Some(trim_id) = inner.as_deref() {
                let product_id: String =
                    sqlx::query_scalar("SELECT product_id FROM variants WHERE id = $1")
                        .bind(id)
                        .fetch_one(pool)
                        .await?;
                validate_trim(pool, &product_id, trim_id).await?;
            }
            inner.as_deref()
        }
        None => current_trim_id.as_deref(),
    };
    let result = sqlx::query(
        "UPDATE variants SET sku = $2, barcode = $3, name = $4, tracking_mode = $5, condition_default = $6,
            required_identifier_kind = $7, base_unit_id = $8, is_active = $9, trim_id = $10, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(write.sku.trim())
    .bind(barcode)
    .bind(write.name.trim())
    .bind(tracking_mode)
    .bind(write.condition_default.as_str())
    .bind(required_kind)
    .bind(desired_base_unit_id)
    .bind(write.is_active.unwrap_or(true))
    .bind(desired_trim_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Item not found."));
    }
    get_variant(pool, id).await
}

pub async fn assign_variant_base_unit(
    pool: &PgPool,
    id: &str,
    write: VariantBaseUnitWrite,
) -> Result<Variant, AppError> {
    let row = sqlx::query("SELECT tracking_mode, base_unit_id FROM variants WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Item not found."))?;
    use sqlx::Row;
    let tracking_mode: String = row.try_get("tracking_mode")?;
    let current_base_unit_id: Option<String> = row.try_get("base_unit_id")?;
    if tracking_mode != "quantity" {
        return Err(AppError::validation(
            "Only accessories (counted by quantity) can have a unit.",
        ));
    }
    if write.base_unit_id.as_deref() != current_base_unit_id.as_deref() {
        if variant_has_quantity_history(pool, id).await? {
            return Err(AppError::conflict(
                "The unit cannot change once the item has stock or sales history.",
            ));
        }
        if let Some(base_unit_id) = write.base_unit_id.as_deref() {
            validate_active_base_unit(pool, base_unit_id).await?;
        }
        sqlx::query("UPDATE variants SET base_unit_id = $2, updated_at = now() WHERE id = $1")
            .bind(id)
            .bind(write.base_unit_id.as_deref())
            .execute(pool)
            .await?;
    }
    get_variant(pool, id).await
}

fn validate_variant(
    write: &VariantWrite,
) -> Result<(&'static str, Option<&'static str>), AppError> {
    require_name(&write.sku, "sku")?;
    require_name(&write.name, "name")?;
    let condition = write.condition_default.as_str();
    if !matches!(condition, "new" | "used" | "refurbished") {
        return Err(AppError::validation(
            "Choose new, used or refurbished as the usual condition.",
        ));
    }
    match write.tracking_mode.as_str() {
        "quantity" => {
            if write.required_identifier_kind.is_some() {
                return Err(AppError::validation(
                    "An accessory counted by quantity cannot require an IMEI or serial number.",
                ));
            }
            Ok(("quantity", None))
        }
        "serialized" => {
            let kind = write.required_identifier_kind.as_deref().unwrap_or("imei");
            let kind = match kind {
                "imei" => "imei",
                "serial" => "serial",
                _ => {
                    return Err(AppError::validation("Choose IMEI or serial number."));
                }
            };
            Ok(("serialized", Some(kind)))
        }
        _ => Err(AppError::validation(
            "Choose whether the item is a device or an accessory.",
        )),
    }
}

pub(crate) fn normalize_barcode(value: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = value else {
        return Ok(None);
    };
    let barcode = value.trim();
    if barcode.is_empty() || barcode.chars().count() > 80 || barcode.chars().any(char::is_control) {
        return Err(AppError::validation(
            "The barcode must be 1 to 80 characters with no hidden characters.",
        ));
    }
    Ok(Some(barcode.to_owned()))
}

pub async fn list_services(pool: &PgPool) -> Result<Vec<Service>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, notes, base_selling_price, is_active FROM services ORDER BY name",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_service).collect()
}

pub async fn create_service(
    pool: &PgPool,
    actor_id: &str,
    write: ServiceWrite,
) -> Result<Service, AppError> {
    require_name(&write.name, "name")?;
    let id = new_id();
    sqlx::query("INSERT INTO services (id, name, notes, created_by_user_id) VALUES ($1,$2,$3,$4)")
        .bind(&id)
        .bind(write.name.trim())
        .bind(write.notes.as_deref().unwrap_or(""))
        .bind(actor_id)
        .execute(pool)
        .await?;
    get_service(pool, &id).await
}

pub async fn get_service(pool: &PgPool, id: &str) -> Result<Service, AppError> {
    let row = sqlx::query(
        "SELECT id, name, notes, base_selling_price, is_active FROM services WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Service not found."))?;
    map_service(row)
}

pub async fn update_service(
    pool: &PgPool,
    id: &str,
    write: ServiceWrite,
) -> Result<Service, AppError> {
    require_name(&write.name, "name")?;
    let result = sqlx::query(
        "UPDATE services SET name = $2, notes = $3, is_active = $4, updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(write.name.trim())
    .bind(write.notes.as_deref().unwrap_or(""))
    .bind(write.is_active.unwrap_or(true))
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Service not found."));
    }
    get_service(pool, id).await
}

#[derive(Debug, Serialize)]
pub struct ProductTrim {
    pub id: String,
    pub product_id: String,
    pub name: String,
    pub position: i32,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct TrimWrite {
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct TrimPatch {
    pub name: Option<String>,
    pub is_active: Option<bool>,
}

pub async fn list_trims(pool: &PgPool, product_id: &str) -> Result<Vec<ProductTrim>, AppError> {
    let _ = get_product(pool, product_id).await?;
    let rows = sqlx::query(
        "SELECT id, product_id, name, position, is_active FROM product_trims WHERE product_id = $1 ORDER BY position, name",
    )
    .bind(product_id)
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_trim).collect()
}

pub async fn create_trim(
    pool: &PgPool,
    product_id: &str,
    write: TrimWrite,
) -> Result<ProductTrim, AppError> {
    let _ = get_product(pool, product_id).await?;
    require_name(&write.name, "name")?;
    let id = new_id();
    let position: i32 = sqlx::query_scalar::<_, Option<i32>>(
        "SELECT max(position) FROM product_trims WHERE product_id = $1",
    )
    .bind(product_id)
    .fetch_one(pool)
    .await?
    .map(|max| max + 1)
    .unwrap_or(0);
    let inserted = sqlx::query(
        "INSERT INTO product_trims (id, product_id, name, position) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
    )
    .bind(&id)
    .bind(product_id)
    .bind(write.name.trim())
    .bind(position)
    .fetch_optional(pool)
    .await?;
    if inserted.is_none() {
        return Err(AppError::conflict(
            "This product already has an edition with this name.",
        ));
    }
    get_trim(pool, &id).await
}

pub async fn get_trim(pool: &PgPool, id: &str) -> Result<ProductTrim, AppError> {
    let row = sqlx::query(
        "SELECT id, product_id, name, position, is_active FROM product_trims WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Edition not found."))?;
    map_trim(row)
}

pub async fn update_trim(
    pool: &PgPool,
    id: &str,
    write: TrimPatch,
) -> Result<ProductTrim, AppError> {
    if let Some(name) = write.name.as_deref() {
        require_name(name, "name")?;
    }
    let result = sqlx::query(
        "UPDATE product_trims SET name = COALESCE($2, name), is_active = COALESCE($3, is_active), updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(write.name.as_deref().map(str::trim))
    .bind(write.is_active)
    .execute(pool)
    .await
    .map_err(|_| AppError::conflict("This product already has an edition with this name."))?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Edition not found."));
    }
    get_trim(pool, id).await
}

pub async fn delete_trim(pool: &PgPool, id: &str) -> Result<(), AppError> {
    let result = sqlx::query("DELETE FROM product_trims WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Edition not found."));
    }
    Ok(())
}

async fn validate_trim(pool: &PgPool, product_id: &str, trim_id: &str) -> Result<(), AppError> {
    let row = sqlx::query("SELECT product_id, is_active FROM product_trims WHERE id = $1")
        .bind(trim_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::validation("Choose an edition of this product."))?;
    use sqlx::Row;
    let owner: String = row.try_get("product_id")?;
    let active: bool = row.try_get("is_active")?;
    if owner != product_id || !active {
        return Err(AppError::validation(
            "Choose an active edition of this product.",
        ));
    }
    Ok(())
}

fn map_trim(row: sqlx::postgres::PgRow) -> Result<ProductTrim, AppError> {
    use sqlx::Row;
    Ok(ProductTrim {
        id: row.try_get("id")?,
        product_id: row.try_get("product_id")?,
        name: row.try_get("name")?,
        position: row.try_get("position")?,
        is_active: row.try_get("is_active")?,
    })
}

async fn resolve_brand(
    pool: &PgPool,
    brand_id: Option<&str>,
    brand: Option<&str>,
) -> Result<(Option<String>, String), AppError> {
    if let Some(id) = brand_id {
        let row = sqlx::query("SELECT name, is_active FROM brands WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::validation("Choose an active brand."))?;
        if !row.try_get::<bool, _>("is_active")? {
            return Err(AppError::validation("Choose an active brand."));
        }
        return Ok((Some(id.to_owned()), row.try_get("name")?));
    }
    let brand = brand.unwrap_or("").trim();
    if brand.is_empty() {
        return Err(AppError::validation("Choose a brand."));
    }
    let found = sqlx::query_scalar::<_, String>(
        "SELECT id FROM brands WHERE lower(name) = lower($1) AND is_active",
    )
    .bind(brand)
    .fetch_optional(pool)
    .await?;
    Ok((found, brand.to_owned()))
}

fn map_product(row: sqlx::postgres::PgRow) -> Result<Product, AppError> {
    use sqlx::Row;
    Ok(Product {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        brand: row.try_get("brand")?,
        brand_id: row.try_get("brand_id")?,
        brand_name: row.try_get("brand_name")?,
        brand_has_logo: row.try_get("brand_has_logo")?,
        category_id: row.try_get("category_id")?,
        category_name: row.try_get("category_name")?,
        attributes: serde_json::from_value(row.try_get("attributes")?)
            .map_err(|_| AppError::validation("This product's saved attributes are not valid. Open the product and save it again."))?,
        notes: row.try_get("notes")?,
        is_active: row.try_get("is_active")?,
    })
}

fn map_category(row: sqlx::postgres::PgRow) -> Result<CatalogCategory, AppError> {
    use sqlx::Row;
    Ok(CatalogCategory {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        is_active: row.try_get("is_active")?,
    })
}

fn map_base_unit(row: sqlx::postgres::PgRow) -> Result<CatalogBaseUnit, AppError> {
    use sqlx::Row;
    Ok(CatalogBaseUnit {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        symbol: row.try_get("symbol")?,
        is_active: row.try_get("is_active")?,
    })
}

fn map_variant(row: sqlx::postgres::PgRow) -> Result<Variant, AppError> {
    use sqlx::Row;
    Ok(Variant {
        id: row.try_get("id")?,
        product_id: row.try_get("product_id")?,
        trim_id: row.try_get("trim_id")?,
        trim_name: row.try_get("trim_name")?,
        sku: row.try_get("sku")?,
        barcode: row.try_get("barcode")?,
        name: row.try_get("name")?,
        tracking_mode: row.try_get("tracking_mode")?,
        condition_default: row.try_get("condition_default")?,
        required_identifier_kind: row.try_get("required_identifier_kind")?,
        base_unit_id: row.try_get("base_unit_id")?,
        base_unit_name: row.try_get("base_unit_name")?,
        base_unit_symbol: row.try_get("base_unit_symbol")?,
        base_selling_price: row
            .try_get::<Option<rust_decimal::Decimal>, _>("base_selling_price")?
            .map(money_string),
        is_active: row.try_get("is_active")?,
    })
}

fn map_service(row: sqlx::postgres::PgRow) -> Result<Service, AppError> {
    use sqlx::Row;
    Ok(Service {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        notes: row.try_get("notes")?,
        base_selling_price: row
            .try_get::<Option<rust_decimal::Decimal>, _>("base_selling_price")?
            .map(money_string),
        is_active: row.try_get("is_active")?,
    })
}

#[cfg(test)]
mod tests {
    use super::normalize_barcode;

    #[test]
    fn barcode_normalization_preserves_leading_zeroes() {
        assert_eq!(
            normalize_barcode(Some("  0012345678905  ")).unwrap(),
            Some("0012345678905".to_owned())
        );
    }

    #[test]
    fn barcode_normalization_rejects_blank_or_control_values() {
        assert!(normalize_barcode(Some(" ")).is_err());
        assert!(normalize_barcode(Some("code\n123")).is_err());
    }
}

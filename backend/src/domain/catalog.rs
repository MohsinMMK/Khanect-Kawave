use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::domain::business_type::{self, BusinessType};
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, quantity_string};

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
    /// The name in the shop's second language (Arabic in Qatar), if any.
    pub local_name: Option<String>,
    /// Who prepares it: `none`, `bar`, `kitchen` or `counter`.
    pub station: String,
    /// Sold out for now: Sell refuses its items until staff clear it.
    pub sold_out: bool,
    /// What its items differ by, such as Size and Color (0131); often none.
    pub variation_names: Vec<String>,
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
    #[serde(default)]
    pub local_name: Option<String>,
    #[serde(default)]
    pub station: Option<String>,
    #[serde(default)]
    pub sold_out: Option<bool>,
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
    /// `null` or blank clears the second-language name.
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub local_name: Option<Option<String>>,
    pub station: Option<String>,
    pub sold_out: Option<bool>,
}

pub(crate) fn deserialize_optional_nullable<'de, D>(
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
            quantity: quantity_string(quantity),
        });
    }
    Ok(VariantStock {
        variant_id: variant.id,
        base_unit_symbol: variant.base_unit_symbol,
        total: quantity_string(total),
        in_transit: quantity_string(in_transit),
        locations,
    })
}

#[derive(Debug, Serialize)]
pub struct CatalogCategory {
    pub id: String,
    pub name: String,
    pub is_active: bool,
    /// The shop's order, from 0; a café's menu sections show in it.
    pub sort_order: i32,
    /// A named badge colour (DESIGN.md), or none.
    pub colour: Option<String>,
    /// A menu icon name from the app's list, or none.
    pub icon: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CatalogCategoryWrite {
    pub name: String,
    #[serde(default)]
    pub colour: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
}

/// Rename a category or change its colour or icon. Categories are labels
/// only, so a change never touches products or history.
#[derive(Debug, Deserialize)]
pub struct CatalogCategoryPatch {
    pub name: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub colour: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub icon: Option<Option<String>>,
}

/// The whole category order: every category id once, first to last.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CatalogCategoryOrder {
    pub ids: Vec<String>,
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

/// Partial unit change: a missing field keeps its value. A unit items use can
/// be renamed (recorded lines keep the symbol they were saved with) but not
/// turned off.
#[derive(Debug, Deserialize)]
pub struct CatalogBaseUnitPatch {
    pub name: Option<String>,
    pub symbol: Option<String>,
    pub is_active: Option<bool>,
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
    /// The owner's reference cost: shown to staff, never posted. A
    /// made-to-order item records it on each sale line as its standard cost.
    pub reference_cost: Option<String>,
    /// `counted` or `made_to_order` (owner decision D1): a made-to-order
    /// item is made when it sells and holds no stock.
    pub stock_mode: String,
    pub is_active: bool,
    /// Its value for each of the product's `variation_names`, in that order.
    pub variation_values: Vec<String>,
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
    /// Owner only (checked by the route); `null` or missing leaves it unset.
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub reference_cost: Option<Option<String>>,
    /// Missing means counted.
    #[serde(default)]
    pub stock_mode: Option<String>,
    pub is_active: Option<bool>,
}

/// Partial item change: a missing field keeps its current value, so a patch
/// never clears a barcode or turns an item back on by omission. Send `null`
/// to clear a nullable field.
#[derive(Debug, Default, Deserialize)]
pub struct VariantPatch {
    pub sku: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub barcode: Option<Option<String>>,
    pub name: Option<String>,
    pub tracking_mode: Option<String>,
    pub condition_default: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub required_identifier_kind: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub base_unit_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub trim_id: Option<Option<String>>,
    /// Owner only (checked by the route); `null` clears it.
    #[serde(default, deserialize_with = "deserialize_optional_nullable")]
    pub reference_cost: Option<Option<String>>,
    /// Corrects the item's own values: as many as it has now.
    pub variation_values: Option<Vec<String>>,
    pub stock_mode: Option<String>,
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
}

/// Partial service change: a missing field keeps its current value.
#[derive(Debug, Default, Deserialize)]
pub struct ServicePatch {
    pub name: Option<String>,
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
    /// The owner's reference cost; every role that sells may see it.
    pub reference_cost: Option<String>,
    /// A made-to-order item is never out of stock in Sell.
    pub stock_mode: String,
    pub base_unit_symbol: Option<String>,
    pub is_active: bool,
    /// Product facts the till shows beside the item, so Sell needs no
    /// separate catalog or product read.
    pub product_id: String,
    pub product_name: String,
    pub trim_name: Option<String>,
    pub brand_id: Option<String>,
    /// The brand record's name, else the product's own brand text.
    pub brand_name: String,
    pub brand_has_logo: bool,
    pub category_name: Option<String>,
    pub attributes: Vec<CatalogAttribute>,
    /// Menu facts (owner decision D5): the product's section and its place
    /// in the shop's order, second-language name, station, sold out and the
    /// item's main picture.
    pub category_id: Option<String>,
    pub category_sort_order: Option<i32>,
    pub category_colour: Option<String>,
    pub category_icon: Option<String>,
    pub local_name: Option<String>,
    pub station: String,
    pub sold_out: bool,
    pub image_id: Option<String>,
    /// Units the till can sell now at the shop's current location: the
    /// counted quantity for quantity items, the available devices for
    /// serialized items, and none for made-to-order items. Reservations and
    /// expired lots are not taken off; posting still refuses them.
    pub on_hand: Option<String>,
    /// The product has live option groups, so adding it asks for choices.
    pub has_options: bool,
    /// What the product's items differ by, and this item's value for each.
    pub variation_names: Vec<String>,
    pub variation_values: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct SellService {
    pub id: String,
    pub name: String,
    pub is_active: bool,
}

/// Items the till may offer: active items of active products. Archiving a
/// product takes its items out of Sell without changing each item's own flag.
pub async fn list_sell_variants(pool: &PgPool) -> Result<Vec<SellVariant>, AppError> {
    let rows = sqlx::query(
        "SELECT v.id, v.sku, v.barcode, v.name, v.tracking_mode, v.base_selling_price,
                v.reference_cost, v.stock_mode, u.symbol AS base_unit_symbol,
                p.id AS product_id, p.name AS product_name, t.name AS trim_name,
                p.brand_id, COALESCE(b.name, p.brand, '') AS brand_name,
                (b.logo IS NOT NULL) AS brand_has_logo, c.name AS category_name,
                p.attributes, p.category_id, c.sort_order AS category_sort_order,
                c.colour AS category_colour, c.icon AS category_icon,
                p.local_name, p.station, p.sold_out, p.variation_names,
                ARRAY_REMOVE(ARRAY[v.variation_1, v.variation_2, v.variation_3], NULL) AS variation_values,
                (SELECT i.id FROM product_images i
                  WHERE i.variant_id = v.id AND i.is_active
                  ORDER BY i.is_primary DESC, i.position, i.id LIMIT 1) AS image_id,
                COALESCE(q.quantity, 0) AS counted_quantity,
                COALESCE(d.units, 0) AS available_devices,
                EXISTS (SELECT 1 FROM product_option_groups l
                          JOIN option_groups g ON g.id = l.group_id AND g.is_active
                         WHERE l.product_id = p.id) AS has_options
         FROM variants v
         JOIN products p ON p.id = v.product_id
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         LEFT JOIN product_trims t ON t.id = v.trim_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN catalog_categories c ON c.id = p.category_id
         LEFT JOIN (SELECT e.variant_id, SUM(e.quantity) AS quantity
                      FROM stock_cost_events e
                      JOIN shop_settings h ON h.id = 1 AND e.location_id = h.current_location_id
                     WHERE e.device_id IS NULL
                     GROUP BY e.variant_id) q ON q.variant_id = v.id
         LEFT JOIN (SELECT x.variant_id, COUNT(*) AS units
                      FROM devices x
                      JOIN shop_settings h ON h.id = 1 AND x.location_id = h.current_location_id
                     WHERE x.status = 'available'
                     GROUP BY x.variant_id) d ON d.variant_id = v.id
         WHERE v.is_active AND p.is_active
         ORDER BY v.sku",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            let tracking_mode: String = row.try_get("tracking_mode")?;
            let stock_mode: String = row.try_get("stock_mode")?;
            let on_hand = sell_on_hand(&row, &tracking_mode, &stock_mode)?;
            Ok(SellVariant {
                id: row.try_get("id")?,
                sku: row.try_get("sku")?,
                barcode: row.try_get("barcode")?,
                name: row.try_get("name")?,
                tracking_mode,
                base_selling_price: row
                    .try_get::<Option<rust_decimal::Decimal>, _>("base_selling_price")?
                    .map(money_string),
                reference_cost: row
                    .try_get::<Option<rust_decimal::Decimal>, _>("reference_cost")?
                    .map(money_string),
                stock_mode,
                base_unit_symbol: row.try_get("base_unit_symbol")?,
                is_active: true,
                product_id: row.try_get("product_id")?,
                product_name: row.try_get("product_name")?,
                trim_name: row.try_get("trim_name")?,
                brand_id: row.try_get("brand_id")?,
                brand_name: row.try_get("brand_name")?,
                brand_has_logo: row.try_get("brand_has_logo")?,
                category_name: row.try_get("category_name")?,
                category_id: row.try_get("category_id")?,
                category_sort_order: row.try_get("category_sort_order")?,
                category_colour: row.try_get("category_colour")?,
                category_icon: row.try_get("category_icon")?,
                local_name: row.try_get("local_name")?,
                station: row.try_get("station")?,
                sold_out: row.try_get("sold_out")?,
                image_id: row.try_get("image_id")?,
                on_hand,
                has_options: row.try_get("has_options")?,
                variation_names: row.try_get("variation_names")?,
                variation_values: row.try_get("variation_values")?,
                // Specs only describe the item; a product with unreadable
                // saved attributes still sells, and the log names it.
                attributes: serde_json::from_value(row.try_get("attributes")?).unwrap_or_else(
                    |error| {
                        tracing::warn!(
                            product_id = row.try_get::<String, _>("product_id").unwrap_or_default(),
                            %error,
                            "sell variant attributes could not be read"
                        );
                        Default::default()
                    },
                ),
            })
        })
        .collect()
}

/// `SellVariant::on_hand` from a row's `counted_quantity` and
/// `available_devices`: none for a made-to-order item, the available devices
/// for a serialized one, else the counted quantity.
fn sell_on_hand(
    row: &sqlx::postgres::PgRow,
    tracking_mode: &str,
    stock_mode: &str,
) -> Result<Option<String>, AppError> {
    Ok(if stock_mode == "made_to_order" {
        None
    } else if tracking_mode == "serialized" {
        Some(quantity_string(rust_decimal::Decimal::from(
            row.try_get::<i64, _>("available_devices")?,
        )))
    } else {
        Some(quantity_string(row.try_get("counted_quantity")?))
    })
}

/// One till item's units now, as `SellVariant::on_hand` gives them.
#[derive(Debug, Serialize)]
pub struct SellStock {
    pub variant_id: String,
    pub on_hand: Option<String>,
}

/// The till's units now, at the shop's current location, for every active
/// item a posted sale moved stock for: its lines, the phones it sold and the
/// ingredients its recipes used. Sell reads this after its own sale instead
/// of the whole item list. The answer comes from the stock records, so it is
/// the same however often it is asked. Only a sale answers: any other
/// document (a purchase, a count) gives an empty list, as does an unknown
/// id, so the route never tells a cashier which items a purchase moved.
pub async fn list_sell_stock_for_document(
    pool: &PgPool,
    document_id: &str,
) -> Result<Vec<SellStock>, AppError> {
    let rows = sqlx::query(
        "SELECT v.id, v.tracking_mode, v.stock_mode,
                COALESCE((SELECT SUM(e.quantity)
                            FROM stock_cost_events e
                           WHERE e.variant_id = v.id AND e.device_id IS NULL
                             AND e.location_id = h.current_location_id), 0) AS counted_quantity,
                (SELECT COUNT(*)
                   FROM devices x
                  WHERE x.variant_id = v.id AND x.status = 'available'
                    AND x.location_id = h.current_location_id) AS available_devices
         FROM variants v
         JOIN products p ON p.id = v.product_id
         JOIN shop_settings h ON h.id = 1
         WHERE v.is_active AND p.is_active
           AND v.id IN (SELECT m.variant_id
                          FROM stock_cost_events m
                          JOIN documents d ON d.id = m.document_id AND d.doc_type = 'sale'
                         WHERE m.document_id = $1)
         ORDER BY v.id",
    )
    .bind(document_id)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            let tracking_mode: String = row.try_get("tracking_mode")?;
            let stock_mode: String = row.try_get("stock_mode")?;
            Ok(SellStock {
                on_hand: sell_on_hand(&row, &tracking_mode, &stock_mode)?,
                variant_id: row.try_get("id")?,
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
    let rows = sqlx::query("SELECT p.id, p.name, p.brand, p.brand_id, b.name AS brand_name, (b.logo IS NOT NULL) AS brand_has_logo, p.category_id, c.name AS category_name, p.attributes, p.notes, p.is_active, p.local_name, p.station, p.sold_out, p.variation_names FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN catalog_categories c ON c.id = p.category_id ORDER BY p.name")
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
    let local_name = normalize_local_name(write.local_name.as_deref())?;
    let station = normalize_station(write.station.as_deref())?.unwrap_or_else(|| "none".into());
    let sold_out = write.sold_out.unwrap_or(false);
    let id = new_id();
    let is_active = write.is_active.unwrap_or(true);
    let mut tx = pool.begin().await?;
    if is_active {
        crate::domain::plan_limits::ensure_room_here_tx(
            &mut tx,
            crate::domain::plan_limits::Limit::Products,
            1,
        )
        .await?;
    }
    sqlx::query(
        "INSERT INTO products (id, name, brand, brand_id, category_id, attributes, notes, is_active, created_by_user_id, local_name, station, sold_out) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    )
    .bind(&id)
    .bind(write.name.trim())
    .bind(&brand)
    .bind(brand_id)
    .bind(write.category_id.as_deref())
    .bind(json!(attributes))
    .bind(write.notes.as_deref().unwrap_or(""))
    .bind(is_active)
    .bind(actor_id)
    .bind(local_name)
    .bind(station)
    .bind(sold_out)
    .execute(&mut *tx)
    .await?;
    crate::domain::catalog_media::audit(&mut tx, actor_id, "product.create", "product", &id)
        .await?;
    tx.commit().await?;
    get_product(pool, &id).await
}

pub async fn get_product(pool: &PgPool, id: &str) -> Result<Product, AppError> {
    let row = sqlx::query("SELECT p.id, p.name, p.brand, p.brand_id, b.name AS brand_name, (b.logo IS NOT NULL) AS brand_has_logo, p.category_id, c.name AS category_name, p.attributes, p.notes, p.is_active, p.local_name, p.station, p.sold_out, p.variation_names FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN catalog_categories c ON c.id = p.category_id WHERE p.id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Product not found."))?;
    map_product(row)
}

pub async fn update_product(
    pool: &PgPool,
    actor_id: &str,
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
    let clear_brand = write.brand_id == Some(None) && write.brand.is_none();
    if clear_brand && !brand_optional(pool).await? {
        return Err(AppError::validation("A product must keep its brand."));
    }
    let station = normalize_station(write.station.as_deref())?;
    let local_name = write
        .local_name
        .as_ref()
        .map(|value| normalize_local_name(value.as_deref()))
        .transpose()?;
    let resolved = if clear_brand {
        Some((None, String::new()))
    } else if write.brand.is_some() || write.brand_id.is_some() {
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
    let mut tx = pool.begin().await?;
    if write.is_active == Some(true) {
        // Lock order matches create: the limit, then the product row.
        crate::domain::plan_limits::lock_limit_tx(
            &mut tx,
            crate::domain::plan_limits::Limit::Products,
        )
        .await?;
        let was_active: Option<bool> =
            sqlx::query_scalar("SELECT is_active FROM products WHERE id = $1 FOR UPDATE")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
        if was_active == Some(false) {
            crate::domain::plan_limits::ensure_room_here_tx(
                &mut tx,
                crate::domain::plan_limits::Limit::Products,
                1,
            )
            .await?;
        }
    }
    let result = sqlx::query(
        "UPDATE products SET name = COALESCE($2, name), brand = COALESCE($3, brand),
         brand_id = CASE WHEN $9 OR $10 THEN $11 ELSE brand_id END,
         category_id = CASE WHEN $4 THEN $5 ELSE category_id END,
         attributes = COALESCE($6, attributes), notes = COALESCE($7, notes),
         is_active = COALESCE($8, is_active),
         local_name = CASE WHEN $12 THEN $13 ELSE local_name END,
         station = COALESCE($14, station), sold_out = COALESCE($15, sold_out),
         updated_at = now()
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
    .bind(write.brand.is_some() || clear_brand)
    .bind(write.brand_id.is_some())
    .bind(brand_id_value)
    .bind(local_name.is_some())
    .bind(local_name.flatten())
    .bind(station)
    .bind(write.sold_out)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Product not found."));
    }
    // The shop calendar lists edits; the payload stays empty on purpose.
    super::catalog_media::audit(&mut tx, actor_id, "product.update", "product", id).await?;
    tx.commit().await?;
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
    let rows = sqlx::query(
        "SELECT id, name, is_active, sort_order, colour, icon FROM catalog_categories
         ORDER BY sort_order, lower(name), id",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_category).collect()
}

pub async fn create_category(
    pool: &PgPool,
    actor_id: &str,
    write: CatalogCategoryWrite,
) -> Result<CatalogCategory, AppError> {
    let mut tx = pool.begin().await?;
    let id = create_category_tx(&mut tx, actor_id, write).await?;
    tx.commit().await?;
    get_category(pool, &id).await
}

/// `create_category` inside the caller's transaction; returns the new id.
pub(crate) async fn create_category_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    write: CatalogCategoryWrite,
) -> Result<String, AppError> {
    require_name(&write.name, "category name")?;
    let colour = normalize_category_colour(write.colour.as_deref())?;
    let icon = normalize_category_icon(write.icon.as_deref())?;
    let id = new_id();
    // A new section goes last in the shop's menu order.
    sqlx::query(
        "INSERT INTO catalog_categories (id, name, colour, icon, sort_order)
         VALUES ($1, $2, $3, $4,
           (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM catalog_categories))",
    )
    .bind(&id)
    .bind(write.name.trim())
    .bind(colour)
    .bind(icon)
    .execute(&mut **tx)
    .await?;
    crate::domain::catalog_media::audit(
        tx,
        actor_id,
        "catalog_category.create",
        "catalog_category",
        &id,
    )
    .await?;
    Ok(id)
}

pub async fn update_category(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    patch: CatalogCategoryPatch,
) -> Result<CatalogCategory, AppError> {
    if let Some(name) = patch.name.as_deref() {
        require_name(name, "category name")?;
    }
    let colour = patch
        .colour
        .as_ref()
        .map(|value| normalize_category_colour(value.as_deref()))
        .transpose()?;
    let icon = patch
        .icon
        .as_ref()
        .map(|value| normalize_category_icon(value.as_deref()))
        .transpose()?;
    let mut tx = pool.begin().await?;
    let result = sqlx::query(
        "UPDATE catalog_categories SET name = COALESCE($2, name),
           colour = CASE WHEN $3 THEN $4 ELSE colour END,
           icon = CASE WHEN $5 THEN $6 ELSE icon END,
           updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(patch.name.as_deref().map(str::trim))
    .bind(colour.is_some())
    .bind(colour.flatten())
    .bind(icon.is_some())
    .bind(icon.flatten())
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Category not found."));
    }
    crate::domain::catalog_media::audit(
        &mut tx,
        actor_id,
        "catalog_category.update",
        "catalog_category",
        id,
    )
    .await?;
    tx.commit().await?;
    get_category(pool, id).await
}

/// Set the shop's menu order. The list must name every category exactly once.
pub async fn reorder_categories(
    pool: &PgPool,
    actor_id: &str,
    order: CatalogCategoryOrder,
) -> Result<Vec<CatalogCategory>, AppError> {
    let mut seen = std::collections::HashSet::new();
    if !order.ids.iter().all(|id| seen.insert(id.as_str())) {
        return Err(AppError::validation("List each category once."));
    }
    let mut tx = pool.begin().await?;
    // Lock the whole list so two people reordering cannot interleave.
    let existing: Vec<String> =
        sqlx::query_scalar("SELECT id FROM catalog_categories ORDER BY id FOR UPDATE")
            .fetch_all(&mut *tx)
            .await?;
    if existing.len() != order.ids.len() || !existing.iter().all(|id| seen.contains(id.as_str())) {
        return Err(AppError::conflict(
            "The categories changed. Reload and try again.",
        ));
    }
    sqlx::query(
        "UPDATE catalog_categories c SET sort_order = o.position - 1, updated_at = now()
         FROM unnest($1::text[]) WITH ORDINALITY AS o(id, position)
         WHERE c.id = o.id AND c.sort_order <> o.position - 1",
    )
    .bind(&order.ids)
    .execute(&mut *tx)
    .await?;
    crate::domain::catalog_media::audit(
        &mut tx,
        actor_id,
        "catalog_category.reorder",
        "catalog_category",
        "order",
    )
    .await?;
    tx.commit().await?;
    list_categories(pool).await
}

async fn get_category(pool: &PgPool, id: &str) -> Result<CatalogCategory, AppError> {
    let row = sqlx::query(
        "SELECT id, name, is_active, sort_order, colour, icon FROM catalog_categories WHERE id = $1",
    )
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
    if let Some(name) = write.name.as_deref() {
        require_base_unit_value(name, "unit name", 80)?;
    }
    if let Some(symbol) = write.symbol.as_deref() {
        require_base_unit_value(symbol, "unit symbol", 20)?;
    }
    // Lock the unit row so a turn-off check and its update cannot race an
    // item being given this unit, and two renames apply one after the other.
    let mut tx = pool.begin().await?;
    let current = map_base_unit(
        sqlx::query(
            "SELECT id, name, symbol, is_active FROM catalog_base_units WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Unit not found."))?,
    )?;
    let turns_off = write.is_active == Some(false) && current.is_active;
    if turns_off {
        let referenced = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM variants WHERE base_unit_id = $1)",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if referenced {
            return Err(AppError::conflict(
                "A unit that items use cannot be turned off.",
            ));
        }
    }
    sqlx::query(
        "UPDATE catalog_base_units
         SET name = COALESCE($2, name), symbol = COALESCE($3, symbol),
             is_active = COALESCE($4, is_active), updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(write.name.as_deref().map(str::trim))
    .bind(write.symbol.as_deref().map(str::trim))
    .bind(write.is_active)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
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

async fn validate_active_base_unit<'e>(
    pool: impl sqlx::PgExecutor<'e>,
    id: &str,
) -> Result<(), AppError> {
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

async fn variant_has_quantity_history<'e>(
    pool: impl sqlx::PgExecutor<'e>,
    id: &str,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM stock_cost_events WHERE variant_id = $1)
             OR EXISTS (SELECT 1 FROM document_lines WHERE variant_id = $1)",
    )
    .bind(id)
    .fetch_one(pool)
    .await?)
}

/// A product's items (its sizes, colours or editions) in the order they were
/// added, so "Small, Medium, Large" stays that way instead of turning A to Z.
/// Items saved in the same instant fall back to their item codes.
pub async fn list_variants(
    pool: &PgPool,
    product_id: Option<&str>,
) -> Result<Vec<Variant>, AppError> {
    let rows = if let Some(product_id) = product_id {
        sqlx::query(
            "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                    v.condition_default, v.required_identifier_kind, v.base_unit_id,
                    u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                    v.base_selling_price, v.reference_cost, v.stock_mode, v.is_active,
                    ARRAY_REMOVE(ARRAY[v.variation_1, v.variation_2, v.variation_3], NULL) AS variation_values
             FROM variants v
             LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
             LEFT JOIN product_trims t ON t.id = v.trim_id
             WHERE v.product_id = $1 ORDER BY v.created_at, v.sku, v.id",
        )
        .bind(product_id)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query(
            "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                    v.condition_default, v.required_identifier_kind, v.base_unit_id,
                    u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                    v.base_selling_price, v.reference_cost, v.stock_mode, v.is_active,
                    ARRAY_REMOVE(ARRAY[v.variation_1, v.variation_2, v.variation_3], NULL) AS variation_values
             FROM variants v
             LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
             LEFT JOIN product_trims t ON t.id = v.trim_id
             ORDER BY v.created_at, v.sku, v.id",
        )
        .fetch_all(pool)
        .await?
    };
    rows.into_iter().map(map_variant).collect()
}

pub async fn create_variant(
    pool: &PgPool,
    actor_id: &str,
    product_id: &str,
    write: VariantWrite,
) -> Result<Variant, AppError> {
    if !get_product(pool, product_id).await?.is_active {
        return Err(product_archived());
    }
    let (tracking_mode, required_kind) = validate_variant(&write)?;
    let stock_mode = validate_stock_mode(&write, tracking_mode)?;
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
    let reference_cost = reference_cost_amount(write.reference_cost.as_ref())?;
    let id = new_id();
    let mut tx = pool.begin().await?;
    // Re-check under a share lock so an archive committed after the read
    // above cannot let a new item onto an archived product.
    let product_active: Option<bool> =
        sqlx::query_scalar("SELECT is_active FROM products WHERE id = $1 FOR SHARE")
            .bind(product_id)
            .fetch_optional(&mut *tx)
            .await?;
    match product_active {
        None => return Err(AppError::not_found("Product not found.")),
        Some(false) => return Err(product_archived()),
        Some(true) => {}
    }
    if tracking_mode == "serialized" {
        super::capabilities::require(&mut tx, super::capabilities::Capability::DeviceIdentity)
            .await?;
    }
    sqlx::query(
        "INSERT INTO variants (
            id, product_id, trim_id, sku, barcode, name, tracking_mode, condition_default,
            required_identifier_kind, base_unit_id, reference_cost, stock_mode
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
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
    .bind(reference_cost)
    .bind(stock_mode)
    .execute(&mut *tx)
    .await?;
    crate::domain::catalog_media::audit(&mut tx, actor_id, "variant.create", "variant", &id)
        .await?;
    tx.commit().await?;
    get_variant(pool, &id).await
}

/// A new item cannot be added to an archived product (CAT-2).
fn product_archived() -> AppError {
    AppError::validation("This product is archived. Restore it first.")
}

/// The owner's reference cost: an amount above zero in the shop's minor
/// units, or nothing. It is descriptive and never posts.
fn reference_cost_amount(
    value: Option<&Option<String>>,
) -> Result<Option<rust_decimal::Decimal>, AppError> {
    let Some(text) = value.and_then(|inner| inner.as_deref()) else {
        return Ok(None);
    };
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let amount = crate::money::parse_money(text).map_err(|_| {
        AppError::validation(format!(
            "The cost price can have {places}.",
            places = crate::money::decimal_places_rule()
        ))
    })?;
    if amount <= rust_decimal::Decimal::ZERO {
        return Err(AppError::validation("The cost price must be above zero."));
    }
    Ok(Some(amount))
}

pub async fn get_variant<'e>(
    pool: impl sqlx::PgExecutor<'e>,
    id: &str,
) -> Result<Variant, AppError> {
    let row = sqlx::query(
        "SELECT v.id, v.product_id, v.trim_id, t.name AS trim_name, v.sku, v.barcode, v.name, v.tracking_mode,
                v.condition_default, v.required_identifier_kind, v.base_unit_id,
                u.name AS base_unit_name, u.symbol AS base_unit_symbol,
                v.base_selling_price, v.reference_cost, v.stock_mode, v.is_active,
                    ARRAY_REMOVE(ARRAY[v.variation_1, v.variation_2, v.variation_3], NULL) AS variation_values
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
                v.base_selling_price, v.reference_cost, v.stock_mode, v.is_active,
                    ARRAY_REMOVE(ARRAY[v.variation_1, v.variation_2, v.variation_3], NULL) AS variation_values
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

/// The item that carries this barcode exactly, for Scan to fill.
pub async fn variant_id_by_barcode(
    pool: &PgPool,
    barcode: &str,
) -> Result<Option<String>, AppError> {
    Ok(
        sqlx::query_scalar::<_, String>("SELECT id FROM variants WHERE barcode = $1")
            .bind(barcode)
            .fetch_optional(pool)
            .await?,
    )
}

/// Items with a device whose IMEI starts with this TAC (the 8-digit model
/// code), most recently added device first, for Scan to fill.
pub async fn variant_ids_by_tac(pool: &PgPool, tac: &str) -> Result<Vec<String>, AppError> {
    if tac.len() != 8 || !tac.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(AppError::validation(
            "A TAC is the first 8 digits of an IMEI.",
        ));
    }
    Ok(sqlx::query_scalar::<_, String>(
        "SELECT d.variant_id
         FROM devices d
         JOIN device_identifiers i ON i.device_id = d.id
         WHERE i.identifier_type = 'imei' AND i.value LIKE $1 || '%'
         GROUP BY d.variant_id
         ORDER BY MAX(d.created_at) DESC, d.variant_id
         LIMIT 20",
    )
    .bind(tac)
    .fetch_all(pool)
    .await?)
}

pub async fn update_variant(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    mut patch: VariantPatch,
) -> Result<Variant, AppError> {
    // Read, merge and write inside one transaction holding the item row, so
    // two partial edits cannot overwrite each other's fields.
    let mut tx = pool.begin().await?;
    // Postings read the tracking mode under this lock, not the row lock, so
    // take it first; a first posting cannot then land between the history
    // check below and the tracking or unit change.
    super::stock::lock_variant_any_status(&mut tx, id).await?;
    let locked =
        sqlx::query_scalar::<_, String>("SELECT id FROM variants WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
    if locked.is_none() {
        return Err(AppError::not_found("Item not found."));
    }
    let stored = get_variant(&mut *tx, id).await?;
    let was_active = stored.is_active;
    let current_tracking_mode = stored.tracking_mode.clone();
    let current_base_unit_id = stored.base_unit_id.clone();
    let current_trim_id = stored.trim_id.clone();
    let current_reference_cost = stored.reference_cost.clone();
    let product_id = stored.product_id.clone();
    let current_name = stored.name.clone();
    let current_variations = stored.variation_values.clone();
    let variations = match patch.variation_values.take() {
        Some(values) => Some(corrected_variations(&current_variations, values)?),
        None => None,
    };
    // A name made from the values follows them, so receipts stay right.
    if let Some(values) = &variations
        && patch.name.is_none()
        && current_name == current_variations.join(" · ")
    {
        patch.name = Some(values.join(" · "));
    }
    let write = merge_variant_patch(stored, patch);
    let (tracking_mode, required_kind) = validate_variant(&write)?;
    let stock_mode = validate_stock_mode(&write, tracking_mode)?;
    let is_active = write.is_active.unwrap_or(true);
    // An inactive item cannot be sold, counted or moved, so stock left on it
    // would be stranded. The variant lock above makes this check race-free
    // against postings, which take the same lock before writing stock.
    if was_active && !is_active && variant_has_stock(&mut *tx, id).await? {
        let mut error = AppError::validation(
            "This item still has stock. Sell it, move it or correct its stock to zero before you archive it.",
        );
        error.details = Some(json!({ "fields": { "is_active": "has_stock" } }));
        return Err(error);
    }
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
        variant_has_quantity_history(&mut *tx, id).await?
    } else {
        false
    };
    if tracking_mode != current_tracking_mode && has_history {
        return Err(AppError::conflict(
            "How an item is tracked cannot change once it has stock or sales history.",
        ));
    }
    if tracking_mode == "serialized" && current_tracking_mode != "serialized" {
        super::capabilities::require(&mut tx, super::capabilities::Capability::DeviceIdentity)
            .await?;
    }
    if desired_base_unit_id != current_base_unit_id.as_deref() {
        if has_history {
            return Err(AppError::conflict(
                "The unit cannot change once the item has stock or sales history.",
            ));
        }
        if let Some(base_unit_id) = desired_base_unit_id {
            validate_active_base_unit(&mut *tx, base_unit_id).await?;
        }
    }
    let barcode = normalize_barcode(write.barcode.as_deref())?;
    let desired_trim_id: Option<&str> = match write.trim_id.as_ref() {
        Some(inner) => {
            if let Some(trim_id) = inner.as_deref() {
                validate_trim(&mut *tx, &product_id, trim_id).await?;
            }
            inner.as_deref()
        }
        None => current_trim_id.as_deref(),
    };
    let reference_cost = reference_cost_amount(write.reference_cost.as_ref())?;
    sqlx::query(
        "UPDATE variants SET sku = $2, barcode = $3, name = $4, tracking_mode = $5, condition_default = $6,
            required_identifier_kind = $7, base_unit_id = $8, is_active = $9, trim_id = $10,
            reference_cost = $11, stock_mode = $12, updated_at = now()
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
    .bind(is_active)
    .bind(desired_trim_id)
    .bind(reference_cost)
    .bind(stock_mode)
    .execute(&mut *tx)
    .await?;
    if let Some(values) = &variations {
        sqlx::query(
            "UPDATE variants SET variation_1 = $2, variation_2 = $3, variation_3 = $4 WHERE id = $1",
        )
        .bind(id)
        .bind(values.first())
        .bind(values.get(1))
        .bind(values.get(2))
        .execute(&mut *tx)
        .await?;
    }
    let updated = get_variant(&mut *tx, id).await?;
    // The shop calendar lists edits; the payload stays empty on purpose.
    super::catalog_media::audit(&mut tx, actor_id, "variant.update", "variant", id).await?;
    // The owner's reference cost is kept with its before and after, apart
    // from the plain edit above so the calendar still lists one edit.
    if updated.reference_cost != current_reference_cost {
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'variant.reference_cost.update', 'variant', $3, $4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(id)
        .bind(json!({
            "before": current_reference_cost,
            "after": updated.reference_cost,
        }))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(updated)
}

/// Stock on hand or in transit: any location (transit included) where the
/// item's quantity events do not net to zero, or any device still in stock.
async fn variant_has_stock<'e>(
    executor: impl sqlx::PgExecutor<'e>,
    id: &str,
) -> Result<bool, AppError> {
    let has_stock = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (
             SELECT 1 FROM stock_cost_events
             WHERE variant_id = $1 AND device_id IS NULL
             GROUP BY location_id
             HAVING SUM(quantity) <> 0
         ) OR EXISTS (
             SELECT 1 FROM devices
             WHERE variant_id = $1 AND status IN ('available', 'return_hold', 'in_transit')
         )",
    )
    .bind(id)
    .fetch_one(executor)
    .await?;
    Ok(has_stock)
}

/// New words for an item's own values: as many as it has, none empty.
fn corrected_variations(current: &[String], values: Vec<String>) -> Result<Vec<String>, AppError> {
    let values: Vec<String> = values.iter().map(|value| value.trim().to_owned()).collect();
    if values.len() != current.len()
        || values
            .iter()
            .any(|value| value.is_empty() || value.chars().count() > 60)
    {
        return Err(AppError::validation("Enter 1 to 60 characters."));
    }
    Ok(values)
}

/// Fill every field the patch leaves out from the stored item. A missing
/// identifier kind keeps the stored one only while the tracking mode stays
/// the same; switching mode without one falls back to the mode's default.
fn merge_variant_patch(current: Variant, patch: VariantPatch) -> VariantWrite {
    let tracking_mode = patch
        .tracking_mode
        .unwrap_or_else(|| current.tracking_mode.clone());
    let required_identifier_kind = match patch.required_identifier_kind {
        Some(kind) => kind,
        None if tracking_mode == current.tracking_mode => current.required_identifier_kind,
        None => None,
    };
    VariantWrite {
        sku: patch.sku.unwrap_or(current.sku),
        barcode: patch.barcode.unwrap_or(current.barcode),
        name: patch.name.unwrap_or(current.name),
        tracking_mode,
        condition_default: patch.condition_default.unwrap_or(current.condition_default),
        required_identifier_kind,
        base_unit_id: patch.base_unit_id,
        trim_id: patch.trim_id,
        reference_cost: Some(patch.reference_cost.unwrap_or(current.reference_cost)),
        stock_mode: Some(patch.stock_mode.unwrap_or(current.stock_mode)),
        is_active: Some(patch.is_active.unwrap_or(current.is_active)),
    }
}

pub async fn assign_variant_base_unit(
    pool: &PgPool,
    actor_id: &str,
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
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE variants SET base_unit_id = $2, updated_at = now() WHERE id = $1")
            .bind(id)
            .bind(write.base_unit_id.as_deref())
            .execute(&mut *tx)
            .await?;
        // The shop calendar lists edits; the payload stays empty on purpose.
        super::catalog_media::audit(&mut tx, actor_id, "variant.update", "variant", id).await?;
        tx.commit().await?;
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

/// Counted unless the write names made to order, which only an item counted
/// by quantity may be: a device is always one counted thing.
fn validate_stock_mode(
    write: &VariantWrite,
    tracking_mode: &str,
) -> Result<&'static str, AppError> {
    match write.stock_mode.as_deref().unwrap_or("counted") {
        "counted" => Ok("counted"),
        "made_to_order" if tracking_mode == "quantity" => Ok("made_to_order"),
        "made_to_order" => Err(AppError::validation(
            "Only an item counted by quantity can be made to order.",
        )),
        _ => Err(AppError::validation(
            "Choose whether the item is counted or made to order.",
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
    let mut tx = pool.begin().await?;
    sqlx::query("INSERT INTO services (id, name, notes, created_by_user_id) VALUES ($1,$2,$3,$4)")
        .bind(&id)
        .bind(write.name.trim())
        .bind(write.notes.as_deref().unwrap_or(""))
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
    crate::domain::catalog_media::audit(&mut tx, actor_id, "service.create", "service", &id)
        .await?;
    tx.commit().await?;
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
    actor_id: &str,
    id: &str,
    patch: ServicePatch,
) -> Result<Service, AppError> {
    if let Some(name) = patch.name.as_deref() {
        require_name(name, "name")?;
    }
    let mut tx = pool.begin().await?;
    let result = sqlx::query(
        "UPDATE services
         SET name = COALESCE($2, name), notes = COALESCE($3, notes),
             is_active = COALESCE($4, is_active), updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(patch.name.as_deref().map(str::trim))
    .bind(patch.notes.as_deref())
    .bind(patch.is_active)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Service not found."));
    }
    // The shop calendar lists edits; the payload stays empty on purpose.
    super::catalog_media::audit(&mut tx, actor_id, "service.update", "service", id).await?;
    tx.commit().await?;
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

async fn validate_trim<'e>(
    pool: impl sqlx::PgExecutor<'e>,
    product_id: &str,
    trim_id: &str,
) -> Result<(), AppError> {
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
        // Owner decision D5: a restaurant or café menu item may have no brand.
        if brand_optional(pool).await? {
            return Ok((None, String::new()));
        }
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

/// Whether this shop's items may have no brand (D5).
pub(crate) async fn brand_optional<'e, E>(executor: E) -> Result<bool, AppError>
where
    E: sqlx::PgExecutor<'e>,
{
    Ok(business_type::of_shop(executor)
        .await?
        .is_some_and(BusinessType::brand_optional))
}

/// The preparing station names a ticket can go to.
const STATIONS: [&str; 4] = ["none", "bar", "kitchen", "counter"];

fn normalize_station(station: Option<&str>) -> Result<Option<String>, AppError> {
    match station.map(str::trim) {
        None => Ok(None),
        Some(value) if STATIONS.contains(&value) => Ok(Some(value.to_owned())),
        Some(_) => Err(AppError::validation(
            "Choose a station: none, bar, kitchen or counter.",
        )),
    }
}

/// A blank second-language name clears it.
fn normalize_local_name(local_name: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = local_name.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if value.chars().count() > 200 {
        return Err(AppError::validation(
            "The second-language name must be 200 characters or fewer.",
        ));
    }
    Ok(Some(value.to_owned()))
}

/// Badge colour names from DESIGN.md that a menu section may use.
const CATEGORY_COLOURS: [&str; 6] = [
    "secondary",
    "outline",
    "info",
    "success",
    "warning",
    "destructive",
];

fn normalize_category_colour(colour: Option<&str>) -> Result<Option<String>, AppError> {
    match colour.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(None),
        Some(value) if CATEGORY_COLOURS.contains(&value) => Ok(Some(value.to_owned())),
        Some(_) => Err(AppError::validation("Choose one of the listed colours.")),
    }
}

fn normalize_category_icon(icon: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = icon.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let mut chars = value.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_lowercase());
    let rest_ok = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !first_ok || !rest_ok || value.len() > 40 {
        return Err(AppError::validation("Choose one of the listed icons."));
    }
    Ok(Some(value.to_owned()))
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
        local_name: row.try_get("local_name")?,
        station: row.try_get("station")?,
        sold_out: row.try_get("sold_out")?,
        variation_names: row.try_get("variation_names")?,
    })
}

fn map_category(row: sqlx::postgres::PgRow) -> Result<CatalogCategory, AppError> {
    use sqlx::Row;
    Ok(CatalogCategory {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        is_active: row.try_get("is_active")?,
        sort_order: row.try_get("sort_order")?,
        colour: row.try_get("colour")?,
        icon: row.try_get("icon")?,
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
        reference_cost: row
            .try_get::<Option<rust_decimal::Decimal>, _>("reference_cost")?
            .map(money_string),
        stock_mode: row.try_get("stock_mode")?,
        is_active: row.try_get("is_active")?,
        variation_values: row.try_get("variation_values")?,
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
    use super::{Variant, VariantPatch, merge_variant_patch, normalize_barcode};

    fn stored_variant() -> Variant {
        Variant {
            id: "v1".into(),
            product_id: "p1".into(),
            trim_id: Some("t1".into()),
            trim_name: Some("Trim".into()),
            sku: "SKU-1".into(),
            barcode: Some("0012".into()),
            name: "Stored".into(),
            tracking_mode: "serialized".into(),
            condition_default: "used".into(),
            required_identifier_kind: Some("serial".into()),
            base_unit_id: None,
            base_unit_name: None,
            base_unit_symbol: None,
            base_selling_price: None,
            reference_cost: Some("1200.00".into()),
            stock_mode: "counted".into(),
            is_active: false,
            variation_values: Vec::new(),
        }
    }

    #[test]
    fn variant_patch_keeps_every_missing_field() {
        let patch: VariantPatch = serde_json::from_value(serde_json::json!({"name": "Renamed"}))
            .expect("name-only patch");
        let write = merge_variant_patch(stored_variant(), patch);
        assert_eq!(write.name, "Renamed");
        assert_eq!(write.sku, "SKU-1");
        assert_eq!(write.barcode.as_deref(), Some("0012"));
        assert_eq!(write.condition_default, "used");
        assert_eq!(write.required_identifier_kind.as_deref(), Some("serial"));
        assert_eq!(write.is_active, Some(false), "omission never reactivates");
        assert_eq!(write.base_unit_id, None, "unit untouched");
        assert_eq!(write.trim_id, None, "trim untouched");
        assert_eq!(
            write.reference_cost,
            Some(Some("1200.00".to_owned())),
            "reference cost kept"
        );
    }

    #[test]
    fn variant_patch_null_clears_only_the_named_field() {
        let patch: VariantPatch =
            serde_json::from_value(serde_json::json!({"barcode": null, "is_active": true}))
                .expect("clearing patch");
        let write = merge_variant_patch(stored_variant(), patch);
        assert_eq!(write.barcode, None);
        assert_eq!(write.is_active, Some(true));
        assert_eq!(write.required_identifier_kind.as_deref(), Some("serial"));
        assert_eq!(write.reference_cost, Some(Some("1200.00".to_owned())));
    }

    #[test]
    fn variant_patch_null_clears_the_reference_cost() {
        let patch: VariantPatch =
            serde_json::from_value(serde_json::json!({"reference_cost": null}))
                .expect("cost patch");
        let write = merge_variant_patch(stored_variant(), patch);
        assert_eq!(write.reference_cost, Some(None));
        assert_eq!(
            super::reference_cost_amount(write.reference_cost.as_ref()).unwrap(),
            None
        );
    }

    #[test]
    fn reference_cost_must_be_money_above_zero() {
        let amount = |text: &str| super::reference_cost_amount(Some(&Some(text.to_owned())));
        assert_eq!(
            amount(" 950.5 ").unwrap(),
            Some(rust_decimal::Decimal::new(9505, 1))
        );
        assert_eq!(amount("").unwrap(), None);
        assert!(amount("0").is_err());
        assert!(amount("-3").is_err());
        assert!(amount("abc").is_err());
    }

    #[test]
    fn variant_patch_mode_change_drops_the_old_identifier_kind() {
        let patch: VariantPatch =
            serde_json::from_value(serde_json::json!({"tracking_mode": "quantity"}))
                .expect("mode patch");
        let write = merge_variant_patch(stored_variant(), patch);
        assert_eq!(write.tracking_mode, "quantity");
        assert_eq!(write.required_identifier_kind, None);
    }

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

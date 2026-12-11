//! The Catalog tree's read-only registers: a page of brands with their
//! model and item counts, and a page of models (products) under one brand
//! or under none. Editions and items under a model come from the existing
//! `/api/products/{id}/trims` and `/api/products/{id}/variants`.
//!
//! Search reaches down the tree. Every search word must appear in a
//! record's own text, and that text carries its parents' names:
//! - an item: brand, model, edition and item name, SKU and barcode;
//! - an edition: brand, model and edition name;
//! - a model: brand and model name;
//! - a brand: its name.
//!
//! A model matches on its own text or when any of its editions or items
//! matches; a brand matches on its name or when any of its models matches.
//! Counts follow the same search, so a branch shows only what matches, and
//! the page can pass the same search to every child load.

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::custom_properties::CustomRecordQuery;
use crate::error::AppError;
use crate::money::money_string;

use super::catalog::{CatalogAttribute, Product};
use super::money_registers::{RegisterSort, check_paging, check_search, search_tokens};

pub const CATALOG_MODEL_SORT_KEYS: [&str; 4] = ["name", "items", "price", "created"];
pub const CATALOG_BRAND_SORT_KEYS: [&str; 3] = ["name", "models", "items"];

/// Brands and models in name order.
pub fn default_catalog_brand_sort() -> RegisterSort {
    RegisterSort {
        key: "name",
        ascending: true,
    }
}

/// Models in name order.
pub fn default_catalog_model_sort() -> RegisterSort {
    RegisterSort {
        key: "name",
        ascending: true,
    }
}

/// True when every search word (`$1`) is in the text the parts make.
fn words_in(parts: &str) -> String {
    format!(
        "NOT EXISTS (SELECT 1 FROM unnest($1::text[]) token
                     WHERE strpos(lower(concat_ws(' ', {parts})), token) = 0)"
    )
}

/// The brand name a model shows: its brand record's, else the older text.
const BRAND_TEXT: &str = "COALESCE(b.name, p.brand)";

/// An item `v` (with edition `t`) of model `p` (brand `b`) matches.
fn item_matches() -> String {
    words_in(&format!(
        "{BRAND_TEXT}, p.name, t.name, v.name, v.sku, v.barcode"
    ))
}

/// An edition `t` of model `p` (brand `b`) matches on its own text or any
/// of its items.
fn edition_matches() -> String {
    format!(
        "({own} OR EXISTS (SELECT 1 FROM variants v
                           WHERE v.trim_id = t.id AND {item}))",
        own = words_in(&format!("{BRAND_TEXT}, p.name, t.name")),
        item = item_matches(),
    )
}

/// A model `p` (brand `b`) matches on its own text, any edition or any
/// item.
fn model_matches() -> String {
    format!(
        "({own}
          OR EXISTS (SELECT 1 FROM product_trims t
                     WHERE t.product_id = p.id AND {edition})
          OR EXISTS (SELECT 1 FROM variants v
                     LEFT JOIN product_trims t ON t.id = v.trim_id
                     WHERE v.product_id = p.id AND {item}))",
        own = words_in(&format!("{BRAND_TEXT}, p.name")),
        edition = edition_matches(),
        item = item_matches(),
    )
}

pub struct BrandRegisterFilter<'a> {
    pub search: Option<&'a str>,
    /// Brand property filters, and a brand property sort that comes before
    /// name order. They do not touch the "No brand" count.
    pub custom: &'a CustomRecordQuery,
    /// Name, model count or item count order, after any property sort.
    pub sort: RegisterSort,
    /// Only active (`Some(true)`) or archived (`Some(false)`) brands. The
    /// "No brand" count is not touched.
    pub active: Option<bool>,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct BrandRegisterRow {
    pub id: String,
    pub name: String,
    pub has_logo: bool,
    pub is_active: bool,
    /// Models under the brand (matching the search, when there is one).
    pub model_count: i64,
    /// Items under those models (matching the search, when there is one).
    pub item_count: i64,
}

#[derive(Debug, Serialize)]
pub struct BrandRegisterPage {
    pub rows: Vec<BrandRegisterRow>,
    pub has_more: bool,
    pub total: i64,
    /// Models with no brand record (matching the search): the "No brand"
    /// branch, loaded with `unbranded=true`.
    pub unbranded_model_count: i64,
}

/// One page of brands, by default in name order, with the models without a brand
/// counted beside them.
pub async fn list_brand_register_page(
    pool: &PgPool,
    filter: &BrandRegisterFilter<'_>,
) -> Result<BrandRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let sql = format!(
        "WITH listed AS (
            SELECT b.id, b.name, b.logo IS NOT NULL AS has_logo, b.is_active,
                   (SELECT COUNT(*) FROM products p
                    WHERE p.brand_id = b.id AND {model}) AS model_count,
                   (SELECT COUNT(*) FROM products p
                    JOIN variants v ON v.product_id = p.id
                    LEFT JOIN product_trims t ON t.id = v.trim_id
                    WHERE p.brand_id = b.id AND {item}) AS item_count
            FROM brands b
         )
         SELECT listed.*, COUNT(*) OVER () AS total_count FROM listed {sort_join}
         WHERE ({brand} OR model_count > 0) AND {custom_filter}
           AND ($13::boolean IS NULL OR is_active = $13)
         ORDER BY
            {custom_sort}
            CASE WHEN $11 = 'name' AND $12 THEN lower(name) END ASC,
            CASE WHEN $11 = 'name' AND NOT $12 THEN lower(name) END DESC,
            CASE WHEN $11 = 'models' AND $12 THEN model_count END ASC,
            CASE WHEN $11 = 'models' AND NOT $12 THEN model_count END DESC,
            CASE WHEN $11 = 'items' AND $12 THEN item_count END ASC,
            CASE WHEN $11 = 'items' AND NOT $12 THEN item_count END DESC,
            lower(name) ASC, id ASC
         LIMIT $2 OFFSET $3",
        model = model_matches(),
        item = item_matches(),
        brand = words_in("name"),
        sort_join = crate::custom_property_sort_join_sql!("listed.id", "$7"),
        custom_filter = crate::custom_property_filter_sql!("listed.id", "$4", "$5", "$6"),
        custom_sort = crate::custom_property_sort_sql!("$8", "$9", "$10"),
    );
    // Audited: the text is built only from the constant fragments above;
    // the search words and paging go in as bind parameters.
    let query = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(&tokens)
        .bind(filter.limit + 1)
        .bind(filter.offset);
    let rows = filter
        .custom
        .bind_filters_and_sort(query)
        .bind(filter.sort.key)
        .bind(filter.sort.ascending)
        .bind(filter.active)
        .fetch_all(&mut *tx)
        .await?;
    let unbranded_sql = format!(
        "SELECT COUNT(*) FROM products p
         LEFT JOIN brands b ON b.id = p.brand_id
         WHERE p.brand_id IS NULL AND {model}",
        model = model_matches(),
    );
    let unbranded_model_count: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(unbranded_sql))
        .bind(&tokens)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(|row| {
            Ok(BrandRegisterRow {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                has_logo: row.try_get("has_logo")?,
                is_active: row.try_get("is_active")?,
                model_count: row.try_get("model_count")?,
                item_count: row.try_get("item_count")?,
            })
        })
        .collect::<Result<_, AppError>>()?;
    Ok(BrandRegisterPage {
        rows,
        has_more,
        total,
        unbranded_model_count,
    })
}

/// Which models a page lists.
pub enum ModelBrandScope<'a> {
    /// Every model.
    All,
    /// The models of one brand.
    Brand(&'a str),
    /// The models with no brand record.
    Unbranded,
}

pub struct ModelRegisterFilter<'a> {
    pub brand: ModelBrandScope<'a>,
    pub search: Option<&'a str>,
    /// Model property filters, and a model property sort that comes before
    /// `sort`.
    pub custom: &'a CustomRecordQuery,
    pub sort: RegisterSort,
    /// Only active (`Some(true)`) or archived (`Some(false)`) models.
    pub active: Option<bool>,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct ModelRegisterRow {
    /// The same fields as `GET /api/products/{id}`.
    #[serde(flatten)]
    pub product: Product,
    pub created_at: String,
    /// Items of the model (matching the search, when there is one).
    pub item_count: i64,
    /// Editions of the model (matching the search, when there is one).
    pub trim_count: i64,
    /// Lowest and highest item selling price, over every priced item;
    /// `null` when no item has a price.
    pub price_min: Option<String>,
    pub price_max: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ModelRegisterPage {
    pub rows: Vec<ModelRegisterRow>,
    pub has_more: bool,
    pub total: i64,
}

/// One page of models (products), by default in name order.
pub async fn list_model_register_page(
    pool: &PgPool,
    filter: &ModelRegisterFilter<'_>,
) -> Result<ModelRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let (brand_id, unbranded) = match filter.brand {
        ModelBrandScope::All => (None, false),
        ModelBrandScope::Brand(id) => (Some(id), false),
        ModelBrandScope::Unbranded => (None, true),
    };
    let sql = format!(
        "WITH listed AS (
            SELECT p.id, p.name, p.brand, p.brand_id, b.name AS brand_name,
                   (b.logo IS NOT NULL) AS brand_has_logo, p.category_id,
                   c.name AS category_name, p.attributes, p.notes, p.is_active,
                   p.local_name, p.station, p.sold_out, p.variation_names,
                   p.created_at,
                   {own} AS own_match,
                   (SELECT COUNT(*) FROM variants v
                    LEFT JOIN product_trims t ON t.id = v.trim_id
                    WHERE v.product_id = p.id AND {item}) AS item_count,
                   (SELECT COUNT(*) FROM product_trims t
                    WHERE t.product_id = p.id AND {edition}) AS trim_count,
                   (SELECT MIN(v.base_selling_price) FROM variants v
                    WHERE v.product_id = p.id) AS price_min,
                   (SELECT MAX(v.base_selling_price) FROM variants v
                    WHERE v.product_id = p.id) AS price_max
            FROM products p
            LEFT JOIN brands b ON b.id = p.brand_id
            LEFT JOIN catalog_categories c ON c.id = p.category_id
            WHERE ($2::text IS NULL OR p.brand_id = $2)
              AND (NOT $3 OR p.brand_id IS NULL)
         )
         SELECT listed.*, COUNT(*) OVER () AS total_count FROM listed {sort_join}
         WHERE (own_match OR item_count > 0 OR trim_count > 0) AND {custom_filter}
           AND ($15::boolean IS NULL OR is_active = $15)
         ORDER BY
            {custom_sort}
            CASE WHEN $4 = 'name' AND $5 THEN lower(name) END ASC,
            CASE WHEN $4 = 'name' AND NOT $5 THEN lower(name) END DESC,
            CASE WHEN $4 = 'items' AND $5 THEN item_count END ASC,
            CASE WHEN $4 = 'items' AND NOT $5 THEN item_count END DESC,
            CASE WHEN $4 = 'price' THEN price_min IS NULL END ASC,
            CASE WHEN $4 = 'price' AND $5 THEN price_min END ASC,
            CASE WHEN $4 = 'price' AND NOT $5 THEN price_max END DESC,
            CASE WHEN $4 = 'created' AND $5 THEN created_at END ASC,
            CASE WHEN $4 = 'created' AND NOT $5 THEN created_at END DESC,
            lower(name) ASC, id ASC
         LIMIT $6 OFFSET $7",
        own = words_in(&format!("{BRAND_TEXT}, p.name")),
        item = item_matches(),
        edition = edition_matches(),
        sort_join = crate::custom_property_sort_join_sql!("listed.id", "$11"),
        custom_filter = crate::custom_property_filter_sql!("listed.id", "$8", "$9", "$10"),
        custom_sort = crate::custom_property_sort_sql!("$12", "$13", "$14"),
    );
    // Audited: constant fragments only; every value is a bind parameter.
    let query = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(&tokens)
        .bind(brand_id)
        .bind(unbranded)
        .bind(filter.sort.key)
        .bind(filter.sort.ascending)
        .bind(filter.limit + 1)
        .bind(filter.offset);
    let rows = filter
        .custom
        .bind_filters_and_sort(query)
        .bind(filter.active)
        .fetch_all(pool)
        .await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(|row| {
            let attributes: Vec<CatalogAttribute> =
                serde_json::from_value(row.try_get("attributes")?).map_err(|_| {
                    AppError::validation(
                        "This product's saved attributes are not valid. Open the product and save it again.",
                    )
                })?;
            let created_at: DateTime<Utc> = row.try_get("created_at")?;
            let price_min: Option<Decimal> = row.try_get("price_min")?;
            let price_max: Option<Decimal> = row.try_get("price_max")?;
            Ok(ModelRegisterRow {
                product: Product {
                    id: row.try_get("id")?,
                    name: row.try_get("name")?,
                    brand: row.try_get("brand")?,
                    brand_id: row.try_get("brand_id")?,
                    brand_name: row.try_get("brand_name")?,
                    brand_has_logo: row.try_get("brand_has_logo")?,
                    category_id: row.try_get("category_id")?,
                    category_name: row.try_get("category_name")?,
                    attributes,
                    notes: row.try_get("notes")?,
                    is_active: row.try_get("is_active")?,
                    local_name: row.try_get("local_name")?,
                    station: row.try_get("station")?,
                    sold_out: row.try_get("sold_out")?,
                    variation_names: row.try_get("variation_names")?,
                },
                created_at: created_at.to_rfc3339(),
                item_count: row.try_get("item_count")?,
                trim_count: row.try_get("trim_count")?,
                price_min: price_min.map(money_string),
                price_max: price_max.map(money_string),
            })
        })
        .collect::<Result<_, AppError>>()?;
    Ok(ModelRegisterPage {
        rows,
        has_more,
        total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_sort_accepts_register_keys_and_defaults_to_name() {
        assert_eq!(
            RegisterSort::parse("price_desc", &CATALOG_MODEL_SORT_KEYS).unwrap(),
            RegisterSort {
                key: "price",
                ascending: false,
            }
        );
        assert!(RegisterSort::parse("brand_asc", &CATALOG_MODEL_SORT_KEYS).is_err());
        let default = default_catalog_model_sort();
        assert_eq!((default.key, default.ascending), ("name", true));
    }

    #[test]
    fn brand_sort_accepts_counts_and_defaults_to_name() {
        assert_eq!(
            RegisterSort::parse("models_desc", &CATALOG_BRAND_SORT_KEYS).unwrap(),
            RegisterSort {
                key: "models",
                ascending: false,
            }
        );
        assert!(RegisterSort::parse("price_asc", &CATALOG_BRAND_SORT_KEYS).is_err());
        let default = default_catalog_brand_sort();
        assert_eq!((default.key, default.ascending), ("name", true));
    }

    #[test]
    fn search_text_carries_parent_names() {
        let item = item_matches();
        for part in ["p.name", "t.name", "v.sku", "v.barcode", BRAND_TEXT] {
            assert!(item.contains(part), "{part}");
        }
        assert!(model_matches().contains("v.barcode"));
    }
}

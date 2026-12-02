//! Quick keys in Sell (migration 0116): the shop's grid of one-tap item and
//! service keys, shared by every till. The layout is pages in order, each
//! with its keys in order, kept as one row with a version. A save replaces
//! the whole layout and names the version it replaces (`null` before the
//! first save); a save over any other version is refused, so one device never
//! silently overwrites another's change. Keys name items by id; a read adds
//! each item's current name and whether it still sells, and leaves out keys
//! whose item is gone. Descriptive only: nothing financial reads it.
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;

/// At most this many pages in the layout.
pub const QUICK_KEY_MAX_PAGES: usize = 8;
/// At most this many keys on one page.
pub const QUICK_KEY_MAX_PER_PAGE: usize = 48;
const PAGE_NAME_MAX_CHARS: usize = 24;
const ITEM_ID_MAX_CHARS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuickKeyKind {
    /// A stock item sold by quantity (never a device, which sells by IMEI).
    Variant,
    Service,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickKeyRef {
    pub kind: QuickKeyKind,
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickKeyPageWrite {
    pub name: String,
    pub keys: Vec<QuickKeyRef>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuickKeysWrite {
    /// The whole layout in order. An empty list keeps no keys.
    pub pages: Vec<QuickKeyPageWrite>,
    /// The version this save replaces, or `null` when none is saved yet.
    #[serde(default)]
    pub expected_version: Option<i64>,
}

/// One key as a till shows it.
#[derive(Debug, Serialize)]
pub struct QuickKey {
    pub kind: QuickKeyKind,
    pub id: String,
    pub name: String,
    /// False once the item or service no longer sells (archived).
    pub available: bool,
    /// The saved selling price, when there is one.
    pub price: Option<String>,
    /// The item's main picture (`/api/variants/{id}/images/{image_id}`).
    pub image_id: Option<String>,
    /// True while the product is marked sold out; the key stays but
    /// Sell will not add it.
    pub sold_out: bool,
}

#[derive(Debug, Serialize)]
pub struct QuickKeyPage {
    pub name: String,
    pub keys: Vec<QuickKey>,
}

#[derive(Debug, Serialize)]
pub struct QuickKeys {
    pub pages: Vec<QuickKeyPage>,
    /// 0 before the first save.
    pub version: i64,
    /// Whether this person may change the layout.
    pub can_edit: bool,
}

#[derive(Debug, Serialize)]
pub struct QuickKeysSaved {
    pub version: i64,
}

struct ItemFacts {
    name: String,
    available: bool,
    price: Option<String>,
    image_id: Option<String>,
    sold_out: bool,
}

/// The shop's layout with each key's current name. Keys whose item or
/// service no longer exists are left out.
pub async fn read_quick_keys(pool: &PgPool, can_edit: bool) -> Result<QuickKeys, AppError> {
    let row = sqlx::query("SELECT pages, version FROM pos_quick_keys WHERE id = 'shop'")
        .fetch_optional(pool)
        .await?;
    let Some(row) = row else {
        return Ok(QuickKeys {
            pages: Vec::new(),
            version: 0,
            can_edit,
        });
    };
    let version: i64 = row.try_get("version")?;
    // A stored layout is always one the server checked; a row that no longer
    // reads (never expected) shows no keys rather than breaking Sell.
    let stored: Vec<QuickKeyPageWrite> = serde_json::from_value(row.try_get("pages")?)
        .unwrap_or_else(|error| {
            tracing::warn!(%error, "saved quick keys could not be read");
            Vec::new()
        });
    let facts = item_facts(pool, &stored).await?;
    let pages = stored
        .into_iter()
        .map(|page| QuickKeyPage {
            name: page.name,
            keys: page
                .keys
                .into_iter()
                .filter_map(|key| {
                    let found = facts.get(&(key.kind, key.id.clone()))?;
                    Some(QuickKey {
                        kind: key.kind,
                        id: key.id,
                        name: found.name.clone(),
                        available: found.available,
                        price: found.price.clone(),
                        image_id: found.image_id.clone(),
                        sold_out: found.sold_out,
                    })
                })
                .collect(),
        })
        .collect();
    Ok(QuickKeys {
        pages,
        version,
        can_edit,
    })
}

/// Replaces the layout. A single statement checks the version it replaces,
/// so two devices saving at once cannot both win: the later one is refused.
pub async fn save_quick_keys(
    pool: &PgPool,
    user_id: &str,
    write: QuickKeysWrite,
) -> Result<QuickKeysSaved, AppError> {
    let pages = validate_pages(write.pages)?;
    check_items(pool, &pages).await?;
    let stored = serde_json::to_value(&pages)
        .map_err(|_| AppError::validation("These quick keys cannot be saved."))?;
    let mut tx = pool.begin().await?;
    let saved: Option<i64> = match write.expected_version {
        None => {
            sqlx::query_scalar(
                "INSERT INTO pos_quick_keys (id, pages, version, updated_by_user_id)
                 VALUES ('shop', $1, 1, $2)
                 ON CONFLICT (id) DO NOTHING
                 RETURNING version",
            )
            .bind(&stored)
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await?
        }
        Some(expected) => {
            sqlx::query_scalar(
                "UPDATE pos_quick_keys
                 SET pages = $1, version = version + 1,
                     updated_at = now(), updated_by_user_id = $2
                 WHERE id = 'shop' AND version = $3
                 RETURNING version",
            )
            .bind(&stored)
            .bind(user_id)
            .bind(expected)
            .fetch_optional(&mut *tx)
            .await?
        }
    };
    let version = saved.ok_or_else(|| {
        AppError::conflict("The quick keys changed on another device. Reload to see them.")
    })?;
    // Shop activity shows who changed the till's keys and what they became.
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'pos_quick_keys.save', 'pos_quick_keys', 'shop', $3)",
    )
    .bind(new_id())
    .bind(user_id)
    .bind(serde_json::json!({ "version": version, "pages": stored }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(QuickKeysSaved { version })
}

/// The pages with trimmed names, each a usable size, with no key twice on
/// one page.
fn validate_pages(pages: Vec<QuickKeyPageWrite>) -> Result<Vec<QuickKeyPageWrite>, AppError> {
    if pages.len() > QUICK_KEY_MAX_PAGES {
        return Err(AppError::validation(format!(
            "Quick keys have at most {QUICK_KEY_MAX_PAGES} pages."
        )));
    }
    let mut names: HashSet<String> = HashSet::new();
    let mut checked = Vec::with_capacity(pages.len());
    for page in pages {
        let name = page.name.trim().to_string();
        if name.is_empty()
            || name.chars().count() > PAGE_NAME_MAX_CHARS
            || name.chars().any(char::is_control)
        {
            return Err(AppError::validation(format!(
                "A page name has 1 to {PAGE_NAME_MAX_CHARS} characters."
            )));
        }
        if !names.insert(name.to_lowercase()) {
            return Err(AppError::validation(format!(
                "Two pages are named {name}. Give each page its own name."
            )));
        }
        if page.keys.len() > QUICK_KEY_MAX_PER_PAGE {
            return Err(AppError::validation(format!(
                "A page has at most {QUICK_KEY_MAX_PER_PAGE} keys."
            )));
        }
        let mut seen: HashSet<(QuickKeyKind, &str)> = HashSet::new();
        for key in &page.keys {
            if key.id.is_empty() || key.id.chars().count() > ITEM_ID_MAX_CHARS {
                return Err(AppError::validation("These quick keys cannot be saved."));
            }
            if !seen.insert((key.kind, key.id.as_str())) {
                return Err(AppError::validation(format!(
                    "An item is on the {name} page twice. Keep one key for it."
                )));
            }
        }
        checked.push(QuickKeyPageWrite {
            name,
            keys: page.keys,
        });
    }
    Ok(checked)
}

/// Every key names an item sold by quantity or a service. An archived one
/// may stay (the till shows it as not selling); a device item may not.
async fn check_items(pool: &PgPool, pages: &[QuickKeyPageWrite]) -> Result<(), AppError> {
    let (variant_ids, service_ids) = ids_by_kind(pages);
    let variants = sqlx::query("SELECT id, tracking_mode FROM variants WHERE id = ANY($1)")
        .bind(&variant_ids)
        .fetch_all(pool)
        .await?;
    let mut modes: HashMap<String, String> = HashMap::with_capacity(variants.len());
    for row in variants {
        modes.insert(row.try_get("id")?, row.try_get("tracking_mode")?);
    }
    for id in &variant_ids {
        match modes.get(id).map(String::as_str) {
            None => {
                return Err(AppError::validation(
                    "An item on the quick keys no longer exists. Reload and try again.",
                ));
            }
            Some("quantity") => {}
            Some(_) => {
                return Err(AppError::validation(
                    "Devices sell by IMEI or serial, so they can't be quick keys.",
                ));
            }
        }
    }
    let services: i64 = sqlx::query_scalar("SELECT count(*) FROM services WHERE id = ANY($1)")
        .bind(&service_ids)
        .fetch_one(pool)
        .await?;
    if services != i64::try_from(service_ids.len()).unwrap_or(i64::MAX) {
        return Err(AppError::validation(
            "A service on the quick keys no longer exists. Reload and try again.",
        ));
    }
    Ok(())
}

/// The distinct item and service ids the pages name.
fn ids_by_kind(pages: &[QuickKeyPageWrite]) -> (Vec<String>, Vec<String>) {
    let mut variants: HashSet<&str> = HashSet::new();
    let mut services: HashSet<&str> = HashSet::new();
    for key in pages.iter().flat_map(|page| &page.keys) {
        match key.kind {
            QuickKeyKind::Variant => variants.insert(key.id.as_str()),
            QuickKeyKind::Service => services.insert(key.id.as_str()),
        };
    }
    (
        variants.into_iter().map(str::to_string).collect(),
        services.into_iter().map(str::to_string).collect(),
    )
}

/// An item's name with its product ("Latte · Small"), as the item pickers
/// show it, so two products' "Small" keys never look alike. A variant name
/// that already holds the product name stands alone.
fn item_title(variant_name: &str, product_name: &str) -> String {
    let variant = variant_name.trim();
    let product = product_name.trim();
    if product.is_empty() {
        return variant.to_string();
    }
    let lower_variant = variant.to_lowercase();
    let lower_product = product.to_lowercase();
    if variant.is_empty() || lower_variant == lower_product {
        return product.to_string();
    }
    if lower_variant.contains(&lower_product) {
        return variant.to_string();
    }
    format!("{product} · {variant}")
}

/// The current name of every item and service the pages name, and whether
/// it still sells.
async fn item_facts(
    pool: &PgPool,
    pages: &[QuickKeyPageWrite],
) -> Result<HashMap<(QuickKeyKind, String), ItemFacts>, AppError> {
    let (variant_ids, service_ids) = ids_by_kind(pages);
    let mut facts = HashMap::with_capacity(variant_ids.len() + service_ids.len());
    if !variant_ids.is_empty() {
        let rows = sqlx::query(
            "SELECT v.id, v.name, p.name AS product_name,
                    (v.is_active AND p.is_active) AS available,
                    v.base_selling_price, p.sold_out,
                    (SELECT i.id FROM product_images i
                      WHERE i.variant_id = v.id AND i.is_active
                      ORDER BY i.is_primary DESC, i.position, i.id LIMIT 1) AS image_id
             FROM variants v JOIN products p ON p.id = v.product_id
             WHERE v.id = ANY($1) AND v.tracking_mode = 'quantity'",
        )
        .bind(&variant_ids)
        .fetch_all(pool)
        .await?;
        for row in rows {
            facts.insert(
                (QuickKeyKind::Variant, row.try_get("id")?),
                ItemFacts {
                    name: item_title(
                        &row.try_get::<String, _>("name")?,
                        &row.try_get::<String, _>("product_name")?,
                    ),
                    available: row.try_get("available")?,
                    price: row
                        .try_get::<Option<rust_decimal::Decimal>, _>("base_selling_price")?
                        .map(crate::money::money_string),
                    image_id: row.try_get("image_id")?,
                    sold_out: row.try_get("sold_out")?,
                },
            );
        }
    }
    if !service_ids.is_empty() {
        let rows = sqlx::query(
            "SELECT id, name, is_active, base_selling_price FROM services WHERE id = ANY($1)",
        )
        .bind(&service_ids)
        .fetch_all(pool)
        .await?;
        for row in rows {
            facts.insert(
                (QuickKeyKind::Service, row.try_get("id")?),
                ItemFacts {
                    name: row.try_get("name")?,
                    available: row.try_get("is_active")?,
                    price: row
                        .try_get::<Option<rust_decimal::Decimal>, _>("base_selling_price")?
                        .map(crate::money::money_string),
                    image_id: None,
                    sold_out: false,
                },
            );
        }
    }
    Ok(facts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(name: &str, keys: &[(&str, QuickKeyKind)]) -> QuickKeyPageWrite {
        QuickKeyPageWrite {
            name: name.to_string(),
            keys: keys
                .iter()
                .map(|(id, kind)| QuickKeyRef {
                    kind: *kind,
                    id: (*id).to_string(),
                })
                .collect(),
        }
    }

    #[test]
    fn pages_keep_trimmed_unique_names() {
        let checked = validate_pages(vec![page("  Drinks ", &[])]).unwrap();
        assert_eq!(checked[0].name, "Drinks");
        assert!(validate_pages(vec![page("   ", &[])]).is_err());
        assert!(validate_pages(vec![page(&"x".repeat(25), &[])]).is_err());
        assert!(validate_pages(vec![page("Drinks", &[]), page("drinks", &[])]).is_err());
        assert!(validate_pages(vec![page("Hot\ndrinks", &[])]).is_err());
    }

    #[test]
    fn item_keys_read_with_their_product() {
        assert_eq!(item_title("Small", "Latte"), "Latte · Small");
        assert_eq!(item_title("Latte large", "latte"), "Latte large");
        assert_eq!(item_title("Latte", "Latte"), "Latte");
        assert_eq!(item_title("", "Latte"), "Latte");
        assert_eq!(item_title("Small", " "), "Small");
    }

    #[test]
    fn pages_and_keys_are_bounded() {
        let many: Vec<_> = (0..=QUICK_KEY_MAX_PAGES)
            .map(|index| page(&format!("Page {index}"), &[]))
            .collect();
        assert!(validate_pages(many).is_err());
        let ids: Vec<String> = (0..=QUICK_KEY_MAX_PER_PAGE)
            .map(|index| format!("v{index}"))
            .collect();
        let keys: Vec<(&str, QuickKeyKind)> = ids
            .iter()
            .map(|id| (id.as_str(), QuickKeyKind::Variant))
            .collect();
        assert!(validate_pages(vec![page("Full", &keys)]).is_err());
        assert!(validate_pages(vec![page("Full", &keys[..QUICK_KEY_MAX_PER_PAGE])]).is_ok());
    }

    #[test]
    fn a_key_appears_once_per_page() {
        let twice = page(
            "Food",
            &[("a", QuickKeyKind::Variant), ("a", QuickKeyKind::Variant)],
        );
        assert!(validate_pages(vec![twice]).is_err());
        // An item and a service may share an id; one item may be on two pages.
        let mixed = page(
            "Food",
            &[("a", QuickKeyKind::Variant), ("a", QuickKeyKind::Service)],
        );
        assert!(validate_pages(vec![mixed, page("More", &[("a", QuickKeyKind::Variant)])]).is_ok());
        assert!(validate_pages(vec![page("Food", &[("", QuickKeyKind::Variant)])]).is_err());
    }
}

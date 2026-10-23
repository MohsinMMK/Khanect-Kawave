//! The Batches & expiry register: one page of identified batches (lots),
//! each with its quantity, expiry status and balance per location.
//! Read-only; filtered, ordered and paged by the server. Unidentified
//! (legacy or quarantined) stock is not a batch and stays on the item's
//! `lot-balances`.

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::money::quantity_string;

use super::adjustments::TRANSIT_LOCATION_ID;
use super::money_registers::{RegisterSort, check_paging, check_search, search_tokens};

pub const LOT_SORT_KEYS: [&str; 5] = ["expiry", "item", "batch", "quantity", "created"];

/// Soonest expiry first; batches without an expiry date last.
pub fn default_lot_sort() -> RegisterSort {
    RegisterSort {
        key: "expiry",
        ascending: true,
    }
}

/// A batch's state on the shop's calendar, checked in this order: `empty`
/// (no stock left), `expired`, `expiring` (within the item's alert window,
/// or the shop's), else `open`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LotStatus {
    Open,
    Expiring,
    Expired,
    Empty,
}

impl LotStatus {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "open" => Ok(Self::Open),
            "expiring" => Ok(Self::Expiring),
            "expired" => Ok(Self::Expired),
            "empty" => Ok(Self::Empty),
            _ => Err(AppError::validation("Choose a valid batch status.")),
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Expiring => "expiring",
            Self::Expired => "expired",
            Self::Empty => "empty",
        }
    }
}

pub struct LotRegisterFilter<'a> {
    /// Batches holding stock at this location; their quantity and status
    /// count that location only. Batches with none left there (moved away
    /// or sold) are listed only for `status=empty`.
    pub location_id: Option<&'a str>,
    pub variant_id: Option<&'a str>,
    /// One batch by id.
    pub id: Option<&'a str>,
    pub status: Option<LotStatus>,
    /// Leave out batches with nothing left (`empty`).
    pub in_stock: bool,
    /// Every word must appear in the item's product or variant name, its
    /// SKU, the batch number or the supplier's name.
    pub search: Option<&'a str>,
    pub sort: RegisterSort,
    pub offset: i64,
    pub limit: i64,
}

/// A batch's non-zero balance at one location.
#[derive(Debug, Serialize)]
pub struct LotRegisterPlace {
    pub location_id: String,
    pub location_code: Option<String>,
    pub location_name: Option<String>,
    /// On its way between locations; never sellable.
    pub in_transit: bool,
    pub quantity: String,
}

#[derive(Debug, Serialize)]
pub struct LotRegisterRow {
    pub id: String,
    pub variant_id: String,
    pub product_name: String,
    pub variant_name: String,
    pub sku: String,
    pub supplier_id: Option<String>,
    pub supplier_name: Option<String>,
    /// The batch number.
    pub supplier_lot_code: String,
    pub expiry_date: Option<NaiveDate>,
    pub created_at: String,
    /// Units left (all locations, or the filtered location).
    pub quantity: String,
    pub status: LotStatus,
    /// Days before expiry the batch counts as expiring.
    pub alert_window_days: i32,
    /// Every location holding this batch, whatever the location filter.
    pub locations: Vec<LotRegisterPlace>,
}

#[derive(Debug, Serialize)]
pub struct LotRegisterPage {
    pub rows: Vec<LotRegisterRow>,
    pub has_more: bool,
    pub total: i64,
}

pub async fn list_lot_register_page(
    pool: &PgPool,
    filter: &LotRegisterFilter<'_>,
) -> Result<LotRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    // One snapshot for the page and its locations, so a row's quantity
    // always matches the sum of its locations.
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let rows = sqlx::query(
        "WITH listed AS (
            SELECT l.id, l.variant_id, v.sku, v.name AS variant_name,
                   p.name AS product_name, l.supplier_id,
                   sp.display_name AS supplier_name, l.supplier_lot_code,
                   l.expiry_date, l.created_at,
                   COALESCE(s.alert_window_days,
                            (SELECT expiry_alert_window_days FROM shop_settings WHERE id = 1),
                            30) AS window_days,
                   COALESCE((SELECT SUM(e.quantity) FROM inventory_lot_events e
                             WHERE e.lot_id = l.id
                               AND ($1::text IS NULL OR e.location_id = $1)), 0) AS qty
            FROM inventory_lots l
            JOIN variants v ON v.id = l.variant_id
            JOIN products p ON p.id = v.product_id
            LEFT JOIN parties sp ON sp.id = l.supplier_id
            LEFT JOIN variant_lot_settings s ON s.variant_id = l.variant_id
            WHERE ($1::text IS NULL OR EXISTS (
                      SELECT 1 FROM inventory_lot_events x
                      WHERE x.lot_id = l.id AND x.location_id = $1))
              AND ($2::text IS NULL OR l.variant_id = $2)
              AND ($3::text IS NULL OR l.id = $3)
              AND NOT EXISTS (
                  SELECT 1 FROM unnest($4::text[]) token
                  WHERE strpos(lower(concat_ws(' ', p.name, v.name, v.sku,
                                               l.supplier_lot_code, sp.display_name)),
                               token) = 0)
         ),
         statused AS (
            SELECT listed.*,
                   CASE WHEN qty = 0 THEN 'empty'
                        WHEN expiry_date IS NOT NULL AND expiry_date < today THEN 'expired'
                        WHEN expiry_date IS NOT NULL AND expiry_date <= today + window_days
                            THEN 'expiring'
                        ELSE 'open' END AS status
            FROM listed,
                 (SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date AS today) qatar
         )
         SELECT statused.*, COUNT(*) OVER () AS total_count FROM statused
         WHERE ($5::text IS NULL OR status = $5)
           AND (NOT $10 OR status <> 'empty')
           AND ($1::text IS NULL OR qty <> 0 OR $5::text = 'empty')
         ORDER BY
            CASE WHEN $6 = 'expiry' THEN expiry_date IS NULL END ASC,
            CASE WHEN $6 = 'expiry' AND $7 THEN expiry_date END ASC,
            CASE WHEN $6 = 'expiry' AND NOT $7 THEN expiry_date END DESC,
            CASE WHEN $6 = 'item' AND $7 THEN lower(concat_ws(' ', product_name, variant_name)) END ASC,
            CASE WHEN $6 = 'item' AND NOT $7 THEN lower(concat_ws(' ', product_name, variant_name)) END DESC,
            CASE WHEN $6 = 'batch' AND $7 THEN lower(supplier_lot_code) END ASC,
            CASE WHEN $6 = 'batch' AND NOT $7 THEN lower(supplier_lot_code) END DESC,
            CASE WHEN $6 = 'quantity' AND $7 THEN qty END ASC,
            CASE WHEN $6 = 'quantity' AND NOT $7 THEN qty END DESC,
            CASE WHEN $6 = 'created' AND $7 THEN created_at END ASC,
            CASE WHEN $6 = 'created' AND NOT $7 THEN created_at END DESC,
            lower(supplier_lot_code) ASC, id ASC
         LIMIT $8 OFFSET $9",
    )
    .bind(filter.location_id)
    .bind(filter.variant_id)
    .bind(filter.id)
    .bind(&tokens)
    .bind(filter.status.map(LotStatus::as_str))
    .bind(filter.sort.key)
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset)
    .bind(filter.in_stock)
    .fetch_all(&mut *tx)
    .await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows: Vec<_> = rows.into_iter().take(filter.limit as usize).collect();
    let lot_ids: Vec<String> = rows
        .iter()
        .map(|row| row.try_get::<String, _>("id"))
        .collect::<Result<_, _>>()?;
    let mut places = lot_places(&mut tx, &lot_ids).await?;
    tx.commit().await?;
    let rows = rows
        .into_iter()
        .map(|row| {
            let id: String = row.try_get("id")?;
            let qty: Decimal = row.try_get("qty")?;
            let status: String = row.try_get("status")?;
            let created_at: DateTime<Utc> = row.try_get("created_at")?;
            let locations = places
                .iter_mut()
                .filter(|(lot_id, _)| *lot_id == id)
                .filter_map(|(_, place)| place.take())
                .collect();
            Ok(LotRegisterRow {
                variant_id: row.try_get("variant_id")?,
                product_name: row.try_get("product_name")?,
                variant_name: row.try_get("variant_name")?,
                sku: row.try_get("sku")?,
                supplier_id: row.try_get("supplier_id")?,
                supplier_name: row.try_get("supplier_name")?,
                supplier_lot_code: row.try_get("supplier_lot_code")?,
                expiry_date: row.try_get("expiry_date")?,
                created_at: created_at.to_rfc3339(),
                quantity: quantity_string(qty),
                status: LotStatus::parse(&status)?,
                alert_window_days: row.try_get("window_days")?,
                locations,
                id,
            })
        })
        .collect::<Result<_, AppError>>()?;
    Ok(LotRegisterPage {
        rows,
        has_more,
        total,
    })
}

/// Non-zero balances per location for the page's batches, in one query.
async fn lot_places(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    lot_ids: &[String],
) -> Result<Vec<(String, Option<LotRegisterPlace>)>, AppError> {
    if lot_ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows = sqlx::query(
        "SELECT e.lot_id, e.location_id, loc.code AS location_code,
                loc.name AS location_name, SUM(e.quantity) AS qty
         FROM inventory_lot_events e
         LEFT JOIN inventory_locations loc ON loc.id = e.location_id
         WHERE e.lot_id = ANY($1)
         GROUP BY e.lot_id, e.location_id, loc.code, loc.name
         HAVING SUM(e.quantity) <> 0
         ORDER BY e.location_id = $2, lower(loc.name) NULLS LAST, e.location_id",
    )
    .bind(lot_ids)
    .bind(TRANSIT_LOCATION_ID)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            let location_id: String = row.try_get("location_id")?;
            let qty: Decimal = row.try_get("qty")?;
            Ok((
                row.try_get("lot_id")?,
                Some(LotRegisterPlace {
                    in_transit: location_id == TRANSIT_LOCATION_ID,
                    location_code: row.try_get("location_code")?,
                    location_name: row.try_get("location_name")?,
                    quantity: quantity_string(qty),
                    location_id,
                }),
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_parses_only_known_values() {
        for (value, status) in [
            ("open", LotStatus::Open),
            ("expiring", LotStatus::Expiring),
            ("expired", LotStatus::Expired),
            ("empty", LotStatus::Empty),
        ] {
            assert_eq!(LotStatus::parse(value).unwrap(), status);
            assert_eq!(status.as_str(), value);
        }
        assert!(LotStatus::parse("no_expiry").is_err());
        assert!(LotStatus::parse("").is_err());
    }

    #[test]
    fn sort_accepts_register_keys_and_defaults_to_soonest_expiry() {
        assert_eq!(
            RegisterSort::parse("quantity_desc", &LOT_SORT_KEYS).unwrap(),
            RegisterSort {
                key: "quantity",
                ascending: false,
            }
        );
        assert!(RegisterSort::parse("date_desc", &LOT_SORT_KEYS).is_err());
        assert!(RegisterSort::parse("expiry_up", &LOT_SORT_KEYS).is_err());
        let default = default_lot_sort();
        assert_eq!((default.key, default.ascending), ("expiry", true));
    }

    #[test]
    fn status_serializes_as_plain_words() {
        assert_eq!(
            serde_json::to_value(LotStatus::Expiring).unwrap(),
            serde_json::json!("expiring")
        );
    }
}

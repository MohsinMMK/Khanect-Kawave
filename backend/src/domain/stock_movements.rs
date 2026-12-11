use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::csv::csv_text;
use crate::domain::money_registers::search_tokens;
use crate::error::AppError;
use crate::money::{money_string, quantity_string};

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 100;
const MAX_SEARCH_CHARS: usize = 120;
const SEEDED_LOCATION_ID: &str = "loc_current_shop";
const SEEDED_LOCATION_NAME: &str = "Current shop";

#[derive(Debug, Clone)]
pub struct StockMovementFilter {
    pub from_date: Option<NaiveDate>,
    pub to_date: Option<NaiveDate>,
    pub location_id: Option<String>,
    pub variant_id: Option<String>,
    pub device_id: Option<String>,
    pub event_kind: Option<String>,
    /// Words that must each appear (any case) in the item name, item code,
    /// source document number or the device's IMEI or serial number.
    pub search: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct StockMovementPage {
    pub rows: Vec<StockMovement>,
    pub next_cursor: Option<String>,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct StockMovement {
    pub id: String,
    pub occurred_at: String,
    pub event_kind: String,
    pub quantity: String,
    pub base_unit_symbol: Option<String>,
    pub pack_name: Option<String>,
    pub pack_symbol: Option<String>,
    pub transaction_quantity: Option<String>,
    pub unit_cost: String,
    pub value_amount: String,
    pub location_id: String,
    pub location_code: String,
    pub location_name: String,
    pub location_provenance: String,
    pub variant_id: String,
    pub sku: String,
    pub variant_name: String,
    pub product_name: String,
    pub device_id: Option<String>,
    /// The device's IMEI and serial values joined by " · " (the order the
    /// device record lists them), so a row names its device without a
    /// second request; `None` for quantity stock or a device without any.
    pub device_identifiers: Option<String>,
    pub document_id: Option<String>,
    pub document_number: Option<String>,
    pub document_type: Option<String>,
    pub journal_id: Option<String>,
    pub actor_username: Option<String>,
    pub reason: Option<String>,
    /// The shop zone's UTC offset at `occurred_at`, for the CSV wall clock.
    #[serde(skip)]
    pub shop_offset_seconds: i32,
}

pub async fn list_stock_movements(
    pool: &PgPool,
    filter: StockMovementFilter,
) -> Result<StockMovementPage, AppError> {
    validate_filter(&filter)?;
    let limit = filter.limit.unwrap_or(DEFAULT_LIMIT);
    let cursor = filter.cursor.as_deref().map(parse_cursor).transpose()?;
    let cursor_time = cursor.as_ref().map(|value| value.0);
    let cursor_id = cursor.as_ref().map(|value| value.1.as_str());
    let tokens = search_tokens(filter.search.as_deref());
    let rows = sqlx::query(concat!(
        "SELECT e.id, e.occurred_at,
                EXTRACT(EPOCH FROM (e.occurred_at AT TIME ZONE business_time_zone())
                    - (e.occurred_at AT TIME ZONE 'UTC'))::int4 AS shop_offset_seconds,
                e.event_kind, e.quantity, e.unit_cost,
                e.value_amount, e.location_id, l.code AS location_code,
                l.name AS location_name, e.location_provenance, e.variant_id,
                v.sku, v.name AS variant_name, p.name AS product_name, e.device_id,
                (SELECT string_agg(di.value, ' · ' ORDER BY di.identifier_type, di.value)
                 FROM device_identifiers di
                 WHERE di.device_id = e.device_id) AS device_identifiers,
                e.document_id, d.doc_number AS document_number, d.doc_type AS document_type,
                e.journal_id, ",
        crate::staff_name_sql!("u."),
        " AS actor_username, NULLIF(btrim(d.memo), '') AS reason,
                line.identity_snapshot->>'base_unit_symbol' AS base_unit_symbol,
                line.identity_snapshot->>'pack_name' AS pack_name,
                line.identity_snapshot->>'pack_symbol' AS pack_symbol,
                line.identity_snapshot->>'transaction_quantity' AS transaction_quantity
         FROM stock_cost_events e
         JOIN inventory_locations l ON l.id = e.location_id
         JOIN variants v ON v.id = e.variant_id
         JOIN products p ON p.id = v.product_id
         LEFT JOIN documents d ON d.id = e.document_id
         LEFT JOIN LATERAL (
            SELECT (array_agg(dl.identity_snapshot ORDER BY dl.line_no, dl.id))[1]
                AS identity_snapshot
            FROM document_lines dl
            WHERE dl.document_id = e.document_id
              AND dl.variant_id = e.variant_id
              AND dl.device_id IS NOT DISTINCT FROM e.device_id
            HAVING COUNT(*) = 1
         ) line ON TRUE
         LEFT JOIN users u ON u.id = e.created_by_user_id
         WHERE ($1::date IS NULL
                OR e.occurred_at >= ($1::date)::timestamp AT TIME ZONE business_time_zone())
           AND ($2::date IS NULL
                OR e.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE business_time_zone()))
           AND ($3::text IS NULL OR e.location_id = $3)
           AND ($4::text IS NULL OR e.variant_id = $4)
           AND ($5::text IS NULL OR e.device_id = $5)
           AND ($6::text IS NULL OR e.event_kind = $6)
           AND ($7::timestamptz IS NULL OR (e.occurred_at, e.id) < ($7, $8))
           -- Every search word ($10) appears in the item, its code, the
           -- source number or the device's IMEI or serial number.
           AND NOT EXISTS (
               SELECT 1 FROM unnest($10::text[]) token
               WHERE strpos(lower(concat_ws(' ', p.name, v.name, v.sku, d.doc_number,
                                            (SELECT string_agg(di.value, ' ')
                                             FROM device_identifiers di
                                             WHERE di.device_id = e.device_id))),
                            token) = 0)
         ORDER BY e.occurred_at DESC, e.id DESC
         LIMIT $9"
    ))
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.location_id.as_deref())
    .bind(filter.variant_id.as_deref())
    .bind(filter.device_id.as_deref())
    .bind(filter.event_kind.as_deref())
    .bind(cursor_time)
    .bind(cursor_id)
    .bind(limit + 1)
    .bind(&tokens)
    .fetch_all(pool)
    .await?;

    let has_more = rows.len() as i64 > limit;
    let movements: Vec<StockMovement> = rows
        .into_iter()
        .take(limit as usize)
        .map(map_movement)
        .collect::<Result<_, _>>()?;
    let next_cursor = if has_more {
        movements
            .last()
            .map(|row| format!("{}~{}", row.occurred_at, row.id))
    } else {
        None
    };
    Ok(StockMovementPage {
        rows: movements,
        next_cursor,
        limit,
    })
}

fn validate_filter(filter: &StockMovementFilter) -> Result<(), AppError> {
    if filter
        .search
        .as_deref()
        .is_some_and(|search| search.trim().chars().count() > MAX_SEARCH_CHARS)
    {
        return Err(AppError::validation("Search is too long."));
    }
    if matches!((filter.from_date, filter.to_date), (Some(from), Some(to)) if from > to) {
        return Err(AppError::validation(
            "The start date cannot be after the end date.",
        ));
    }
    if let Some(limit) = filter.limit
        && !(1..=MAX_LIMIT).contains(&limit)
    {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    if let Some(kind) = filter.event_kind.as_deref()
        && !matches!(
            kind,
            "receipt"
                | "sale"
                | "return_in"
                | "return_out"
                | "adjustment"
                | "opening"
                | "recipe_use"
        )
    {
        return Err(AppError::validation("Choose a valid kind of stock change."));
    }
    Ok(())
}

fn parse_cursor(value: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let (timestamp, id) = value
        .rsplit_once('~')
        .filter(|(_, id)| !id.is_empty())
        .ok_or_else(|| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?;
    let timestamp = DateTime::parse_from_rfc3339(timestamp)
        .map_err(|_| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?
        .with_timezone(&Utc);
    Ok((timestamp, id.to_string()))
}

fn map_movement(row: sqlx::postgres::PgRow) -> Result<StockMovement, AppError> {
    Ok(StockMovement {
        id: row.try_get("id")?,
        occurred_at: row.try_get::<DateTime<Utc>, _>("occurred_at")?.to_rfc3339(),
        shop_offset_seconds: row.try_get("shop_offset_seconds")?,
        event_kind: row.try_get("event_kind")?,
        quantity: quantity_string(row.try_get::<Decimal, _>("quantity")?),
        base_unit_symbol: row.try_get("base_unit_symbol")?,
        pack_name: row.try_get("pack_name")?,
        pack_symbol: row.try_get("pack_symbol")?,
        transaction_quantity: row.try_get("transaction_quantity")?,
        unit_cost: money_string(row.try_get::<Decimal, _>("unit_cost")?),
        value_amount: money_string(row.try_get::<Decimal, _>("value_amount")?),
        location_id: row.try_get("location_id")?,
        location_code: row.try_get("location_code")?,
        location_name: row.try_get("location_name")?,
        location_provenance: row.try_get("location_provenance")?,
        variant_id: row.try_get("variant_id")?,
        sku: row.try_get("sku")?,
        variant_name: row.try_get("variant_name")?,
        product_name: row.try_get("product_name")?,
        device_id: row.try_get("device_id")?,
        device_identifiers: row.try_get("device_identifiers")?,
        document_id: row.try_get("document_id")?,
        document_number: row.try_get("document_number")?,
        document_type: row.try_get("document_type")?,
        journal_id: row.try_get("journal_id")?,
        actor_username: row.try_get("actor_username")?,
        reason: row.try_get("reason")?,
    })
}

pub fn stock_movements_csv(page: &StockMovementPage) -> String {
    let mut output = String::from(
        "occurred_at,event_kind,quantity,base_unit_symbol,transaction_quantity,pack_name,pack_symbol,unit_cost,value,location_code,location_name,provenance,sku,variant,product,device,document_number,document_type,actor,reason\n",
    );
    for row in &page.rows {
        let fields = vec![
            csv_text(&shop_time(&row.occurred_at, row.shop_offset_seconds)),
            csv_text(&row.event_kind),
            csv_number(&row.quantity),
            csv_text(row.base_unit_symbol.as_deref().unwrap_or("")),
            csv_number(row.transaction_quantity.as_deref().unwrap_or("")),
            csv_text(row.pack_name.as_deref().unwrap_or("")),
            csv_text(row.pack_symbol.as_deref().unwrap_or("")),
            csv_number(&row.unit_cost),
            csv_number(&row.value_amount),
            csv_text(&row.location_code),
            csv_text(location_label(&row.location_id, &row.location_name)),
            csv_text(&row.location_provenance),
            csv_text(&row.sku),
            csv_text(&row.variant_name),
            csv_text(&row.product_name),
            csv_text(device_label(row)),
            csv_text(row.document_number.as_deref().unwrap_or("")),
            csv_text(row.document_type.as_deref().unwrap_or("")),
            csv_text(row.actor_username.as_deref().unwrap_or("")),
            csv_text(row.reason.as_deref().unwrap_or("")),
        ];
        output.push_str(&fields.join(","));
        output.push('\n');
    }
    output
}

/// Shop wall-clock time (the zone's offset at that instant) for exports, so
/// a row dated by its business day matches the date filters. Falls back to
/// the stored text if it cannot be parsed.
fn shop_time(value: &str, offset_seconds: i32) -> String {
    match (
        DateTime::parse_from_rfc3339(value),
        FixedOffset::east_opt(offset_seconds),
    ) {
        (Ok(instant), Some(offset)) => instant.with_timezone(&offset).to_rfc3339(),
        _ => value.to_string(),
    }
}

/// The seeded location (migration 0017) keeps its stored name "Current
/// shop" until an owner renames it; staff know it as "Main shop", as on
/// screen (`frontend/src/lib/location-label.ts`).
fn location_label<'a>(location_id: &str, location_name: &'a str) -> &'a str {
    if location_id == SEEDED_LOCATION_ID && location_name.trim() == SEEDED_LOCATION_NAME {
        "Main shop"
    } else {
        location_name
    }
}

/// The device's IMEI or serial number for the export, never its record id;
/// "Device" when it has none, as on screen.
fn device_label(row: &StockMovement) -> &str {
    match (row.device_identifiers.as_deref(), row.device_id.as_deref()) {
        (Some(identifiers), _) if !identifiers.is_empty() => identifiers,
        (_, Some(_)) => "Device",
        _ => "",
    }
}

fn csv_number(value: &str) -> String {
    value.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_ranges_limits_kinds_and_cursors() {
        let mut filter = StockMovementFilter {
            from_date: Some(NaiveDate::from_ymd_opt(2026, 2, 2).unwrap()),
            to_date: Some(NaiveDate::from_ymd_opt(2026, 2, 1).unwrap()),
            location_id: None,
            variant_id: None,
            device_id: None,
            event_kind: None,
            search: None,
            cursor: None,
            limit: None,
        };
        assert!(validate_filter(&filter).is_err());
        filter.from_date = None;
        filter.to_date = None;
        filter.limit = Some(101);
        assert!(validate_filter(&filter).is_err());
        filter.limit = None;
        filter.event_kind = Some("transfer".into());
        assert!(validate_filter(&filter).is_err());
        filter.event_kind = None;
        filter.search = Some("x".repeat(121));
        assert!(validate_filter(&filter).is_err());
        filter.search = Some(format!("  {}  ", "x".repeat(120)));
        assert!(validate_filter(&filter).is_ok());
        assert!(parse_cursor("not-a-cursor").is_err());
    }

    #[test]
    fn search_splits_into_lower_case_words_and_ignores_blank_text() {
        assert!(search_tokens(None).is_empty());
        assert!(search_tokens(Some("   ")).is_empty());
        assert_eq!(
            search_tokens(Some("  Galaxy  PUR-0002 ")),
            vec!["galaxy".to_string(), "pur-0002".to_string()]
        );
    }

    #[test]
    fn csv_keeps_decimal_numbers_and_neutralizes_formula_like_text() {
        let page = StockMovementPage {
            rows: vec![StockMovement {
                id: "movement-1".into(),
                occurred_at: "2026-02-02T10:00:00+00:00".into(),
                event_kind: "sale".into(),
                quantity: "-1.0000".into(),
                base_unit_symbol: Some("pc".into()),
                pack_name: None,
                pack_symbol: None,
                transaction_quantity: None,
                unit_cost: "5.00".into(),
                value_amount: "-5.00".into(),
                location_id: SEEDED_LOCATION_ID.into(),
                location_code: "MAIN".into(),
                location_name: "Current shop".into(),
                location_provenance: "captured_current_shop".into(),
                variant_id: "variant-1".into(),
                sku: "\t=1+1".into(),
                variant_name: "Quantity stock".into(),
                product_name: "+SUM(A1:A2)".into(),
                device_id: Some("device-record-1".into()),
                device_identifiers: Some("356938035643809 · SN-42".into()),
                document_id: Some("document-1".into()),
                document_number: Some("SALE-0001".into()),
                document_type: Some("sale".into()),
                journal_id: Some("journal-1".into()),
                actor_username: Some("books".into()),
                reason: Some(" @formula".into()),
                shop_offset_seconds: 3 * 60 * 60,
            }],
            next_cursor: None,
            limit: 50,
        };

        let csv = stock_movements_csv(&page);
        assert!(csv.contains("2026-02-02T13:00:00+03:00,sale"));
        assert_eq!(
            shop_time("2026-02-02T10:00:00+00:00", -5 * 60 * 60),
            "2026-02-02T05:00:00-05:00"
        );
        assert!(csv.contains("sale,-1.0000,pc,,,,5.00,-5.00,MAIN"));
        assert!(csv.contains("'\t=1+1"));
        assert!(csv.contains("'+SUM(A1:A2)"));
        assert!(csv.contains("' @formula"));
        assert!(!csv.contains("'-1.0000"));
        assert!(!csv.contains("'-5.00"));
        // The seeded location reads as on screen; the device by its IMEI
        // and serial, never its record id.
        assert!(csv.contains(",MAIN,Main shop,captured_current_shop,"));
        assert!(!csv.contains("Current shop"));
        assert!(csv.contains(",356938035643809 · SN-42,SALE-0001,"));
        assert!(!csv.contains("device-record-1"));
    }

    #[test]
    fn csv_location_label_renames_only_the_untouched_seeded_location() {
        assert_eq!(location_label("location-2", "Current shop"), "Current shop");
        assert_eq!(
            location_label(SEEDED_LOCATION_ID, "Doha branch"),
            "Doha branch"
        );
        assert_eq!(
            location_label(SEEDED_LOCATION_ID, "Current shop"),
            "Main shop"
        );
    }
}

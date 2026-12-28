use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use serde_json::{Map, Value, json};
use sqlx::{PgConnection, PgPool, Row};

use crate::domain::csv::csv_text;
use crate::error::AppError;
use crate::money::{money_string, quantity_string, round_money};

#[derive(Debug, Clone)]
pub struct OperationalReportFilter {
    pub from_date: Option<NaiveDate>,
    pub to_date: Option<NaiveDate>,
    pub location_id: Option<String>,
    pub entry_kind: Option<String>,
    pub cursor: Option<String>,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct AppliedOperationalFilters {
    pub from_date: Option<String>,
    pub to_date: Option<String>,
    pub location_id: Option<String>,
    pub entry_kind: Option<String>,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct OperationalReport {
    pub kind: String,
    pub definition: String,
    pub availability: String,
    pub unavailable_fields: Vec<String>,
    pub filters: AppliedOperationalFilters,
    pub rows: Vec<Value>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct OperationalAlert {
    pub id: String,
    pub severity: String,
    pub title: String,
    pub description: String,
    pub count: i64,
    pub action_label: String,
    pub action_href: String,
}

#[derive(Debug, Clone)]
struct KeyCursor {
    at: Option<DateTime<Utc>>,
    id: String,
    extra: Option<String>,
}

fn decode_cursor(cursor: Option<&str>) -> Result<Option<KeyCursor>, AppError> {
    let Some(value) = cursor else {
        return Ok(None);
    };
    let decoded = String::from_utf8(URL_SAFE_NO_PAD.decode(value).map_err(|_| {
        AppError::validation("The report could not be loaded further. Refresh the report.")
    })?)
    .map_err(|_| {
        AppError::validation("The report could not be loaded further. Refresh the report.")
    })?;
    let mut parts = decoded.splitn(4, '\t');
    match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("v1"), Some(at_text), Some(id), extra) if !id.is_empty() => {
            let at = if at_text == "-" {
                None
            } else {
                Some(
                    DateTime::parse_from_rfc3339(at_text)
                        .map_err(|_| {
                            AppError::validation(
                                "The report could not be loaded further. Refresh the report.",
                            )
                        })?
                        .with_timezone(&Utc),
                )
            };
            let extra = extra.and_then(|value| (!value.is_empty()).then(|| value.to_string()));
            Ok(Some(KeyCursor {
                at,
                id: id.to_string(),
                extra,
            }))
        }
        _ => Err(AppError::validation(
            "The report could not be loaded further. Refresh the report.",
        )),
    }
}

fn encode_cursor(at: Option<DateTime<Utc>>, id: &str, extra: Option<&str>) -> String {
    let at_text = at
        .map(|value| value.to_rfc3339())
        .unwrap_or_else(|| "-".into());
    let extra = extra.unwrap_or("");
    URL_SAFE_NO_PAD.encode(format!("v1\t{at_text}\t{id}\t{extra}"))
}

fn applied(filter: &OperationalReportFilter) -> AppliedOperationalFilters {
    AppliedOperationalFilters {
        from_date: filter.from_date.map(|value| value.to_string()),
        to_date: filter.to_date.map(|value| value.to_string()),
        location_id: filter.location_id.clone(),
        entry_kind: filter.entry_kind.clone(),
        limit: filter.limit,
    }
}

fn page(
    kind: &str,
    definition: &str,
    unavailable_fields: Vec<String>,
    filter: &OperationalReportFilter,
    mut rows: Vec<Value>,
    time_field: &str,
    extra_field: Option<&str>,
) -> Result<OperationalReport, AppError> {
    let has_more = rows.len() > filter.limit as usize;
    if has_more {
        rows.truncate(filter.limit as usize);
    }
    let next_cursor = if has_more {
        let last = rows.last().ok_or_else(AppError::internal)?;
        let id = last
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(AppError::internal)?;
        let at = match last.get(time_field) {
            Some(Value::String(value)) => Some(
                DateTime::parse_from_rfc3339(value)
                    .map_err(|_| AppError::internal())?
                    .with_timezone(&Utc),
            ),
            Some(Value::Null) | None => None,
            Some(_) => return Err(AppError::internal()),
        };
        let extra = match extra_field {
            Some(field) => Some(match last.get(field) {
                Some(Value::String(value)) => value.as_str(),
                Some(Value::Null) | None => "-",
                Some(_) => return Err(AppError::internal()),
            }),
            None => None,
        };
        Some(encode_cursor(at, id, extra))
    } else {
        None
    };
    Ok(OperationalReport {
        kind: kind.into(),
        definition: definition.into(),
        availability: if rows.is_empty() {
            "empty"
        } else {
            "available"
        }
        .into(),
        unavailable_fields,
        filters: applied(filter),
        rows,
        next_cursor,
    })
}

fn unavailable(
    kind: &str,
    definition: &str,
    fields: &[&str],
    filter: &OperationalReportFilter,
) -> OperationalReport {
    OperationalReport {
        kind: kind.into(),
        definition: definition.into(),
        availability: "unavailable".into(),
        unavailable_fields: fields.iter().map(|value| (*value).into()).collect(),
        filters: applied(filter),
        rows: Vec::new(),
        next_cursor: None,
    }
}

pub async fn operational_report(
    pool: &PgPool,
    kind: &str,
    filter: OperationalReportFilter,
    actor_id: &str,
    include_books: bool,
    interactive: bool,
) -> Result<OperationalReport, AppError> {
    if let (Some(from), Some(to)) = (filter.from_date, filter.to_date)
        && from > to
    {
        return Err(AppError::validation(
            "The start date must be on or before the end date.",
        ));
    }
    if !(1..=5001).contains(&filter.limit) {
        return Err(AppError::validation(
            "Choose between 1 and 5001 rows per page.",
        ));
    }
    let cursor = decode_cursor(filter.cursor.as_deref())?;
    if !interactive {
        let mut conn = pool.acquire().await?;
        return dispatch_report(
            &mut conn,
            kind,
            &filter,
            actor_id,
            include_books,
            cursor.as_ref(),
        )
        .await;
    }
    // The 5s cap is transaction-local, so COMMIT or ROLLBACK ends it. That
    // includes the rollback sqlx queues when a client disconnect drops this
    // future mid-report, so a pooled connection never keeps the cap.
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT set_config('statement_timeout', '5s', true)")
        .execute(&mut *tx)
        .await?;
    let report = dispatch_report(
        &mut tx,
        kind,
        &filter,
        actor_id,
        include_books,
        cursor.as_ref(),
    )
    .await?;
    tx.commit().await?;
    Ok(report)
}

fn key_at_id(cursor: Option<&KeyCursor>) -> (Option<DateTime<Utc>>, Option<&str>) {
    match cursor {
        Some(cursor) => (cursor.at, Some(cursor.id.as_str())),
        None => (None, None),
    }
}

struct DuesKey<'a> {
    at: Option<DateTime<Utc>>,
    id: Option<&'a str>,
    due_on: Option<NaiveDate>,
    null_due: bool,
}

fn dues_key(cursor: Option<&KeyCursor>) -> Result<DuesKey<'_>, AppError> {
    let Some(cursor) = cursor else {
        return Ok(DuesKey {
            at: None,
            id: None,
            due_on: None,
            null_due: false,
        });
    };
    let (due_on, null_due) = match cursor.extra.as_deref() {
        Some("-") => (None, true),
        Some(value) => (
            Some(NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| {
                AppError::validation("The report could not be loaded further. Refresh the report.")
            })?),
            false,
        ),
        None => {
            return Err(AppError::validation(
                "The report could not be loaded further. Refresh the report.",
            ));
        }
    };
    Ok(DuesKey {
        at: cursor.at,
        id: Some(cursor.id.as_str()),
        due_on,
        null_due,
    })
}

async fn dispatch_report(
    conn: &mut PgConnection,
    kind: &str,
    filter: &OperationalReportFilter,
    actor_id: &str,
    include_books: bool,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    match kind {
        "sales" => sales_report(conn, filter, include_books, cursor).await,
        "sales_by_item" => sales_summary_report(conn, filter, include_books, cursor, "item").await,
        "sales_by_section" => {
            sales_summary_report(conn, filter, include_books, cursor, "section").await
        }
        "sales_by_hour" => sales_summary_report(conn, filter, include_books, cursor, "hour").await,
        "sales_by_channel" => {
            sales_summary_report(conn, filter, include_books, cursor, "channel").await
        }
        "sales_by_cashier" if include_books => {
            sales_summary_report(conn, filter, include_books, cursor, "cashier").await
        }
        "sales_by_cashier" => Err(AppError::forbidden()),
        "purchases" if include_books => purchases_report(conn, filter, cursor).await,
        "purchases" => Err(AppError::forbidden()),
        "returns" => returns_report(conn, filter, include_books, cursor).await,
        "dues" => dues_report(conn, filter, include_books, cursor).await,
        "shifts" => shifts_report(conn, filter, actor_id, include_books, cursor).await,
        "audit" if include_books => audit_report(conn, filter, cursor).await,
        "audit" => Err(AppError::forbidden()),
        "stock_age" => stock_age_report(conn, filter, include_books, cursor).await,
        "sales_vs_collected_monthly" | "payment_mix" | "daily_sales_series" => {
            figure_report(conn, kind, filter, cursor).await
        }
        _ => Err(AppError::validation("This report does not exist.")),
    }
}

/// Dashboard figures (lane BE-A): every point at once, no cursor. Rows and
/// their definitions are in `sales_figures`.
async fn figure_report(
    conn: &mut PgConnection,
    kind: &str,
    filter: &OperationalReportFilter,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    use super::sales_figures;
    if cursor.is_some() {
        return Err(AppError::validation(
            "This report shows every point at once. Refresh the report.",
        ));
    }
    let (rows, definition) = match kind {
        "sales_vs_collected_monthly" => (
            sales_figures::sales_vs_collected_monthly(conn, filter.to_date).await?,
            "Twelve shop months ending with the month of the end date (today when none). Sales is the total of posted sales dated in the month, cancelled sales left out. Collected is money received by shop date: payments taken at the sale and customer receipts in cash, card or bank transfer, never on-account amounts, deposits, store credit or trade-ins.",
        ),
        "payment_mix" => (
            sales_figures::payment_mix(conn, filter.from_date, filter.to_date).await?,
            "Money received in the period (this month so far when no dates are given) by method: payments taken at the sale and customer receipts, cancelled documents left out. Share is the method's percent of the whole.",
        ),
        _ => (
            sales_figures::daily_sales_series(conn, filter.to_date).await?,
            "Fourteen shop days ending on the end date (today when none): the total and number of posted sales each day, cancelled sales left out.",
        ),
    };
    Ok(OperationalReport {
        kind: kind.into(),
        definition: definition.into(),
        availability: if rows.is_empty() {
            "empty"
        } else {
            "available"
        }
        .into(),
        unavailable_fields: Vec::new(),
        filters: applied(filter),
        rows,
        next_cursor: None,
    })
}

/// Keep v1 opaque cursors and real recorded timestamps. Resolve their immutable
/// record anchor to date/sequence; pagination then follows economic ordering.
async fn financial_anchor(
    conn: &mut PgConnection,
    key: Option<(Option<DateTime<Utc>>, &str)>,
    document_key: bool,
) -> Result<(Option<NaiveDate>, i64), AppError> {
    let Some((at, id)) = key else {
        return Ok((None, 0));
    };
    sqlx::query_as("SELECT COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date),COALESCE(d.transaction_sequence,0)
        FROM documents d LEFT JOIN document_lines dl ON dl.document_id=d.id
        WHERE (($3::bool AND d.id=$1) OR (NOT $3 AND dl.id=$1)) AND d.posted_at IS NOT DISTINCT FROM $2::timestamptz
        LIMIT 1")
        .bind(id).bind(at).bind(document_key).fetch_optional(&mut *conn).await?
        .ok_or_else(||AppError::validation("The report could not be loaded further. Refresh the report."))
}

/// Posted, uncancelled sale item lines in the date range ($1 from, $2 to),
/// each with its share of the sale's net item revenue (discounts spread by
/// line gross; the service charge is its own income and is left out).
/// Ends after the `allocated_sale_lines` CTE so callers add their SELECT.
macro_rules! sale_lines_cte {
    () => {
        "WITH full_sale_lines AS (
           SELECT dl.id, d.id AS document_id, d.doc_number, d.posted_at,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,d.transaction_sequence,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source ELSE 'legacy_recorded' END AS transaction_date_source,
                dl.line_no, dl.line_kind, dl.quantity, dl.line_amount, dl.unit_cost,
                COALESCE(dl.identity_snapshot->>'service_name',
                    NULLIF(concat_ws(' · ', dl.identity_snapshot->>'product_name',
                        dl.identity_snapshot->>'variant_name'), ''),
                    'Identity unavailable') AS item_name,
                dl.identity_snapshot->>'sku' AS sku,
                dl.identity_snapshot->>'base_unit_symbol' AS base_unit_symbol,
                dl.identity_snapshot->>'pack_version_id' AS pack_version_id,
                dl.identity_snapshot->>'pack_name' AS pack_name,
                dl.identity_snapshot->>'pack_symbol' AS pack_symbol,
                dl.identity_snapshot->>'stock_numerator' AS stock_numerator,
                dl.identity_snapshot->>'stock_denominator' AS stock_denominator,
                dl.identity_snapshot->>'transaction_quantity' AS transaction_quantity,
                dl.identity_snapshot->>'category_name' AS category_name,
                COALESCE(dl.identity_snapshot->>'category_snapshot_source','legacy_unknown')
                    AS category_snapshot_source,
                loc.id AS location_id, loc.code AS location_code, loc.name AS location_name,
                d.posted_by_user_id AS cashier_id,
                EXTRACT(HOUR FROM d.posted_at AT TIME ZONE business_time_zone())::int4 AS shop_hour,
                COALESCE(dl.service_id, dl.variant_id) AS item_key
                ,SUM(dl.line_amount) OVER (PARTITION BY d.id) AS document_gross,
                (SELECT COALESCE(SUM(jl.credit_amount-jl.debit_amount),0)
                   FROM journals j JOIN journal_lines jl ON jl.journal_id=j.id
                   JOIN accounts a ON a.id=jl.account_id
                  WHERE j.document_id=d.id AND a.nature='revenue'
                    AND a.account_purpose IS DISTINCT FROM 'revenue_service_charge') AS document_net
         FROM document_lines dl JOIN documents d ON d.id=dl.document_id
         LEFT JOIN LATERAL (
            SELECT sce.location_id FROM stock_cost_events sce
            WHERE sce.document_id=d.id
              AND ((dl.device_id IS NOT NULL AND sce.device_id=dl.device_id)
                OR (dl.device_id IS NULL AND dl.variant_id IS NOT NULL
                    AND sce.variant_id=dl.variant_id))
            ORDER BY sce.occurred_at, sce.id LIMIT 1
         ) source_location ON TRUE
         LEFT JOIN inventory_locations loc ON loc.id=source_location.location_id
         WHERE d.doc_type='sale' AND d.status='posted'
           AND dl.line_kind IN ('device','accessory','service')
           AND NOT EXISTS (SELECT 1 FROM documents rev
             WHERE rev.originating_document_id=d.id AND rev.doc_type='reversal'
               AND rev.status='posted')
           AND ($1::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) >= $1)
           AND ($2::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) <= $2)
         ), exact_allocations AS (
           SELECT *, CASE WHEN document_gross=0 THEN 0
             ELSE ROUND(ABS(document_net),business_money_scale())*power(10,business_money_scale())::int8*ABS(line_amount)/ABS(document_gross)
             END AS exact_net_cents
           FROM full_sale_lines
         ), floored_allocations AS (
           SELECT *,FLOOR(exact_net_cents) AS floor_net_cents
           FROM exact_allocations
         ), ranked_allocations AS (
           SELECT *,
             ROW_NUMBER() OVER (PARTITION BY document_id
               ORDER BY exact_net_cents-floor_net_cents DESC,line_no,id) AS remainder_rank,
             ROUND(ABS(document_net),business_money_scale())*power(10,business_money_scale())::int8
               -SUM(floor_net_cents) OVER (PARTITION BY document_id) AS remaining_cents
           FROM floored_allocations
         ), allocated_sale_lines AS (
           SELECT *, SIGN(document_net)*(floor_net_cents
             +CASE WHEN remainder_rank<=remaining_cents THEN 1 ELSE 0 END)/power(10,business_money_scale())::int8 AS net_sales
           FROM ranked_allocations
         )
         "
    };
}

async fn sales_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    include_books: bool,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    let anchor = financial_anchor(conn, cursor.map(|c| (c.at, c.id.as_str())), false).await?;
    let rows = sqlx::query(concat!(
        sale_lines_cte!(),
        "         SELECT * FROM allocated_sale_lines
         WHERE ($3::text IS NULL OR location_id=$3)
           AND ($6::text IS NULL
             OR transaction_date < $5::date
             OR (transaction_date IS NOT DISTINCT FROM $5::date AND (COALESCE(transaction_sequence,0),id) < ($7::bigint,$6::text))
             OR (transaction_date IS NULL AND $5::date IS NOT NULL))
         ORDER BY transaction_date DESC NULLS LAST,COALESCE(transaction_sequence,0) DESC,id DESC
         LIMIT $4"
    ))
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.location_id.as_deref())
    .bind(filter.limit + 1)
    .bind(anchor.0)
    .bind(key_at_id(cursor).1)
    .bind(anchor.1)
    .fetch_all(&mut *conn)
    .await?;
    let mapped = rows
        .into_iter()
        .map(|row| {
            let quantity: Decimal = row.try_get("quantity")?;
            let gross_line: Decimal = row.try_get("line_amount")?;
            let net_sales: Decimal = row.try_get("net_sales")?;
            let unit_cost: Option<Decimal> = row.try_get("unit_cost")?;
            let mut value = Map::from_iter([
                ("id".into(), json!(row.try_get::<String, _>("id")?)),
                (
                    "transaction_date".into(),
                    json!(row.try_get::<Option<NaiveDate>, _>("transaction_date")?),
                ),
                (
                    "transaction_sequence".into(),
                    json!(row.try_get::<Option<i64>, _>("transaction_sequence")?),
                ),
                (
                    "transaction_date_source".into(),
                    json!(row.try_get::<String, _>("transaction_date_source")?),
                ),
                (
                    "document_id".into(),
                    json!(row.try_get::<String, _>("document_id")?),
                ),
                (
                    "doc_number".into(),
                    json!(row.try_get::<String, _>("doc_number")?),
                ),
                (
                    "posted_at".into(),
                    json!(
                        row.try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
                            .to_rfc3339()
                    ),
                ),
                (
                    "line_kind".into(),
                    json!(row.try_get::<String, _>("line_kind")?),
                ),
                (
                    "item_name".into(),
                    json!(row.try_get::<String, _>("item_name")?),
                ),
                (
                    "sku".into(),
                    json!(row.try_get::<Option<String>, _>("sku")?),
                ),
                (
                    "category_name".into(),
                    json!(row.try_get::<Option<String>, _>("category_name")?),
                ),
                (
                    "category_snapshot_source".into(),
                    json!(row.try_get::<String, _>("category_snapshot_source")?),
                ),
                (
                    "location_id".into(),
                    json!(row.try_get::<Option<String>, _>("location_id")?),
                ),
                (
                    "location_code".into(),
                    json!(row.try_get::<Option<String>, _>("location_code")?),
                ),
                (
                    "location_name".into(),
                    json!(row.try_get::<Option<String>, _>("location_name")?),
                ),
                ("quantity".into(), json!(quantity_string(quantity))),
                (
                    "base_unit_symbol".into(),
                    json!(row.try_get::<Option<String>, _>("base_unit_symbol")?),
                ),
                (
                    "pack_version_id".into(),
                    json!(row.try_get::<Option<String>, _>("pack_version_id")?),
                ),
                (
                    "pack_name".into(),
                    json!(row.try_get::<Option<String>, _>("pack_name")?),
                ),
                (
                    "pack_symbol".into(),
                    json!(row.try_get::<Option<String>, _>("pack_symbol")?),
                ),
                (
                    "stock_numerator".into(),
                    json!(row.try_get::<Option<String>, _>("stock_numerator")?),
                ),
                (
                    "stock_denominator".into(),
                    json!(row.try_get::<Option<String>, _>("stock_denominator")?),
                ),
                (
                    "transaction_quantity".into(),
                    json!(row.try_get::<Option<String>, _>("transaction_quantity")?),
                ),
                ("gross_sales".into(), json!(money_string(gross_line))),
                ("net_sales".into(), json!(money_string(net_sales))),
            ]);
            if include_books {
                let cost = unit_cost.map(|unit| round_money(unit * quantity.abs()));
                value.insert("cost".into(), json!(cost.map(money_string)));
                value.insert(
                    "margin".into(),
                    json!(cost.map(|amount| money_string(net_sales - amount))),
                );
            }
            Ok(Value::Object(value))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    page(
        "sales",
        "Posted sale lines net of their proportional document discount; returns are reported separately and posted reversals are excluded. Category is the immutable posting snapshot when captured. Stock location comes only from the persisted sale stock event; service location is unavailable.",
        if include_books {
            vec![]
        } else {
            vec!["cost".into(), "margin".into()]
        },
        filter,
        mapped,
        "posted_at",
        None,
    )
}

/// The most groups one summary returns; a shop with more items sees the
/// best sellers first.
const SUMMARY_GROUP_LIMIT: usize = 5000;

/// Sale lines added up by item, menu section (category), shop hour or
/// cashier. Same sales as the line report: posted, uncancelled, returns
/// apart, item net after discount without the service charge. Every group
/// comes back at once, so there is no cursor.
async fn sales_summary_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    include_books: bool,
    cursor: Option<&KeyCursor>,
    by: &str,
) -> Result<OperationalReport, AppError> {
    let kind = format!("sales_by_{by}");
    if cursor.is_some() {
        return Err(AppError::validation(
            "This report shows every group at once. Refresh the report.",
        ));
    }
    let rows = sqlx::query(concat!(
        sale_lines_cte!(),
        ", keyed AS (
           SELECT s.*,
             CASE $4 WHEN 'item' THEN 'item:'||COALESCE(s.item_key,s.item_name)
               WHEN 'section' THEN 'section:'||COALESCE(s.category_name,'')
               WHEN 'hour' THEN 'hour:'||LPAD(s.shop_hour::text,2,'0')
               WHEN 'channel' THEN 'channel:'||COALESCE(ch.channel_id,'')
               ELSE 'cashier:'||COALESCE(s.cashier_id,'') END AS group_key,
             CASE $4 WHEN 'item' THEN s.item_name
               WHEN 'section' THEN COALESCE(s.category_name,'No section')
               WHEN 'hour' THEN LPAD(s.shop_hour::text,2,'0')||':00'
               WHEN 'channel' THEN COALESCE(ch.channel_name,'No channel')
               ELSE COALESCE(",
        crate::staff_name_sql!("u."),
        ",'Not recorded') END AS group_label,
             COALESCE(ch.commission_percent,0) AS channel_percent
           FROM allocated_sale_lines s LEFT JOIN users u ON u.id=s.cashier_id
           LEFT JOIN document_issue_sale_channels ch ON ch.document_id=s.document_id
           WHERE ($3::text IS NULL OR s.location_id=$3)
         )
         SELECT group_key, MIN(group_label) AS label, MIN(shop_hour) AS hour,
           MIN(sku) AS sku, MIN(base_unit_symbol) AS base_unit_symbol,
           COUNT(DISTINCT document_id) AS sales_count, SUM(quantity) AS quantity,
           SUM(line_amount) AS gross_sales, SUM(net_sales) AS net_sales,
           SUM(ROUND(unit_cost*ABS(quantity),business_money_scale())) AS cost,
           BOOL_AND(unit_cost IS NOT NULL) AS cost_known,
           SUM(ROUND(net_sales*channel_percent/100,business_money_scale())) AS commission
         FROM keyed GROUP BY group_key
         ORDER BY CASE WHEN $4='hour' THEN MIN(shop_hour) END, SUM(net_sales) DESC, group_key
         LIMIT $5"
    ))
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.location_id.as_deref())
    .bind(by)
    .bind(SUMMARY_GROUP_LIMIT as i64 + 1)
    .fetch_all(&mut *conn)
    .await?;
    let truncated = rows.len() > SUMMARY_GROUP_LIMIT;
    let mapped = rows
        .into_iter()
        .take(SUMMARY_GROUP_LIMIT)
        .map(|row| {
            let net_sales: Decimal = row.try_get("net_sales")?;
            let mut value = Map::from_iter([
                ("id".into(), json!(row.try_get::<String, _>("group_key")?)),
                ("label".into(), json!(row.try_get::<String, _>("label")?)),
                (
                    "sales_count".into(),
                    json!(row.try_get::<i64, _>("sales_count")?),
                ),
                (
                    "gross_sales".into(),
                    json!(money_string(row.try_get("gross_sales")?)),
                ),
                ("net_sales".into(), json!(money_string(net_sales))),
            ]);
            match by {
                "item" => {
                    value.insert(
                        "sku".into(),
                        json!(row.try_get::<Option<String>, _>("sku")?),
                    );
                    value.insert(
                        "quantity".into(),
                        json!(quantity_string(row.try_get("quantity")?)),
                    );
                    value.insert(
                        "base_unit_symbol".into(),
                        json!(row.try_get::<Option<String>, _>("base_unit_symbol")?),
                    );
                }
                "hour" => {
                    value.insert("hour".into(), json!(row.try_get::<i32, _>("hour")?));
                }
                "channel" => {
                    let commission: Decimal = row.try_get("commission")?;
                    value.insert("commission".into(), json!(money_string(commission)));
                    value.insert(
                        "after_commission".into(),
                        json!(money_string(net_sales - commission)),
                    );
                }
                _ => {}
            }
            if include_books {
                let known: bool = row.try_get("cost_known")?;
                let cost: Option<Decimal> = row.try_get("cost")?;
                let cost = cost.filter(|_| known);
                value.insert("cost".into(), json!(cost.map(money_string)));
                value.insert(
                    "margin".into(),
                    json!(cost.map(|amount| money_string(net_sales - amount))),
                );
            }
            Ok(Value::Object(value))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let mut unavailable_fields: Vec<String> = Vec::new();
    if !include_books {
        unavailable_fields.extend(["cost".into(), "margin".into()]);
    }
    if truncated {
        unavailable_fields.push("groups_beyond_limit".into());
    }
    Ok(OperationalReport {
        availability: if mapped.is_empty() {
            "empty"
        } else {
            "available"
        }
        .into(),
        definition: format!(
            "Posted sale item lines added up by {}. Net is after discounts and without the service charge or tips; returns are reported separately and cancelled sales are left out. Hour is the shop-time hour the sale was recorded. Cost and margin show only when every line in the group has a cost.",
            match by {
                "item" => "item",
                "section" => "menu section (the category saved on the line)",
                "hour" => "hour of the day",
                "channel" =>
                    "delivery channel (No channel when the sale named none); commission is the expected amount at the percent frozen on each sale",
                _ => "the person who recorded the sale",
            }
        ),
        kind,
        unavailable_fields,
        filters: applied(filter),
        rows: mapped,
        next_cursor: None,
    })
}

async fn purchases_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    let anchor = financial_anchor(conn, cursor.map(|c| (c.at, c.id.as_str())), false).await?;
    let rows = sqlx::query(
        "SELECT dl.id, d.id AS document_id, d.doc_number, d.doc_type, d.posted_at,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,d.transaction_sequence,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source ELSE 'legacy_recorded' END AS transaction_date_source,
                COALESCE(party.display_name,'Individual') AS supplier_name,
                COALESCE(NULLIF(concat_ws(' · ', dl.identity_snapshot->>'product_name',
                    dl.identity_snapshot->>'variant_name'), ''), 'Identity unavailable') AS item_name,
                dl.identity_snapshot->>'sku' AS sku,
                dl.identity_snapshot->>'base_unit_symbol' AS base_unit_symbol,
                dl.identity_snapshot->>'pack_version_id' AS pack_version_id,
                dl.identity_snapshot->>'pack_name' AS pack_name,
                dl.identity_snapshot->>'pack_symbol' AS pack_symbol,
                dl.identity_snapshot->>'stock_numerator' AS stock_numerator,
                dl.identity_snapshot->>'stock_denominator' AS stock_denominator,
                dl.identity_snapshot->>'transaction_quantity' AS transaction_quantity,
                dl.identity_snapshot->>'category_name' AS category_name,
                COALESCE(dl.identity_snapshot->>'category_snapshot_source','legacy_unknown')
                    AS category_snapshot_source,
                dl.quantity, dl.line_amount,
                loc.id AS location_id,loc.code AS location_code,loc.name AS location_name
         FROM document_lines dl JOIN documents d ON d.id=dl.document_id
         LEFT JOIN parties party ON party.id=d.party_id
         LEFT JOIN LATERAL (
            SELECT sce.location_id FROM stock_cost_events sce
            WHERE sce.document_id=d.id
              AND ((dl.device_id IS NOT NULL AND sce.device_id=dl.device_id)
                OR (dl.device_id IS NULL AND dl.variant_id IS NOT NULL
                    AND sce.variant_id=dl.variant_id))
            ORDER BY sce.occurred_at,sce.id LIMIT 1
         ) source_location ON TRUE
         LEFT JOIN inventory_locations loc ON loc.id=source_location.location_id
         WHERE d.doc_type IN ('supplier_purchase','customer_purchase') AND d.status='posted'
           AND dl.line_kind IN ('device','accessory')
           AND NOT EXISTS (SELECT 1 FROM documents rev
             WHERE rev.originating_document_id=d.id AND rev.doc_type='reversal'
               AND rev.status='posted')
           AND ($1::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) >= $1)
           AND ($2::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) <= $2)
           AND ($3::text IS NULL OR loc.id=$3)
           AND ($6::text IS NULL
             OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) < $5::date
             OR (COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) IS NOT DISTINCT FROM $5::date AND (COALESCE(d.transaction_sequence,0),dl.id) < ($7::bigint,$6::text))
             OR (COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) IS NULL AND $5::date IS NOT NULL))
         ORDER BY COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) DESC NULLS LAST,COALESCE(d.transaction_sequence,0) DESC,dl.id DESC
         LIMIT $4",
    )
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.location_id.as_deref())
    .bind(filter.limit + 1)
    .bind(anchor.0)
    .bind(key_at_id(cursor).1)
    .bind(anchor.1)
    .fetch_all(&mut *conn)
    .await?;
    let mapped = rows
        .into_iter()
        .map(|row| {
            Ok(json!({
                "id": row.try_get::<String,_>("id")?,
                "document_id": row.try_get::<String,_>("document_id")?,
                "doc_number": row.try_get::<String,_>("doc_number")?,
                "doc_type": row.try_get::<String,_>("doc_type")?,
                "posted_at": row.try_get::<chrono::DateTime<chrono::Utc>,_>("posted_at")?.to_rfc3339(),
                "transaction_date": row.try_get::<Option<NaiveDate>,_>("transaction_date")?,
                "transaction_sequence": row.try_get::<Option<i64>,_>("transaction_sequence")?,
                "transaction_date_source": row.try_get::<String,_>("transaction_date_source")?,
                "supplier_name": row.try_get::<String,_>("supplier_name")?,
                "item_name": row.try_get::<String,_>("item_name")?,
                "sku": row.try_get::<Option<String>,_>("sku")?,
                "category_name": row.try_get::<Option<String>,_>("category_name")?,
                "category_snapshot_source": row.try_get::<String,_>("category_snapshot_source")?,
                "quantity": quantity_string(row.try_get("quantity")?),
                "base_unit_symbol": row.try_get::<Option<String>,_>("base_unit_symbol")?,
                "pack_version_id": row.try_get::<Option<String>,_>("pack_version_id")?,
                "pack_name": row.try_get::<Option<String>,_>("pack_name")?,
                "pack_symbol": row.try_get::<Option<String>,_>("pack_symbol")?,
                "stock_numerator": row.try_get::<Option<String>,_>("stock_numerator")?,
                "stock_denominator": row.try_get::<Option<String>,_>("stock_denominator")?,
                "transaction_quantity": row.try_get::<Option<String>,_>("transaction_quantity")?,
                "purchase_value": money_string(row.try_get("line_amount")?),
                "location_id": row.try_get::<Option<String>,_>("location_id")?,
                "location_code": row.try_get::<Option<String>,_>("location_code")?,
                "location_name": row.try_get::<Option<String>,_>("location_name")?,
            }))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    page(
        "purchases",
        "Posted supplier and individual purchase lines before purchase returns; posted reversals are excluded. Category and stock location come only from posting snapshots and persisted stock events.",
        vec![],
        filter,
        mapped,
        "posted_at",
        None,
    )
}

async fn returns_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    include_books: bool,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    let anchor = financial_anchor(conn, cursor.map(|c| (c.at, c.id.as_str())), false).await?;
    let rows = sqlx::query(
        "WITH full_return_lines AS (
         SELECT dl.id,d.id AS document_id,d.doc_number,d.doc_type,d.posted_at,
                COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,d.transaction_sequence,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source ELSE 'legacy_recorded' END AS transaction_date_source,dl.line_no,
                d.originating_document_id,
                COALESCE(dl.identity_snapshot->>'service_name',
                  NULLIF(concat_ws(' · ',dl.identity_snapshot->>'product_name',
                    dl.identity_snapshot->>'variant_name'),''),'Identity unavailable') AS item_name,
                dl.identity_snapshot->>'category_name' AS category_name,
                COALESCE(dl.identity_snapshot->>'category_snapshot_source','legacy_unknown')
                    AS category_snapshot_source,
                dl.quantity,dl.line_amount,dl.unit_cost,
                dl.identity_snapshot->>'base_unit_symbol' AS base_unit_symbol,
                dl.identity_snapshot->>'pack_version_id' AS pack_version_id,
                dl.identity_snapshot->>'pack_name' AS pack_name,
                dl.identity_snapshot->>'pack_symbol' AS pack_symbol,
                dl.identity_snapshot->>'stock_numerator' AS stock_numerator,
                dl.identity_snapshot->>'stock_denominator' AS stock_denominator,
                dl.identity_snapshot->>'transaction_quantity' AS transaction_quantity,
                loc.id AS location_id,loc.code AS location_code,loc.name AS location_name,
                SUM(dl.line_amount) OVER (PARTITION BY d.id) AS document_gross,
                CASE WHEN d.doc_type='purchase_return'
                  THEN SUM(dl.line_amount) OVER (PARTITION BY d.id)
                  ELSE (SELECT COALESCE(SUM(jl.debit_amount-jl.credit_amount),0)
                    FROM journals j JOIN journal_lines jl ON jl.journal_id=j.id
                    JOIN accounts a ON a.id=jl.account_id
                    WHERE j.document_id=d.id AND a.nature='revenue') END AS document_net
         FROM document_lines dl JOIN documents d ON d.id=dl.document_id
         LEFT JOIN LATERAL (
            SELECT sce.location_id FROM stock_cost_events sce
            WHERE sce.document_id=d.id
              AND ((dl.device_id IS NOT NULL AND sce.device_id=dl.device_id)
                OR (dl.device_id IS NULL AND dl.variant_id IS NOT NULL
                    AND sce.variant_id=dl.variant_id))
            ORDER BY sce.occurred_at,sce.id LIMIT 1
         ) source_location ON TRUE
         LEFT JOIN inventory_locations loc ON loc.id=source_location.location_id
         WHERE d.doc_type IN ('sale_return','purchase_return') AND d.status='posted'
           AND dl.line_kind IN ('device','accessory','service')
           AND ($3 OR d.doc_type='sale_return')
           AND NOT EXISTS (SELECT 1 FROM documents rev
             WHERE rev.originating_document_id=d.id AND rev.doc_type='reversal'
               AND rev.status='posted')
           AND ($1::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) >= $1)
           AND ($2::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) <= $2)
         ), exact_allocations AS (
           SELECT *, CASE WHEN document_gross=0 THEN 0
             ELSE ROUND(ABS(document_net),business_money_scale())*power(10,business_money_scale())::int8*ABS(line_amount)/ABS(document_gross)
             END AS exact_net_cents
           FROM full_return_lines
         ), floored_allocations AS (
           SELECT *,FLOOR(exact_net_cents) AS floor_net_cents
           FROM exact_allocations
         ), ranked_allocations AS (
           SELECT *,
             ROW_NUMBER() OVER (PARTITION BY document_id
               ORDER BY exact_net_cents-floor_net_cents DESC,line_no,id) AS remainder_rank,
             ROUND(ABS(document_net),business_money_scale())*power(10,business_money_scale())::int8
               -SUM(floor_net_cents) OVER (PARTITION BY document_id) AS remaining_cents
           FROM floored_allocations
         ), allocated_return_lines AS (
           SELECT *, SIGN(document_net)*(floor_net_cents
             +CASE WHEN remainder_rank<=remaining_cents THEN 1 ELSE 0 END)/power(10,business_money_scale())::int8 AS net_return
           FROM ranked_allocations
         )
         SELECT * FROM allocated_return_lines
         WHERE ($4::text IS NULL OR location_id=$4)
           AND ($7::text IS NULL
             OR transaction_date < $6::date
             OR (transaction_date IS NOT DISTINCT FROM $6::date AND (COALESCE(transaction_sequence,0),id) < ($8::bigint,$7::text))
             OR (transaction_date IS NULL AND $6::date IS NOT NULL))
         ORDER BY transaction_date DESC NULLS LAST,COALESCE(transaction_sequence,0) DESC,id DESC
         LIMIT $5",
    )
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(include_books)
    .bind(filter.location_id.as_deref())
    .bind(filter.limit + 1)
    .bind(anchor.0)
    .bind(key_at_id(cursor).1)
    .bind(anchor.1)
    .fetch_all(&mut *conn)
    .await?;
    let mapped = rows
        .into_iter()
        .map(|row| {
            let quantity: Decimal = row.try_get("quantity")?;
            let gross_line: Decimal = row.try_get("line_amount")?;
            let net_return: Decimal = row.try_get("net_return")?;
            let mut value = Map::from_iter([
                ("id".into(), json!(row.try_get::<String, _>("id")?)),
                (
                    "transaction_date".into(),
                    json!(row.try_get::<Option<NaiveDate>, _>("transaction_date")?),
                ),
                (
                    "transaction_sequence".into(),
                    json!(row.try_get::<Option<i64>, _>("transaction_sequence")?),
                ),
                (
                    "transaction_date_source".into(),
                    json!(row.try_get::<String, _>("transaction_date_source")?),
                ),
                (
                    "document_id".into(),
                    json!(row.try_get::<String, _>("document_id")?),
                ),
                (
                    "doc_number".into(),
                    json!(row.try_get::<String, _>("doc_number")?),
                ),
                (
                    "doc_type".into(),
                    json!(row.try_get::<String, _>("doc_type")?),
                ),
                (
                    "posted_at".into(),
                    json!(
                        row.try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
                            .to_rfc3339()
                    ),
                ),
                (
                    "source_document_id".into(),
                    json!(row.try_get::<Option<String>, _>("originating_document_id")?),
                ),
                (
                    "item_name".into(),
                    json!(row.try_get::<String, _>("item_name")?),
                ),
                (
                    "category_name".into(),
                    json!(row.try_get::<Option<String>, _>("category_name")?),
                ),
                (
                    "category_snapshot_source".into(),
                    json!(row.try_get::<String, _>("category_snapshot_source")?),
                ),
                (
                    "location_id".into(),
                    json!(row.try_get::<Option<String>, _>("location_id")?),
                ),
                (
                    "location_code".into(),
                    json!(row.try_get::<Option<String>, _>("location_code")?),
                ),
                (
                    "location_name".into(),
                    json!(row.try_get::<Option<String>, _>("location_name")?),
                ),
                ("quantity".into(), json!(quantity_string(quantity.abs()))),
                (
                    "base_unit_symbol".into(),
                    json!(row.try_get::<Option<String>, _>("base_unit_symbol")?),
                ),
                (
                    "pack_version_id".into(),
                    json!(row.try_get::<Option<String>, _>("pack_version_id")?),
                ),
                (
                    "pack_name".into(),
                    json!(row.try_get::<Option<String>, _>("pack_name")?),
                ),
                (
                    "pack_symbol".into(),
                    json!(row.try_get::<Option<String>, _>("pack_symbol")?),
                ),
                (
                    "stock_numerator".into(),
                    json!(row.try_get::<Option<String>, _>("stock_numerator")?),
                ),
                (
                    "stock_denominator".into(),
                    json!(row.try_get::<Option<String>, _>("stock_denominator")?),
                ),
                (
                    "transaction_quantity".into(),
                    json!(row.try_get::<Option<String>, _>("transaction_quantity")?),
                ),
                ("gross_return".into(), json!(money_string(gross_line.abs()))),
                ("net_return".into(), json!(money_string(net_return))),
            ]);
            if include_books {
                let cost = row
                    .try_get::<Option<Decimal>, _>("unit_cost")?
                    .map(|unit| round_money(unit * quantity.abs()));
                value.insert("cost_effect".into(), json!(cost.map(money_string)));
            }
            Ok(Value::Object(value))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    page(
        "returns",
        "Posted sale returns and, for books roles, purchase returns, net of proportional source discount. Reversed returns are excluded; category and location come only from captured identity and persisted return stock events.",
        if include_books {
            vec![]
        } else {
            vec!["cost_effect".into()]
        },
        filter,
        mapped,
        "posted_at",
        None,
    )
}

async fn dues_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    include_books: bool,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    if filter.location_id.is_some() {
        return Ok(unavailable(
            "dues",
            "Subledger balances do not carry a stock location.",
            &["location"],
            filter,
        ));
    }
    let kind = filter.entry_kind.as_deref().unwrap_or("receivable");
    if !matches!(kind, "receivable" | "payable") {
        return Err(AppError::validation(
            "Choose money owed to you or money you owe.",
        ));
    }
    if kind == "payable" && !include_books {
        return Err(AppError::forbidden());
    }
    let key = dues_key(cursor)?;
    let anchor = financial_anchor(conn, key.id.map(|id| (key.at, id)), true).await?;
    let rows = sqlx::query(
        "SELECT * FROM (
           SELECT d.id AS document_id,d.doc_number,d.posted_at,COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) AS transaction_date,d.transaction_sequence,
                CASE WHEN d.transaction_date IS NOT NULL THEN d.transaction_date_source ELSE 'legacy_recorded' END AS transaction_date_source,p.id AS party_id,
                  p.display_name,s.due_on,s.payment_terms_snapshot_source,
                  SUM(s.open_amount) AS open_amount
           FROM subledger_entries s JOIN documents d ON d.id=s.document_id
           JOIN parties p ON p.id=s.party_id
           WHERE s.entry_kind=$1 AND s.open_amount>0 AND d.status='posted'
             AND ($2::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) >= $2)
             AND ($3::date IS NULL OR COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date) <= $3)
           GROUP BY d.id,d.doc_number,d.posted_at,p.id,p.display_name,s.due_on,
                    s.payment_terms_snapshot_source
           HAVING SUM(s.open_amount)>0
         ) dues
         WHERE $6::text IS NULL
            OR (
              NOT $8::bool
              AND $7::date IS NOT NULL
              AND (
                due_on > $7::date
                OR (due_on = $7::date AND (transaction_date > $5::date OR (transaction_date IS NOT DISTINCT FROM $5::date AND (COALESCE(transaction_sequence,0),document_id) > ($9::bigint,$6::text)) OR (transaction_date IS NULL AND $5::date IS NOT NULL)))
                OR due_on IS NULL
              )
            )
            OR (
              $8::bool
              AND due_on IS NULL
              AND (transaction_date > $5::date OR (transaction_date IS NOT DISTINCT FROM $5::date AND (COALESCE(transaction_sequence,0),document_id) > ($9::bigint,$6::text)) OR (transaction_date IS NULL AND $5::date IS NOT NULL))
            )
         ORDER BY due_on NULLS LAST,transaction_date,COALESCE(transaction_sequence,0),document_id
         LIMIT $4",
    )
    .bind(kind)
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.limit + 1)
    .bind(anchor.0)
    .bind(key.id)
    .bind(key.due_on)
    .bind(key.null_due)
    .bind(anchor.1)
    .fetch_all(&mut *conn)
    .await?;
    let today: NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut *conn)
            .await?;
    let mapped = rows.into_iter().map(|row| {
        let due_on: Option<NaiveDate> = row.try_get("due_on")?;
        let due_status = match due_on {
            None => "unavailable",
            Some(value) if value < today => "overdue",
            Some(value) if value == today => "due_today",
            Some(_) => "upcoming",
        };
        Ok(json!({
            "id": row.try_get::<String,_>("document_id")?,
            "document_id": row.try_get::<String,_>("document_id")?,
            "doc_number": row.try_get::<String,_>("doc_number")?,
            "posted_at": row.try_get::<chrono::DateTime<chrono::Utc>,_>("posted_at")?.to_rfc3339(),
            "transaction_date": row.try_get::<Option<NaiveDate>,_>("transaction_date")?,
            "transaction_sequence": row.try_get::<Option<i64>,_>("transaction_sequence")?,
            "transaction_date_source": row.try_get::<String,_>("transaction_date_source")?,
            "party_id": row.try_get::<String,_>("party_id")?,
            "party_name": row.try_get::<String,_>("display_name")?,
            "entry_kind": kind,
            "payment_terms_snapshot_source": row.try_get::<Option<String>,_>("payment_terms_snapshot_source")?.unwrap_or_else(|| "legacy_unknown".into()),
            "due_on": due_on.map(|value| value.to_string()),
            "due_status": due_status,
            "open_amount": money_string(row.try_get("open_amount")?),
        }))
    }).collect::<Result<Vec<_>,AppError>>()?;
    page(
        "dues",
        "Current positive subledger open amount after allocations and reversals; not original invoice revenue.",
        vec!["location".into()],
        filter,
        mapped,
        "posted_at",
        Some("due_on"),
    )
}

async fn shifts_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    actor_id: &str,
    include_books: bool,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    if filter.location_id.is_some() {
        return Ok(unavailable(
            "shifts",
            "Cash sessions do not currently persist a location.",
            &["location"],
            filter,
        ));
    }
    let rows = sqlx::query(
        concat!("SELECT cs.id,cs.status,cs.opened_at,cs.closed_at,", crate::staff_name_sql!("u."), " AS username,
                cs.opening_cash,cs.expected_cash,cs.counted_cash,cs.variance_amount
         FROM cash_sessions cs JOIN users u ON u.id=cs.opened_by_user_id
         WHERE ($1 OR cs.opened_by_user_id=$2 OR cs.status='open')
           AND ($3::date IS NULL OR cs.opened_at >= $3::timestamp AT TIME ZONE business_time_zone())
           AND ($4::date IS NULL OR cs.opened_at < ($4::date + INTERVAL '1 day') AT TIME ZONE business_time_zone())
           AND ($7::text IS NULL OR cs.opened_at < $6 OR (cs.opened_at = $6 AND cs.id < $7))
         ORDER BY cs.opened_at DESC, cs.id DESC
         LIMIT $5"),
    )
    .bind(include_books)
    .bind(actor_id)
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.limit + 1)
    .bind(key_at_id(cursor).0)
    .bind(key_at_id(cursor).1)
    .fetch_all(&mut *conn)
    .await?;
    let mapped = rows.into_iter().map(|row| Ok(json!({
        "id": row.try_get::<String,_>("id")?,
        "status": row.try_get::<String,_>("status")?,
        "opened_at": row.try_get::<chrono::DateTime<chrono::Utc>,_>("opened_at")?.to_rfc3339(),
        "closed_at": row.try_get::<Option<chrono::DateTime<chrono::Utc>>,_>("closed_at")?.map(|value| value.to_rfc3339()),
        "opened_by": row.try_get::<String,_>("username")?,
        "opening_cash": money_string(row.try_get("opening_cash")?),
        "expected_cash": row.try_get::<Option<Decimal>,_>("expected_cash")?.map(money_string),
        "counted_cash": row.try_get::<Option<Decimal>,_>("counted_cash")?.map(money_string),
        "variance": row.try_get::<Option<Decimal>,_>("variance_amount")?.map(money_string),
    }))).collect::<Result<Vec<_>,AppError>>()?;
    page(
        "shifts",
        "Recorded till sessions. Counted, expected, and variance remain unavailable until close.",
        vec!["location".into()],
        filter,
        mapped,
        "opened_at",
        None,
    )
}

async fn audit_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    if filter.location_id.is_some() {
        return Ok(unavailable(
            "audit",
            "Audit events do not currently persist a location.",
            &["location"],
            filter,
        ));
    }
    let rows = sqlx::query(
        concat!("SELECT ae.id,ae.occurred_at,COALESCE(", crate::staff_name_sql!("u."), ",'system') AS actor,
                ae.action,ae.entity_type,ae.entity_id
         FROM audit_events ae LEFT JOIN users u ON u.id=ae.actor_user_id
         WHERE ($1::date IS NULL OR ae.occurred_at >= $1::timestamp AT TIME ZONE business_time_zone())
           AND ($2::date IS NULL OR ae.occurred_at < ($2::date + INTERVAL '1 day') AT TIME ZONE business_time_zone())
           AND ($5::text IS NULL OR ae.occurred_at < $4 OR (ae.occurred_at = $4 AND ae.id < $5))
         ORDER BY ae.occurred_at DESC, ae.id DESC
         LIMIT $3"),
    )
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.limit + 1)
    .bind(key_at_id(cursor).0)
    .bind(key_at_id(cursor).1)
    .fetch_all(&mut *conn)
    .await?;
    let mapped = rows.into_iter().map(|row| Ok(json!({
        "id": row.try_get::<String,_>("id")?,
        "occurred_at": row.try_get::<chrono::DateTime<chrono::Utc>,_>("occurred_at")?.to_rfc3339(),
        "actor": row.try_get::<String,_>("actor")?,
        "action": row.try_get::<String,_>("action")?,
        "entity_type": row.try_get::<String,_>("entity_type")?,
        "entity_id": row.try_get::<String,_>("entity_id")?,
    }))).collect::<Result<Vec<_>,AppError>>()?;
    page(
        "audit",
        "Append-only audit event identity. Sensitive payload detail is not included in this report.",
        vec!["location".into()],
        filter,
        mapped,
        "occurred_at",
        None,
    )
}

async fn stock_age_report(
    conn: &mut PgConnection,
    filter: &OperationalReportFilter,
    include_books: bool,
    cursor: Option<&KeyCursor>,
) -> Result<OperationalReport, AppError> {
    let anchor: (Option<NaiveDate>, i64) = if let Some(key) = cursor {
        // Resolve the same current device and latest qualifying inbound as
        // the report. A verified absent inbound is a valid null-date bucket;
        // missing/out-of-scope devices and changed actual anchors are stale.
        sqlx::query_as("SELECT inbound.transaction_date,COALESCE(inbound.transaction_sequence,0)
            FROM devices d JOIN variants v ON v.id=d.variant_id
            JOIN products p ON p.id=v.product_id
            JOIN inventory_locations l ON l.id=d.location_id
            LEFT JOIN LATERAL (
                SELECT sce.occurred_at,COALESCE(sce.transaction_date,(sce.occurred_at AT TIME ZONE business_time_zone())::date) AS transaction_date,sce.transaction_sequence
                FROM stock_cost_events sce WHERE sce.device_id=d.id AND sce.quantity>0
                AND NOT EXISTS (SELECT 1 FROM documents rev WHERE rev.originating_document_id=sce.document_id AND rev.doc_type='reversal' AND rev.status='posted')
                ORDER BY COALESCE(sce.transaction_date,(sce.occurred_at AT TIME ZONE business_time_zone())::date) DESC,COALESCE(sce.transaction_sequence,0) DESC,sce.occurred_at DESC,sce.id DESC LIMIT 1
            ) inbound ON TRUE
            WHERE d.id=$1 AND d.status IN ('available','return_hold')
            AND inbound.occurred_at IS NOT DISTINCT FROM $2::timestamptz
            AND ($3::text IS NULL OR d.location_id=$3)
            AND ($4::date IS NULL OR inbound.transaction_date >= $4)
            AND ($5::date IS NULL OR inbound.transaction_date <= $5)")
            .bind(&key.id).bind(key.at).bind(filter.location_id.as_deref())
            .bind(filter.from_date).bind(filter.to_date).fetch_optional(&mut *conn).await?
            .ok_or_else(||AppError::validation("The report could not be loaded further. Refresh the report."))?
    } else {
        (None, 0)
    };
    let rows = sqlx::query(
        "SELECT d.id,p.name AS product_name,v.name AS variant_name,v.sku,d.status,
                d.current_cost,l.id AS location_id,l.code AS location_code,l.name AS location_name,
                inbound.occurred_at AS stocked_at,inbound.transaction_date,inbound.transaction_sequence,inbound.transaction_date_source,
                CASE WHEN inbound.transaction_date IS NULL THEN NULL
                  ELSE GREATEST(((clock_timestamp() AT TIME ZONE business_time_zone())::date-inbound.transaction_date),0) END AS age_days
         FROM devices d JOIN variants v ON v.id=d.variant_id
         JOIN products p ON p.id=v.product_id
         JOIN inventory_locations l ON l.id=d.location_id
         LEFT JOIN LATERAL (
            SELECT sce.occurred_at,COALESCE(sce.transaction_date,(sce.occurred_at AT TIME ZONE business_time_zone())::date) AS transaction_date,sce.transaction_sequence,CASE WHEN sce.transaction_date IS NOT NULL THEN sce.transaction_date_source ELSE 'legacy_recorded' END AS transaction_date_source FROM stock_cost_events sce
            WHERE sce.device_id=d.id AND sce.quantity>0
              AND NOT EXISTS (SELECT 1 FROM documents rev
                WHERE rev.originating_document_id=sce.document_id
                  AND rev.doc_type='reversal' AND rev.status='posted')
            ORDER BY COALESCE(sce.transaction_date,(sce.occurred_at AT TIME ZONE business_time_zone())::date) DESC,COALESCE(sce.transaction_sequence,0) DESC,sce.occurred_at DESC,sce.id DESC LIMIT 1
         ) inbound ON TRUE
         WHERE d.status IN ('available','return_hold')
           AND ($1::date IS NULL OR inbound.transaction_date >= $1)
           AND ($2::date IS NULL OR inbound.transaction_date <= $2)
           AND ($3::text IS NULL OR d.location_id=$3)
           AND ($6::text IS NULL
             OR inbound.transaction_date > $5::date
             OR (inbound.transaction_date IS NOT DISTINCT FROM $5::date AND (COALESCE(inbound.transaction_sequence,0),d.id)>($7::bigint,$6::text))
             OR (inbound.transaction_date IS NULL AND $5::date IS NOT NULL))
         ORDER BY inbound.transaction_date NULLS LAST,COALESCE(inbound.transaction_sequence,0),d.id
         LIMIT $4",
    )
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.location_id.as_deref())
    .bind(filter.limit + 1)
    .bind(anchor.0)
    .bind(key_at_id(cursor).1)
    .bind(anchor.1)
    .fetch_all(&mut *conn)
    .await?;
    let mapped = rows
        .into_iter()
        .map(|row| {
            let mut value = Map::from_iter([
                ("id".into(), json!(row.try_get::<String, _>("id")?)),
                ("device_id".into(), json!(row.try_get::<String, _>("id")?)),
                (
                    "transaction_date".into(),
                    json!(row.try_get::<Option<NaiveDate>, _>("transaction_date")?),
                ),
                (
                    "transaction_sequence".into(),
                    json!(row.try_get::<Option<i64>, _>("transaction_sequence")?),
                ),
                (
                    "transaction_date_source".into(),
                    json!(row.try_get::<Option<String>, _>("transaction_date_source")?),
                ),
                (
                    "product_name".into(),
                    json!(row.try_get::<String, _>("product_name")?),
                ),
                (
                    "variant_name".into(),
                    json!(row.try_get::<String, _>("variant_name")?),
                ),
                ("sku".into(), json!(row.try_get::<String, _>("sku")?)),
                ("status".into(), json!(row.try_get::<String, _>("status")?)),
                (
                    "location_id".into(),
                    json!(row.try_get::<String, _>("location_id")?),
                ),
                (
                    "location_code".into(),
                    json!(row.try_get::<String, _>("location_code")?),
                ),
                (
                    "location_name".into(),
                    json!(row.try_get::<String, _>("location_name")?),
                ),
                (
                    "stocked_at".into(),
                    json!(
                        row.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("stocked_at")?
                            .map(|value| value.to_rfc3339())
                    ),
                ),
                (
                    "age_days".into(),
                    json!(row.try_get::<Option<i32>, _>("age_days")?),
                ),
                ("expiry_status".into(), json!("unavailable")),
            ]);
            if include_books {
                value.insert(
                    "current_cost".into(),
                    json!(
                        row.try_get::<Option<Decimal>, _>("current_cost")?
                            .map(money_string)
                    ),
                );
            }
            Ok(Value::Object(value))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let mut unavailable_fields = vec!["quantity_batch_age".into(), "expiry".into()];
    if !include_books {
        unavailable_fields.push("current_cost".into());
    }
    page(
        "stock_age",
        "Current serialized device age in the shop's business days from the latest inbound effective transaction date, with actual stocked_at retained. Quantity-batch age and expiry are not included in this report. Lot expiry is tracked separately for opted-in quantity variants.",
        unavailable_fields,
        filter,
        mapped,
        "stocked_at",
        None,
    )
}

pub async fn operational_alerts(
    pool: &PgPool,
    _actor_id: &str,
    include_books: bool,
) -> Result<Vec<OperationalAlert>, AppError> {
    // One statement gives every alert the same PostgreSQL statement snapshot.
    let state = sqlx::query(
        "WITH current_shop AS (SELECT current_location_id FROM shop_settings WHERE id=1),
         on_hand AS (SELECT variant_id,COALESCE(SUM(quantity),0) quantity
           FROM stock_cost_events,current_shop
           WHERE device_id IS NULL AND location_id=current_location_id
             AND variant_id IN (SELECT variant_id FROM variant_reorder_policies)
           GROUP BY variant_id),
         received AS (SELECT purchase_order_line_id,COALESCE(SUM(quantity),0) quantity
           FROM purchase_order_receipt_lines GROUP BY purchase_order_line_id),
         outstanding AS (SELECT pol.variant_id,
           COALESCE(SUM(GREATEST(pol.quantity-COALESCE(r.quantity,0),0)),0) quantity
           FROM purchase_order_lines pol JOIN purchase_orders po ON po.id=pol.purchase_order_id
           LEFT JOIN received r ON r.purchase_order_line_id=pol.id
           WHERE po.status='confirmed' AND pol.tracking_mode_snapshot='quantity'
           GROUP BY pol.variant_id)
         SELECT
           EXISTS(SELECT 1 FROM cash_sessions
             WHERE status='open') AS open_till,
           (SELECT COUNT(DISTINCT document_id) FROM subledger_entries
             WHERE entry_kind='receivable' AND open_amount>0 AND due_on<(clock_timestamp() AT TIME ZONE business_time_zone())::date)
             AS overdue_receivables,
           CASE WHEN $1 THEN (SELECT COUNT(*) FROM variant_reorder_policies rp
             JOIN variants v ON v.id=rp.variant_id JOIN products p ON p.id=v.product_id
             LEFT JOIN on_hand oh ON oh.variant_id=rp.variant_id
             LEFT JOIN outstanding os ON os.variant_id=rp.variant_id
             WHERE v.is_active AND p.is_active AND v.tracking_mode='quantity'
               AND COALESCE(oh.quantity,0)+COALESCE(os.quantity,0)<=rp.reorder_point
               AND rp.target_quantity-COALESCE(oh.quantity,0)-COALESCE(os.quantity,0)>0)
             ELSE 0 END AS reorder_count,
           (SELECT COUNT(*) FROM fulfillment_records
             WHERE status NOT IN ('completed','delivered','collected','cancelled'))
             AS fulfillment_count,
           (SELECT COUNT(*) FROM warranty_claims WHERE status IN ('open','noted'))
             AS warranty_count,
           CASE WHEN COALESCE((SELECT capability_table_service FROM shop_settings WHERE id=1),false)
             THEN (SELECT COUNT(*) FROM kitchen_tickets WHERE status<>'done')
             ELSE 0 END AS kitchen_count,
           CASE WHEN $1 THEN (SELECT COUNT(*) FROM sales_work_items WHERE status='accepted')
             ELSE 0 END AS approved_quotes_count",
    )
    .bind(include_books)
    .fetch_one(pool)
    .await?;
    let mut alerts = Vec::new();
    let open_till: bool = state.try_get("open_till")?;
    if !open_till {
        alerts.push(OperationalAlert {
            id: "open-till".into(),
            severity: "action".into(),
            title: "Till is closed".into(),
            description: "Open a till before recording cash settlements.".into(),
            count: 1,
            action_label: "Open till".into(),
            action_href: "/money?task=cash-shift".into(),
        });
    }
    let overdue_receivables: i64 = state.try_get("overdue_receivables")?;
    if overdue_receivables > 0 {
        alerts.push(OperationalAlert {
            id: "overdue-receivables".into(),
            severity: "attention".into(),
            title: "Customer payments overdue".into(),
            description: "Review current open customer amounts and post receipts through the existing payment flow.".into(),
            count: overdue_receivables,
            action_label: "Review customer dues".into(),
            action_href: "/money?task=due-queue".into(),
        });
    }
    if include_books {
        let reorder_count: i64 = state.try_get("reorder_count")?;
        if reorder_count > 0 {
            alerts.push(OperationalAlert {
                id: "reorder".into(),
                severity: "attention".into(),
                title: "Items need reorder review".into(),
                description:
                    "Open the persisted reorder suggestions before drafting a purchase order."
                        .into(),
                count: reorder_count,
                action_label: "Review reorder suggestions".into(),
                action_href: "/purchase-orders".into(),
            });
        }
    }
    let fulfillment_count: i64 = state.try_get("fulfillment_count")?;
    if fulfillment_count > 0 {
        alerts.push(OperationalAlert {
            id: "fulfillment".into(),
            severity: "attention".into(),
            title: "Fulfillment needs action".into(),
            description: "Open the affected sales and continue or cancel their persisted fulfillment records.".into(),
            count: fulfillment_count,
            action_label: "Review sales".into(),
            action_href: "/sales".into(),
        });
    }
    let warranty_count: i64 = state.try_get("warranty_count")?;
    if warranty_count > 0 {
        alerts.push(OperationalAlert {
            id: "warranty".into(),
            severity: "attention".into(),
            title: "Warranty claims need review".into(),
            description: "Review the persisted open and noted warranty claims.".into(),
            count: warranty_count,
            action_label: "Review warranty claims".into(),
            action_href: "/warranties".into(),
        });
    }
    // Open kitchen tickets, only where the shop serves tables (9 Dec 2026).
    let kitchen_count: i64 = state.try_get("kitchen_count")?;
    if kitchen_count > 0 {
        alerts.push(OperationalAlert {
            id: "kitchen".into(),
            severity: "attention".into(),
            title: "Kitchen tickets open".into(),
            description: "Tickets the kitchen has not finished yet.".into(),
            count: kitchen_count,
            action_label: "Open kitchen".into(),
            action_href: "/kitchen".into(),
        });
    }
    // Quotes the customer approved that still wait to become a sale.
    if include_books {
        let approved_quotes_count: i64 = state.try_get("approved_quotes_count")?;
        if approved_quotes_count > 0 {
            alerts.push(OperationalAlert {
                id: "approved-quotes".into(),
                severity: "attention".into(),
                title: "Approved quotes waiting".into(),
                description: "Turn approved quotes into sales.".into(),
                count: approved_quotes_count,
                action_label: "Review quotes".into(),
                action_href: "/quotes".into(),
            });
        }
    }
    Ok(alerts)
}

pub fn operational_report_csv(report: &OperationalReport) -> String {
    let mut keys: Vec<String> = report
        .rows
        .first()
        .and_then(Value::as_object)
        .map(|row| row.keys().cloned().collect())
        .unwrap_or_else(|| {
            let defaults: &[&str] = match report.kind.as_str() {
                "sales" => &[
                    "doc_number",
                    "posted_at",
                    "item_name",
                    "category_name",
                    "location_code",
                    "quantity",
                    "gross_sales",
                    "net_sales",
                    "cost",
                    "margin",
                ],
                "sales_by_item" => &[
                    "label",
                    "sku",
                    "quantity",
                    "sales_count",
                    "gross_sales",
                    "net_sales",
                    "cost",
                    "margin",
                ],
                "sales_by_section" | "sales_by_cashier" => &[
                    "label",
                    "sales_count",
                    "gross_sales",
                    "net_sales",
                    "cost",
                    "margin",
                ],
                "sales_by_channel" => &[
                    "label",
                    "sales_count",
                    "gross_sales",
                    "net_sales",
                    "commission",
                    "after_commission",
                    "cost",
                    "margin",
                ],
                "sales_by_hour" => &[
                    "hour",
                    "label",
                    "sales_count",
                    "gross_sales",
                    "net_sales",
                    "cost",
                    "margin",
                ],
                "purchases" => &[
                    "doc_number",
                    "posted_at",
                    "supplier_name",
                    "item_name",
                    "category_name",
                    "location_code",
                    "quantity",
                    "purchase_value",
                ],
                "returns" => &[
                    "doc_number",
                    "doc_type",
                    "posted_at",
                    "item_name",
                    "category_name",
                    "location_code",
                    "quantity",
                    "gross_return",
                    "net_return",
                    "cost_effect",
                ],
                "dues" => &[
                    "doc_number",
                    "posted_at",
                    "party_name",
                    "entry_kind",
                    "due_on",
                    "due_status",
                    "open_amount",
                ],
                "shifts" => &[
                    "opened_at",
                    "opened_by",
                    "status",
                    "opening_cash",
                    "expected_cash",
                    "counted_cash",
                    "variance",
                ],
                "audit" => &["occurred_at", "actor", "action", "entity_type", "entity_id"],
                "stock_age" => &[
                    "device_id",
                    "product_name",
                    "variant_name",
                    "sku",
                    "status",
                    "location_code",
                    "stocked_at",
                    "age_days",
                    "expiry_status",
                    "current_cost",
                ],
                _ => &[],
            };
            defaults
                .iter()
                .filter(|key| !report.unavailable_fields.iter().any(|field| field == **key))
                .map(|key| (*key).to_string())
                .collect()
        });
    keys.sort();
    let mut output = keys
        .iter()
        .map(|key| csv_text(key))
        .collect::<Vec<_>>()
        .join(",");
    output.push('\n');
    for row in &report.rows {
        let object = row.as_object();
        output.push_str(
            &keys
                .iter()
                .map(|key| {
                    object
                        .and_then(|value| value.get(key))
                        .map(|value| match value {
                            Value::Null => String::new(),
                            Value::String(text) => csv_text(text),
                            other => csv_text(&other.to_string()),
                        })
                        .unwrap_or_default()
                })
                .collect::<Vec<_>>()
                .join(","),
        );
        output.push('\n');
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    fn decimal(value: &str) -> Decimal {
        Decimal::from_str(value).unwrap()
    }

    fn allocate_minor_units(total: Decimal, weights: &[Decimal]) -> Vec<Decimal> {
        let total = round_money(total);
        let weight_total: Decimal = weights.iter().map(|weight| weight.abs()).sum();
        if total.is_zero() || weight_total.is_zero() {
            return vec![Decimal::ZERO; weights.len()];
        }
        let exact_cents = weights
            .iter()
            .map(|weight| total.abs() * decimal("100") * weight.abs() / weight_total)
            .collect::<Vec<_>>();
        let mut allocated_cents = exact_cents
            .iter()
            .map(|value| value.floor())
            .collect::<Vec<_>>();
        let mut remaining =
            total.abs() * decimal("100") - allocated_cents.iter().copied().sum::<Decimal>();
        let mut order = (0..weights.len()).collect::<Vec<_>>();
        order.sort_by(|left, right| {
            let left_remainder = exact_cents[*left] - allocated_cents[*left];
            let right_remainder = exact_cents[*right] - allocated_cents[*right];
            right_remainder
                .cmp(&left_remainder)
                .then_with(|| left.cmp(right))
        });
        for index in order {
            if remaining <= Decimal::ZERO {
                break;
            }
            allocated_cents[index] += Decimal::ONE;
            remaining -= Decimal::ONE;
        }
        let sign = if total.is_sign_negative() {
            -Decimal::ONE
        } else {
            Decimal::ONE
        };
        allocated_cents
            .into_iter()
            .map(|cents| sign * cents / decimal("100"))
            .collect()
    }

    #[test]
    fn report_cursor_is_opaque_and_validated() {
        use base64::Engine;
        use base64::engine::general_purpose::URL_SAFE_NO_PAD;

        let at = DateTime::parse_from_rfc3339("2026-09-22T10:15:30Z")
            .unwrap()
            .with_timezone(&Utc);
        let cursor = encode_cursor(Some(at), "line-1", None);
        assert_ne!(cursor, "50");
        assert!(!cursor.contains("line-1"));
        let decoded = decode_cursor(Some(&cursor)).unwrap().unwrap();
        assert_eq!(decoded.at, Some(at));
        assert_eq!(decoded.id, "line-1");
        assert!(decoded.extra.is_none());

        let dated = encode_cursor(Some(at), "doc-9", Some("2026-09-01"));
        let decoded = decode_cursor(Some(&dated)).unwrap().unwrap();
        assert_eq!(decoded.id, "doc-9");
        assert_eq!(decoded.extra.as_deref(), Some("2026-09-01"));

        let null_due = encode_cursor(None, "doc-2", Some("-"));
        let decoded = decode_cursor(Some(&null_due)).unwrap().unwrap();
        assert!(decoded.at.is_none());
        assert_eq!(decoded.id, "doc-2");
        assert_eq!(decoded.extra.as_deref(), Some("-"));

        assert!(decode_cursor(None).unwrap().is_none());
        assert!(decode_cursor(Some("50")).is_err());
        assert!(decode_cursor(Some(&URL_SAFE_NO_PAD.encode("50"))).is_err());
        assert!(decode_cursor(Some(&URL_SAFE_NO_PAD.encode("-1"))).is_err());
        assert!(decode_cursor(Some(&URL_SAFE_NO_PAD.encode("v1\t-\t\t"))).is_err());
    }

    fn sample_filter(limit: i64) -> OperationalReportFilter {
        OperationalReportFilter {
            from_date: None,
            to_date: None,
            location_id: None,
            entry_kind: None,
            cursor: None,
            limit,
        }
    }

    #[test]
    fn page_cursor_is_the_last_kept_row() {
        let report = page(
            "sales",
            "definition",
            Vec::new(),
            &sample_filter(1),
            vec![
                json!({"id":"line-a","posted_at":"2026-09-22T10:15:30Z"}),
                json!({"id":"line-b","posted_at":"2026-09-22T09:00:00Z"}),
            ],
            "posted_at",
            None,
        )
        .unwrap();
        assert_eq!(report.rows.len(), 1);
        let decoded = decode_cursor(report.next_cursor.as_deref())
            .unwrap()
            .unwrap();
        assert_eq!(decoded.id, "line-a");
        assert_eq!(
            decoded.at,
            Some(
                DateTime::parse_from_rfc3339("2026-09-22T10:15:30Z")
                    .unwrap()
                    .with_timezone(&Utc)
            )
        );
        assert!(decoded.extra.is_none());

        let dues = page(
            "dues",
            "definition",
            Vec::new(),
            &sample_filter(1),
            vec![
                json!({"id":"doc-1","posted_at":"2026-09-22T10:15:30Z","due_on":null}),
                json!({"id":"doc-2","posted_at":"2026-09-21T10:15:30Z","due_on":"2026-09-01"}),
            ],
            "posted_at",
            Some("due_on"),
        )
        .unwrap();
        let decoded = decode_cursor(dues.next_cursor.as_deref()).unwrap().unwrap();
        assert_eq!(decoded.id, "doc-1");
        assert_eq!(decoded.extra.as_deref(), Some("-"));

        let aged = page(
            "stock_age",
            "definition",
            Vec::new(),
            &sample_filter(1),
            vec![
                json!({"id":"device-1","stocked_at":null}),
                json!({"id":"device-2","stocked_at":"2026-09-01T00:00:00Z"}),
            ],
            "stocked_at",
            None,
        )
        .unwrap();
        let decoded = decode_cursor(aged.next_cursor.as_deref()).unwrap().unwrap();
        assert_eq!(decoded.id, "device-1");
        assert!(decoded.at.is_none());

        let exact = page(
            "audit",
            "definition",
            Vec::new(),
            &sample_filter(2),
            vec![json!({"id":"event-1","occurred_at":"2026-09-22T10:15:30Z"})],
            "occurred_at",
            None,
        )
        .unwrap();
        assert!(exact.next_cursor.is_none());
    }

    #[test]
    fn operational_csv_neutralizes_spreadsheet_formulas() {
        let report = OperationalReport {
            kind: "sales".into(),
            definition: "test".into(),
            availability: "available".into(),
            unavailable_fields: Vec::new(),
            filters: AppliedOperationalFilters {
                from_date: None,
                to_date: None,
                location_id: None,
                entry_kind: None,
                limit: 50,
            },
            rows: vec![json!({"id":"line-1","item_name":"=CMD()","net_sales":"10.00"})],
            next_cursor: None,
        };
        let csv = operational_report_csv(&report);
        assert!(csv.contains("'=CMD()"));
        assert!(csv.starts_with("id,item_name,net_sales\n"));
    }

    #[test]
    fn minor_unit_allocation_is_stable_nonnegative_and_reconciled() {
        let small_equal = allocate_minor_units(
            decimal("0.02"),
            &[
                decimal("0.01"),
                decimal("0.01"),
                decimal("0.01"),
                decimal("0.01"),
            ],
        );
        assert_eq!(
            small_equal,
            vec![
                decimal("0.01"),
                decimal("0.01"),
                Decimal::ZERO,
                Decimal::ZERO
            ]
        );
        assert!(small_equal.iter().all(|value| *value >= Decimal::ZERO));
        assert_eq!(
            small_equal.iter().copied().sum::<Decimal>(),
            decimal("0.02")
        );

        let many = allocate_minor_units(decimal("0.17"), &[Decimal::ONE; 37]);
        assert_eq!(many.iter().copied().sum::<Decimal>(), decimal("0.17"));
        assert!(many.iter().all(|value| *value >= Decimal::ZERO));
        assert_eq!(
            many.iter()
                .filter(|value| **value == decimal("0.01"))
                .count(),
            17
        );

        assert_eq!(
            allocate_minor_units(Decimal::ZERO, &[decimal("0.01"), decimal("9.99")]),
            vec![Decimal::ZERO, Decimal::ZERO]
        );
        assert_eq!(
            allocate_minor_units(decimal("-0.02"), &[decimal("0.01"); 4]),
            vec![
                decimal("-0.01"),
                decimal("-0.01"),
                Decimal::ZERO,
                Decimal::ZERO
            ]
        );
    }
}

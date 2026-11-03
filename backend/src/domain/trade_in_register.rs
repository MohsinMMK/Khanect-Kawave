//! The Trade-ins register: one page of saved trade-ins, each the offset
//! document that links the buyback purchase to the sale it paid towards.
//! Read-only; filtered, ordered and paged by the server.

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::money::money_string;

use super::money_registers::{
    RecordStatus, RegisterSort, check_date_range, check_paging, check_search, search_tokens,
};

pub const TRADE_IN_SORT_KEYS: [&str; 4] = ["date", "value", "number", "party"];

pub struct TradeInRegisterFilter<'a> {
    pub party_id: Option<&'a str>,
    pub status: Option<RecordStatus>,
    /// Inclusive shop business dates.
    pub date_from: Option<NaiveDate>,
    pub date_to: Option<NaiveDate>,
    /// Every word must appear in the trade-in, sale or purchase number, the
    /// customer name, the note, or an item's name, IMEI, serial or SKU.
    pub search: Option<&'a str>,
    /// One trade-in by its own id or by its sale or purchase id.
    pub id: Option<&'a str>,
    pub sort: RegisterSort,
    pub offset: i64,
    pub limit: i64,
}

/// The sale or the buyback purchase of a trade-in.
#[derive(Debug, Serialize)]
pub struct TradeInDocumentLink {
    pub id: String,
    pub doc_type: String,
    pub doc_number: String,
    /// Document total (money string).
    pub total: String,
    /// Item names on the document, in line order.
    pub items: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct TradeInRegisterRow {
    /// The trade-in offset document.
    pub id: String,
    pub doc_number: String,
    /// Shop business date.
    pub transaction_date: NaiveDate,
    pub posted_at: Option<String>,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    /// The trade-in value set against the sale (money string).
    pub value: String,
    /// What the shop bought from the customer.
    pub purchase: TradeInDocumentLink,
    /// What the customer bought.
    pub sale: TradeInDocumentLink,
    pub memo: String,
    pub staff_name: Option<String>,
    /// `cancelled` when the trade-in, its sale or its purchase was reversed.
    pub status: RecordStatus,
}

#[derive(Debug, Serialize)]
pub struct TradeInRegisterPage {
    pub rows: Vec<TradeInRegisterRow>,
    pub has_more: bool,
    pub total: i64,
}

pub async fn list_trade_in_register_page(
    pool: &PgPool,
    filter: &TradeInRegisterFilter<'_>,
) -> Result<TradeInRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    check_date_range(filter.date_from, filter.date_to)?;
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let rows = sqlx::query(
        concat!("WITH listed AS (
            SELECT o.id, o.doc_number, o.memo, o.posted_at, o.party_id,
                   p.display_name AS party_name,
                   COALESCE(o.offset_amount, 0) AS value,
                   COALESCE(o.transaction_date, (o.posted_at AT TIME ZONE business_time_zone())::date)
                       AS business_date,
                   ", crate::staff_name_sql!("u."), " AS staff_name,
                   s.id AS sale_id, s.doc_type AS sale_doc_type, s.doc_number AS sale_number,
                   pu.id AS purchase_id, pu.doc_type AS purchase_doc_type,
                   pu.doc_number AS purchase_number,
                   EXISTS (
                       SELECT 1 FROM documents x
                       WHERE x.id IN (o.id, s.id, pu.id)
                         AND (x.status = 'reversed' OR EXISTS (
                             SELECT 1 FROM documents rev
                             WHERE rev.originating_document_id = x.id
                               AND rev.doc_type = 'reversal' AND rev.status = 'posted'))
                   ) AS cancelled
            FROM documents o
            JOIN documents s ON s.id = o.originating_document_id
            JOIN documents pu ON pu.id = o.linked_document_id
            LEFT JOIN parties p ON p.id = o.party_id
            LEFT JOIN users u ON u.id = o.posted_by_user_id
            WHERE o.doc_type = 'trade_in_offset'
              AND o.status IN ('posted', 'reversed') AND o.posted_at IS NOT NULL
              AND ($1::text IS NULL OR o.party_id = $1)
              AND ($2::text IS NULL OR $2 IN (o.id, s.id, pu.id))
              AND ($3::date IS NULL OR COALESCE(o.transaction_date,
                       (o.posted_at AT TIME ZONE business_time_zone())::date) >= $3)
              AND ($4::date IS NULL OR COALESCE(o.transaction_date,
                       (o.posted_at AT TIME ZONE business_time_zone())::date) <= $4)
              AND NOT EXISTS (
                  SELECT 1 FROM unnest($5::text[]) token
                  WHERE strpos(lower(concat_ws(' ', o.doc_number, s.doc_number, pu.doc_number,
                                               p.display_name, o.memo,
                                               o.offset_amount::text)), token) = 0
                    AND NOT EXISTS (
                        SELECT 1 FROM document_lines line
                        WHERE line.document_id IN (s.id, pu.id)
                          AND strpos(lower(concat_ws(' ',
                                  line.identity_snapshot->>'product_name',
                                  line.identity_snapshot->>'variant_name',
                                  line.identity_snapshot->>'service_name',
                                  line.identity_snapshot->>'sku',
                                  line.identity_snapshot->>'serial',
                                  (SELECT string_agg(imei, ' ') FROM jsonb_array_elements_text(
                                       COALESCE(line.identity_snapshot->'imeis', '[]'::jsonb)
                                   ) imei))), token) > 0))
         )
         SELECT listed.*, COUNT(*) OVER () AS total_count FROM listed
         WHERE $6::text IS NULL OR (cancelled = ($6 = 'cancelled'))
         ORDER BY
            CASE WHEN $7 = 'value' AND $8 THEN value END ASC,
            CASE WHEN $7 = 'value' AND NOT $8 THEN value END DESC,
            CASE WHEN $7 = 'number' AND $8 THEN length(doc_number) END ASC,
            CASE WHEN $7 = 'number' AND $8 THEN doc_number END ASC,
            CASE WHEN $7 = 'number' AND NOT $8 THEN length(doc_number) END DESC,
            CASE WHEN $7 = 'number' AND NOT $8 THEN doc_number END DESC,
            CASE WHEN $7 = 'party' THEN party_name IS NULL END ASC,
            CASE WHEN $7 = 'party' AND $8 THEN lower(party_name) END ASC,
            CASE WHEN $7 = 'party' AND NOT $8 THEN lower(party_name) END DESC,
            CASE WHEN $7 = 'date' AND $8 THEN business_date END ASC,
            CASE WHEN $7 = 'date' AND $8 THEN posted_at END ASC,
            CASE WHEN $7 = 'date' AND $8 THEN id END ASC,
            business_date DESC, posted_at DESC, id DESC
         LIMIT $9 OFFSET $10"),
    )
    .bind(filter.party_id)
    .bind(filter.id)
    .bind(filter.date_from)
    .bind(filter.date_to)
    .bind(&tokens)
    .bind(filter.status.map(RecordStatus::as_str))
    .bind(filter.sort.key)
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows: Vec<_> = rows.into_iter().take(filter.limit as usize).collect();
    let document_ids: Vec<String> = rows
        .iter()
        .flat_map(|row| {
            [
                row.try_get::<String, _>("sale_id"),
                row.try_get::<String, _>("purchase_id"),
            ]
        })
        .collect::<Result<_, _>>()?;
    let facts = document_facts(pool, &document_ids).await?;
    let link = |id: String, doc_type: String, doc_number: String| {
        let (total, items) = facts
            .iter()
            .find(|fact| fact.0 == id)
            .map(|fact| (fact.1, fact.2.clone()))
            .unwrap_or((Decimal::ZERO, Vec::new()));
        TradeInDocumentLink {
            id,
            doc_type,
            doc_number,
            total: money_string(total),
            items,
        }
    };
    let rows = rows
        .into_iter()
        .map(|row| {
            let value: Decimal = row.try_get("value")?;
            Ok(TradeInRegisterRow {
                id: row.try_get("id")?,
                doc_number: row.try_get("doc_number")?,
                transaction_date: row.try_get("business_date")?,
                posted_at: row
                    .try_get::<Option<DateTime<Utc>>, _>("posted_at")?
                    .map(|value| value.to_rfc3339()),
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                value: money_string(value),
                purchase: link(
                    row.try_get("purchase_id")?,
                    row.try_get("purchase_doc_type")?,
                    row.try_get("purchase_number")?,
                ),
                sale: link(
                    row.try_get("sale_id")?,
                    row.try_get("sale_doc_type")?,
                    row.try_get("sale_number")?,
                ),
                memo: row.try_get("memo")?,
                staff_name: row.try_get("staff_name")?,
                status: RecordStatus::from_cancelled(row.try_get("cancelled")?),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(TradeInRegisterPage {
        rows,
        has_more,
        total,
    })
}

/// Total and item names for the sales and purchases on one page.
async fn document_facts(
    pool: &PgPool,
    document_ids: &[String],
) -> Result<Vec<(String, Decimal, Vec<String>)>, AppError> {
    if document_ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows = sqlx::query(
        "SELECT dl.document_id,
                COALESCE(SUM(CASE WHEN dl.line_kind = 'account'
                                  THEN -dl.line_amount ELSE dl.line_amount END), 0) AS total,
                COALESCE(array_agg(item.name ORDER BY dl.line_no)
                             FILTER (WHERE item.name <> ''), ARRAY[]::text[]) AS items
         FROM document_lines dl
         CROSS JOIN LATERAL (
             SELECT CASE
                 WHEN dl.line_kind NOT IN ('device', 'accessory', 'service') THEN ''
                 WHEN COALESCE(dl.identity_snapshot->>'variant_name', '') = ''
                     THEN COALESCE(dl.identity_snapshot->>'product_name',
                                   dl.identity_snapshot->>'service_name', dl.memo)
                 WHEN COALESCE(dl.identity_snapshot->>'product_name', '') = ''
                      OR strpos(lower(dl.identity_snapshot->>'variant_name'),
                                lower(dl.identity_snapshot->>'product_name')) > 0
                     THEN dl.identity_snapshot->>'variant_name'
                 ELSE (dl.identity_snapshot->>'product_name') || ' '
                      || (dl.identity_snapshot->>'variant_name')
             END AS name
         ) item
         WHERE dl.document_id = ANY($1)
         GROUP BY dl.document_id",
    )
    .bind(document_ids)
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok((
                row.try_get("document_id")?,
                row.try_get("total")?,
                row.try_get("items")?,
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trade_in_sort_keys_include_value_not_amount() {
        assert_eq!(
            RegisterSort::parse("value_desc", &TRADE_IN_SORT_KEYS)
                .unwrap()
                .key,
            "value"
        );
        assert!(RegisterSort::parse("amount_desc", &TRADE_IN_SORT_KEYS).is_err());
        assert_eq!(
            RegisterSort::parse("date_desc", &TRADE_IN_SORT_KEYS).unwrap(),
            RegisterSort::newest()
        );
    }
}

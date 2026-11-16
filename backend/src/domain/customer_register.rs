//! The Customers and Suppliers registers: one page of contacts filtered and
//! ordered by the server. Customers also carry what each still owes and when
//! they last did business.

use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::custom_properties::CustomRecordQuery;
use crate::error::AppError;
use crate::money::money_string;

use super::money_registers::{check_paging, check_search, search_tokens};
use super::party::{Party, map_party};

/// Where a customer's receivables stand, from open receivable entries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CustomerBalance {
    /// Something is still owed and part of it is past its due date.
    Overdue,
    /// Something is still owed and none of it is past due.
    Owing,
    /// Nothing is owed.
    Settled,
}

impl CustomerBalance {
    fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "overdue" => Ok(Self::Overdue),
            "owing" => Ok(Self::Owing),
            "settled" => Ok(Self::Settled),
            _ => Err(AppError::validation("Choose a valid balance.")),
        }
    }

    /// Parses a comma-separated list, dropping blanks and repeats.
    pub fn parse_list(value: &str) -> Result<Vec<Self>, AppError> {
        let mut states = Vec::new();
        for part in value
            .split(',')
            .map(str::trim)
            .filter(|part| !part.is_empty())
        {
            let state = Self::parse(part)?;
            if !states.contains(&state) {
                states.push(state);
            }
        }
        Ok(states)
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Overdue => "overdue",
            Self::Owing => "owing",
            Self::Settled => "settled",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CustomerSortKey {
    /// Display name, case-insensitive.
    Name,
    /// Still owed on open receivables.
    Owed,
    /// Latest posted document's transaction date; customers without one come last.
    Activity,
    /// When the customer was added.
    Added,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CustomerSort {
    pub key: CustomerSortKey,
    pub ascending: bool,
}

impl CustomerSort {
    /// Parses `<key>_<asc|desc>`, for example `owed_desc`.
    pub fn parse(value: &str) -> Result<Self, AppError> {
        let invalid = || AppError::validation("Choose a valid sort order.");
        let (key, direction) = value.rsplit_once('_').ok_or_else(invalid)?;
        let key = match key {
            "name" => CustomerSortKey::Name,
            "owed" => CustomerSortKey::Owed,
            "activity" => CustomerSortKey::Activity,
            "added" => CustomerSortKey::Added,
            _ => return Err(invalid()),
        };
        let ascending = match direction {
            "asc" => true,
            "desc" => false,
            _ => return Err(invalid()),
        };
        Ok(Self { key, ascending })
    }

    fn sql_key(self) -> &'static str {
        match self.key {
            CustomerSortKey::Name => "name",
            CustomerSortKey::Owed => "owed",
            CustomerSortKey::Activity => "activity",
            CustomerSortKey::Added => "added",
        }
    }
}

impl Default for CustomerSort {
    fn default() -> Self {
        Self {
            key: CustomerSortKey::Name,
            ascending: true,
        }
    }
}

pub struct CustomerRegisterFilter<'a> {
    /// Archived customers instead of active ones.
    pub archived: bool,
    /// Every whitespace-separated token must appear in the name, legal name,
    /// address, phone, email, contact person, contact mobile, contact email or
    /// job title; a phone-like token also matches either mobile's digits.
    pub search: Option<&'a str>,
    pub balances: &'a [CustomerBalance],
    /// `person`, `company` or `unknown`.
    pub entity_type: Option<&'a str>,
    pub customer_group_id: Option<&'a str>,
    /// One customer by id, for a side sheet opened from a link.
    pub party_id: Option<&'a str>,
    /// Custom property filters, and a custom property sort that comes
    /// before `sort`.
    pub custom: &'a CustomRecordQuery,
    pub sort: CustomerSort,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct CustomerRegisterRow {
    #[serde(flatten)]
    pub party: Party,
    /// Still owed on open receivables (money string).
    pub owed: String,
    /// The part of `owed` past its due date (money string).
    pub overdue_amount: String,
    pub balance: CustomerBalance,
    /// Transaction date of the latest posted document, if any.
    pub last_activity_on: Option<chrono::NaiveDate>,
}

#[derive(Debug, Serialize)]
pub struct CustomerRegisterPage {
    pub rows: Vec<CustomerRegisterRow>,
    pub has_more: bool,
    /// Every customer the filters match, across all pages.
    pub total: i64,
}

/// The party columns `map_party` reads, apart from `has_overdue_receivables`,
/// which each register works out its own way.
macro_rules! party_columns {
    () => {
        "p.id, p.display_name, p.is_customer, p.is_supplier, p.notes,
         p.phone, p.email, p.source_context, p.created_at,
         p.legal_name, p.address, p.contact_name, p.entity_type, p.contact_email, p.contact_role,
         p.contact_phone, p.map_url,
         p.extra_phones, p.extra_emails, p.contact_extra_phones, p.contact_extra_emails,
         p.customer_group_id, cg.name AS customer_group_name,
         p.customer_payment_terms_days, p.customer_credit_limit,
         cg.credit_limit AS customer_group_credit_limit,
         COALESCE(p.customer_credit_limit, cg.credit_limit) AS effective_customer_credit_limit,
         p.supplier_payment_terms_days,
         COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
             AS effective_customer_payment_terms_days,
         COALESCE(p.supplier_payment_terms_days, 0)
             AS effective_supplier_payment_terms_days,
         p.is_active, p.updated_at,
         left(pa.sha256, 16) AS avatar_version"
    };
}

/// Every search token (`$2`) must appear in the name, legal name, address,
/// phone, email, contact person, contact mobile, contact email, job title or
/// an extra phone or email; a phone-like token also matches any mobile's digits.
macro_rules! search_match {
    () => {
        "NOT EXISTS (
            SELECT 1 FROM unnest($2::text[]) token
            WHERE strpos(lower(concat_ws(' ', p.display_name, p.legal_name, p.address,
                                         p.phone, p.email, p.contact_name,
                                         p.contact_email, p.contact_role,
                                         p.contact_phone,
                                         array_to_string(p.extra_phones, ' '),
                                         array_to_string(p.extra_emails, ' '),
                                         array_to_string(p.contact_extra_phones, ' '),
                                         array_to_string(p.contact_extra_emails, ' '))),
                          token) = 0
              -- A phone-like word also matches any mobile's digits, so
              -- 55551234 finds +974 5555 1234 (| keeps numbers apart). Its
              -- leading zeros are a local or international dialling prefix
              -- the stored form does not keep, so 055551234 finds it too.
              AND NOT (token ~ '^[0-9+()-]+$'
                       AND ltrim(regexp_replace(token, '[^0-9]', '', 'g'), '0') <> ''
                       AND strpos(regexp_replace(concat_ws('|', p.phone, p.contact_phone,
                                                           array_to_string(p.extra_phones, '|'),
                                                           array_to_string(p.contact_extra_phones, '|')),
                                                 '[^0-9|]', '', 'g'),
                                  ltrim(regexp_replace(token, '[^0-9]', '', 'g'), '0')) > 0))"
    };
}

pub async fn list_customer_register_page(
    pool: &PgPool,
    filter: &CustomerRegisterFilter<'_>,
) -> Result<CustomerRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    if let Some(entity) = filter.entity_type
        && !matches!(entity, "person" | "company" | "unknown")
    {
        return Err(AppError::validation("Choose a valid customer type."));
    }
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let query = sqlx::query(concat!(
        "WITH business AS (
            SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date AS today
         ), listed AS (
            SELECT ",
        party_columns!(),
        ",
                   COALESCE(b.overdue_amount, 0) > 0 AS has_overdue_receivables,
                   COALESCE(b.owed, 0) AS owed,
                   COALESCE(b.overdue_amount, 0) AS overdue_amount,
                   CASE WHEN COALESCE(b.overdue_amount, 0) > 0 THEN 'overdue'
                        WHEN COALESCE(b.owed, 0) > 0 THEN 'owing'
                        ELSE 'settled' END AS balance,
                   a.last_activity_on
            FROM parties p
            LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
            LEFT JOIN party_avatars pa ON pa.party_id = p.id
            -- Balances and activity are read only for the customers the
            -- filters keep, never by grouping the whole ledger.
            -- Owed is the net open balance: receipts and credits on account
            -- offset invoices. Overdue is the past-due invoice balance capped
            -- at what is owed net, so it never exceeds the owed figure and a
            -- customer who owes nothing net is never overdue.
            LEFT JOIN LATERAL (
                SELECT raw.owed,
                       LEAST(COALESCE(raw.past_due, 0), GREATEST(COALESCE(raw.owed, 0), 0))
                           AS overdue_amount
                FROM (
                    SELECT SUM(s.open_amount) AS owed,
                           SUM(s.open_amount) FILTER (
                               WHERE s.open_amount > 0 AND s.due_on < (SELECT today FROM business)
                           ) AS past_due
                    FROM subledger_entries s
                    WHERE s.party_id = p.id AND s.entry_kind = 'receivable'
                ) raw
            ) b ON TRUE
            -- Last seen counts the customer's own posted documents that still
            -- stand: no supplier documents, reversals or reversed documents.
            LEFT JOIN LATERAL (
                SELECT MAX(COALESCE(d.transaction_date,
                                    (d.posted_at AT TIME ZONE business_time_zone())::date)) AS last_activity_on
                FROM documents d
                WHERE d.party_id = p.id
                  AND d.status = 'posted' AND d.posted_at IS NOT NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM documents r
                      WHERE r.originating_document_id = d.id
                        AND r.doc_type = 'reversal' AND r.status = 'posted'
                  )
                  AND d.doc_type IN ('sale', 'sale_return', 'sale_credit_note',
                                     'customer_receipt', 'customer_deposit',
                                     'customer_deposit_refund', 'customer_purchase',
                                     'trade_in_offset', 'warranty_claim')
            ) a ON TRUE
            WHERE p.is_customer AND p.is_active = NOT $1
              AND ",
        search_match!(),
        "
              -- The register shows an unclassified customer as a person, so
              -- the person filter includes them; unknown stays exact.
              AND ($4::text IS NULL OR COALESCE(p.entity_type, 'unknown') = $4
                   OR ($4 = 'person' AND p.entity_type IS NULL))
              AND ($5::text IS NULL OR p.customer_group_id = $5)
              AND ($10::text IS NULL OR p.id = $10)
              AND ",
        crate::custom_property_filter_sql!("p.id", "$11", "$12", "$13"),
        "
         )
         SELECT listed.*, COUNT(*) OVER () AS total_count FROM listed",
        crate::custom_property_sort_join_sql!("listed.id", "$14"),
        "
         WHERE cardinality($3::text[]) = 0 OR balance = ANY($3)
         ORDER BY
            ",
        crate::custom_property_sort_sql!("$15", "$16", "$17"),
        "
            CASE WHEN $6 = 'owed' AND $7 THEN owed END ASC,
            CASE WHEN $6 = 'owed' AND NOT $7 THEN owed END DESC,
            CASE WHEN $6 = 'activity' THEN last_activity_on IS NULL END ASC,
            CASE WHEN $6 = 'activity' AND $7 THEN last_activity_on END ASC,
            CASE WHEN $6 = 'activity' AND NOT $7 THEN last_activity_on END DESC,
            CASE WHEN $6 = 'added' AND $7 THEN created_at END ASC,
            CASE WHEN $6 = 'added' AND NOT $7 THEN created_at END DESC,
            CASE WHEN $6 = 'name' AND NOT $7 THEN lower(display_name) END DESC,
            lower(display_name) ASC,
            id ASC
         LIMIT $8 OFFSET $9"
    ))
    .bind(filter.archived)
    .bind(&tokens)
    .bind(
        filter
            .balances
            .iter()
            .map(|state| state.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(filter.entity_type)
    .bind(filter.customer_group_id)
    .bind(filter.sort.sql_key())
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset)
    .bind(filter.party_id);
    let rows = filter
        .custom
        .bind_filters_and_sort(query)
        .fetch_all(pool)
        .await?;
    let has_more = rows.len() as i64 > filter.limit;
    // A page past the end has no rows to carry the count; it lists nothing.
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(|row| {
            let owed: Decimal = row.try_get("owed")?;
            let overdue_amount: Decimal = row.try_get("overdue_amount")?;
            let balance = CustomerBalance::parse(row.try_get::<&str, _>("balance")?)
                .map_err(|_| AppError::internal())?;
            let last_activity_on = row.try_get("last_activity_on")?;
            Ok(CustomerRegisterRow {
                party: map_party(row)?,
                owed: money_string(owed),
                overdue_amount: money_string(overdue_amount),
                balance,
                last_activity_on,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(CustomerRegisterPage {
        rows,
        has_more,
        total,
    })
}

/// Supplier register order: `name` or `added`, ascending or descending.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SupplierSort {
    /// Sort by when the supplier was added instead of by name.
    pub added: bool,
    pub ascending: bool,
}

impl SupplierSort {
    /// Parses `<name|added>_<asc|desc>`, for example `added_desc`.
    pub fn parse(value: &str) -> Result<Self, AppError> {
        let sort = CustomerSort::parse(value)?;
        match sort.key {
            CustomerSortKey::Name | CustomerSortKey::Added => Ok(Self {
                added: sort.key == CustomerSortKey::Added,
                ascending: sort.ascending,
            }),
            _ => Err(AppError::validation("Choose a valid sort order.")),
        }
    }
}

impl Default for SupplierSort {
    fn default() -> Self {
        Self {
            added: false,
            ascending: true,
        }
    }
}

pub struct SupplierRegisterFilter<'a> {
    /// Archived suppliers instead of active ones.
    pub archived: bool,
    /// Matched like the Customers search.
    pub search: Option<&'a str>,
    /// `person` (also unclassified, as the register shows them) or `company`.
    pub entity_type: Option<&'a str>,
    /// One supplier by id, for a side sheet opened from a link.
    pub party_id: Option<&'a str>,
    /// Custom property filters, and a custom property sort that comes
    /// before `sort`.
    pub custom: &'a CustomRecordQuery,
    pub sort: SupplierSort,
    pub offset: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize)]
pub struct SupplierRegisterPage {
    pub rows: Vec<Party>,
    pub has_more: bool,
    /// Every supplier the filters match, across all pages.
    pub total: i64,
}

pub async fn list_supplier_register_page(
    pool: &PgPool,
    filter: &SupplierRegisterFilter<'_>,
) -> Result<SupplierRegisterPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    if let Some(entity) = filter.entity_type
        && !matches!(entity, "person" | "company")
    {
        return Err(AppError::validation("Choose a valid supplier type."));
    }
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let query = sqlx::query(concat!(
        "SELECT ",
        party_columns!(),
        ",
                EXISTS (
                    SELECT 1 FROM subledger_entries s
                    WHERE s.party_id = p.id AND s.entry_kind = 'receivable'
                      AND s.open_amount > 0
                      AND s.due_on < (now() AT TIME ZONE business_time_zone())::date
                ) AS has_overdue_receivables,
                COUNT(*) OVER () AS total_count
         FROM parties p
         LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
         LEFT JOIN party_avatars pa ON pa.party_id = p.id",
        crate::custom_property_sort_join_sql!("p.id", "$12"),
        "
         WHERE p.is_supplier AND p.is_active = NOT $1
           AND ",
        search_match!(),
        "
           AND ($3::text IS NULL
                OR ($3 = 'company' AND p.entity_type = 'company')
                OR ($3 = 'person' AND p.entity_type IS DISTINCT FROM 'company'))
           AND ($4::text IS NULL OR p.id = $4)
           AND ",
        crate::custom_property_filter_sql!("p.id", "$9", "$10", "$11"),
        "
         ORDER BY
            ",
        crate::custom_property_sort_sql!("$13", "$14", "$15"),
        "
            CASE WHEN $5 AND $6 THEN p.created_at END ASC,
            CASE WHEN $5 AND NOT $6 THEN p.created_at END DESC,
            CASE WHEN NOT $5 AND NOT $6 THEN lower(p.display_name) END DESC,
            lower(p.display_name) ASC,
            p.id ASC
         LIMIT $7 OFFSET $8"
    ))
    .bind(filter.archived)
    .bind(&tokens)
    .bind(filter.entity_type)
    .bind(filter.party_id)
    .bind(filter.sort.added)
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset);
    let rows = filter
        .custom
        .bind_filters_and_sort(query)
        .fetch_all(pool)
        .await?;
    let has_more = rows.len() as i64 > filter.limit;
    // A page past the end has no rows to carry the count; it lists nothing.
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(map_party)
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(SupplierRegisterPage {
        rows,
        has_more,
        total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sort_parses_every_key_and_direction() {
        assert_eq!(
            CustomerSort::parse("owed_desc").unwrap(),
            CustomerSort {
                key: CustomerSortKey::Owed,
                ascending: false
            }
        );
        assert_eq!(
            CustomerSort::parse("activity_asc").unwrap().key,
            CustomerSortKey::Activity
        );
        assert_eq!(
            CustomerSort::parse("added_desc").unwrap().key,
            CustomerSortKey::Added
        );
        assert_eq!(
            CustomerSort::parse("name_asc").unwrap(),
            CustomerSort::default()
        );
        assert!(CustomerSort::parse("total_asc").is_err());
        assert!(CustomerSort::parse("name_up").is_err());
        assert!(CustomerSort::parse("name").is_err());
        assert_eq!(
            SupplierSort::parse("added_desc").unwrap(),
            SupplierSort {
                added: true,
                ascending: false
            }
        );
        assert_eq!(
            SupplierSort::parse("name_asc").unwrap(),
            SupplierSort::default()
        );
        assert!(SupplierSort::parse("owed_desc").is_err());
    }

    #[test]
    fn phone_search_drops_the_dialling_zeros() {
        let sql = search_match!();
        assert_eq!(
            sql.matches("ltrim(regexp_replace(token, '[^0-9]', '', 'g'), '0')")
                .count(),
            2
        );
        assert!(!sql.contains("AND regexp_replace(token, '[^0-9]', '', 'g') <> ''"));
    }

    #[test]
    fn balance_list_drops_blanks_and_repeats() {
        assert_eq!(
            CustomerBalance::parse_list("overdue, owing,,overdue").unwrap(),
            vec![CustomerBalance::Overdue, CustomerBalance::Owing]
        );
        assert!(CustomerBalance::parse_list("paid").is_err());
        assert!(CustomerBalance::parse_list("").unwrap().is_empty());
    }
}

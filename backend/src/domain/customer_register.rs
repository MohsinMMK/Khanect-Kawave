//! The Customers register: one page of customers with what each still owes
//! and when they last did business, filtered and ordered by the server.

use rust_decimal::Decimal;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::money::money_string;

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
}

pub async fn list_customer_register_page(
    pool: &PgPool,
    filter: &CustomerRegisterFilter<'_>,
) -> Result<CustomerRegisterPage, AppError> {
    if !(1..=100).contains(&filter.limit) || !(0..=100_000).contains(&filter.offset) {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    if let Some(entity) = filter.entity_type
        && !matches!(entity, "person" | "company" | "unknown")
    {
        return Err(AppError::validation("Choose a valid customer type."));
    }
    let tokens: Vec<String> = filter
        .search
        .unwrap_or("")
        .split_whitespace()
        .map(str::to_lowercase)
        .collect();
    let rows = sqlx::query(
        "WITH business AS (
            SELECT (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date AS today
         ), balances AS (
            SELECT s.party_id,
                   SUM(s.open_amount) AS owed,
                   COALESCE(SUM(s.open_amount) FILTER (
                       WHERE s.open_amount > 0 AND s.due_on < (SELECT today FROM business)
                   ), 0) AS overdue_amount
            FROM subledger_entries s
            WHERE s.entry_kind = 'receivable'
            GROUP BY s.party_id
         ), activity AS (
            SELECT d.party_id,
                   MAX(COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE 'Asia/Qatar')::date))
                       AS last_activity_on
            FROM documents d
            WHERE d.party_id IS NOT NULL AND d.posted_at IS NOT NULL
            GROUP BY d.party_id
         ), listed AS (
            SELECT p.id, p.display_name, p.is_customer, p.is_supplier, p.notes,
                   p.phone, p.email, p.source_context, p.created_at,
                   p.legal_name, p.address, p.contact_name, p.entity_type, p.contact_email, p.contact_role,
                   p.contact_phone, p.map_url,
                   p.customer_group_id, cg.name AS customer_group_name,
                   p.customer_payment_terms_days, p.customer_credit_limit,
                   cg.credit_limit AS customer_group_credit_limit,
                   COALESCE(p.customer_credit_limit, cg.credit_limit) AS effective_customer_credit_limit,
                   COALESCE(b.overdue_amount, 0) > 0 AS has_overdue_receivables,
                   p.supplier_payment_terms_days,
                   COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
                       AS effective_customer_payment_terms_days,
                   COALESCE(p.supplier_payment_terms_days, 0)
                       AS effective_supplier_payment_terms_days,
                   p.is_active,
                   COALESCE(b.owed, 0) AS owed,
                   COALESCE(b.overdue_amount, 0) AS overdue_amount,
                   CASE WHEN COALESCE(b.overdue_amount, 0) > 0 THEN 'overdue'
                        WHEN COALESCE(b.owed, 0) > 0 THEN 'owing'
                        ELSE 'settled' END AS balance,
                   a.last_activity_on
            FROM parties p
            LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
            LEFT JOIN balances b ON b.party_id = p.id
            LEFT JOIN activity a ON a.party_id = p.id
            WHERE p.is_customer AND p.is_active = NOT $1
              AND NOT EXISTS (
                  SELECT 1 FROM unnest($2::text[]) token
                  WHERE strpos(lower(concat_ws(' ', p.display_name, p.legal_name, p.address,
                                               p.phone, p.email, p.contact_name,
                                               p.contact_email, p.contact_role,
                                               p.contact_phone)), token) = 0
                    -- A phone-like word also matches the phone's digits, so
                    -- 55551234 finds +974 5555 1234.
                    AND NOT (token ~ '^[0-9+()-]+$'
                             AND regexp_replace(token, '[^0-9]', '', 'g') <> ''
                             AND (strpos(regexp_replace(COALESCE(p.phone, ''), '[^0-9]', '', 'g'),
                                         regexp_replace(token, '[^0-9]', '', 'g')) > 0
                                  OR strpos(regexp_replace(COALESCE(p.contact_phone, ''), '[^0-9]', '', 'g'),
                                            regexp_replace(token, '[^0-9]', '', 'g')) > 0)))
              AND ($4::text IS NULL OR COALESCE(p.entity_type, 'unknown') = $4)
              AND ($5::text IS NULL OR p.customer_group_id = $5)
              AND ($10::text IS NULL OR p.id = $10)
         )
         SELECT * FROM listed
         WHERE cardinality($3::text[]) = 0 OR balance = ANY($3)
         ORDER BY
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
         LIMIT $8 OFFSET $9",
    )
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
    .bind(filter.party_id)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > filter.limit;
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
    Ok(CustomerRegisterPage { rows, has_more })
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

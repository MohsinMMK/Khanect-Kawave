//! Café sale facts (migration 0120, owner decision D2): how a table-service
//! sale was served, its table and guests, and an order number the server
//! gives it, 1, 2, 3... for each business date. Captured once inside the
//! sale's posting transaction and frozen by the render seal at commit.
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Transaction};

use crate::error::AppError;

use super::pos_held_carts::{MAX_TABLE_LABEL_CHARS, ORDER_TYPES};

pub const MAX_GUESTS: i32 = 99;

/// What Sell sends for a table-service sale. The order number is never sent;
/// the server gives it when the sale posts.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SaleServiceInput {
    pub order_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guests: Option<i32>,
    /// The delivery channel (0125), for delivery only. Omitted when absent so
    /// existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
}

/// Checked facts: a known order type, a trimmed table of up to 40
/// characters, 1 to 99 guests. A table and guests belong to dine in only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SaleService {
    pub order_type: String,
    pub table_label: Option<String>,
    pub guests: Option<i32>,
    pub channel_id: Option<String>,
}

pub fn clean_sale_service(input: &SaleServiceInput) -> Result<SaleService, AppError> {
    if !ORDER_TYPES.contains(&input.order_type.as_str()) {
        return Err(AppError::validation(
            "Choose dine in, takeaway or delivery.",
        ));
    }
    let table_label = input
        .table_label
        .as_deref()
        .map(str::trim)
        .filter(|table| !table.is_empty());
    if let Some(table) = table_label
        && (table.chars().count() > MAX_TABLE_LABEL_CHARS || table.chars().any(char::is_control))
    {
        return Err(AppError::validation(format!(
            "Use up to {MAX_TABLE_LABEL_CHARS} characters for the table."
        )));
    }
    if let Some(guests) = input.guests
        && !(1..=MAX_GUESTS).contains(&guests)
    {
        return Err(AppError::validation(format!(
            "Enter 1 to {MAX_GUESTS} guests."
        )));
    }
    if input.order_type != "dine_in" && (table_label.is_some() || input.guests.is_some()) {
        return Err(AppError::validation(
            "A table and guests belong to dine in.",
        ));
    }
    let channel_id = input
        .channel_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty());
    super::working_state::optional_id(
        channel_id,
        "channel_id",
        super::working_state::MAX_ID_CHARS,
    )?;
    if channel_id.is_some() && input.order_type != "delivery" {
        return Err(AppError::validation(
            "A delivery channel belongs to delivery orders.",
        ));
    }
    Ok(SaleService {
        order_type: input.order_type.clone(),
        table_label: table_label.map(str::to_string),
        guests: input.guests,
        channel_id: channel_id.map(str::to_string),
    })
}

/// Order facts belong to table service; while it is off a sale may not carry them.
pub async fn require_table_service_tx(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    let enabled: bool =
        sqlx::query_scalar("SELECT capability_table_service FROM shop_settings WHERE id=1")
            .fetch_one(&mut **tx)
            .await?;
    if enabled {
        Ok(())
    } else {
        Err(AppError::validation(
            "Tables are turned off. Remove the order type, or turn on Tables and kitchen tickets in Settings.",
        ))
    }
}

/// Records the facts on the issued, still unsealed sale with the next order
/// number of `business_date`, or with the number a held order took at its
/// first kitchen send (0121), which keeps that number's date. The counter row
/// stays locked until commit, so concurrent sales of one date get distinct
/// numbers.
pub async fn capture_sale_service_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    business_date: NaiveDate,
    service: &SaleService,
    held_number: Option<(NaiveDate, i32)>,
) -> Result<i32, AppError> {
    let (business_date, order_number) = match held_number {
        Some(held) => held,
        None => (
            business_date,
            super::kitchen::next_order_number_tx(tx, business_date).await?,
        ),
    };
    sqlx::query(
        "INSERT INTO document_issue_service_facts
            (document_id, business_date, order_number, order_type, table_label, guests)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(document_id)
    .bind(business_date)
    .bind(order_number)
    .bind(&service.order_type)
    .bind(&service.table_label)
    .bind(service.guests)
    .execute(&mut **tx)
    .await?;
    Ok(order_number)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(order_type: &str, table: Option<&str>, guests: Option<i32>) -> SaleServiceInput {
        SaleServiceInput {
            order_type: order_type.into(),
            table_label: table.map(str::to_string),
            guests,
            channel_id: None,
        }
    }

    #[test]
    fn a_channel_belongs_to_delivery() {
        let mut delivery = input("delivery", None, None);
        delivery.channel_id = Some(" channel-1 ".into());
        assert_eq!(
            clean_sale_service(&delivery).unwrap().channel_id.as_deref(),
            Some("channel-1")
        );
        let mut takeaway = input("takeaway", None, None);
        takeaway.channel_id = Some("channel-1".into());
        assert!(clean_sale_service(&takeaway).is_err());
        takeaway.channel_id = Some("  ".into());
        assert_eq!(clean_sale_service(&takeaway).unwrap().channel_id, None);
    }

    #[test]
    fn service_facts_are_checked_and_trimmed() {
        let clean = clean_sale_service(&input("dine_in", Some("  4 "), Some(2))).unwrap();
        assert_eq!(clean.table_label.as_deref(), Some("4"));
        assert_eq!(clean.guests, Some(2));
        let blank = clean_sale_service(&input("dine_in", Some("  "), None)).unwrap();
        assert_eq!(blank.table_label, None);
        assert!(clean_sale_service(&input("takeaway", None, None)).is_ok());
        assert!(clean_sale_service(&input("delivery", None, None)).is_ok());
        assert!(clean_sale_service(&input("pickup", None, None)).is_err());
        assert!(clean_sale_service(&input("takeaway", Some("4"), None)).is_err());
        assert!(clean_sale_service(&input("delivery", None, Some(2))).is_err());
        assert!(clean_sale_service(&input("dine_in", None, Some(0))).is_err());
        assert!(clean_sale_service(&input("dine_in", None, Some(100))).is_err());
        assert!(clean_sale_service(&input("dine_in", Some(&"x".repeat(41)), None)).is_err());
        assert!(clean_sale_service(&input("dine_in", Some("4\u{7}"), None)).is_err());
    }

    #[test]
    fn service_input_is_strict_and_omits_absent_members() {
        let json = serde_json::to_string(&input("takeaway", None, None)).unwrap();
        assert_eq!(json, r#"{"order_type":"takeaway"}"#);
        assert!(
            serde_json::from_str::<SaleServiceInput>(
                r#"{"order_type":"dine_in","order_number":3}"#
            )
            .is_err()
        );
    }
}

//! Helpers shared by the two kinds of server-saved, non-posting working state:
//! invoice drafts (`invoice_drafts.rs`) and POS held carts
//! (`pos_held_carts.rs`). Both accept incomplete content, validate syntax only
//! and keep their own error codes, tables and audit entity names.
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use sqlx::{Postgres, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{parse_money_uncapped, parse_quantity_uncapped, round_money};

pub(crate) const MAX_REASON_CHARS: usize = 500;
pub(crate) const MAX_ID_CHARS: usize = 128;
pub(crate) const MAX_CLIENT_LINE_ID_CHARS: usize = 64;
pub(crate) const MAX_SEARCH_CHARS: usize = 120;

pub(crate) fn bounded_text(
    value: Option<&str>,
    field: &str,
    max_chars: usize,
    multiline: bool,
) -> Result<(), AppError> {
    let Some(value) = value else {
        return Ok(());
    };
    let control = value
        .chars()
        .any(|c| c.is_control() && !(multiline && matches!(c, '\n' | '\r' | '\t')));
    if value.chars().count() > max_chars || control {
        return Err(AppError::validation(format!(
            "The {field} must be at most {max_chars} characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(())
}

pub(crate) fn optional_id(
    value: Option<&str>,
    field: &str,
    max_chars: usize,
) -> Result<(), AppError> {
    if let Some(value) = value
        && (value.trim().is_empty()
            || value.len() > max_chars
            || value.chars().any(char::is_control))
    {
        return Err(AppError::validation(format!(
            "The {field} is not valid. Reload and try again.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(())
}

/// The ids a saved line may point at: device, variant, service and pack.
pub(crate) fn optional_line_ids(
    device_id: Option<&str>,
    variant_id: Option<&str>,
    service_id: Option<&str>,
    pack_version_id: Option<&str>,
) -> Result<(), AppError> {
    for (value, field) in [
        (device_id, "device_id"),
        (variant_id, "variant_id"),
        (service_id, "service_id"),
        (pack_version_id, "pack_version_id"),
    ] {
        optional_id(value, field, MAX_ID_CHARS)?;
    }
    Ok(())
}

pub(crate) fn optional_money(
    value: Option<&str>,
    field: &str,
) -> Result<Option<Decimal>, AppError> {
    value
        .map(|text| {
            parse_money_uncapped(text)
                .ok()
                .filter(|amount| *amount >= Decimal::ZERO)
                .ok_or_else(|| {
                    AppError::validation(format!(
                        "The {field} must be an amount of 0 or more with {places}.",
                        field = crate::error::field_label(field),
                        places = crate::money::decimal_places_rule()
                    ))
                })
        })
        .transpose()
}

pub(crate) fn optional_quantity(value: Option<&str>) -> Result<Option<Decimal>, AppError> {
    value
        .map(|text| {
            parse_quantity_uncapped(text)
                .ok()
                .filter(|quantity| *quantity >= Decimal::ZERO)
                .ok_or_else(|| {
                    AppError::validation(
                        "Enter a quantity of 0 or more with at most 4 decimal places.",
                    )
                })
        })
        .transpose()
}

/// A saved line discount percent: 0 or more, two decimal places in every
/// currency.
pub(crate) fn optional_percent(value: Option<&str>) -> Result<Option<Decimal>, AppError> {
    value
        .map(|text| {
            crate::money::parse_percent(text)
                .ok()
                .filter(|percent| *percent >= Decimal::ZERO)
                .ok_or_else(|| {
                    AppError::validation(
                        "The discount percent must be 0 or more with at most 2 decimal places.",
                    )
                })
        })
        .transpose()
}

/// A saved line discount may be zero while editing; posting requires > 0.
pub(crate) fn validate_line_discount(
    discount_amount: Option<&str>,
    discount_percent: Option<&str>,
) -> Result<(), AppError> {
    if discount_amount.is_some() && discount_percent.is_some() {
        return Err(AppError::validation(
            "Give a line discount as an amount or a percentage, not both.",
        ));
    }
    optional_money(discount_amount, "discount_amount")?;
    if optional_percent(discount_percent)?.is_some_and(|percent| percent > Decimal::ONE_HUNDRED) {
        return Err(AppError::validation("A discount cannot be more than 100%."));
    }
    Ok(())
}

/// A line amount or running estimate must be computable without Decimal
/// overflow and fit the stored `estimated_gross` money column (0075 drafts,
/// 0082 held carts, both scaled to the shop's minor units by 0092);
/// otherwise the content is refused with the caller's `too_large` error.
pub(crate) fn bounded_amount(
    amount: Option<Decimal>,
    too_large: fn() -> AppError,
) -> Result<Decimal, AppError> {
    amount
        .filter(|value| *value <= crate::money::max_column_money())
        .ok_or_else(too_large)
}

/// Adds one line to the running register estimate. The estimate stays known
/// only while every line is identified and has a quantity and a price.
pub(crate) fn add_line_estimate(
    gross: Option<Decimal>,
    identified: bool,
    quantity: Option<Decimal>,
    unit_price: Option<Decimal>,
    too_large: fn() -> AppError,
) -> Result<Option<Decimal>, AppError> {
    let line_amount = match (quantity, unit_price) {
        (Some(quantity), Some(price)) => Some(bounded_amount(
            quantity.checked_mul(price).map(round_money),
            too_large,
        )?),
        _ => None,
    };
    Ok(match (gross, identified, line_amount) {
        (Some(total), true, Some(amount)) => {
            Some(bounded_amount(total.checked_add(amount), too_large)?)
        }
        _ => None,
    })
}

pub(crate) fn timestamp(value: DateTime<Utc>) -> String {
    value.to_rfc3339()
}

/// Register cursor `<updated_at RFC 3339>~<id>`.
pub(crate) fn parse_cursor(value: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let invalid =
        || AppError::validation("The list could not be loaded further. Reload and try again.");
    let (time, id) = value
        .rsplit_once('~')
        .filter(|(_, id)| !id.is_empty() && id.len() <= MAX_ID_CHARS)
        .ok_or_else(invalid)?;
    optional_id(Some(id), "cursor id", MAX_ID_CHARS).map_err(|_| invalid())?;
    let time = DateTime::parse_from_rfc3339(time)
        .map_err(|_| invalid())?
        .with_timezone(&Utc);
    Ok((time, id.to_string()))
}

/// Only create, discard and consume are audited; autosave updates are not.
pub(crate) async fn audit_tx(
    tx: &mut Transaction<'_, Postgres>,
    entity_type: &'static str,
    actor_id: &str,
    action: &str,
    id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(entity_type)
    .bind(id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn too_large() -> AppError {
        AppError::validation("too large")
    }

    #[test]
    fn cursor_round_trips_and_rejects_bad_ids() {
        let (time, id) = parse_cursor("2026-10-08T09:30:00.123456+00:00~row-1").unwrap();
        assert_eq!(id, "row-1");
        assert_eq!(timestamp(time), "2026-10-08T09:30:00.123456+00:00");
        for bad in [
            "",
            "no-separator",
            "2026-10-08T09:30:00Z~",
            "not-a-time~row-1",
            "2026-10-08T09:30:00Z~ ",
            "2026-10-08T09:30:00Z~row\u{7}",
        ] {
            assert!(parse_cursor(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn line_estimate_needs_every_line_identified_and_priced() {
        let two = Some(Decimal::new(2, 0));
        let price = Some(Decimal::new(1050, 2));
        let gross = add_line_estimate(Some(Decimal::ZERO), true, two, price, too_large).unwrap();
        assert_eq!(gross, Some(Decimal::new(2100, 2)));
        assert_eq!(
            add_line_estimate(gross, false, two, price, too_large).unwrap(),
            None
        );
        assert_eq!(
            add_line_estimate(gross, true, two, None, too_large).unwrap(),
            None
        );
        assert_eq!(
            add_line_estimate(None, true, two, price, too_large).unwrap(),
            None
        );
        assert!(add_line_estimate(Some(Decimal::MAX), true, two, price, too_large).is_err());
    }

    #[test]
    fn line_discount_is_amount_or_percent_up_to_100() {
        assert!(validate_line_discount(Some("1.00"), None).is_ok());
        assert!(validate_line_discount(None, Some("100")).is_ok());
        assert!(validate_line_discount(Some("1.00"), Some("5")).is_err());
        assert!(validate_line_discount(None, Some("100.01")).is_err());
        assert!(validate_line_discount(Some("-1"), None).is_err());
    }
}

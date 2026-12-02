//! Tips and service charge (migration 0122, owner decision D4). A direct sale
//! may carry the shop's service charge, a set percentage of the items after
//! discount, and a tip the customer adds. Each is a `charge` document line,
//! so the payments add up to the sale total as before. The service charge is
//! the shop's income; a tip is owed to staff until it is paid out from the
//! till. The rate is frozen on the sale's line, so a later change in
//! Settings never changes an issued sale.
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::money::{checked_percent_amount, parse_percent, percent_string};

use super::ledger::{insert_document_line_snapshot, parse_money_field};
use super::sale_service::SaleService;
use super::working_state::audit_tx;

/// The highest service charge a shop may set, in percent.
pub const SERVICE_CHARGE_MAX_PERCENT: i64 = 50;

/// What Sell sends: whether the shop's service charge applies, and the tip.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SaleChargesInput {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub service_charge: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tip_amount: Option<String>,
}

/// Checked charges at the shop's money scale. Zero amounts are left out.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SaleCharges {
    /// Amount and the frozen percent.
    pub service_charge: Option<(Decimal, Decimal)>,
    pub tip: Option<Decimal>,
}

impl SaleCharges {
    pub fn total(&self) -> Decimal {
        self.service_charge
            .map(|(amount, _)| amount)
            .unwrap_or_default()
            + self.tip.unwrap_or_default()
    }
}

/// The shop's service charge as Settings shows it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ServiceChargeSettings {
    /// Null is off; otherwise a percent above 0 and at most 50.
    pub percent: Option<String>,
    /// When on, only dine-in orders carry it.
    pub dine_in_only: bool,
}

async fn load_service_charge_tx(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<(Option<Decimal>, bool), AppError> {
    let row = sqlx::query(
        "SELECT service_charge_percent, service_charge_dine_in_only
         FROM shop_settings WHERE id = 1",
    )
    .fetch_one(&mut **tx)
    .await?;
    Ok((
        row.try_get("service_charge_percent")?,
        row.try_get("service_charge_dine_in_only")?,
    ))
}

/// Checks the charges of a sale whose items come to `items_net` (after
/// discount). `direct` is false for accepted-order fulfillment, which never
/// carries charges.
pub async fn price_sale_charges_tx(
    tx: &mut Transaction<'_, Postgres>,
    input: Option<&SaleChargesInput>,
    service: Option<&SaleService>,
    items_net: Decimal,
    direct: bool,
) -> Result<SaleCharges, AppError> {
    let Some(input) = input else {
        return Ok(SaleCharges::default());
    };
    if !direct && (input.service_charge || input.tip_amount.is_some()) {
        return Err(AppError::validation(
            "A tip and a service charge can only be added to a direct sale.",
        ));
    }
    let tip = match input.tip_amount.as_deref() {
        None => None,
        Some(value) => {
            let tip = parse_money_field(value, "tip_amount")?;
            if tip < Decimal::ZERO {
                return Err(AppError::validation("Enter a tip of zero or more."));
            }
            (tip > Decimal::ZERO).then_some(tip)
        }
    };
    let service_charge = if input.service_charge {
        let service = service.ok_or_else(|| {
            AppError::validation("Choose dine in, takeaway or delivery for a service charge.")
        })?;
        let (percent, dine_in_only) = load_service_charge_tx(tx).await?;
        let percent = percent.ok_or_else(|| {
            AppError::validation(
                "The service charge is turned off. Remove it, or set it in Settings.",
            )
        })?;
        if dine_in_only && service.order_type != "dine_in" {
            return Err(AppError::validation(
                "The service charge is for dine-in orders only.",
            ));
        }
        let amount = checked_percent_amount(items_net, percent)
            .ok_or_else(|| AppError::validation("The service charge is too large."))?;
        (amount > Decimal::ZERO).then_some((amount, percent))
    } else {
        None
    };
    Ok(SaleCharges {
        service_charge,
        tip,
    })
}

/// Adds the charge lines after the sale's other lines and returns the next
/// line number.
pub async fn insert_charge_lines_tx(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    mut line_no: i32,
    charges: &SaleCharges,
) -> Result<i32, AppError> {
    if let Some((amount, percent)) = charges.service_charge {
        line_no += 1;
        insert_document_line_snapshot(
            tx,
            document_id,
            line_no,
            "charge",
            None,
            None,
            None,
            Decimal::ONE,
            amount,
            None,
            amount,
            "service_charge",
            Some(json!({"charge": "service_charge", "percent": percent_string(percent)})),
        )
        .await?;
    }
    if let Some(tip) = charges.tip {
        line_no += 1;
        insert_document_line_snapshot(
            tx,
            document_id,
            line_no,
            "charge",
            None,
            None,
            None,
            Decimal::ONE,
            tip,
            None,
            tip,
            "tip",
            Some(json!({"charge": "tip"})),
        )
        .await?;
    }
    Ok(line_no)
}

/// Saves the shop's service charge. A blank or absent percent turns it off.
pub async fn update_service_charge(
    pool: &PgPool,
    actor_id: &str,
    write: ServiceChargeSettings,
) -> Result<super::settings::ShopSettings, AppError> {
    let percent = match write.percent.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(value) => {
            let percent = parse_percent(value).map_err(|_| {
                AppError::validation("Enter the service charge as a percent, like 10.")
            })?;
            if percent <= Decimal::ZERO || percent > Decimal::from(SERVICE_CHARGE_MAX_PERCENT) {
                return Err(AppError::validation(format!(
                    "Enter a service charge above 0 and at most {SERVICE_CHARGE_MAX_PERCENT}%."
                )));
            }
            Some(percent)
        }
    };
    let mut tx = pool.begin().await?;
    sqlx::query(
        "UPDATE shop_settings
         SET service_charge_percent = $1, service_charge_dine_in_only = $2, updated_at = now()
         WHERE id = 1",
    )
    .bind(percent)
    .bind(write.dine_in_only)
    .execute(&mut *tx)
    .await?;
    let saved = ServiceChargeSettings {
        percent: percent.map(percent_string),
        dine_in_only: write.dine_in_only,
    };
    audit_tx(
        &mut tx,
        "shop_settings",
        actor_id,
        "settings.service_charge",
        "1",
        json!({"percent": saved.percent, "dine_in_only": saved.dine_in_only}),
    )
    .await?;
    tx.commit().await?;
    super::settings::get_settings(pool).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn charges_total_adds_both() {
        let charges = SaleCharges {
            service_charge: Some((Decimal::new(250, 2), Decimal::new(10, 0))),
            tip: Some(Decimal::new(500, 2)),
        };
        assert_eq!(charges.total(), Decimal::new(750, 2));
        assert_eq!(SaleCharges::default().total(), Decimal::ZERO);
    }

    #[test]
    fn empty_input_serializes_to_nothing() {
        let input = SaleChargesInput::default();
        assert_eq!(serde_json::to_value(&input).unwrap(), json!({}));
        let input = SaleChargesInput {
            service_charge: true,
            tip_amount: Some("5".into()),
        };
        assert_eq!(
            serde_json::to_value(&input).unwrap(),
            json!({"service_charge": true, "tip_amount": "5"})
        );
    }
}

use rust_decimal::Decimal;

use crate::money::{MoneyError, QUANTITY_SCALE, round_money};

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum CostError {
    #[error("quantity cannot be negative")]
    NegativeQuantity,
    #[error("weighted average is undefined for zero quantity")]
    ZeroQuantity,
    #[error(transparent)]
    Money(#[from] MoneyError),
}

/// Moving weighted average for quantity-tracked accessories.
/// Provisional implementation policy: review before real business use.
/// Does not recost historical layers.
pub fn moving_weighted_average(
    qty_on_hand: Decimal,
    value_on_hand: Decimal,
    qty_in: Decimal,
    unit_cost_in: Decimal,
) -> Result<(Decimal, Decimal, Decimal), CostError> {
    if qty_on_hand < Decimal::ZERO || qty_in < Decimal::ZERO {
        return Err(CostError::NegativeQuantity);
    }
    let inbound_value = round_money(qty_in * unit_cost_in);
    moving_weighted_average_with_value(qty_on_hand, value_on_hand, qty_in, inbound_value)
}

/// Moving weighted average when inbound document value is already known.
/// Use this for pack conversions so `qty × rounded unit cost` cannot drop cents.
pub fn moving_weighted_average_with_value(
    qty_on_hand: Decimal,
    value_on_hand: Decimal,
    qty_in: Decimal,
    inbound_value: Decimal,
) -> Result<(Decimal, Decimal, Decimal), CostError> {
    if qty_on_hand < Decimal::ZERO || qty_in < Decimal::ZERO {
        return Err(CostError::NegativeQuantity);
    }
    let new_qty = (qty_on_hand + qty_in).round_dp(QUANTITY_SCALE);
    let new_value = round_money(value_on_hand + inbound_value);
    if new_qty.is_zero() {
        return Err(CostError::ZeroQuantity);
    }
    let new_avg = round_money(new_value / new_qty);
    Ok((new_qty, new_value, new_avg))
}

/// Specific identification: device cost stays with the device. No averaging.
pub fn device_specific_cost(acquisition_cost: Decimal) -> Decimal {
    round_money(acquisition_cost)
}

/// Value to remove from the accessory pool for an issue.
/// When the issue exhausts on-hand quantity, use remaining aggregate value so
/// rounded average cannot leave a quantity-0 residual. Partial issues are
/// likewise bounded by the remaining pool value: a cent-rounded average can
/// otherwise over-allocate (3 units worth QAR0.05 at average QAR0.02 would
/// issue QAR0.06 for 2.9 units) and drive the leftover quantity negative.
/// Capping leaves the remainder at zero value, which final depletion then
/// exhausts exactly.
pub fn accessory_issue_value(
    qty_out: Decimal,
    qty_on_hand: Decimal,
    value_on_hand: Decimal,
    average: Decimal,
) -> Result<Decimal, CostError> {
    if qty_out < Decimal::ZERO || qty_on_hand < Decimal::ZERO {
        return Err(CostError::NegativeQuantity);
    }
    if qty_out > qty_on_hand {
        return Err(CostError::NegativeQuantity);
    }
    if qty_out == qty_on_hand {
        return Ok(round_money(value_on_hand));
    }
    let pro_rata = round_money(qty_out * average);
    Ok(pro_rata.min(round_money(value_on_hand)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    fn d(value: &str) -> Decimal {
        Decimal::from_str(value).unwrap()
    }

    #[test]
    fn averages_inbound_quantity() {
        let (qty, value, avg) =
            moving_weighted_average(d("2"), d("200.00"), d("2"), d("150.00")).unwrap();
        assert_eq!(crate::money::quantity_string(qty), "4.0000");
        assert_eq!(crate::money::money_string(value), "500.00");
        assert_eq!(crate::money::money_string(avg), "125.00");
    }

    #[test]
    fn pack_inbound_value_preserves_document_cents() {
        let (qty, value, avg) =
            moving_weighted_average_with_value(d("0"), d("0.00"), d("24"), d("200.00")).unwrap();
        assert_eq!(crate::money::quantity_string(qty), "24.0000");
        assert_eq!(crate::money::money_string(value), "200.00");
        assert_eq!(crate::money::money_string(avg), "8.33");
    }

    #[test]
    fn device_cost_is_not_averaged() {
        assert_eq!(
            crate::money::money_string(device_specific_cost(d("1999.5"))),
            "1999.50"
        );
    }

    #[test]
    fn full_depletion_uses_remaining_value_not_rounded_average() {
        let qty = d("3");
        let value = d("1.04");
        let avg = round_money(value / qty);
        assert_eq!(crate::money::money_string(avg), "0.35");
        let issued = accessory_issue_value(qty, qty, value, avg).unwrap();
        assert_eq!(crate::money::money_string(issued), "1.04");
        let rounded_product = round_money(qty * avg);
        assert_eq!(crate::money::money_string(rounded_product), "1.05");
    }

    #[test]
    fn partial_issue_never_exceeds_remaining_pool_value() {
        // 3 units worth 0.05 at rounded average 0.02: unbounded pro-rata
        // would issue 0.06 for 2.9 units, leaving 0.1 units at negative 0.01.
        let issued = accessory_issue_value(d("2.9"), d("3"), d("0.05"), d("0.02")).unwrap();
        assert_eq!(crate::money::money_string(issued), "0.05");
        // Ordinary partial issues are unaffected by the bound.
        let ordinary = accessory_issue_value(d("1"), d("10"), d("50.00"), d("5.00")).unwrap();
        assert_eq!(crate::money::money_string(ordinary), "5.00");
    }
}

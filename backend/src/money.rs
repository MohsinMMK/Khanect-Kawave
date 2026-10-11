use rust_decimal::Decimal;
use serde::de::{self, Visitor};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;

pub const MONEY_SCALE: u32 = 2;
pub const QUANTITY_SCALE: u32 = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum MoneyError {
    #[error("invalid decimal string")]
    Invalid,
    #[error("amount has more than {0} decimal places")]
    Scale(u32),
    #[error("amount is too large")]
    TooLarge,
}

/// Largest accepted money magnitude: under one trillion QAR. Keeps line math and sums
/// inside both `Decimal` and the `NUMERIC(20, 2)` columns for realistic documents.
pub fn max_money() -> Decimal {
    Decimal::from_i128_with_scale(99_999_999_999_999, 2)
}

/// Largest accepted quantity magnitude: under one hundred million units.
pub fn max_quantity() -> Decimal {
    Decimal::from_i128_with_scale(999_999_999_999, 4)
}

/// Largest value the `NUMERIC(20, 2)` money columns can hold.
fn max_column_money() -> Decimal {
    Decimal::from_i128_with_scale(99_999_999_999_999_999_999, 2)
}

/// `quantity * unit_price` rounded to money, or `None` when the product overflows
/// `Decimal` or no longer fits a money column. Never panics.
pub fn checked_line_amount(quantity: Decimal, unit_price: Decimal) -> Option<Decimal> {
    let amount = round_money(quantity.checked_mul(unit_price)?);
    (amount.abs() <= max_column_money()).then_some(amount)
}

/// `base * percent / 100` rounded to money, with the same overflow rules.
pub fn checked_percent_amount(base: Decimal, percent: Decimal) -> Option<Decimal> {
    let amount = round_money(
        base.checked_mul(percent)?
            .checked_div(Decimal::ONE_HUNDRED)?,
    );
    (amount.abs() <= max_column_money()).then_some(amount)
}

/// Money parse without the posting magnitude cap, for server-saved working state
/// (drafts, held sales) that bounds its own estimates and is fully revalidated, with
/// the capped parser, when it posts.
pub fn parse_money_uncapped(value: &str) -> Result<Decimal, MoneyError> {
    parse_decimal_scale(value, MONEY_SCALE)
}

/// Quantity counterpart of [`parse_money_uncapped`].
pub fn parse_quantity_uncapped(value: &str) -> Result<Decimal, MoneyError> {
    parse_decimal_scale(value, QUANTITY_SCALE)
}

/// Parse money from a decimal string. Rejects extra fractional digits instead of silent rounding.
pub fn parse_money(value: &str) -> Result<Decimal, MoneyError> {
    let parsed = parse_decimal_scale(value, MONEY_SCALE)?;
    if parsed.abs() > max_money() {
        return Err(MoneyError::TooLarge);
    }
    Ok(parsed)
}

pub fn parse_quantity(value: &str) -> Result<Decimal, MoneyError> {
    let parsed = parse_decimal_scale(value, QUANTITY_SCALE)?;
    if parsed.abs() > max_quantity() {
        return Err(MoneyError::TooLarge);
    }
    Ok(parsed)
}

pub fn parse_decimal_scale(value: &str, scale: u32) -> Result<Decimal, MoneyError> {
    let parsed = Decimal::from_str(value.trim()).map_err(|_| MoneyError::Invalid)?;
    if parsed.scale() > scale {
        return Err(MoneyError::Scale(scale));
    }
    Ok(parsed.round_dp(scale))
}

/// Half away from zero at money scale. Explicit QAR rounding.
pub fn round_money(value: Decimal) -> Decimal {
    value.round_dp_with_strategy(
        MONEY_SCALE,
        rust_decimal::RoundingStrategy::MidpointAwayFromZero,
    )
}

pub fn money_string(value: Decimal) -> String {
    let mut rounded = round_money(value);
    rounded.rescale(MONEY_SCALE);
    rounded.to_string()
}

pub fn quantity_string(value: Decimal) -> String {
    let mut value = value.round_dp(QUANTITY_SCALE);
    value.rescale(QUANTITY_SCALE);
    value.to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Money(Decimal);

impl Money {
    pub fn from_decimal(value: Decimal) -> Result<Self, MoneyError> {
        if value.scale() > MONEY_SCALE {
            return Err(MoneyError::Scale(MONEY_SCALE));
        }
        Ok(Self(value.round_dp(MONEY_SCALE)))
    }

    pub fn parse(value: &str) -> Result<Self, MoneyError> {
        Ok(Self(parse_money(value)?))
    }

    pub fn amount(self) -> Decimal {
        self.0
    }
}

impl Serialize for Money {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&money_string(self.0))
    }
}

impl<'de> Deserialize<'de> for Money {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_str(MoneyVisitor)
    }
}

struct MoneyVisitor;

impl Visitor<'_> for MoneyVisitor {
    type Value = Money;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("a decimal string")
    }

    fn visit_str<E: de::Error>(self, value: &str) -> Result<Self::Value, E> {
        Money::parse(value).map_err(E::custom)
    }

    fn visit_string<E: de::Error>(self, value: String) -> Result<Self::Value, E> {
        self.visit_str(&value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_two_decimal_money() {
        assert_eq!(money_string(parse_money("12.50").unwrap()), "12.50");
        assert_eq!(money_string(parse_money("12.5").unwrap()), "12.50");
        assert_eq!(money_string(parse_money("12").unwrap()), "12.00");
    }

    #[test]
    fn rejects_excess_scale_instead_of_silent_round() {
        assert_eq!(parse_money("12.505"), Err(MoneyError::Scale(2)));
    }

    #[test]
    fn rejects_money_and_quantity_beyond_the_cap() {
        assert!(parse_money("999999999999.99").is_ok());
        assert_eq!(parse_money("1000000000000.00"), Err(MoneyError::TooLarge));
        assert_eq!(parse_money("-1000000000000"), Err(MoneyError::TooLarge));
        assert_eq!(
            parse_money("79228162514264337593543950335"),
            Err(MoneyError::TooLarge)
        );
        assert!(parse_quantity("99999999.9999").is_ok());
        assert_eq!(parse_quantity("100000000"), Err(MoneyError::TooLarge));
    }

    #[test]
    fn line_math_reports_overflow_instead_of_panicking() {
        let huge = Decimal::MAX;
        assert_eq!(checked_line_amount(huge, huge), None);
        assert_eq!(checked_percent_amount(huge, huge), None);
        let qty = parse_quantity("99999999.9999").unwrap();
        let price = parse_money("999999999999.99").unwrap();
        assert_eq!(checked_line_amount(qty, price), None);
        assert_eq!(
            checked_line_amount(parse_quantity("2").unwrap(), parse_money("1.25").unwrap()),
            Some(parse_money("2.50").unwrap())
        );
        assert_eq!(
            checked_percent_amount(parse_money("200").unwrap(), parse_money("12.5").unwrap()),
            Some(parse_money("25").unwrap())
        );
    }

    #[test]
    fn json_money_is_string_not_number() {
        let money = Money::parse("10.00").unwrap();
        assert_eq!(serde_json::to_string(&money).unwrap(), "\"10.00\"");
        assert!(serde_json::from_str::<Money>("10").is_err());
        assert_eq!(serde_json::from_str::<Money>("\"10.00\"").unwrap(), money);
    }

    #[test]
    fn midpoint_rounds_away_from_zero() {
        let value = Decimal::from_str("1.225").unwrap();
        assert_eq!(money_string(round_money(value)), "1.23");
        let negative = Decimal::from_str("-1.225").unwrap();
        assert_eq!(money_string(round_money(negative)), "-1.23");
    }
}

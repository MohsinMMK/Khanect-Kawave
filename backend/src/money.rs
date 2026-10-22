use rust_decimal::Decimal;
use serde::de::{self, Visitor};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::cell::Cell;
use std::fmt;
use std::future::Future;
use std::str::FromStr;

/// Minor units of QAR, and of any shop whose book scale is not known in the
/// current task. Each shop keeps money at its currency's minor units
/// (`shop_settings.money_scale`, migration 0092): 0, 2 or 3.
pub const DEFAULT_MONEY_SCALE: u32 = 2;
pub const QUANTITY_SCALE: u32 = 4;
/// Percentages keep two decimal places whatever the currency.
pub const PERCENT_SCALE: u32 = 2;

/// The shop's book currency (ISO 4217) and its minor units, fixed after the
/// first posting (`shop_settings.base_currency` / `money_scale`, 0092).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Book {
    currency: [u8; 3],
    scale: u32,
}

impl Book {
    pub const QATAR: Self = Self {
        currency: *b"QAR",
        scale: DEFAULT_MONEY_SCALE,
    };

    /// A book from stored settings; anything malformed reads as Qatar.
    pub fn new(currency: &str, scale: i32) -> Self {
        match (
            <[u8; 3]>::try_from(currency.as_bytes()),
            u32::try_from(scale),
        ) {
            (Ok(code), Ok(scale)) if code.iter().all(u8::is_ascii_uppercase) && scale <= 3 => {
                Self {
                    currency: code,
                    scale,
                }
            }
            _ => Self::QATAR,
        }
    }

    pub fn currency(&self) -> &str {
        std::str::from_utf8(&self.currency).unwrap_or("QAR")
    }

    pub fn scale(&self) -> u32 {
        self.scale
    }
}

tokio::task_local! {
    /// The current shop's book. Every request runs inside [`book_scope`] and
    /// authentication (or a public link's business) fills it; background work
    /// for one business uses [`with_book`].
    static BOOK: Cell<Option<Book>>;
}

/// The current shop's book; Qatar outside a scope or before sign-in.
pub fn current_book() -> Book {
    BOOK.try_with(Cell::get)
        .ok()
        .flatten()
        .unwrap_or(Book::QATAR)
}

/// The current shop's minor units; [`DEFAULT_MONEY_SCALE`] outside a scope.
pub fn money_scale() -> u32 {
    current_book().scale()
}

/// The current shop's currency code, for messages and labels.
pub fn book_currency() -> String {
    current_book().currency().to_owned()
}

/// Records the shop's book for the rest of this request. Returns false when
/// the task has no scope (the value is then ignored).
pub fn set_book(book: Book) -> bool {
    BOOK.try_with(|cell| cell.set(Some(book))).is_ok()
}

/// Reads a business's book from its pinned schema.
pub async fn load_book<'e, E>(executor: E) -> Result<Book, sqlx::Error>
where
    E: sqlx::PgExecutor<'e>,
{
    let (currency, scale): (String, i32) =
        sqlx::query_as("SELECT business_currency(), business_money_scale()")
            .fetch_one(executor)
            .await?;
    Ok(Book::new(&currency, scale))
}

/// Runs work for one business in that business's book.
pub async fn with_book<F: Future>(book: Book, work: F) -> F::Output {
    BOOK.scope(Cell::new(Some(book)), work).await
}

/// Runs work at a given money scale.
#[cfg(test)]
pub async fn with_scale<F: Future>(scale: u32, work: F) -> F::Output {
    with_book(
        Book {
            scale,
            ..Book::QATAR
        },
        work,
    )
    .await
}

/// Router layer: every request gets its own, initially unknown, book.
pub async fn book_scope(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    BOOK.scope(Cell::new(None), next.run(request)).await
}

/// The smallest amount of the current currency (0.01 QAR, 0.001 KWD, 1 JPY).
pub fn minor_unit() -> Decimal {
    Decimal::new(1, money_scale())
}

/// "at most 2 decimal places", or "no decimal places" for a currency
/// without minor units, for validation messages.
pub fn decimal_places_rule() -> String {
    match money_scale() {
        0 => "no decimal places".to_owned(),
        1 => "at most 1 decimal place".to_owned(),
        places => format!("at most {places} decimal places"),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum MoneyError {
    #[error("invalid decimal string")]
    Invalid,
    #[error("amount has more than {0} decimal places")]
    Scale(u32),
    #[error("amount is too large")]
    TooLarge,
}

fn ten_power(exponent: u32) -> i128 {
    10_i128.pow(exponent)
}

/// Largest accepted money magnitude: under one trillion of the currency.
/// Keeps line math and sums inside both `Decimal` and the `NUMERIC(20, s)`
/// money columns for realistic documents.
fn max_money_at(scale: u32) -> Decimal {
    Decimal::from_i128_with_scale(ten_power(12 + scale) - 1, scale)
}

/// Largest accepted quantity magnitude: under one hundred million units.
pub fn max_quantity() -> Decimal {
    Decimal::from_i128_with_scale(999_999_999_999, 4)
}

/// Largest value the `NUMERIC(20, s)` money columns can hold.
pub fn max_column_money() -> Decimal {
    Decimal::from_i128_with_scale(ten_power(20) - 1, money_scale())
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
    parse_decimal_scale(value, money_scale())
}

/// Quantity counterpart of [`parse_money_uncapped`].
pub fn parse_quantity_uncapped(value: &str) -> Result<Decimal, MoneyError> {
    parse_decimal_scale(value, QUANTITY_SCALE)
}

/// Parse money from a decimal string. Rejects extra fractional digits instead of silent rounding.
pub fn parse_money(value: &str) -> Result<Decimal, MoneyError> {
    let scale = money_scale();
    let parsed = parse_decimal_scale(value, scale)?;
    if parsed.abs() > max_money_at(scale) {
        return Err(MoneyError::TooLarge);
    }
    Ok(parsed)
}

/// Parse a percentage (two decimal places in every currency), with the same
/// magnitude cap as money; callers bound it to 0..=100 where it applies.
pub fn parse_percent(value: &str) -> Result<Decimal, MoneyError> {
    let parsed = parse_decimal_scale(value, PERCENT_SCALE)?;
    if parsed.abs() > max_money_at(PERCENT_SCALE) {
        return Err(MoneyError::TooLarge);
    }
    Ok(parsed)
}

/// Text form of a percentage at two decimal places.
pub fn percent_string(value: Decimal) -> String {
    let mut rounded = value.round_dp_with_strategy(
        PERCENT_SCALE,
        rust_decimal::RoundingStrategy::MidpointAwayFromZero,
    );
    rounded.rescale(PERCENT_SCALE);
    rounded.to_string()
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

/// Half away from zero at the shop's money scale.
pub fn round_money(value: Decimal) -> Decimal {
    value.round_dp_with_strategy(
        money_scale(),
        rust_decimal::RoundingStrategy::MidpointAwayFromZero,
    )
}

/// Money text at exactly the shop's minor units ("12.50", "12.500", "12").
pub fn money_string(value: Decimal) -> String {
    let mut rounded = round_money(value);
    rounded.rescale(money_scale());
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
        let scale = money_scale();
        if value.scale() > scale {
            return Err(MoneyError::Scale(scale));
        }
        Ok(Self(value.round_dp(scale)))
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
            checked_percent_amount(parse_money("200").unwrap(), parse_percent("12.5").unwrap()),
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

    #[tokio::test]
    async fn money_follows_the_shop_minor_units() {
        let kuwait = with_scale(3, async {
            assert_eq!(money_string(parse_money("1.5").unwrap()), "1.500");
            assert_eq!(parse_money("1.2345"), Err(MoneyError::Scale(3)));
            assert_eq!(money_string(Decimal::from_str("1.2345").unwrap()), "1.235");
            assert!(parse_money("999999999999.999").is_ok());
            assert_eq!(parse_money("1000000000000"), Err(MoneyError::TooLarge));
            assert_eq!(minor_unit(), Decimal::new(1, 3));
            assert_eq!(decimal_places_rule(), "at most 3 decimal places");
            serde_json::to_string(&Money::parse("2").unwrap()).unwrap()
        })
        .await;
        assert_eq!(kuwait, "\"2.000\"");
        with_scale(0, async {
            assert_eq!(money_string(parse_money("1500").unwrap()), "1500");
            assert_eq!(parse_money("1500.5"), Err(MoneyError::Scale(0)));
            assert_eq!(money_string(Decimal::from_str("2.5").unwrap()), "3");
            assert_eq!(
                checked_line_amount(parse_quantity("3").unwrap(), parse_money("333").unwrap()),
                Some(Decimal::from(999))
            );
            assert_eq!(decimal_places_rule(), "no decimal places");
            // Percentages keep two places in every currency.
            assert_eq!(percent_string(parse_percent("12.5").unwrap()), "12.50");
            assert_eq!(parse_percent("12.505"), Err(MoneyError::Scale(2)));
        })
        .await;
        // Outside any scope (and after one ends) money is at two places.
        assert_eq!(money_string(Decimal::ONE), "1.00");
        assert_eq!(
            max_column_money(),
            Decimal::from_str("999999999999999999.99").unwrap()
        );
    }

    #[test]
    fn midpoint_rounds_away_from_zero() {
        let value = Decimal::from_str("1.225").unwrap();
        assert_eq!(money_string(round_money(value)), "1.23");
        let negative = Decimal::from_str("-1.225").unwrap();
        assert_eq!(money_string(round_money(negative)), "-1.23");
    }
}

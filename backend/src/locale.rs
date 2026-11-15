//! Shop location (O17): a country (ISO 3166-1 alpha-2), one of its IANA time
//! zones and its book currency (ISO 4217) at that currency's minor units.
//! The list in `countries.json` is shared with the frontend
//! (`frontend/src/lib/countries.json`); a test keeps the copies equal.
//! The database stores the choice on `shop_settings` and locks it after the
//! first posting (migration 0092).

use std::sync::OnceLock;

use axum::http::StatusCode;
use serde::Deserialize;

use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct Country {
    pub code: String,
    pub name: String,
    /// Calling code, digits only, such as "974"; "1" for every NANP member.
    pub dial: String,
    pub currency: String,
    pub minor_units: u32,
    /// IANA zones in `zone.tab` order. With one zone it is chosen for the
    /// owner; with several the owner picks one.
    pub zones: Vec<String>,
}

const COUNTRIES_JSON: &str = include_str!("countries.json");

pub fn countries() -> &'static [Country] {
    static COUNTRIES: OnceLock<Vec<Country>> = OnceLock::new();
    COUNTRIES.get_or_init(|| {
        serde_json::from_str(COUNTRIES_JSON).expect("countries.json is a valid country list")
    })
}

pub fn country(code: &str) -> Option<&'static Country> {
    countries().iter().find(|country| country.code == code)
}

/// Whether `zone` is one a person may pick for their own times: any
/// country's zone, or UTC.
pub fn is_known_zone(zone: &str) -> bool {
    zone == "UTC"
        || countries()
            .iter()
            .any(|country| country.zones.iter().any(|known| known == zone))
}

/// Three uppercase letters, the shape of an ISO 4217 code.
pub fn is_currency_code(code: &str) -> bool {
    code.len() == 3 && code.bytes().all(|byte| byte.is_ascii_uppercase())
}

/// A validated location: the stored `shop_settings` values.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShopLocale {
    pub country_code: String,
    pub time_zone: String,
    pub base_currency: String,
    pub money_scale: i32,
}

/// Validates a requested location. The zone may be left out only when the
/// country has one zone; the currency may be left out and always follows the
/// country.
pub fn resolve(
    country_code: &str,
    time_zone: Option<&str>,
    base_currency: Option<&str>,
) -> Result<ShopLocale, AppError> {
    let country = country(country_code.trim()).ok_or_else(|| {
        AppError::new(
            StatusCode::BAD_REQUEST,
            "country_unknown",
            "Choose a country from the list.",
        )
    })?;
    let time_zone = match time_zone.map(str::trim).filter(|zone| !zone.is_empty()) {
        Some(zone) if country.zones.iter().any(|known| known == zone) => zone.to_owned(),
        Some(_) => {
            return Err(AppError::new(
                StatusCode::BAD_REQUEST,
                "time_zone_invalid",
                format!("Choose a time zone in {}.", country.name),
            ));
        }
        None if country.zones.len() == 1 => country.zones[0].clone(),
        None => {
            return Err(AppError::new(
                StatusCode::BAD_REQUEST,
                "time_zone_required",
                format!("{} has more than one time zone. Choose one.", country.name),
            ));
        }
    };
    if let Some(currency) = base_currency.map(str::trim)
        && currency != country.currency
    {
        return Err(AppError::new(
            StatusCode::BAD_REQUEST,
            "currency_mismatch",
            format!(
                "A shop in {} keeps its books in {}.",
                country.name, country.currency
            ),
        ));
    }
    Ok(ShopLocale {
        country_code: country.code.clone(),
        time_zone,
        base_currency: country.currency.clone(),
        money_scale: i32::try_from(country.minor_units).unwrap_or(2),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn country_list_is_well_formed_and_shared_with_the_frontend() {
        let list = countries();
        assert!(list.len() > 240);
        let mut codes = std::collections::HashSet::new();
        for country in list {
            assert!(
                country.code.len() == 2 && country.code.bytes().all(|b| b.is_ascii_uppercase())
            );
            assert!(
                codes.insert(country.code.as_str()),
                "{} twice",
                country.code
            );
            assert!(is_currency_code(&country.currency));
            assert!(matches!(country.minor_units, 0 | 2 | 3));
            assert!(!country.zones.is_empty() && !country.name.is_empty());
        }
        let frontend = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../frontend/src/lib/countries.json"
        ))
        .expect("frontend country list");
        assert_eq!(
            frontend, COUNTRIES_JSON,
            "keep both countries.json copies equal"
        );
    }

    #[test]
    fn resolves_country_zone_and_currency() {
        let qatar = resolve("QA", None, None).unwrap();
        assert_eq!(
            qatar,
            ShopLocale {
                country_code: "QA".into(),
                time_zone: "Asia/Qatar".into(),
                base_currency: "QAR".into(),
                money_scale: 2,
            }
        );
        assert_eq!(resolve("KW", None, Some("KWD")).unwrap().money_scale, 3);
        assert_eq!(
            resolve("JP", Some("Asia/Tokyo"), None).unwrap().money_scale,
            0
        );
        assert_eq!(resolve("IN", None, None).unwrap().time_zone, "Asia/Kolkata");
        assert_eq!(
            resolve("US", Some("America/Chicago"), Some("USD"))
                .unwrap()
                .time_zone,
            "America/Chicago"
        );
        let code = |result: Result<ShopLocale, AppError>| result.unwrap_err().code;
        assert_eq!(code(resolve("XX", None, None)), "country_unknown");
        assert_eq!(code(resolve("qa", None, None)), "country_unknown");
        assert_eq!(code(resolve("US", None, None)), "time_zone_required");
        assert_eq!(
            code(resolve("QA", Some("Asia/Dubai"), None)),
            "time_zone_invalid"
        );
        assert_eq!(code(resolve("QA", None, Some("USD"))), "currency_mismatch");
    }
}

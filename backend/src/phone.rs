//! Mobile numbers (`docs/policies.md`, Phone numbers): the one rule every
//! number the API accepts follows, the frontend's too
//! (`frontend/src/lib/phone-number.ts`), and the international (E.164) form
//! the API stores. Calling codes come from `countries.json`.

use sqlx::PgPool;

use crate::error::AppError;

/// 7–15 digits, at most 32 characters of digits and `+-() .`; blank is allowed.
pub fn is_valid(phone: &str) -> bool {
    let phone = phone.trim();
    let digits = phone.chars().filter(char::is_ascii_digit).count();
    phone.is_empty()
        || (phone.len() <= 32
            && (7..=15).contains(&digits)
            && phone
                .chars()
                .all(|character| character.is_ascii_digit() || "+-() .".contains(character)))
}

/// A valid number in international form, "+97455551234". A number written
/// with + or 00 keeps its code. A bare local number (7 to 10 digits once one
/// leading 0 is dropped) takes the shop country's code, `home_dial`; a
/// longer bare one is taken to carry its code already. Without a home code
/// a bare number stays as typed. Blank stays blank; call [`is_valid`] first.
pub fn to_international(phone: &str, home_dial: Option<&str>) -> String {
    let phone = phone.trim();
    if phone.is_empty() {
        return String::new();
    }
    let digits: String = phone.chars().filter(char::is_ascii_digit).collect();
    if phone.starts_with('+') {
        return format!("+{digits}");
    }
    if let Some(rest) = digits.strip_prefix("00") {
        return format!("+{rest}");
    }
    let local = digits.strip_prefix('0').unwrap_or(&digits);
    match home_dial {
        Some(dial) if (7..=10).contains(&local.len()) => format!("+{dial}{local}"),
        Some(_) => format!("+{digits}"),
        None => phone.to_owned(),
    }
}

/// How a stored number reads on a document: "+974 5555 1234". Only a number
/// in international form with a known code is spaced; anything else, such
/// as a number saved before numbers were stored this way, reads as saved.
pub fn display(phone: &str) -> String {
    let Some(digits) = phone
        .strip_prefix('+')
        .filter(|rest| !rest.is_empty() && rest.bytes().all(|byte| byte.is_ascii_digit()))
    else {
        return phone.to_owned();
    };
    // No listed code is the start of another today (North American
    // countries all list "1", so a number does not say which one it is);
    // the longest match keeps the right code if a longer one is ever added.
    let Some(dial) = crate::locale::countries()
        .iter()
        .map(|country| country.dial.as_str())
        .filter(|dial| !dial.is_empty() && digits.starts_with(dial))
        .max_by_key(|dial| dial.len())
    else {
        return phone.to_owned();
    };
    let national = &digits[dial.len()..];
    if dial == "974" && national.len() == 8 {
        format!("+974 {} {}", &national[..4], &national[4..])
    } else {
        format!("+{dial} {national}")
    }
}

/// The shop country's calling code, for bare local numbers.
pub async fn home_dial(pool: &PgPool) -> Result<Option<&'static str>, AppError> {
    let code: Option<String> =
        sqlx::query_scalar("SELECT country_code FROM shop_settings WHERE id = 1")
            .fetch_optional(pool)
            .await?;
    Ok(code
        .and_then(|code| crate::locale::country(code.trim()))
        .map(|country| country.dial.as_str())
        .filter(|dial| !dial.is_empty()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_rule_for_every_number() {
        assert!(is_valid(""));
        assert!(is_valid("+974 5555 1234"));
        assert!(is_valid("(044) 555-1234"));
        assert!(!is_valid("123456"));
        assert!(!is_valid("+1234567890123456"));
        assert!(!is_valid("5555 1234 ext"));
    }

    #[test]
    fn stores_numbers_in_international_form() {
        let qatar = Some("974");
        assert_eq!(to_international("+974 5555 1234", qatar), "+97455551234");
        assert_eq!(
            to_international("00971 50 123 4567", qatar),
            "+971501234567"
        );
        assert_eq!(to_international("5555 1234", qatar), "+97455551234");
        assert_eq!(to_international("055551234", qatar), "+97455551234");
        assert_eq!(to_international("447700900123", qatar), "+447700900123");
        assert_eq!(to_international("416 555 0100", Some("1")), "+14165550100");
        assert_eq!(to_international("5555 1234", None), "5555 1234");
        assert_eq!(to_international("  ", qatar), "");
    }

    #[test]
    fn spaces_stored_numbers_for_documents() {
        assert_eq!(display("+97455551234"), "+974 5555 1234");
        assert_eq!(display("+971501234567"), "+971 501234567");
        assert_eq!(display("+77011234567"), "+7 7011234567");
        assert_eq!(display("+974 5555 1234"), "+974 5555 1234");
        assert_eq!(display("5555 1234"), "5555 1234");
        assert_eq!(display("+"), "+");
    }
}

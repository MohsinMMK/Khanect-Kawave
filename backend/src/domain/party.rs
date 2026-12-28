use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

use super::credit::parse_limit;

/// Explicit profile classification, independent of customer/supplier roles.
/// NULL legacy storage maps to Unknown; it is never inferred from other facts.
#[derive(
    Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum PartyEntityType {
    Person,
    Company,
    #[default]
    Unknown,
}

impl PartyEntityType {
    pub fn recorded_value(self) -> Option<&'static str> {
        match self {
            Self::Person => Some("person"),
            Self::Company => Some("company"),
            Self::Unknown => None,
        }
    }

    pub fn from_recorded_value(value: Option<&str>) -> Result<Self, AppError> {
        match value {
            Some("person") => Ok(Self::Person),
            Some("company") => Ok(Self::Company),
            None => Ok(Self::Unknown),
            _ => Err(AppError::internal()),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Party {
    pub entity_type: PartyEntityType,
    pub id: String,
    pub display_name: String,
    pub legal_name: Option<String>,
    pub address: Option<String>,
    pub contact_name: Option<String>,
    pub contact_email: Option<String>,
    pub contact_role: Option<String>,
    pub contact_phone: Option<String>,
    /// A shared map link (https) for directions; descriptive only.
    pub map_url: Option<String>,
    /// More mobiles and emails beside `phone`/`email` and the contact
    /// person's; descriptive only, never captured on documents.
    pub extra_phones: Vec<String>,
    pub extra_emails: Vec<String>,
    pub contact_extra_phones: Vec<String>,
    pub contact_extra_emails: Vec<String>,
    pub is_customer: bool,
    pub is_supplier: bool,
    pub notes: String,
    pub phone: String,
    pub email: String,
    pub source_context: String,
    pub created_at: String,
    pub customer_group_id: Option<String>,
    pub customer_group_name: Option<String>,
    pub customer_payment_terms_days: Option<i32>,
    pub customer_credit_limit: Option<String>,
    pub customer_group_credit_limit: Option<String>,
    pub effective_customer_credit_limit: Option<String>,
    pub has_overdue_receivables: bool,
    pub supplier_payment_terms_days: Option<i32>,
    pub effective_customer_payment_terms_days: i32,
    pub effective_supplier_payment_terms_days: i32,
    pub is_active: bool,
    /// Changes whenever the profile picture changes; none without one.
    pub avatar_version: Option<String>,
    /// When the profile last changed. Send it back as `expected_updated_at`
    /// on an edit to refuse saving over someone else's change.
    pub updated_at: String,
}

/// Who adds or edits a profile: a person of the shop, or an outside app
/// the owner let in (`docs/specs/integrations.md`), which has no user.
#[derive(Debug, Clone, Copy)]
pub enum Author<'a> {
    Person(&'a str),
    App {
        app_id: &'a str,
        name: &'a str,
        /// The app's own key for this request and the hash of its body.
        repeat: Option<(&'a str, &'a str)>,
    },
}

impl<'a> From<&'a str> for Author<'a> {
    fn from(user_id: &'a str) -> Self {
        Self::Person(user_id)
    }
}

impl<'a> From<&'a String> for Author<'a> {
    fn from(user_id: &'a String) -> Self {
        Self::Person(user_id)
    }
}

/// Let the change log name an outside app for the rest of this transaction.
pub(crate) async fn name_the_app(
    conn: &mut sqlx::PgConnection,
    app_id: &str,
    name: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "SELECT set_config('kawave.app_id', $1, true), set_config('kawave.app_name', $2, true)",
    )
    .bind(app_id)
    .bind(name)
    .execute(conn)
    .await?;
    Ok(())
}

impl Author<'_> {
    fn user_id(&self) -> Option<&str> {
        match self {
            Self::Person(user_id) => Some(user_id),
            Self::App { .. } => None,
        }
    }

    /// Name an app for this transaction, so the change log keeps its name
    /// (`capture_audit_actor`, 0138).
    async fn sign_tx(&self, tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
        if let Self::App { app_id, name, .. } = self {
            name_the_app(tx, app_id, name).await?;
        }
        Ok(())
    }

    /// Keep this request's key with the profile it is adding, or answer the
    /// profile an earlier copy of the request added. Two copies at once
    /// queue on the key, so only one adds.
    async fn earlier_tx(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        new_id: &str,
    ) -> Result<Option<String>, AppError> {
        let Self::App {
            app_id,
            repeat: Some((key, hash)),
            ..
        } = self
        else {
            return Ok(None);
        };
        let kept = sqlx::query(
            "INSERT INTO kawave_control.integration_requests
                 (app_id, idempotency_key, request_hash, record_id)
             VALUES ($1, $2, $3, $4) ON CONFLICT (app_id, idempotency_key) DO NOTHING",
        )
        .bind(app_id)
        .bind(key)
        .bind(hash)
        .bind(new_id)
        .execute(&mut **tx)
        .await?;
        if kept.rows_affected() == 1 {
            return Ok(None);
        }
        let (earlier_hash, record_id): (String, String) = sqlx::query_as(
            "SELECT request_hash, record_id FROM kawave_control.integration_requests
              WHERE app_id = $1 AND idempotency_key = $2",
        )
        .bind(app_id)
        .bind(key)
        .fetch_one(&mut **tx)
        .await?;
        if earlier_hash != *hash {
            return Err(AppError::idempotency_mismatch());
        }
        Ok(Some(record_id))
    }
}

#[derive(Debug, Deserialize)]
pub struct PartyWrite {
    /// Omission/null preserves on PATCH. Explicit unknown clears classification.
    pub entity_type: Option<PartyEntityType>,
    pub display_name: String,
    /// Omitted preserves existing profile; null/blank explicitly clears it.
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub legal_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub address: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub contact_name: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub contact_email: Option<Option<String>>,
    /// Descriptive human job title; never authorization or customer/supplier role.
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub contact_role: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub contact_phone: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub map_url: Option<Option<String>>,
    /// Omitted or null preserves; a list replaces the saved one (empty clears).
    #[serde(default)]
    pub extra_phones: Option<Vec<String>>,
    #[serde(default)]
    pub extra_emails: Option<Vec<String>>,
    #[serde(default)]
    pub contact_extra_phones: Option<Vec<String>>,
    #[serde(default)]
    pub contact_extra_emails: Option<Vec<String>>,
    pub is_customer: bool,
    pub is_supplier: bool,
    pub notes: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub source_context: Option<String>,
    pub is_active: Option<bool>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub customer_group_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_i32")]
    pub customer_payment_terms_days: Option<Option<i32>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_string")]
    pub customer_credit_limit: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_optional_nullable_i32")]
    pub supplier_payment_terms_days: Option<Option<i32>>,
    /// Edit only: the `updated_at` the editor opened. When sent, the edit is
    /// refused with `version_conflict` if the profile changed since.
    #[serde(default)]
    pub expected_updated_at: Option<String>,
}

/// Notes and the picture of an archived customer or supplier stay as they
/// were until it is restored.
pub(crate) fn party_archived() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "party_archived",
        "This customer or supplier is archived. Restore it to change its notes or picture.",
    )
}

fn parse_expected_updated_at(
    value: Option<&str>,
) -> Result<Option<chrono::DateTime<chrono::Utc>>, AppError> {
    value
        .map(|text| {
            chrono::DateTime::parse_from_rfc3339(text.trim())
                .map(|time| time.with_timezone(&chrono::Utc))
                .map_err(|_| {
                    AppError::validation(
                        "Something went wrong with this request. Reload the page and try again.",
                    )
                })
        })
        .transpose()
}

fn deserialize_optional_nullable_string<'de, D>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

fn deserialize_optional_nullable_i32<'de, D>(
    deserializer: D,
) -> Result<Option<Option<i32>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<i32>::deserialize(deserializer).map(Some)
}

fn validate(write: &PartyWrite) -> Result<(), AppError> {
    let name = write.display_name.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return Err(AppError::validation(
            "The name must be 1 to 200 characters.",
        ));
    }
    for (field, value, limit, multiline) in [
        ("legal_name", &write.legal_name, 200, false),
        ("address", &write.address, 2000, true),
        ("contact_name", &write.contact_name, 200, false),
        ("contact_role", &write.contact_role, 200, false),
    ] {
        if let Some(value) = normalized_profile_value(value) {
            if value.chars().count() > limit {
                return Err(AppError::validation(format!(
                    "The {field} must be at most {limit} characters.",
                    field = crate::error::field_label(field)
                )));
            }
            if value.chars().any(|character| {
                character.is_control() && !(multiline && matches!(character, '\n' | '\r'))
            }) {
                return Err(AppError::validation(format!(
                    "The {field} contains characters that are not allowed.",
                    field = crate::error::field_label(field)
                )));
            }
        }
    }
    if !write.is_customer && !write.is_supplier {
        return Err(AppError::validation("Choose customer, supplier or both."));
    }
    if write.notes.as_ref().map(String::len).unwrap_or(0) > 2000 {
        return Err(AppError::validation("The notes are too long."));
    }
    if let Some(phone) = &write.phone {
        validate_phone(phone, "The phone number must have 7 to 15 digits.")?;
    }
    if let Some(phone) = normalized_profile_value(&write.contact_phone) {
        validate_phone(phone, "The contact mobile must have 7 to 15 digits.")?;
    }
    if let Some(url) = normalized_profile_value(&write.map_url) {
        validate_map_url(url)?;
    }
    if let Some(email) = &write.email {
        validate_email(email, "email")?;
    }
    if let Some(email) = normalized_profile_value(&write.contact_email) {
        validate_email(email, "contact_email")?;
    }
    for (list, noun) in [
        (&write.extra_phones, "mobile"),
        (&write.contact_extra_phones, "contact mobile"),
    ] {
        for phone in validate_list(list, noun)? {
            validate_phone(phone, &format!("Each {noun} must have 7 to 15 digits."))?;
        }
    }
    for (list, field) in [
        (&write.extra_emails, "email"),
        (&write.contact_extra_emails, "contact_email"),
    ] {
        for email in validate_list(list, &crate::error::field_label(field))? {
            validate_email(email, field)?;
        }
    }
    if write.source_context.as_ref().is_some_and(|source| {
        !matches!(
            source.as_str(),
            "directory" | "sale" | "purchase" | "trade_in" | "import"
        )
    }) {
        return Err(AppError::validation(
            "This request could not be read. Reload and try again.",
        ));
    }
    if write
        .customer_group_id
        .as_ref()
        .is_some_and(Option::is_some)
        && !write.is_customer
    {
        return Err(AppError::validation(
            "Only customers can be in a customer group.",
        ));
    }
    if write
        .customer_payment_terms_days
        .as_ref()
        .is_some_and(Option::is_some)
        && !write.is_customer
    {
        return Err(AppError::validation(
            "Only customers can have customer payment terms.",
        ));
    }
    if write
        .customer_credit_limit
        .as_ref()
        .is_some_and(Option::is_some)
        && !write.is_customer
    {
        return Err(AppError::validation(
            "Only customers can have a credit limit.",
        ));
    }
    parse_limit(
        write
            .customer_credit_limit
            .as_ref()
            .and_then(|value| value.as_deref()),
        "customer_credit_limit",
    )?;
    if write
        .supplier_payment_terms_days
        .as_ref()
        .is_some_and(Option::is_some)
        && !write.is_supplier
    {
        return Err(AppError::validation(
            "Only suppliers can have supplier payment terms.",
        ));
    }
    for days in [
        write.customer_payment_terms_days.as_ref(),
        write.supplier_payment_terms_days.as_ref(),
    ]
    .into_iter()
    .flatten()
    .flatten()
    {
        if !(0..=3650).contains(days) {
            return Err(AppError::validation(
                "Payment terms must be between 0 and 3650 days.",
            ));
        }
    }
    Ok(())
}

fn validate_phone(phone: &str, message: &str) -> Result<(), AppError> {
    if crate::phone::is_valid(phone) {
        Ok(())
    } else {
        Err(AppError::validation(message))
    }
}

/// Every number the write sends, in the international form the API stores
/// (`crate::phone::to_international`). Runs after [`validate`].
/// The numbers sent, in international form. On an edit, `stored` is the
/// saved profile: a number sent back exactly as saved stays as saved, so
/// saving another field does not rewrite a number kept before numbers were
/// stored in international form.
fn international_phones(
    mut write: PartyWrite,
    home_dial: Option<&str>,
    stored: Option<&serde_json::Value>,
) -> PartyWrite {
    let saved = |key: &str, phone: &str| -> bool {
        let phone = phone.trim();
        stored.is_some_and(|stored| match &stored[key] {
            serde_json::Value::String(saved) => saved == phone,
            serde_json::Value::Array(items) => {
                items.iter().any(|item| item.as_str() == Some(phone))
            }
            _ => false,
        })
    };
    let international = |key: &str, phone: &mut String| {
        if !saved(key, phone) {
            *phone = crate::phone::to_international(phone, home_dial);
        }
    };
    if let Some(phone) = write.phone.as_mut() {
        international("phone", phone);
    }
    if let Some(Some(phone)) = write.contact_phone.as_mut() {
        international("contact_phone", phone);
    }
    if let Some(list) = write.extra_phones.as_mut() {
        list.iter_mut()
            .for_each(|phone| international("extra_phones", phone));
    }
    if let Some(list) = write.contact_extra_phones.as_mut() {
        list.iter_mut()
            .for_each(|phone| international("contact_extra_phones", phone));
    }
    write
}

/// A map link is any https address up to 2000 characters with no spaces. It
/// is only ever opened or copied, never fetched by the server.
fn validate_map_url(url: &str) -> Result<(), AppError> {
    let rest = url.strip_prefix("https://").unwrap_or_default();
    if rest.is_empty()
        || url.chars().count() > 2000
        || url
            .chars()
            .any(|character| character.is_whitespace() || character.is_control())
    {
        return Err(AppError::validation(
            "Paste a map link that starts with https://.",
        ));
    }
    Ok(())
}

/// Same lightweight format/byte limits as the existing primary email contract.
fn validate_email(email: &str, field: &str) -> Result<(), AppError> {
    let email = email.trim();
    if !email.is_empty() {
        let invalid = || {
            AppError::validation(format!(
                "Enter a valid {field}.",
                field = crate::error::field_label(field)
            ))
        };
        let (local, domain) = email.split_once('@').ok_or_else(invalid)?;
        if email.len() > 254
            || local.is_empty()
            || domain.is_empty()
            || !domain.contains('.')
            || email.chars().any(char::is_whitespace)
        {
            return Err(invalid());
        }
    }
    Ok(())
}

/// At most 10 extra mobiles or emails per list, none blank.
fn validate_list<'a>(list: &'a Option<Vec<String>>, noun: &str) -> Result<Vec<&'a str>, AppError> {
    let values: Vec<&str> = list.iter().flatten().map(|value| value.trim()).collect();
    if values.len() > 10 {
        return Err(AppError::validation(format!(
            "Add at most 10 extra {noun}s."
        )));
    }
    if values.iter().any(|value| value.is_empty()) {
        return Err(AppError::validation(format!(
            "Fill in or remove the empty {noun}."
        )));
    }
    Ok(values)
}

/// The stored form of an extra-contact list: trimmed, without repeats or the
/// main mobile or email it sits under, NULL when empty. Mobiles compare by
/// their digits and emails without case, so `+974 5555 1234` and
/// `+97455551234` are one number.
fn stored_list(list: &Option<Vec<String>>, primary: Option<&str>) -> Option<Vec<String>> {
    fn contact_key(value: &str) -> String {
        if value.contains('@') {
            value.to_lowercase()
        } else {
            value.chars().filter(char::is_ascii_digit).collect()
        }
    }
    let mut seen: Vec<String> = primary
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(contact_key)
        .into_iter()
        .collect();
    let mut values = Vec::new();
    for value in list.iter().flatten().map(|value| value.trim()) {
        let key = contact_key(value);
        if !seen.contains(&key) {
            seen.push(key);
            values.push(value.to_owned());
        }
    }
    (!values.is_empty()).then_some(values)
}

/// Each extra-contact list as stored on a new party, beside the main value
/// it extends: `extra_phones`, `extra_emails`, `contact_extra_phones`,
/// `contact_extra_emails`.
fn stored_lists(write: &PartyWrite) -> [Option<Vec<String>>; 4] {
    [
        stored_list(&write.extra_phones, write.phone.as_deref()),
        stored_list(&write.extra_emails, write.email.as_deref()),
        stored_list(
            &write.contact_extra_phones,
            normalized_profile_value(&write.contact_phone),
        ),
        stored_list(
            &write.contact_extra_emails,
            normalized_profile_value(&write.contact_email),
        ),
    ]
}

/// Each extra-contact list as an update will store it, in the same order as
/// [`stored_lists`]. A list the request leaves out keeps its stored entries,
/// and every list drops repeats of the main value that will be stored after
/// the update: the request's value when it sends one, otherwise the stored
/// one. `stored` is the locked row's audit snapshot.
fn updated_lists(write: &PartyWrite, stored: &serde_json::Value) -> [Option<Vec<String>>; 4] {
    fn stored_text<'a>(stored: &'a serde_json::Value, key: &str) -> Option<&'a str> {
        stored[key].as_str()
    }
    fn list_or_stored(
        sent: &Option<Vec<String>>,
        stored: &serde_json::Value,
        key: &str,
    ) -> Option<Vec<String>> {
        sent.clone().or_else(|| {
            stored[key].as_array().map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.as_str().map(str::to_owned))
                    .collect()
            })
        })
    }
    fn profile_or_stored<'a>(
        sent: &'a Option<Option<String>>,
        stored: &'a serde_json::Value,
        key: &str,
    ) -> Option<&'a str> {
        if sent.is_some() {
            normalized_profile_value(sent)
        } else {
            stored_text(stored, key)
        }
    }
    [
        stored_list(
            &list_or_stored(&write.extra_phones, stored, "extra_phones"),
            write.phone.as_deref().or(stored_text(stored, "phone")),
        ),
        stored_list(
            &list_or_stored(&write.extra_emails, stored, "extra_emails"),
            write.email.as_deref().or(stored_text(stored, "email")),
        ),
        stored_list(
            &list_or_stored(&write.contact_extra_phones, stored, "contact_extra_phones"),
            profile_or_stored(&write.contact_phone, stored, "contact_phone"),
        ),
        stored_list(
            &list_or_stored(&write.contact_extra_emails, stored, "contact_extra_emails"),
            profile_or_stored(&write.contact_email, stored, "contact_email"),
        ),
    ]
}

/// Whether an updated list differs from the stored one, so it is written.
fn stored_list_changed(list: &Option<Vec<String>>, stored: &serde_json::Value, key: &str) -> bool {
    let current: Option<Vec<&str>> = stored[key]
        .as_array()
        .map(|items| items.iter().filter_map(serde_json::Value::as_str).collect());
    list.as_ref()
        .map(|values| values.iter().map(String::as_str).collect::<Vec<_>>())
        != current
}

/// A nullable profile field has three states. Keep omission separate from the
/// normalized value so a blank/null clears while an old client preserves it.
fn normalized_profile_value(value: &Option<Option<String>>) -> Option<&str> {
    value
        .as_ref()
        .and_then(|value| value.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn has_control_write(write: &PartyWrite) -> bool {
    write.customer_group_id.is_some()
        || write.customer_payment_terms_days.is_some()
        || write.customer_credit_limit.is_some()
        || write.supplier_payment_terms_days.is_some()
}

async fn validate_customer_group(pool: &PgPool, id: Option<&str>) -> Result<(), AppError> {
    let Some(id) = id else { return Ok(()) };
    let active =
        sqlx::query_scalar::<_, bool>("SELECT is_active FROM customer_groups WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::validation("Customer group not found."))?;
    if !active {
        return Err(AppError::validation("This customer group is not active."));
    }
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct SellCustomer {
    pub id: String,
    pub display_name: String,
    /// The till finds a customer by phone or email as well as by name.
    pub phone: String,
    pub email: String,
    pub is_customer: bool,
    pub is_active: bool,
    pub has_overdue_receivables: bool,
    /// Changes whenever the profile picture changes; none without one.
    pub avatar_version: Option<String>,
}

pub async fn list_sell_customers(pool: &PgPool) -> Result<Vec<SellCustomer>, AppError> {
    let rows = sqlx::query(
        "SELECT p.id, p.display_name, p.phone, p.email,
                (overdue.party_id IS NOT NULL) AS has_overdue_receivables,
                left(pa.sha256, 16) AS avatar_version
         FROM parties p
         LEFT JOIN party_avatars pa ON pa.party_id = p.id
         LEFT JOIN (
            SELECT DISTINCT party_id
            FROM subledger_entries
            WHERE entry_kind = 'receivable'
              AND open_amount > 0
              AND due_on < (now() AT TIME ZONE business_time_zone())::date
         ) overdue ON overdue.party_id = p.id
         WHERE p.is_customer AND p.is_active
         ORDER BY p.display_name",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(SellCustomer {
                id: row.try_get("id")?,
                display_name: row.try_get("display_name")?,
                phone: row.try_get("phone")?,
                email: row.try_get("email")?,
                is_customer: true,
                is_active: true,
                has_overdue_receivables: row.try_get("has_overdue_receivables")?,
                avatar_version: row.try_get("avatar_version")?,
            })
        })
        .collect()
}

pub async fn list_parties(pool: &PgPool) -> Result<Vec<Party>, AppError> {
    let rows = sqlx::query(
        "SELECT p.id, p.display_name, p.is_customer, p.is_supplier, p.notes,
                p.phone, p.email, p.source_context, p.created_at,
                p.legal_name, p.address, p.contact_name, p.entity_type, p.contact_email, p.contact_role,
                p.contact_phone, p.map_url,
                p.extra_phones, p.extra_emails, p.contact_extra_phones, p.contact_extra_emails,
                p.customer_group_id, cg.name AS customer_group_name,
                p.customer_payment_terms_days, p.customer_credit_limit,
                cg.credit_limit AS customer_group_credit_limit,
                COALESCE(p.customer_credit_limit, cg.credit_limit) AS effective_customer_credit_limit,
                (overdue.party_id IS NOT NULL) AS has_overdue_receivables,
                p.supplier_payment_terms_days,
                COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
                    AS effective_customer_payment_terms_days,
                COALESCE(p.supplier_payment_terms_days, 0)
                    AS effective_supplier_payment_terms_days,
                p.is_active, p.updated_at,
                left(pa.sha256, 16) AS avatar_version
         FROM parties p
         LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
         LEFT JOIN party_avatars pa ON pa.party_id = p.id
         LEFT JOIN (
            SELECT DISTINCT party_id
            FROM subledger_entries
            WHERE entry_kind = 'receivable'
              AND open_amount > 0
              AND due_on < (now() AT TIME ZONE business_time_zone())::date
         ) overdue ON overdue.party_id = p.id
         ORDER BY p.display_name",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_party).collect()
}

pub async fn get_party(pool: &PgPool, id: &str) -> Result<Party, AppError> {
    let row = sqlx::query(
        "SELECT p.id, p.display_name, p.is_customer, p.is_supplier, p.notes,
                p.phone, p.email, p.source_context, p.created_at,
                p.legal_name, p.address, p.contact_name, p.entity_type, p.contact_email, p.contact_role,
                p.contact_phone, p.map_url,
                p.extra_phones, p.extra_emails, p.contact_extra_phones, p.contact_extra_emails,
                p.customer_group_id, cg.name AS customer_group_name,
                p.customer_payment_terms_days, p.customer_credit_limit,
                cg.credit_limit AS customer_group_credit_limit,
                COALESCE(p.customer_credit_limit, cg.credit_limit) AS effective_customer_credit_limit,
                (overdue.party_id IS NOT NULL) AS has_overdue_receivables,
                p.supplier_payment_terms_days,
                COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
                    AS effective_customer_payment_terms_days,
                COALESCE(p.supplier_payment_terms_days, 0)
                    AS effective_supplier_payment_terms_days,
                p.is_active, p.updated_at,
                left(pa.sha256, 16) AS avatar_version
         FROM parties p
         LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
         LEFT JOIN party_avatars pa ON pa.party_id = p.id
         LEFT JOIN (
            SELECT DISTINCT party_id
            FROM subledger_entries
            WHERE entry_kind = 'receivable'
              AND open_amount > 0
              AND due_on < (now() AT TIME ZONE business_time_zone())::date
         ) overdue ON overdue.party_id = p.id
         WHERE p.id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    map_party(row)
}

pub async fn create_party(
    pool: &PgPool,
    author: impl Into<Author<'_>>,
    write: PartyWrite,
    controls_allowed: bool,
) -> Result<Party, AppError> {
    validate(&write)?;
    let write = international_phones(write, crate::phone::home_dial(pool).await?, None);
    if write.is_active.is_some() {
        return Err(AppError::validation(
            "Use Archive or Restore to change the status.",
        ));
    }
    if has_control_write(&write) && !controls_allowed {
        return Err(AppError::forbidden());
    }
    validate_customer_group(
        pool,
        write
            .customer_group_id
            .as_ref()
            .and_then(|value| value.as_deref()),
    )
    .await?;
    let id = new_id();
    let lists = stored_lists(&write);
    let author = author.into();
    let mut tx = pool.begin().await?;
    if let Some(earlier) = author.earlier_tx(&mut tx, &id).await? {
        tx.rollback().await?;
        return get_party(pool, &earlier).await;
    }
    author.sign_tx(&mut tx).await?;
    sqlx::query(
        "INSERT INTO parties (
            id, display_name, is_customer, is_supplier, notes, created_by_user_id,
            customer_group_id, customer_payment_terms_days, customer_credit_limit,
            supplier_payment_terms_days, phone, email, source_context,
            legal_name, address, contact_name, entity_type, contact_email, contact_role,
            contact_phone, map_url, extra_phones, extra_emails, contact_extra_phones,
            contact_extra_emails
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
                   $22,$23,$24,$25)",
    )
    .bind(&id)
    .bind(write.display_name.trim())
    .bind(write.is_customer)
    .bind(write.is_supplier)
    .bind(write.notes.as_deref().unwrap_or(""))
    .bind(author.user_id())
    .bind(
        write
            .customer_group_id
            .as_ref()
            .and_then(|value| value.as_deref()),
    )
    .bind(
        write
            .customer_payment_terms_days
            .as_ref()
            .and_then(|value| *value),
    )
    .bind(parse_limit(
        write
            .customer_credit_limit
            .as_ref()
            .and_then(|value| value.as_deref()),
        "customer_credit_limit",
    )?)
    .bind(
        write
            .supplier_payment_terms_days
            .as_ref()
            .and_then(|value| *value),
    )
    .bind(write.phone.as_deref().unwrap_or("").trim())
    .bind(write.email.as_deref().unwrap_or("").trim())
    .bind(write.source_context.as_deref().unwrap_or("directory"))
    .bind(normalized_profile_value(&write.legal_name))
    .bind(normalized_profile_value(&write.address))
    .bind(normalized_profile_value(&write.contact_name))
    .bind(write.entity_type.unwrap_or_default().recorded_value())
    .bind(normalized_profile_value(&write.contact_email))
    .bind(normalized_profile_value(&write.contact_role))
    .bind(normalized_profile_value(&write.contact_phone))
    .bind(normalized_profile_value(&write.map_url))
    .bind(lists[0].clone())
    .bind(lists[1].clone())
    .bind(lists[2].clone())
    .bind(lists[3].clone())
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'party.create', 'party', $3,
            jsonb_build_object(
                'customer_group_id', $4::text,
                'customer_payment_terms_days', $5::integer,
                'customer_credit_limit', $6::numeric,
                'supplier_payment_terms_days', $7::integer,
                'source_context', $8::text,
                'legal_name', $9::text, 'address', $10::text, 'contact_name', $11::text,
                'entity_type', COALESCE($12::text, 'unknown'), 'display_name', $13::text,
                'contact_email', $14::text, 'contact_role', $15::text,
                'contact_phone', $16::text, 'map_url', $17::text,
                'extra_phones', $18::text[], 'extra_emails', $19::text[],
                'contact_extra_phones', $20::text[], 'contact_extra_emails', $21::text[],
                'phone', $22::text, 'email', $23::text, 'notes', $24::text
            ))",
    )
    .bind(new_id())
    .bind(author.user_id())
    .bind(&id)
    .bind(
        write
            .customer_group_id
            .as_ref()
            .and_then(|value| value.as_deref()),
    )
    .bind(
        write
            .customer_payment_terms_days
            .as_ref()
            .and_then(|value| *value),
    )
    .bind(parse_limit(
        write
            .customer_credit_limit
            .as_ref()
            .and_then(|value| value.as_deref()),
        "customer_credit_limit",
    )?)
    .bind(
        write
            .supplier_payment_terms_days
            .as_ref()
            .and_then(|value| *value),
    )
    .bind(write.source_context.as_deref().unwrap_or("directory"))
    .bind(normalized_profile_value(&write.legal_name))
    .bind(normalized_profile_value(&write.address))
    .bind(normalized_profile_value(&write.contact_name))
    .bind(write.entity_type.unwrap_or_default().recorded_value())
    .bind(write.display_name.trim())
    .bind(normalized_profile_value(&write.contact_email))
    .bind(normalized_profile_value(&write.contact_role))
    .bind(normalized_profile_value(&write.contact_phone))
    .bind(normalized_profile_value(&write.map_url))
    .bind(lists[0].clone())
    .bind(lists[1].clone())
    .bind(lists[2].clone())
    .bind(lists[3].clone())
    .bind(write.phone.as_deref().unwrap_or("").trim())
    .bind(write.email.as_deref().unwrap_or("").trim())
    .bind(write.notes.as_deref().unwrap_or(""))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_party(pool, &id).await
}

pub async fn update_party(
    pool: &PgPool,
    author: impl Into<Author<'_>>,
    id: &str,
    write: PartyWrite,
    controls_allowed: bool,
) -> Result<Party, AppError> {
    validate(&write)?;
    let home_dial = crate::phone::home_dial(pool).await?;
    if write.is_active.is_some() || write.source_context.is_some() {
        return Err(AppError::validation(
            "Use Archive or Restore to change the status.",
        ));
    }
    if has_control_write(&write) && !controls_allowed {
        return Err(AppError::forbidden());
    }
    let expected_updated_at = parse_expected_updated_at(write.expected_updated_at.as_deref())?;
    validate_customer_group(
        pool,
        write
            .customer_group_id
            .as_ref()
            .and_then(|value| value.as_deref()),
    )
    .await?;
    let author = author.into();
    let mut tx = pool.begin().await?;
    author.sign_tx(&mut tx).await?;
    super::credit::lock_credit_truth(&mut tx).await?;
    super::pricing::lock_pricing_truth(&mut tx).await?;
    if let Some(expected) = expected_updated_at {
        let current = sqlx::query_scalar::<_, chrono::DateTime<chrono::Utc>>(
            "SELECT updated_at FROM parties WHERE id = $1 FOR UPDATE",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
        if current != expected {
            return Err(AppError::new(
                axum::http::StatusCode::CONFLICT,
                "version_conflict",
                "This customer or supplier changed since you opened it. Reload and try again.",
            ));
        }
    }
    let before = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT jsonb_build_object(
            'display_name', display_name,
            'entity_type', COALESCE(entity_type, 'unknown'),
            'is_customer', is_customer,
            'is_supplier', is_supplier,
            'customer_group_id', customer_group_id,
            'customer_payment_terms_days', customer_payment_terms_days,
            'customer_credit_limit', customer_credit_limit,
            'supplier_payment_terms_days', supplier_payment_terms_days,
            'phone', phone, 'email', email, 'notes', notes,
            'legal_name', legal_name, 'address', address, 'contact_name', contact_name,
            'contact_email', contact_email, 'contact_role', contact_role,
            'contact_phone', contact_phone, 'map_url', map_url,
            'extra_phones', extra_phones, 'extra_emails', extra_emails,
            'contact_extra_phones', contact_extra_phones,
            'contact_extra_emails', contact_extra_emails
         ) FROM parties WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    // Cashier identity/role edits cannot implicitly erase books-only controls.
    // Owner/accountant retain existing documented role-cleanup behavior.
    if !controls_allowed
        && ((!write.is_customer
            && (before["customer_group_id"].is_string()
                || before["customer_payment_terms_days"].is_number()
                || before["customer_credit_limit"].is_number()))
            || (!write.is_supplier && before["supplier_payment_terms_days"].is_number()))
    {
        return Err(AppError::forbidden());
    }
    let write = international_phones(write, home_dial, Some(&before));
    // Extras are checked against the main values as they will be stored,
    // read under the row lock, so a repeat of the stored or new main value
    // is dropped even when the request leaves one of them out.
    let lists = updated_lists(&write, &before);
    let lists_changed = [
        "extra_phones",
        "extra_emails",
        "contact_extra_phones",
        "contact_extra_emails",
    ]
    .iter()
    .zip(&lists)
    .map(|(key, list)| stored_list_changed(list, &before, key))
    .collect::<Vec<_>>();
    let result = sqlx::query(
        "UPDATE parties SET display_name = $2, is_customer = $3, is_supplier = $4,
            notes = COALESCE($5, notes), phone = COALESCE($6, phone), email = COALESCE($7, email),
            customer_group_id = CASE WHEN NOT $3 THEN NULL WHEN $8 THEN $9 ELSE customer_group_id END,
            customer_payment_terms_days = CASE WHEN NOT $3 THEN NULL WHEN $10 THEN $11 ELSE customer_payment_terms_days END,
            customer_credit_limit = CASE WHEN NOT $3 THEN NULL WHEN $12 THEN $13 ELSE customer_credit_limit END,
            supplier_payment_terms_days = CASE WHEN NOT $4 THEN NULL WHEN $14 THEN $15 ELSE supplier_payment_terms_days END,
            legal_name = CASE WHEN $16 THEN $17 ELSE legal_name END,
            address = CASE WHEN $18 THEN $19 ELSE address END,
            contact_name = CASE WHEN $20 THEN $21 ELSE contact_name END,
            entity_type = CASE WHEN $22 THEN $23 ELSE entity_type END,
            contact_email = CASE WHEN $24 THEN $25 ELSE contact_email END,
            contact_role = CASE WHEN $26 THEN $27 ELSE contact_role END,
            contact_phone = CASE WHEN $28 THEN $29 ELSE contact_phone END,
            map_url = CASE WHEN $30 THEN $31 ELSE map_url END,
            extra_phones = CASE WHEN $32 THEN $33 ELSE extra_phones END,
            extra_emails = CASE WHEN $34 THEN $35 ELSE extra_emails END,
            contact_extra_phones = CASE WHEN $36 THEN $37 ELSE contact_extra_phones END,
            contact_extra_emails = CASE WHEN $38 THEN $39 ELSE contact_extra_emails END,
            updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(write.display_name.trim())
    .bind(write.is_customer)
    .bind(write.is_supplier)
    .bind(write.notes.as_deref())
    .bind(write.phone.as_ref().map(|phone| phone.trim()))
    .bind(write.email.as_ref().map(|email| email.trim()))
    .bind(write.customer_group_id.is_some())
    .bind(
        write
            .customer_group_id
            .as_ref()
            .and_then(|value| value.as_deref()),
    )
    .bind(write.customer_payment_terms_days.is_some())
    .bind(
        write
            .customer_payment_terms_days
            .as_ref()
            .and_then(|value| *value),
    )
    .bind(write.customer_credit_limit.is_some())
    .bind(parse_limit(
        write.customer_credit_limit.as_ref().and_then(|value| value.as_deref()),
        "customer_credit_limit",
    )?)
    .bind(write.supplier_payment_terms_days.is_some())
    .bind(
        write
            .supplier_payment_terms_days
            .as_ref()
            .and_then(|value| *value),
    )
    .bind(write.legal_name.is_some())
    .bind(normalized_profile_value(&write.legal_name))
    .bind(write.address.is_some())
    .bind(normalized_profile_value(&write.address))
    .bind(write.contact_name.is_some())
    .bind(normalized_profile_value(&write.contact_name))
    .bind(write.entity_type.is_some())
    .bind(write.entity_type.and_then(PartyEntityType::recorded_value))
    .bind(write.contact_email.is_some())
    .bind(normalized_profile_value(&write.contact_email))
    .bind(write.contact_role.is_some())
    .bind(normalized_profile_value(&write.contact_role))
    .bind(write.contact_phone.is_some())
    .bind(normalized_profile_value(&write.contact_phone))
    .bind(write.map_url.is_some())
    .bind(normalized_profile_value(&write.map_url))
    .bind(lists_changed[0])
    .bind(lists[0].clone())
    .bind(lists_changed[1])
    .bind(lists[1].clone())
    .bind(lists_changed[2])
    .bind(lists[2].clone())
    .bind(lists_changed[3])
    .bind(lists[3].clone())
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Customer or supplier not found."));
    }
    let after = sqlx::query_scalar::<_, serde_json::Value>(
        "SELECT jsonb_build_object(
            'display_name', display_name,
            'entity_type', COALESCE(entity_type, 'unknown'),
            'is_customer', is_customer,
            'is_supplier', is_supplier,
            'customer_group_id', customer_group_id,
            'customer_payment_terms_days', customer_payment_terms_days,
            'customer_credit_limit', customer_credit_limit,
            'supplier_payment_terms_days', supplier_payment_terms_days,
            'phone', phone, 'email', email, 'notes', notes,
            'legal_name', legal_name, 'address', address, 'contact_name', contact_name,
            'contact_email', contact_email, 'contact_role', contact_role,
            'contact_phone', contact_phone, 'map_url', map_url,
            'extra_phones', extra_phones, 'extra_emails', extra_emails,
            'contact_extra_phones', contact_extra_phones,
            'contact_extra_emails', contact_extra_emails
         ) FROM parties WHERE id = $1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'party.update', 'party', $3,
            jsonb_build_object('before', $4::jsonb, 'after', $5::jsonb))",
    )
    .bind(new_id())
    .bind(author.user_id())
    .bind(id)
    .bind(before)
    .bind(after)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_party(pool, id).await
}

#[derive(Debug, Deserialize)]
pub struct ArchivePartyRequest {
    pub expected_name: String,
    pub reason: String,
}

pub async fn archive_party(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: ArchivePartyRequest,
) -> Result<Party, AppError> {
    let reason = request.reason.trim();
    if !(10..=500).contains(&reason.chars().count()) {
        return Err(AppError::validation(
            "The reason must be 10 to 500 characters.",
        ));
    }
    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT display_name, is_active FROM parties WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    let name: String = row.try_get("display_name")?;
    let active: bool = row.try_get("is_active")?;
    if !active {
        return Err(AppError::conflict(
            "This customer or supplier is already archived.",
        ));
    }
    if request.expected_name.trim() != name {
        return Err(AppError::conflict(
            "The name changed. Review it before archiving.",
        ));
    }
    sqlx::query("UPDATE parties SET is_active = FALSE, updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'party.archive', 'party', $3, jsonb_build_object('reason', $4::text))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(id)
    .bind(reason)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_party(pool, id).await
}

pub async fn restore_party(pool: &PgPool, actor_id: &str, id: &str) -> Result<Party, AppError> {
    let mut tx = pool.begin().await?;
    let active =
        sqlx::query_scalar::<_, bool>("SELECT is_active FROM parties WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    if active {
        return Err(AppError::conflict(
            "This customer or supplier is already active.",
        ));
    }
    sqlx::query("UPDATE parties SET is_active = TRUE, updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'party.restore', 'party', $3, '{}'::jsonb)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_party(pool, id).await
}

pub(super) fn map_party(row: sqlx::postgres::PgRow) -> Result<Party, AppError> {
    use sqlx::Row;
    Ok(Party {
        id: row.try_get("id")?,
        display_name: row.try_get("display_name")?,
        entity_type: PartyEntityType::from_recorded_value(
            row.try_get::<Option<String>, _>("entity_type")?.as_deref(),
        )?,
        legal_name: row.try_get("legal_name")?,
        address: row.try_get("address")?,
        contact_name: row.try_get("contact_name")?,
        contact_email: row.try_get("contact_email")?,
        contact_role: row.try_get("contact_role")?,
        contact_phone: row.try_get("contact_phone")?,
        map_url: row.try_get("map_url")?,
        extra_phones: row
            .try_get::<Option<Vec<String>>, _>("extra_phones")?
            .unwrap_or_default(),
        extra_emails: row
            .try_get::<Option<Vec<String>>, _>("extra_emails")?
            .unwrap_or_default(),
        contact_extra_phones: row
            .try_get::<Option<Vec<String>>, _>("contact_extra_phones")?
            .unwrap_or_default(),
        contact_extra_emails: row
            .try_get::<Option<Vec<String>>, _>("contact_extra_emails")?
            .unwrap_or_default(),
        is_customer: row.try_get("is_customer")?,
        is_supplier: row.try_get("is_supplier")?,
        notes: row.try_get("notes")?,
        phone: row.try_get("phone")?,
        email: row.try_get("email")?,
        source_context: row.try_get("source_context")?,
        created_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
            .to_rfc3339(),
        customer_group_id: row.try_get("customer_group_id")?,
        customer_group_name: row.try_get("customer_group_name")?,
        customer_payment_terms_days: row.try_get("customer_payment_terms_days")?,
        customer_credit_limit: row
            .try_get::<Option<rust_decimal::Decimal>, _>("customer_credit_limit")?
            .map(money_string),
        customer_group_credit_limit: row
            .try_get::<Option<rust_decimal::Decimal>, _>("customer_group_credit_limit")?
            .map(money_string),
        effective_customer_credit_limit: row
            .try_get::<Option<rust_decimal::Decimal>, _>("effective_customer_credit_limit")?
            .map(money_string),
        has_overdue_receivables: row.try_get("has_overdue_receivables")?,
        supplier_payment_terms_days: row.try_get("supplier_payment_terms_days")?,
        effective_customer_payment_terms_days: row
            .try_get("effective_customer_payment_terms_days")?,
        effective_supplier_payment_terms_days: row
            .try_get("effective_supplier_payment_terms_days")?,
        is_active: row.try_get("is_active")?,
        avatar_version: row.try_get("avatar_version")?,
        updated_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
            .to_rfc3339(),
    })
}

#[cfg(test)]
#[path = "party_profile_tests.rs"]
mod profile_tests;

#[cfg(test)]
mod version_tests {
    use super::*;

    #[test]
    fn expected_updated_at_round_trips_the_returned_value() {
        let stored = chrono::DateTime::parse_from_rfc3339("2026-10-20T08:15:30.123456+00:00")
            .expect("valid time")
            .with_timezone(&chrono::Utc);
        assert_eq!(
            parse_expected_updated_at(Some(&stored.to_rfc3339())).ok(),
            Some(Some(stored))
        );
        assert_eq!(parse_expected_updated_at(None).ok(), Some(None));
        assert!(parse_expected_updated_at(Some("yesterday")).is_err());
        assert_eq!(party_archived().code, "party_archived");
    }

    #[test]
    fn an_edit_keeps_numbers_sent_back_as_saved() {
        let write: PartyWrite = serde_json::from_value(serde_json::json!({
            "display_name": "Old shop", "is_customer": true, "is_supplier": false,
            "phone": " 5555 1234 ", "contact_phone": "6666 1234",
            "extra_phones": ["7777 1234", "3333 1234"]
        }))
        .unwrap();
        let stored = serde_json::json!({
            "phone": "5555 1234", "contact_phone": null,
            "extra_phones": ["7777 1234"]
        });
        let write = international_phones(write, Some("974"), Some(&stored));
        assert_eq!(write.phone.as_deref(), Some(" 5555 1234 "));
        assert_eq!(write.contact_phone, Some(Some("+97466661234".to_owned())));
        assert_eq!(
            write.extra_phones,
            Some(vec!["7777 1234".to_owned(), "+97433331234".to_owned()])
        );
        // A new customer's numbers are always stored in international form.
        let write: PartyWrite = serde_json::from_value(serde_json::json!({
            "display_name": "New shop", "is_customer": true, "is_supplier": false,
            "phone": "5555 1234"
        }))
        .unwrap();
        let write = international_phones(write, Some("974"), None);
        assert_eq!(write.phone.as_deref(), Some("+97455551234"));
    }
}

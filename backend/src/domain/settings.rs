use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BusinessProfile {
    Electronics,
    GeneralRetail,
    Restaurant,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RetailCapabilities {
    pub device_identity: bool,
    pub trade_ins: bool,
    pub warranties: bool,
    pub immediate_services: bool,
    pub delivery: bool,
    /// Tables and kitchen tickets on the till (0115).
    pub table_service: bool,
}

impl BusinessProfile {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Electronics => "electronics",
            Self::GeneralRetail => "general_retail",
            Self::Restaurant => "restaurant",
        }
    }

    fn default_capabilities(self) -> RetailCapabilities {
        match self {
            Self::Electronics => RetailCapabilities {
                device_identity: true,
                trade_ins: true,
                warranties: true,
                immediate_services: true,
                delivery: false,
                table_service: false,
            },
            Self::GeneralRetail => RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: true,
                delivery: false,
                table_service: false,
            },
            Self::Restaurant => RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: false,
                delivery: false,
                table_service: true,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopSettings {
    pub shop_name: String,
    /// Shop location (0092): ISO 3166-1 country, one of its IANA zones, and
    /// the country's ISO 4217 book currency at its minor units. Fixed after
    /// the first posting.
    pub country_code: String,
    pub time_zone: String,
    pub base_currency: String,
    pub money_scale: i16,
    pub rounding_mode: String,
    pub tax_treatment: String,
    pub tax_configured: bool,
    pub tax_applied: bool,
    pub tax_status: String,
    pub compliance_certified: bool,
    pub not_legal_guidance: bool,
    pub device_cost_method: String,
    pub accessory_cost_method: String,
    pub accessory_cost_policy_status: String,
    pub allow_retrospective_recosting: bool,
    pub allow_backdated_posting: bool,
    pub business_profile: BusinessProfile,
    pub capabilities: RetailCapabilities,
    pub warranty_terms_text: String,
    pub warranty_duration_days: Option<i32>,
    pub updated_at: DateTime<Utc>,
    pub business_address: Option<String>,
    pub business_phone: Option<String>,
    pub business_email: Option<String>,
    /// Settings › Shop only (0091); issued documents keep their frozen issuer.
    pub business_website: Option<String>,
    pub commercial_registration: Option<String>,
    pub tax_number: Option<String>,
    pub document_template_default: String,
    pub document_paper_default: String,
    pub configuration_version: i32,
    pub onboarding_completed_at: Option<DateTime<Utc>>,
    /// Record tables open with only the name column (0107): set once at the
    /// first setup completion; shops set up before keep their columns.
    pub starts_empty: bool,
    /// Invoices & quotes configuration (0078). UI prefills only; never read
    /// back by issued documents, which freeze what they print at issue.
    pub quote_validity_days: Option<i32>,
    pub invoice_default_notes: Option<String>,
    pub quote_default_terms: Option<String>,
    pub payment_details_text: Option<String>,
    pub receipt_footer_text: Option<String>,
    pub return_policy_text: Option<String>,
    pub receipt_shows_reference_notes: bool,
    /// Null keeps today's `KW-SI-{8 digits}` / `QT-{6 digits}` formats.
    pub invoice_number_prefix: Option<String>,
    pub quote_number_prefix: Option<String>,
    /// Current logo (0079), or null. Bytes are served separately.
    pub logo: Option<BusinessLogoSummary>,
    /// Service charge (0122): a percent, or null when off.
    pub service_charge_percent: Option<String>,
    pub service_charge_dine_in_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BusinessLogoSummary {
    pub asset_id: String,
    pub sha256: String,
    pub mime: String,
    pub byte_size: i32,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub uploaded_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SettingsPatch {
    pub business_address: Option<String>,
    pub business_phone: Option<String>,
    pub business_email: Option<String>,
    // Left out when absent so a setup retry hashes the same payload it did
    // before these fields existed (`business_setup` request hash).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub business_website: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commercial_registration: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_number: Option<String>,
    /// Shop location (0092). The zone may be left out when the country has
    /// one; the currency always follows the country and may be left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub country_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_currency: Option<String>,
    pub document_template_default: Option<String>,
    pub document_paper_default: Option<String>,
    pub shop_name: Option<String>,
    pub tax_treatment: Option<String>,
    pub tax_configured: Option<bool>,
    pub warranty_terms_text: Option<String>,
    /// Omitted keeps the default length; `null` clears it.
    #[serde(
        default,
        deserialize_with = "crate::domain::document_settings::present"
    )]
    pub warranty_duration_days: Option<Option<i32>>,
    pub business_profile: Option<BusinessProfile>,
    pub capabilities: Option<RetailCapabilitiesPatch>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RetailCapabilitiesPatch {
    pub device_identity: bool,
    pub trade_ins: bool,
    pub warranties: bool,
    pub immediate_services: bool,
    #[serde(default)]
    pub delivery: Option<bool>,
    #[serde(default)]
    pub table_service: Option<bool>,
}

/// The shop's country, time zone and book currency at its minor units
/// (`docs/policies.md`, Shop location). The session and customer links carry
/// it so dates, times and amounts follow the shop.
#[derive(Debug, Clone, Serialize)]
pub struct ShopLocation {
    pub country_code: String,
    pub time_zone: String,
    pub base_currency: String,
    pub money_scale: i16,
}

impl From<&ShopSettings> for ShopLocation {
    fn from(settings: &ShopSettings) -> Self {
        Self {
            country_code: settings.country_code.clone(),
            time_zone: settings.time_zone.clone(),
            base_currency: settings.base_currency.clone(),
            money_scale: settings.money_scale,
        }
    }
}

/// Reads only the shop location, for customer links that have no session.
pub async fn get_shop_location<'e, E>(executor: E) -> Result<ShopLocation, AppError>
where
    E: sqlx::PgExecutor<'e>,
{
    let (country_code, time_zone, base_currency, money_scale) = sqlx::query_as(
        "SELECT country_code, time_zone, base_currency, money_scale FROM shop_settings WHERE id = 1",
    )
    .fetch_one(executor)
    .await?;
    Ok(ShopLocation {
        country_code,
        time_zone,
        base_currency,
        money_scale,
    })
}

const SETTINGS_SELECT: &str =
    "SELECT shop_name, country_code, time_zone, base_currency, money_scale, rounding_mode, tax_treatment,
    tax_configured, tax_applied, compliance_certified, not_legal_guidance,
    device_cost_method, accessory_cost_method, accessory_cost_policy_status,
    allow_retrospective_recosting, allow_backdated_posting,
    business_profile, capability_device_identity, capability_trade_ins,
    capability_warranties, capability_immediate_services, capability_delivery,
    capability_table_service,
    warranty_terms_text, warranty_duration_days, updated_at,
    business_address, business_phone, business_email, document_template_default, document_paper_default,
    business_website, commercial_registration, tax_number,
    configuration_version, onboarding_completed_at, starts_empty,
    quote_validity_days, invoice_default_notes, quote_default_terms, payment_details_text,
    receipt_footer_text, return_policy_text, receipt_shows_reference_notes,
    invoice_number_prefix, quote_number_prefix,
    service_charge_percent, service_charge_dine_in_only,
    (SELECT jsonb_build_object('asset_id', la.id, 'sha256', la.sha256, 'mime', la.mime,
            'byte_size', octet_length(la.bytes), 'width', la.width, 'height', la.height,
            'uploaded_at', la.created_at)
       FROM business_logo_assets la WHERE la.id = shop_settings.current_logo_asset_id) AS logo
    FROM shop_settings WHERE id = 1";

pub async fn get_settings(pool: &PgPool) -> Result<ShopSettings, AppError> {
    map_settings(sqlx::query(SETTINGS_SELECT).fetch_one(pool).await?)
}

pub async fn get_settings_tx(
    tx: &mut Transaction<'_, Postgres>,
    lock: bool,
) -> Result<ShopSettings, AppError> {
    let mut query = sqlx::QueryBuilder::<Postgres>::new(SETTINGS_SELECT);
    if lock {
        query.push(" FOR UPDATE");
    }
    map_settings(query.build().fetch_one(&mut **tx).await?)
}

fn map_settings(row: sqlx::postgres::PgRow) -> Result<ShopSettings, AppError> {
    use sqlx::Row;
    let tax_configured: bool = row.try_get("tax_configured")?;
    let tax_treatment: String = row.try_get("tax_treatment")?;
    let business_profile = match row.try_get::<String, _>("business_profile")?.as_str() {
        "electronics" => BusinessProfile::Electronics,
        "general_retail" => BusinessProfile::GeneralRetail,
        "restaurant" => BusinessProfile::Restaurant,
        _ => return Err(AppError::internal()),
    };
    let tax_status = if !tax_configured {
        "not_configured".to_string()
    } else {
        tax_treatment.clone()
    };
    Ok(ShopSettings {
        shop_name: row.try_get("shop_name")?,
        country_code: row.try_get("country_code")?,
        time_zone: row.try_get("time_zone")?,
        base_currency: row.try_get("base_currency")?,
        money_scale: row.try_get("money_scale")?,
        rounding_mode: row.try_get("rounding_mode")?,
        tax_treatment,
        tax_configured,
        tax_applied: row.try_get("tax_applied")?,
        tax_status,
        compliance_certified: row.try_get("compliance_certified")?,
        not_legal_guidance: row.try_get("not_legal_guidance")?,
        device_cost_method: row.try_get("device_cost_method")?,
        accessory_cost_method: row.try_get("accessory_cost_method")?,
        accessory_cost_policy_status: row.try_get("accessory_cost_policy_status")?,
        allow_retrospective_recosting: row.try_get("allow_retrospective_recosting")?,
        allow_backdated_posting: row.try_get("allow_backdated_posting")?,
        business_profile,
        capabilities: RetailCapabilities {
            device_identity: row.try_get("capability_device_identity")?,
            trade_ins: row.try_get("capability_trade_ins")?,
            warranties: row.try_get("capability_warranties")?,
            immediate_services: row.try_get("capability_immediate_services")?,
            delivery: row.try_get("capability_delivery")?,
            table_service: row.try_get("capability_table_service")?,
        },
        warranty_terms_text: row.try_get("warranty_terms_text")?,
        warranty_duration_days: row.try_get("warranty_duration_days")?,
        updated_at: row.try_get("updated_at")?,
        business_address: row.try_get("business_address")?,
        business_phone: row.try_get("business_phone")?,
        business_email: row.try_get("business_email")?,
        business_website: row.try_get("business_website")?,
        commercial_registration: row.try_get("commercial_registration")?,
        tax_number: row.try_get("tax_number")?,
        document_template_default: row.try_get("document_template_default")?,
        document_paper_default: row.try_get("document_paper_default")?,
        configuration_version: row.try_get("configuration_version")?,
        onboarding_completed_at: row.try_get("onboarding_completed_at")?,
        starts_empty: row.try_get("starts_empty")?,
        quote_validity_days: row.try_get("quote_validity_days")?,
        invoice_default_notes: row.try_get("invoice_default_notes")?,
        quote_default_terms: row.try_get("quote_default_terms")?,
        payment_details_text: row.try_get("payment_details_text")?,
        receipt_footer_text: row.try_get("receipt_footer_text")?,
        return_policy_text: row.try_get("return_policy_text")?,
        receipt_shows_reference_notes: row.try_get("receipt_shows_reference_notes")?,
        invoice_number_prefix: row.try_get("invoice_number_prefix")?,
        quote_number_prefix: row.try_get("quote_number_prefix")?,
        logo: row
            .try_get::<Option<serde_json::Value>, _>("logo")?
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| AppError::internal())?,
        service_charge_percent: row
            .try_get::<Option<rust_decimal::Decimal>, _>("service_charge_percent")?
            .map(crate::money::percent_string),
        service_charge_dine_in_only: row.try_get("service_charge_dine_in_only")?,
    })
}

/// Legacy entry point preserves its payload while locking read/merge/update
/// and audit as one transaction. Managed callers use business_setup authority.
pub async fn patch_settings(
    pool: &PgPool,
    actor_id: &str,
    patch: SettingsPatch,
) -> Result<ShopSettings, AppError> {
    let mut tx = pool.begin().await?;
    let authorized: Option<bool> =
        sqlx::query_scalar("SELECT (role='owner' AND is_active) FROM users WHERE id=$1 FOR UPDATE")
            .bind(actor_id)
            .fetch_optional(&mut *tx)
            .await?;
    if authorized != Some(true) {
        return Err(AppError::forbidden());
    }
    let result = patch_settings_tx(&mut tx, actor_id, patch, None).await?;
    tx.commit().await?;
    Ok(result)
}

pub async fn patch_settings_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    patch: SettingsPatch,
    expected_version: Option<i32>,
) -> Result<ShopSettings, AppError> {
    let current = get_settings_tx(tx, true).await?;
    if expected_version.is_some_and(|expected| expected != current.configuration_version) {
        return Err(AppError::version_conflict(current.configuration_version));
    }
    let locale = merge_locale(
        patch.country_code,
        patch.time_zone,
        patch.base_currency,
        &current,
    )?;

    let business_address =
        merge_contact(patch.business_address, current.business_address, 2000, true)?;
    let business_phone = merge_contact(patch.business_phone, current.business_phone, 80, false)?;
    let business_email = merge_contact(patch.business_email, current.business_email, 254, false)?
        .map(|email| email.to_ascii_lowercase());
    if let Some(email) = &business_email {
        crate::email::validate_email_address(email)
            .map_err(|_| AppError::validation("Enter a valid shop email address."))?;
    }
    // Kept before the merges move them, so the audit can name what changed.
    let prior_identity = ShopIdentity {
        business_website: current.business_website.clone(),
        commercial_registration: current.commercial_registration.clone(),
        tax_number: current.tax_number.clone(),
    };
    let business_website = match patch.business_website {
        Some(raw) => normalize_website(&raw)?,
        None => current.business_website,
    };
    let commercial_registration = merge_registration(
        patch.commercial_registration,
        current.commercial_registration,
        "Enter the commercial registration number with letters, digits, spaces, - or / only.",
    )?;
    let tax_number = merge_registration(
        patch.tax_number,
        current.tax_number,
        "Enter the tax number with letters, digits, spaces, - or / only.",
    )?;
    let changed_fields = prior_identity.changed_fields(&ShopIdentity {
        business_website: business_website.clone(),
        commercial_registration: commercial_registration.clone(),
        tax_number: tax_number.clone(),
    });
    let template = patch
        .document_template_default
        .unwrap_or(current.document_template_default);
    let paper = patch
        .document_paper_default
        .unwrap_or(current.document_paper_default);
    if !matches!(template.as_str(), "simple" | "detailed")
        || !matches!(paper.as_str(), "a4" | "a5" | "thermal")
    {
        return Err(AppError::validation(
            "Choose a valid document layout and paper size.",
        ));
    }
    let ShopTypeChange {
        business_profile,
        capabilities,
        devices_must_be_gone_to,
    } = resolve_shop_type(
        current.business_profile,
        &current.capabilities,
        patch.business_profile,
        patch.capabilities,
    )?;
    if let Some(action) = devices_must_be_gone_to {
        refuse_devices_in_stock(tx, action).await?;
    }
    let shop_name = match patch.shop_name {
        Some(name) => normalize_shop_name(&name)?,
        None => current.shop_name,
    };
    let tax_treatment = match patch.tax_treatment {
        Some(value) => {
            let value = value.trim().to_string();
            if value.is_empty() || value.len() > 80 {
                return Err(AppError::validation(
                    "The tax note must be 1 to 80 characters.",
                ));
            }
            value
        }
        None => current.tax_treatment,
    };
    let tax_configured = patch.tax_configured.unwrap_or(current.tax_configured);
    let warranty_terms_text = patch
        .warranty_terms_text
        .unwrap_or(current.warranty_terms_text);
    if warranty_terms_text.len() > 4000 {
        return Err(AppError::validation("The warranty terms are too long."));
    }
    let warranty_duration_days = match patch.warranty_duration_days {
        Some(value) => value,
        None => current.warranty_duration_days,
    };
    if let Some(days) = warranty_duration_days
        && days < 0
    {
        return Err(AppError::validation(
            "Warranty length cannot be below zero days.",
        ));
    }

    sqlx::query(
        "UPDATE shop_settings SET
            business_address = $13,
            business_phone = $14,
            business_email = $15,
            document_template_default = $16,
            document_paper_default = $17,
            business_website = $18,
            commercial_registration = $19,
            tax_number = $20,
            country_code = $21,
            time_zone = $22,
            base_currency = $23,
            money_scale = $24,
            shop_name = $1,
            tax_treatment = $2,
            tax_configured = $3,
            tax_applied = FALSE,
            warranty_terms_text = $4,
            warranty_duration_days = $5,
            business_profile = $6,
            capability_device_identity = $7,
            capability_trade_ins = $8,
            capability_warranties = $9,
            capability_immediate_services = $10,
            capability_delivery = $11,
            capability_table_service = $25,
            configuration_version = configuration_version + 1,
            updated_at = clock_timestamp(),
            updated_by_user_id = $12
         WHERE id = 1",
    )
    .bind(&shop_name)
    .bind(&tax_treatment)
    .bind(tax_configured)
    .bind(&warranty_terms_text)
    .bind(warranty_duration_days)
    .bind(business_profile.as_str())
    .bind(capabilities.device_identity)
    .bind(capabilities.trade_ins)
    .bind(capabilities.warranties)
    .bind(capabilities.immediate_services)
    .bind(capabilities.delivery)
    .bind(actor_id)
    .bind(business_address)
    .bind(business_phone)
    .bind(business_email)
    .bind(&template)
    .bind(&paper)
    .bind(business_website)
    .bind(commercial_registration)
    .bind(tax_number)
    .bind(&locale.country_code)
    .bind(&locale.time_zone)
    .bind(&locale.base_currency)
    .bind(i16::try_from(locale.money_scale).map_err(|_| AppError::internal())?)
    .bind(capabilities.table_service)
    .execute(&mut **tx)
    .await?;

    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'settings.patch', 'shop_settings', '1', $3)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(serde_json::json!({
        "business_profile": business_profile,
        "capabilities": capabilities,
        "country_code": locale.country_code,
        "time_zone": locale.time_zone,
        "base_currency": locale.base_currency,
        "prior_version": current.configuration_version,
        "configuration_version": current.configuration_version + 1,
        "changed_fields": changed_fields,
    }))
    .execute(&mut **tx)
    .await?;

    get_settings_tx(tx, false).await
}

/// The shop's website and registration numbers, compared so the settings
/// audit names which of them a patch changed.
struct ShopIdentity {
    business_website: Option<String>,
    commercial_registration: Option<String>,
    tax_number: Option<String>,
}

impl ShopIdentity {
    fn changed_fields(&self, next: &ShopIdentity) -> Vec<&'static str> {
        [
            (
                "business_website",
                self.business_website != next.business_website,
            ),
            (
                "commercial_registration",
                self.commercial_registration != next.commercial_registration,
            ),
            ("tax_number", self.tax_number != next.tax_number),
        ]
        .into_iter()
        .filter_map(|(field, changed)| changed.then_some(field))
        .collect()
    }
}

/// The requested shop location, or the current one when none of the three
/// fields was sent. A new country without a zone takes its only zone (or asks
/// for one); a kept country keeps its zone. The database refuses any change
/// once the books have a posting (`currency_locked`).
fn merge_locale(
    country_code: Option<String>,
    time_zone: Option<String>,
    base_currency: Option<String>,
    current: &ShopSettings,
) -> Result<crate::locale::ShopLocale, AppError> {
    if country_code.is_none() && time_zone.is_none() && base_currency.is_none() {
        return Ok(crate::locale::ShopLocale {
            country_code: current.country_code.clone(),
            time_zone: current.time_zone.clone(),
            base_currency: current.base_currency.clone(),
            money_scale: i32::from(current.money_scale),
        });
    }
    let country = country_code.unwrap_or_else(|| current.country_code.clone());
    let time_zone = time_zone
        .or_else(|| (country.trim() == current.country_code).then(|| current.time_zone.clone()));
    crate::locale::resolve(&country, time_zone.as_deref(), base_currency.as_deref())
}

fn merge_contact(
    incoming: Option<String>,
    prior: Option<String>,
    max: usize,
    multiline: bool,
) -> Result<Option<String>, AppError> {
    let Some(incoming) = incoming else {
        return Ok(prior);
    };
    let value = incoming.trim();
    if value.chars().count() > max
        || value
            .chars()
            .any(|c| c.is_control() && !(multiline && matches!(c, '\n' | '\r')))
    {
        return Err(AppError::validation("A shop contact detail is not valid."));
    }
    Ok((!value.is_empty()).then(|| value.to_owned()))
}

/// The shop's website as a bare host and optional path (`shop.qa`,
/// `shop.qa/menu`): any `http://` or `https://` is dropped and the host is
/// lowercased. Empty clears it; a scheme with nothing after it is refused.
/// Each host label is 1–63 letters, digits or inner hyphens.
fn normalize_website(raw: &str) -> Result<Option<String>, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let invalid = || AppError::validation("Enter the shop website like shop.qa, without spaces.");
    let lowered = trimmed.to_ascii_lowercase();
    let bare = lowered
        .strip_prefix("https://")
        .or_else(|| lowered.strip_prefix("http://"))
        .map(|rest| &trimmed[trimmed.len() - rest.len()..])
        .unwrap_or(trimmed)
        .trim_end_matches('/');
    if bare.is_empty() {
        return Err(invalid());
    }
    let (host, path) = bare.split_once('/').unwrap_or((bare, ""));
    let host = host.to_ascii_lowercase();
    let labels: Vec<&str> = host.split('.').collect();
    let host_valid = host.len() >= 4
        && labels.len() >= 2
        && labels.iter().all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        });
    let path_valid = path
        .chars()
        .all(|c| c.is_ascii_graphic() && !matches!(c, '"' | '<' | '>' | '\\' | '`'));
    let website = if path.is_empty() {
        host
    } else {
        format!("{host}/{path}")
    };
    if !host_valid || !path_valid || website.len() > 253 {
        return Err(invalid());
    }
    Ok(Some(website))
}

/// A registration or tax number: trimmed, 1–40 letters, digits, spaces,
/// `-` or `/`, with at least one letter or digit. Empty clears it; absent
/// keeps the stored value.
fn merge_registration(
    incoming: Option<String>,
    prior: Option<String>,
    message: &'static str,
) -> Result<Option<String>, AppError> {
    let Some(incoming) = incoming else {
        return Ok(prior);
    };
    let value = incoming.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if value.chars().count() > 40
        || !value.chars().any(char::is_alphanumeric)
        || !value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '/'))
    {
        return Err(AppError::validation(message));
    }
    Ok(Some(value.to_owned()))
}

/// Trimmed shop or signup business name: 1–120 UTF-8 bytes.
pub const SHOP_NAME_MAX_BYTES: usize = 120;

pub fn shop_name_limit_message() -> &'static str {
    "Use a shorter name: up to 120 English letters or about 60 Arabic letters."
}

pub fn normalize_shop_name(raw: &str) -> Result<String, AppError> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(AppError::validation("Enter the shop name."));
    }
    if name.len() > SHOP_NAME_MAX_BYTES {
        return Err(AppError::validation(shop_name_limit_message()));
    }
    Ok(name.to_string())
}

/// Devices still in stock need tracking to be sold, returned or claimed, so
/// tracking stays on until none is left. The settings row lock held by the
/// caller and the share lock every device intake takes stop a new device
/// arriving meanwhile. A return or transfer of an existing device takes no
/// such lock, so one finishing at the same moment can still bring a device
/// back; it stays readable and sellable as before.
async fn refuse_devices_in_stock(
    tx: &mut Transaction<'_, Postgres>,
    action: &str,
) -> Result<(), AppError> {
    let in_stock: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM devices WHERE status IN ('available', 'return_hold', 'in_transit')",
    )
    .fetch_one(&mut **tx)
    .await?;
    if in_stock == 0 {
        return Ok(());
    }
    let devices = if in_stock == 1 {
        "1 device is".to_owned()
    } else {
        format!("{in_stock} devices are")
    };
    Err(AppError::conflict(format!(
        "{devices} still in stock. Sell, return or write them off before you {action}."
    )))
}

/// What a settings change leaves the shop with.
#[derive(Debug, PartialEq, Eq)]
struct ShopTypeChange {
    business_profile: BusinessProfile,
    capabilities: RetailCapabilities,
    /// Set when no device may be left in stock for the change to go ahead:
    /// the words that finish "... before you".
    devices_must_be_gone_to: Option<&'static str>,
}

/// The shop type and switches a change leads to, before anything is saved.
fn resolve_shop_type(
    current_profile: BusinessProfile,
    current: &RetailCapabilities,
    new_profile: Option<BusinessProfile>,
    new: Option<RetailCapabilitiesPatch>,
) -> Result<ShopTypeChange, AppError> {
    let business_profile = new_profile.unwrap_or(current_profile);
    let capabilities = match new {
        Some(capabilities) => RetailCapabilities {
            device_identity: capabilities.device_identity,
            trade_ins: capabilities.trade_ins,
            warranties: capabilities.warranties,
            immediate_services: capabilities.immediate_services,
            delivery: capabilities.delivery.unwrap_or(current.delivery),
            table_service: capabilities.table_service.unwrap_or(current.table_service),
        },
        None if new_profile.is_some() => business_profile.default_capabilities(),
        None => current.clone(),
    };
    validate_capabilities(business_profile, &capabilities)?;
    // A shop with tracking already off can still hold devices (saved before
    // this check existed, or returned since), so becoming a restaurant is
    // checked too.
    let becomes_restaurant = business_profile == BusinessProfile::Restaurant
        && current_profile != BusinessProfile::Restaurant;
    let devices_must_be_gone_to =
        if capabilities.device_identity || !(current.device_identity || becomes_restaurant) {
            None
        } else if becomes_restaurant {
            Some("make this shop a restaurant")
        } else {
            Some("turn off IMEI and serial number tracking")
        };
    Ok(ShopTypeChange {
        business_profile,
        capabilities,
        devices_must_be_gone_to,
    })
}

fn validate_capabilities(
    business_profile: BusinessProfile,
    capabilities: &RetailCapabilities,
) -> Result<(), AppError> {
    if business_profile == BusinessProfile::Electronics && !capabilities.device_identity {
        return Err(AppError::validation(
            "The electronics shop type needs IMEI or serial number tracking turned on.",
        ));
    }
    if business_profile == BusinessProfile::Restaurant && capabilities.device_identity {
        return Err(AppError::validation(
            "Restaurants don't track IMEI or serial numbers. Choose another shop type to turn it on.",
        ));
    }
    if !capabilities.device_identity && (capabilities.trade_ins || capabilities.warranties) {
        return Err(AppError::validation(
            "Trade-ins and warranties need IMEI or serial number tracking turned on.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        BusinessProfile, RetailCapabilities, RetailCapabilitiesPatch, SHOP_NAME_MAX_BYTES,
        SettingsPatch, ShopIdentity, ShopTypeChange, merge_registration, normalize_shop_name,
        normalize_website, resolve_shop_type, shop_name_limit_message, validate_capabilities,
    };

    #[test]
    fn identity_audit_names_only_changed_fields() {
        let identity = |website: Option<&str>, cr: Option<&str>, tax: Option<&str>| ShopIdentity {
            business_website: website.map(str::to_string),
            commercial_registration: cr.map(str::to_string),
            tax_number: tax.map(str::to_string),
        };
        let before = identity(Some("https://noor.qa"), Some("CR 1"), None);
        assert!(before.changed_fields(&before).is_empty());
        assert_eq!(
            before.changed_fields(&identity(None, Some("CR 1"), Some("T-9"))),
            ["business_website", "tax_number"]
        );
        assert_eq!(
            before.changed_fields(&identity(Some("https://noor.qa"), Some("CR 2"), None)),
            ["commercial_registration"]
        );
    }

    #[test]
    fn warranty_days_null_clears_and_omitted_keeps() {
        let patch = |body: serde_json::Value| -> SettingsPatch {
            serde_json::from_value(body).expect("settings patch")
        };
        assert_eq!(
            patch(serde_json::json!({"warranty_duration_days": null})).warranty_duration_days,
            Some(None)
        );
        assert_eq!(
            patch(serde_json::json!({"warranty_duration_days": 365})).warranty_duration_days,
            Some(Some(365))
        );
        assert_eq!(
            patch(serde_json::json!({"shop_name": "Al Noor"})).warranty_duration_days,
            None
        );
    }

    #[test]
    fn general_retail_defaults_keep_device_features_hidden() {
        assert_eq!(
            BusinessProfile::GeneralRetail.default_capabilities(),
            RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: true,
                delivery: false,
                table_service: false,
            }
        );
    }

    #[test]
    fn restaurant_defaults_turn_on_tables_and_never_devices() {
        let restaurant = BusinessProfile::Restaurant.default_capabilities();
        assert!(restaurant.table_service);
        assert!(!restaurant.device_identity && !restaurant.trade_ins && !restaurant.warranties);
        assert!(validate_capabilities(BusinessProfile::Restaurant, &restaurant).is_ok());
        let with_devices = RetailCapabilities {
            device_identity: true,
            ..restaurant
        };
        assert!(validate_capabilities(BusinessProfile::Restaurant, &with_devices).is_err());
    }

    #[test]
    fn shop_name_limit_counts_utf8_bytes_and_says_so() {
        assert_eq!(normalize_shop_name("  Al Noor  ").unwrap(), "Al Noor");
        assert_eq!(normalize_shop_name(&"a".repeat(120)).unwrap().len(), 120);
        let too_long = normalize_shop_name(&"a".repeat(121)).unwrap_err();
        assert_eq!(too_long.message, shop_name_limit_message());
        assert!(!shop_name_limit_message().contains("character"));
        // Arabic letters are two UTF-8 bytes; 60 fit and 61 do not.
        assert_eq!("م".len(), 2);
        assert!(normalize_shop_name(&"م".repeat(60)).is_ok());
        assert_eq!(
            normalize_shop_name(&"م".repeat(61)).unwrap_err().message,
            shop_name_limit_message()
        );
        // 40 three-byte letters are exactly the limit; 41 exceed it.
        assert_eq!("店".len() * 40, SHOP_NAME_MAX_BYTES);
        assert!(normalize_shop_name(&"店".repeat(40)).is_ok());
        assert!(normalize_shop_name(&"店".repeat(41)).is_err());
        assert_eq!(
            normalize_shop_name("   ").unwrap_err().message,
            "Enter the shop name."
        );
    }

    const PROFILES: [BusinessProfile; 3] = [
        BusinessProfile::Electronics,
        BusinessProfile::GeneralRetail,
        BusinessProfile::Restaurant,
    ];

    /// Every mix of the six switches.
    fn every_mix() -> Vec<RetailCapabilities> {
        (0..64u8)
            .map(|bits| RetailCapabilities {
                device_identity: bits & 1 != 0,
                trade_ins: bits & 2 != 0,
                warranties: bits & 4 != 0,
                immediate_services: bits & 8 != 0,
                delivery: bits & 16 != 0,
                table_service: bits & 32 != 0,
            })
            .collect()
    }

    /// The rules written out again by hand, so a change to the real ones shows.
    fn expected_refusal(
        profile: BusinessProfile,
        capabilities: &RetailCapabilities,
    ) -> Option<&'static str> {
        let tracked = capabilities.device_identity;
        match profile {
            BusinessProfile::Electronics if !tracked => {
                Some("The electronics shop type needs IMEI or serial number tracking turned on.")
            }
            BusinessProfile::Restaurant if tracked => Some(
                "Restaurants don't track IMEI or serial numbers. Choose another shop type to turn it on.",
            ),
            _ if !tracked && (capabilities.trade_ins || capabilities.warranties) => {
                Some("Trade-ins and warranties need IMEI or serial number tracking turned on.")
            }
            _ => None,
        }
    }

    #[test]
    fn every_shop_type_refuses_the_same_switches_in_the_same_words() {
        for profile in PROFILES {
            for capabilities in every_mix() {
                let refusal = validate_capabilities(profile, &capabilities)
                    .err()
                    .map(|error| error.message);
                assert_eq!(
                    refusal.as_deref(),
                    expected_refusal(profile, &capabilities),
                    "{profile:?} {capabilities:?}"
                );
            }
        }
    }

    /// The same list the browser's tests read, so neither side drifts.
    #[test]
    fn shop_type_defaults_and_locks_match_the_list_the_browser_is_tested_with() {
        let list: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../frontend/src/test/business-types.json"
            ))
            .expect("business type list"),
        )
        .expect("business type list is JSON");
        let list = list.as_array().expect("a list");
        assert_eq!(list.len(), PROFILES.len());
        for (entry, profile) in list.iter().zip(PROFILES) {
            assert_eq!(entry["value"], profile.as_str());
            let defaults = profile.default_capabilities();
            assert_eq!(entry["defaults"], serde_json::json!(defaults));
            assert_eq!(expected_refusal(profile, &defaults), None);
            // A switch is locked when no valid mix has it the other way.
            let locked: Vec<String> = serde_json::json!(defaults)
                .as_object()
                .expect("switches")
                .iter()
                .filter(|(switch, value)| {
                    every_mix().iter().all(|mix| {
                        expected_refusal(profile, mix).is_some()
                            || serde_json::json!(mix)[switch.as_str()] == **value
                    })
                })
                .map(|(switch, _)| switch.clone())
                .collect();
            let mut listed: Vec<String> = entry["locked"]
                .as_array()
                .expect("locked switches")
                .iter()
                .map(|switch| switch.as_str().expect("a switch").to_string())
                .collect();
            listed.sort();
            assert_eq!(listed, locked, "{profile:?}");
        }
    }

    #[test]
    fn every_shop_type_change_leads_to_the_same_switches() {
        let new_profiles = std::iter::once(None).chain(PROFILES.map(Some));
        for (current_profile, new_profile) in
            new_profiles.flat_map(|new| PROFILES.map(|current| (current, new)))
        {
            for current in every_mix() {
                if expected_refusal(current_profile, &current).is_some() {
                    continue;
                }
                let profile = new_profile.unwrap_or(current_profile);
                let check = |patch: Option<RetailCapabilitiesPatch>,
                             expected: RetailCapabilities| {
                    let change = resolve_shop_type(current_profile, &current, new_profile, patch);
                    let context = format!("{current_profile:?} {current:?} {new_profile:?}");
                    if let Some(refusal) = expected_refusal(profile, &expected) {
                        assert_eq!(change.unwrap_err().message, refusal, "{context}");
                        return;
                    }
                    let to_restaurant = profile == BusinessProfile::Restaurant
                        && current_profile != BusinessProfile::Restaurant;
                    let stops_tracking = current.device_identity && !expected.device_identity;
                    let action = match (to_restaurant, stops_tracking) {
                        (true, _) => Some("make this shop a restaurant"),
                        (false, true) => Some("turn off IMEI and serial number tracking"),
                        (false, false) => None,
                    };
                    assert_eq!(
                        change.unwrap(),
                        ShopTypeChange {
                            business_profile: profile,
                            capabilities: expected,
                            devices_must_be_gone_to: action,
                        },
                        "{context}"
                    );
                };
                // No switches sent: a new type brings its own, none keeps them.
                check(
                    None,
                    match new_profile {
                        Some(profile) => profile.default_capabilities(),
                        None => current.clone(),
                    },
                );
                for wanted in every_mix() {
                    let patch = |later: bool| RetailCapabilitiesPatch {
                        device_identity: wanted.device_identity,
                        trade_ins: wanted.trade_ins,
                        warranties: wanted.warranties,
                        immediate_services: wanted.immediate_services,
                        delivery: later.then_some(wanted.delivery),
                        table_service: later.then_some(wanted.table_service),
                    };
                    check(Some(patch(true)), wanted.clone());
                    // An older client leaves out delivery and tables.
                    check(
                        Some(patch(false)),
                        RetailCapabilities {
                            delivery: current.delivery,
                            table_service: current.table_service,
                            ..wanted.clone()
                        },
                    );
                }
            }
        }
    }

    #[test]
    fn dependent_capabilities_cannot_bypass_identity_requirement() {
        let error = validate_capabilities(
            BusinessProfile::GeneralRetail,
            &RetailCapabilities {
                device_identity: false,
                trade_ins: true,
                warranties: false,
                immediate_services: true,
                delivery: false,
                table_service: false,
            },
        );
        assert!(error.is_err());
    }

    #[test]
    fn website_drops_the_scheme_and_lowercases_the_host() {
        assert_eq!(
            normalize_website(" HTTPS://Shop.QA/Menu/ ")
                .unwrap()
                .as_deref(),
            Some("shop.qa/Menu")
        );
        assert_eq!(
            normalize_website("http://al-noor.com.qa")
                .unwrap()
                .as_deref(),
            Some("al-noor.com.qa")
        );
        assert_eq!(normalize_website("   ").unwrap(), None);
    }

    #[test]
    fn website_refuses_malformed_hosts_and_a_bare_scheme() {
        let long_label = format!("{}.qa", "a".repeat(64));
        let long_site = format!("shop.qa/{}", "a".repeat(250));
        for raw in [
            "https://",
            "http:///",
            "a..qa",
            "-.-qa",
            "x-.qa",
            "-x.qa",
            "shopqa",
            "shop .qa",
            "shop.qa/<script>",
            long_label.as_str(),
            long_site.as_str(),
        ] {
            assert!(normalize_website(raw).is_err(), "{raw} should be refused");
        }
        let longest_label = format!("{}.qa", "a".repeat(63));
        assert!(normalize_website(&longest_label).is_ok());
    }

    #[test]
    fn registration_keeps_clears_and_checks() {
        let prior = Some("CR 123".to_string());
        let message = "bad";
        assert_eq!(
            merge_registration(None, prior.clone(), message).unwrap(),
            prior
        );
        assert_eq!(
            merge_registration(Some("  ".into()), prior.clone(), message).unwrap(),
            None
        );
        assert_eq!(
            merge_registration(Some(" 12-34/5 ".into()), None, message)
                .unwrap()
                .as_deref(),
            Some("12-34/5")
        );
        assert_eq!(
            merge_registration(Some("١٢٣٤".into()), None, message)
                .unwrap()
                .as_deref(),
            Some("١٢٣٤")
        );
        for raw in ["---", "/ /", "12#4", &"9".repeat(41)] {
            assert!(
                merge_registration(Some(raw.to_string()), None, message).is_err(),
                "{raw} should be refused"
            );
        }
    }
}

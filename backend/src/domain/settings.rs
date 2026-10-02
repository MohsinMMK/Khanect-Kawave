use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BusinessProfile {
    Electronics,
    GeneralRetail,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RetailCapabilities {
    pub device_identity: bool,
    pub trade_ins: bool,
    pub warranties: bool,
    pub immediate_services: bool,
    pub delivery: bool,
}

impl BusinessProfile {
    fn default_capabilities(self) -> RetailCapabilities {
        match self {
            Self::Electronics => RetailCapabilities {
                device_identity: true,
                trade_ins: true,
                warranties: true,
                immediate_services: true,
                delivery: false,
            },
            Self::GeneralRetail => RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: true,
                delivery: false,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ShopSettings {
    pub shop_name: String,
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
}

#[derive(Debug, Deserialize)]
pub struct SettingsPatch {
    pub shop_name: Option<String>,
    pub tax_treatment: Option<String>,
    pub tax_configured: Option<bool>,
    pub warranty_terms_text: Option<String>,
    pub warranty_duration_days: Option<Option<i32>>,
    pub business_profile: Option<BusinessProfile>,
    pub capabilities: Option<RetailCapabilitiesPatch>,
}

#[derive(Debug, Deserialize)]
pub struct RetailCapabilitiesPatch {
    pub device_identity: bool,
    pub trade_ins: bool,
    pub warranties: bool,
    pub immediate_services: bool,
    #[serde(default)]
    pub delivery: Option<bool>,
}

pub async fn get_settings(pool: &PgPool) -> Result<ShopSettings, AppError> {
    let row = sqlx::query(
        "SELECT shop_name, base_currency, money_scale, rounding_mode, tax_treatment,
                tax_configured, tax_applied, compliance_certified, not_legal_guidance,
                device_cost_method, accessory_cost_method, accessory_cost_policy_status,
                allow_retrospective_recosting, allow_backdated_posting,
                business_profile, capability_device_identity, capability_trade_ins,
                capability_warranties, capability_immediate_services, capability_delivery,
                warranty_terms_text, warranty_duration_days, updated_at
         FROM shop_settings WHERE id = 1",
    )
    .fetch_one(pool)
    .await?;
    map_settings(row)
}

fn map_settings(row: sqlx::postgres::PgRow) -> Result<ShopSettings, AppError> {
    use sqlx::Row;
    let tax_configured: bool = row.try_get("tax_configured")?;
    let tax_treatment: String = row.try_get("tax_treatment")?;
    let business_profile = match row.try_get::<String, _>("business_profile")?.as_str() {
        "electronics" => BusinessProfile::Electronics,
        "general_retail" => BusinessProfile::GeneralRetail,
        _ => return Err(AppError::internal()),
    };
    let tax_status = if !tax_configured {
        "not_configured".to_string()
    } else {
        tax_treatment.clone()
    };
    Ok(ShopSettings {
        shop_name: row.try_get("shop_name")?,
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
        },
        warranty_terms_text: row.try_get("warranty_terms_text")?,
        warranty_duration_days: row.try_get("warranty_duration_days")?,
        updated_at: row.try_get("updated_at")?,
    })
}

pub async fn patch_settings(
    pool: &PgPool,
    actor_id: &str,
    patch: SettingsPatch,
) -> Result<ShopSettings, AppError> {
    let current = get_settings(pool).await?;
    let business_profile = patch.business_profile.unwrap_or(current.business_profile);
    let capabilities = match patch.capabilities {
        Some(capabilities) => RetailCapabilities {
            device_identity: capabilities.device_identity,
            trade_ins: capabilities.trade_ins,
            warranties: capabilities.warranties,
            immediate_services: capabilities.immediate_services,
            delivery: capabilities
                .delivery
                .unwrap_or(current.capabilities.delivery),
        },
        None if patch.business_profile.is_some() => business_profile.default_capabilities(),
        None => current.capabilities,
    };
    validate_capabilities(business_profile, &capabilities)?;
    let shop_name = match patch.shop_name {
        Some(name) => {
            let name = name.trim().to_string();
            if name.is_empty() || name.len() > 120 {
                return Err(AppError::validation(
                    "shop_name must be 1 to 120 characters",
                ));
            }
            name
        }
        None => current.shop_name,
    };
    let tax_treatment = match patch.tax_treatment {
        Some(value) => {
            let value = value.trim().to_string();
            if value.is_empty() || value.len() > 80 {
                return Err(AppError::validation(
                    "tax_treatment must be 1 to 80 characters",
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
        return Err(AppError::validation("warranty_terms_text is too long"));
    }
    let warranty_duration_days = match patch.warranty_duration_days {
        Some(value) => value,
        None => current.warranty_duration_days,
    };
    if let Some(days) = warranty_duration_days
        && days < 0
    {
        return Err(AppError::validation(
            "warranty_duration_days cannot be negative",
        ));
    }

    sqlx::query(
        "UPDATE shop_settings SET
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
            updated_at = now(),
            updated_by_user_id = $12
         WHERE id = 1",
    )
    .bind(&shop_name)
    .bind(&tax_treatment)
    .bind(tax_configured)
    .bind(&warranty_terms_text)
    .bind(warranty_duration_days)
    .bind(match business_profile {
        BusinessProfile::Electronics => "electronics",
        BusinessProfile::GeneralRetail => "general_retail",
    })
    .bind(capabilities.device_identity)
    .bind(capabilities.trade_ins)
    .bind(capabilities.warranties)
    .bind(capabilities.immediate_services)
    .bind(capabilities.delivery)
    .bind(actor_id)
    .execute(pool)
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
    }))
    .execute(pool)
    .await?;

    get_settings(pool).await
}

fn validate_capabilities(
    business_profile: BusinessProfile,
    capabilities: &RetailCapabilities,
) -> Result<(), AppError> {
    if business_profile == BusinessProfile::Electronics && !capabilities.device_identity {
        return Err(AppError::validation(
            "electronics profile requires device identity tracking",
        ));
    }
    if !capabilities.device_identity && (capabilities.trade_ins || capabilities.warranties) {
        return Err(AppError::validation(
            "trade-ins and warranties require device identity tracking",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{BusinessProfile, RetailCapabilities, validate_capabilities};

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
            }
        );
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
            },
        );
        assert!(error.is_err());
    }
}

//! Every kind of business Kawave fits, and what each one is: the switches it
//! starts with, the ones it fixes and the words the server uses for it. No
//! other file asks which type a shop is; it asks what the type does. The wire
//! names `business_profile` and `capabilities` are older and stay.

use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BusinessType {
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

/// Whether a type of business tracks devices by IMEI or serial number. The
/// database holds the same rule (0010 and 0115).
enum DeviceTracking {
    /// The owner decides.
    Optional,
    /// Always on; `refusal` answers turning it off.
    Always { refusal: &'static str },
    /// Always off, with everything that depends on it.
    Never {
        refusal: &'static str,
        /// Finishes "... still in stock. Sell, return or write them off before you".
        becoming: &'static str,
    },
}

impl BusinessType {
    /// Every type, in the order the owner is offered them.
    pub const ALL: [Self; 3] = [Self::Electronics, Self::GeneralRetail, Self::Restaurant];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Electronics => "electronics",
            Self::GeneralRetail => "general_retail",
            Self::Restaurant => "restaurant",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == value)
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

    fn device_tracking(self) -> DeviceTracking {
        match self {
            Self::Electronics => DeviceTracking::Always {
                refusal: "The electronics shop type needs IMEI or serial number tracking turned on.",
            },
            Self::GeneralRetail => DeviceTracking::Optional,
            Self::Restaurant => DeviceTracking::Never {
                refusal: "Restaurants don't track IMEI or serial numbers. Choose another shop type to turn it on.",
                becoming: "make this shop a restaurant",
            },
        }
    }

    /// The switches the owner cannot change while the shop is this type.
    fn locked_capabilities(self) -> &'static [&'static str] {
        match self.device_tracking() {
            DeviceTracking::Optional => &[],
            DeviceTracking::Always { .. } => &["device_identity"],
            DeviceTracking::Never { .. } => &["device_identity", "trade_ins", "warranties"],
        }
    }

    /// Menu items need no brand (owner decision D5).
    pub fn brand_optional(self) -> bool {
        matches!(self, Self::Restaurant)
    }

    /// The setup checklist asks for a device first, not a counted item.
    pub fn starts_with_devices(self) -> bool {
        matches!(self, Self::Electronics)
    }

    /// How the setup checklist confirms the type.
    pub fn checklist_line(self) -> &'static str {
        match self {
            Self::Electronics => "Set to phones and electronics. You can change it in Features.",
            Self::GeneralRetail => "Set to general retail. You can change it in Features.",
            Self::Restaurant => "Set to restaurant or café. You can change it in Features.",
        }
    }
}

/// One type as the browser needs it: what choosing it turns on, and what it
/// fixes. Its words and icon live in `frontend/src/lib/business-type.ts`.
#[derive(Debug, Clone, Serialize)]
pub struct BusinessTypeOption {
    value: BusinessType,
    defaults: RetailCapabilities,
    locked: &'static [&'static str],
}

/// Every type, for the screens that offer them.
pub fn options() -> Vec<BusinessTypeOption> {
    BusinessType::ALL
        .into_iter()
        .map(|kind| BusinessTypeOption {
            value: kind,
            defaults: kind.default_capabilities(),
            locked: kind.locked_capabilities(),
        })
        .collect()
}

/// The shop's type, or none before its settings exist.
pub async fn of_shop<'e, E>(executor: E) -> Result<Option<BusinessType>, AppError>
where
    E: sqlx::PgExecutor<'e>,
{
    let value: Option<String> =
        sqlx::query_scalar("SELECT business_profile FROM shop_settings WHERE id = 1")
            .fetch_optional(executor)
            .await?;
    Ok(value.as_deref().and_then(BusinessType::parse))
}

/// What a settings change leaves the shop with.
#[derive(Debug, PartialEq, Eq)]
pub struct BusinessTypeChange {
    pub business_profile: BusinessType,
    pub capabilities: RetailCapabilities,
    /// Set when no device may be left in stock for the change to go ahead:
    /// the words that finish "... before you".
    pub devices_must_be_gone_to: Option<&'static str>,
}

/// The type and switches a settings change leads to, before anything is saved.
pub fn change(
    current_type: BusinessType,
    current: &RetailCapabilities,
    new_type: Option<BusinessType>,
    new: Option<RetailCapabilitiesPatch>,
) -> Result<BusinessTypeChange, AppError> {
    let business_profile = new_type.unwrap_or(current_type);
    let capabilities = match new {
        Some(capabilities) => RetailCapabilities {
            device_identity: capabilities.device_identity,
            trade_ins: capabilities.trade_ins,
            warranties: capabilities.warranties,
            immediate_services: capabilities.immediate_services,
            delivery: capabilities.delivery.unwrap_or(current.delivery),
            table_service: capabilities.table_service.unwrap_or(current.table_service),
        },
        None if new_type.is_some() => business_profile.default_capabilities(),
        None => current.clone(),
    };
    validate_capabilities(business_profile, &capabilities)?;
    // A shop with tracking already off can still hold devices (saved before
    // this check existed, or returned since), so moving to a type that never
    // tracks them is checked too.
    let becoming = match (
        current_type.device_tracking(),
        business_profile.device_tracking(),
    ) {
        (DeviceTracking::Never { .. }, _) => None,
        (_, DeviceTracking::Never { becoming, .. }) => Some(becoming),
        _ => None,
    };
    let stops_tracking = current.device_identity && !capabilities.device_identity;
    let devices_must_be_gone_to =
        becoming.or(stops_tracking.then_some("turn off IMEI and serial number tracking"));
    Ok(BusinessTypeChange {
        business_profile,
        capabilities,
        devices_must_be_gone_to,
    })
}

fn validate_capabilities(
    business_type: BusinessType,
    capabilities: &RetailCapabilities,
) -> Result<(), AppError> {
    match business_type.device_tracking() {
        DeviceTracking::Always { refusal } if !capabilities.device_identity => {
            return Err(AppError::validation(refusal));
        }
        DeviceTracking::Never { refusal, .. } if capabilities.device_identity => {
            return Err(AppError::validation(refusal));
        }
        _ => {}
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
    use super::*;

    #[test]
    fn general_retail_defaults_keep_device_features_hidden() {
        assert_eq!(
            BusinessType::GeneralRetail.default_capabilities(),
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
        let restaurant = BusinessType::Restaurant.default_capabilities();
        assert!(restaurant.table_service);
        assert!(!restaurant.device_identity && !restaurant.trade_ins && !restaurant.warranties);
        assert!(validate_capabilities(BusinessType::Restaurant, &restaurant).is_ok());
        let with_devices = RetailCapabilities {
            device_identity: true,
            ..restaurant
        };
        assert!(validate_capabilities(BusinessType::Restaurant, &with_devices).is_err());
    }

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
        profile: BusinessType,
        capabilities: &RetailCapabilities,
    ) -> Option<&'static str> {
        let tracked = capabilities.device_identity;
        match profile {
            BusinessType::Electronics if !tracked => {
                Some("The electronics shop type needs IMEI or serial number tracking turned on.")
            }
            BusinessType::Restaurant if tracked => Some(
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
        for profile in BusinessType::ALL {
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
        // What the API sends is that list.
        assert_eq!(serde_json::json!(options()), list);
        let list = list.as_array().expect("a list");
        assert_eq!(list.len(), BusinessType::ALL.len());
        for (entry, profile) in list.iter().zip(BusinessType::ALL) {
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
        let new_profiles = std::iter::once(None).chain(BusinessType::ALL.map(Some));
        for (current_profile, new_profile) in
            new_profiles.flat_map(|new| BusinessType::ALL.map(|current| (current, new)))
        {
            for current in every_mix() {
                if expected_refusal(current_profile, &current).is_some() {
                    continue;
                }
                let profile = new_profile.unwrap_or(current_profile);
                let check = |patch: Option<RetailCapabilitiesPatch>,
                             expected: RetailCapabilities| {
                    let result = change(current_profile, &current, new_profile, patch);
                    let context = format!("{current_profile:?} {current:?} {new_profile:?}");
                    if let Some(refusal) = expected_refusal(profile, &expected) {
                        assert_eq!(result.unwrap_err().message, refusal, "{context}");
                        return;
                    }
                    let to_restaurant = profile == BusinessType::Restaurant
                        && current_profile != BusinessType::Restaurant;
                    let stops_tracking = current.device_identity && !expected.device_identity;
                    let action = match (to_restaurant, stops_tracking) {
                        (true, _) => Some("make this shop a restaurant"),
                        (false, true) => Some("turn off IMEI and serial number tracking"),
                        (false, false) => None,
                    };
                    assert_eq!(
                        result.unwrap(),
                        BusinessTypeChange {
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
            BusinessType::GeneralRetail,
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
}

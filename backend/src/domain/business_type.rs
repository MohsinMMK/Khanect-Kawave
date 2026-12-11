//! Every kind of business Kawave fits, and what each one is: the switches it
//! starts with, the ones it fixes and the words the server uses for it. Except
//! for the starter setup (`starter.rs`), no other file asks which type a shop
//! is; it asks what the type does. The wire
//! names `business_profile` and `capabilities` are older and stay.

use serde::{Deserialize, Serialize};

use crate::error::AppError;

use super::starter::{self, StarterOffer};

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BusinessType {
    Electronics,
    GeneralRetail,
    Restaurant,
    Cafe,
    Clothing,
    Hotel,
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
    /// Rooms, stays and housekeeping (0135).
    pub rooms: bool,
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
    #[serde(default)]
    pub rooms: Option<bool>,
}

/// Whether a type of business tracks devices by IMEI or serial number. The
/// database holds the same rule (0010, 0127, 0131 and 0135).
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
    pub const ALL: [Self; 6] = [
        Self::Electronics,
        Self::GeneralRetail,
        Self::Restaurant,
        Self::Cafe,
        Self::Clothing,
        Self::Hotel,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Electronics => "electronics",
            Self::GeneralRetail => "general_retail",
            Self::Restaurant => "restaurant",
            Self::Cafe => "cafe",
            Self::Clothing => "clothing",
            Self::Hotel => "hotel",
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
                rooms: false,
            },
            // Alterations are a service.
            Self::GeneralRetail | Self::Clothing => RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: true,
                delivery: false,
                table_service: false,
                rooms: false,
            },
            Self::Restaurant | Self::Cafe => RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: false,
                delivery: false,
                table_service: true,
                rooms: false,
            },
            // Laundry and the like are services.
            Self::Hotel => RetailCapabilities {
                device_identity: false,
                trade_ins: false,
                warranties: false,
                immediate_services: true,
                delivery: false,
                table_service: false,
                rooms: true,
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
            Self::Cafe => DeviceTracking::Never {
                refusal: "Cafés don't track IMEI or serial numbers. Choose another shop type to turn it on.",
                becoming: "make this shop a café",
            },
            Self::Clothing => DeviceTracking::Never {
                refusal: "Clothing shops don't track IMEI or serial numbers. Choose another shop type to turn it on.",
                becoming: "make this shop a clothing shop",
            },
            Self::Hotel => DeviceTracking::Never {
                refusal: "Hotels don't track IMEI or serial numbers. Choose another shop type to turn it on.",
                becoming: "make this shop a hotel",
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

    /// Menu items need no brand (owner decision D5), and neither do clothes or
    /// rooms.
    pub fn brand_optional(self) -> bool {
        matches!(
            self,
            Self::Restaurant | Self::Cafe | Self::Clothing | Self::Hotel
        )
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
            Self::Restaurant => "Set to restaurant. You can change it in Features.",
            Self::Cafe => "Set to café. You can change it in Features.",
            Self::Clothing => "Set to clothing. You can change it in Features.",
            Self::Hotel => "Set to hotel. You can change it in Features.",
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
    /// What the shop can start with; the owner keeps or skips each part.
    starter: Vec<StarterOffer>,
}

/// Every type, for the screens that offer them.
pub fn options() -> Vec<BusinessTypeOption> {
    BusinessType::ALL
        .into_iter()
        .map(|kind| BusinessTypeOption {
            value: kind,
            defaults: kind.default_capabilities(),
            locked: kind.locked_capabilities(),
            starter: starter::offers(kind),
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

/// The switches a shop keeps when it changes type: one the owner never touched
/// takes the new type's setting, one the owner changed stays as it is, and the
/// new type's fixed switches win over both. `features/settings/shop-types.ts`
/// shows the owner the same thing before they save.
fn capabilities_after(
    current_type: BusinessType,
    current: &RetailCapabilities,
    new_type: BusinessType,
) -> RetailCapabilities {
    if new_type == current_type {
        return current.clone();
    }
    let (old, new) = (
        current_type.default_capabilities(),
        new_type.default_capabilities(),
    );
    let pick = |now: bool, old: bool, new: bool| if now == old { new } else { now };
    let device_identity = match new_type.device_tracking() {
        DeviceTracking::Always { .. } => true,
        DeviceTracking::Never { .. } => false,
        DeviceTracking::Optional => pick(
            current.device_identity,
            old.device_identity,
            new.device_identity,
        ),
    };
    RetailCapabilities {
        device_identity,
        // Both need device tracking.
        trade_ins: device_identity && pick(current.trade_ins, old.trade_ins, new.trade_ins),
        warranties: device_identity && pick(current.warranties, old.warranties, new.warranties),
        immediate_services: pick(
            current.immediate_services,
            old.immediate_services,
            new.immediate_services,
        ),
        delivery: pick(current.delivery, old.delivery, new.delivery),
        table_service: pick(current.table_service, old.table_service, new.table_service),
        rooms: pick(current.rooms, old.rooms, new.rooms),
    }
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
            rooms: capabilities.rooms.unwrap_or(current.rooms),
        },
        None => capabilities_after(current_type, current, business_profile),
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
                rooms: false,
            }
        );
    }

    #[test]
    fn menu_shop_defaults_turn_on_tables_and_never_devices() {
        for kind in [BusinessType::Restaurant, BusinessType::Cafe] {
            let menu = kind.default_capabilities();
            assert!(menu.table_service && kind.brand_optional());
            assert!(!menu.device_identity && !menu.trade_ins && !menu.warranties);
            assert!(validate_capabilities(kind, &menu).is_ok());
            let with_devices = RetailCapabilities {
                device_identity: true,
                ..menu
            };
            assert!(validate_capabilities(kind, &with_devices).is_err());
        }
    }

    /// Every mix of the seven switches.
    fn every_mix() -> Vec<RetailCapabilities> {
        (0..128u8)
            .map(|bits| RetailCapabilities {
                device_identity: bits & 1 != 0,
                trade_ins: bits & 2 != 0,
                warranties: bits & 4 != 0,
                immediate_services: bits & 8 != 0,
                delivery: bits & 16 != 0,
                table_service: bits & 32 != 0,
                rooms: bits & 64 != 0,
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
            BusinessType::Cafe if tracked => Some(
                "Cafés don't track IMEI or serial numbers. Choose another shop type to turn it on.",
            ),
            BusinessType::Clothing if tracked => Some(
                "Clothing shops don't track IMEI or serial numbers. Choose another shop type to turn it on.",
            ),
            BusinessType::Hotel if tracked => Some(
                "Hotels don't track IMEI or serial numbers. Choose another shop type to turn it on.",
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
                    let stops_tracking = current.device_identity && !expected.device_identity;
                    let action = match (current_profile, profile) {
                        // Neither ever held a device.
                        (
                            BusinessType::Restaurant
                            | BusinessType::Cafe
                            | BusinessType::Clothing
                            | BusinessType::Hotel,
                            BusinessType::Restaurant
                            | BusinessType::Cafe
                            | BusinessType::Clothing
                            | BusinessType::Hotel,
                        ) => None,
                        (_, BusinessType::Restaurant) => Some("make this shop a restaurant"),
                        (_, BusinessType::Cafe) => Some("make this shop a café"),
                        (_, BusinessType::Clothing) => Some("make this shop a clothing shop"),
                        (_, BusinessType::Hotel) => Some("make this shop a hotel"),
                        _ if stops_tracking => Some("turn off IMEI and serial number tracking"),
                        _ => None,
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
                // No switches sent: what the owner changed stays changed.
                check(None, capabilities_after(current_profile, &current, profile));
                for wanted in every_mix() {
                    let patch = |later: bool| RetailCapabilitiesPatch {
                        device_identity: wanted.device_identity,
                        trade_ins: wanted.trade_ins,
                        warranties: wanted.warranties,
                        immediate_services: wanted.immediate_services,
                        delivery: later.then_some(wanted.delivery),
                        table_service: later.then_some(wanted.table_service),
                        rooms: later.then_some(wanted.rooms),
                    };
                    check(Some(patch(true)), wanted.clone());
                    // An older client leaves out delivery, tables and rooms.
                    check(
                        Some(patch(false)),
                        RetailCapabilities {
                            delivery: current.delivery,
                            table_service: current.table_service,
                            rooms: current.rooms,
                            ..wanted.clone()
                        },
                    );
                }
            }
        }
    }

    /// The same cases the browser's tests read (`shop-types.test.ts`), so the
    /// owner is shown what the server will save.
    #[test]
    fn a_type_change_keeps_what_the_owner_changed() {
        let cases: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../frontend/src/test/business-type-changes.json"
            ))
            .expect("business type changes"),
        )
        .expect("business type changes are JSON");
        let kind = |value: &serde_json::Value| {
            BusinessType::parse(value.as_str().expect("a type")).expect("a known type")
        };
        let switches = |on: &serde_json::Value| {
            let on: Vec<&str> = on
                .as_array()
                .expect("switches")
                .iter()
                .map(|switch| switch.as_str().expect("a switch"))
                .collect();
            RetailCapabilities {
                device_identity: on.contains(&"device_identity"),
                trade_ins: on.contains(&"trade_ins"),
                warranties: on.contains(&"warranties"),
                immediate_services: on.contains(&"immediate_services"),
                delivery: on.contains(&"delivery"),
                table_service: on.contains(&"table_service"),
                rooms: on.contains(&"rooms"),
            }
        };
        let cases = cases.as_array().expect("a list");
        assert!(!cases.is_empty());
        for case in cases {
            let current = switches(&case["switches"]);
            assert_eq!(expected_refusal(kind(&case["from"]), &current), None);
            assert_eq!(
                capabilities_after(kind(&case["from"]), &current, kind(&case["to"])),
                switches(&case["leads_to"]),
                "{}",
                case["what"]
            );
        }
    }

    #[test]
    fn every_type_change_is_valid_and_touches_only_untouched_switches() {
        for (from, to) in BusinessType::ALL
            .into_iter()
            .flat_map(|from| BusinessType::ALL.map(|to| (from, to)))
        {
            // A shop nobody customised becomes exactly the new type.
            assert_eq!(
                capabilities_after(from, &from.default_capabilities(), to),
                to.default_capabilities(),
                "{from:?} {to:?}"
            );
            for current in every_mix() {
                if expected_refusal(from, &current).is_some() {
                    continue;
                }
                let after = capabilities_after(from, &current, to);
                let context = format!("{from:?} {current:?} {to:?}");
                assert_eq!(expected_refusal(to, &after), None, "{context}");
                if from == to {
                    assert_eq!(after, current, "{context}");
                }
                let values = |it: &RetailCapabilities| serde_json::json!(it);
                for (switch, kept) in values(&after).as_object().expect("switches") {
                    let was = &values(&current)[switch];
                    let touched = *was != values(&from.default_capabilities())[switch];
                    let locked = to.locked_capabilities().contains(&switch.as_str());
                    let lost_tracking = !after.device_identity
                        && matches!(switch.as_str(), "trade_ins" | "warranties");
                    if touched && !locked && !lost_tracking {
                        assert_eq!(kept, was, "{context} {switch}");
                    }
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
                rooms: false,
            },
        );
        assert!(error.is_err());
    }
}

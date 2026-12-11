//! What a new shop can start with, for each business type: the owner keeps or
//! skips each part when they finish setting up
//! (`business_setup::save_with_access`). These become ordinary records they
//! can rename or remove; nothing is added again later, not even when the shop
//! changes type.
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Transaction};

use crate::error::AppError;

use super::business_type::BusinessType;
use super::catalog::{CatalogCategoryWrite, create_category_tx};
use super::dining_tables::{DiningTableWrite, create_dining_table_tx};
use super::hotel_rooms::{RoomWrite, create_room_tx, create_room_type_tx, parse_nightly_price};
use super::item_options::{OptionChoiceWrite, OptionGroupWrite, save_option_group_tx};

/// One part of the starter setup, as the owner keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StarterPart {
    /// Catalog sections.
    Sections,
    /// Tables for the table plan.
    Tables,
    /// Option groups, such as the milk in a coffee.
    Options,
    /// Hotel rooms, with the room type they are sold as.
    Rooms,
}

/// A section's name and its icon (`MENU_SECTION_ICONS` in the browser).
type Section = (&'static str, Option<&'static str>);

struct OptionGroup {
    name: &'static str,
    max_choices: i32,
    choices: &'static [&'static str],
}

fn sections(kind: BusinessType) -> &'static [Section] {
    match kind {
        BusinessType::Electronics => &[("Phones", None), ("Accessories", None)],
        BusinessType::GeneralRetail => &[],
        BusinessType::Restaurant => &[
            ("Starters", Some("salad")),
            ("Mains", Some("meal")),
            ("Sides", Some("fries")),
            ("Desserts", Some("cake-slice")),
            ("Drinks", Some("drink")),
        ],
        BusinessType::Cafe => &[
            ("Hot drinks", Some("coffee")),
            ("Cold drinks", Some("ice")),
            ("Breakfast", Some("egg-fried")),
            ("Sandwiches", Some("sandwich")),
            ("Desserts", Some("cake-slice")),
        ],
        BusinessType::Clothing => &[("Women", None), ("Men", None), ("Kids", None)],
        BusinessType::Hotel => &[
            ("Rooms", None),
            ("Food and drink", Some("meal")),
            ("Extras", None),
        ],
    }
}

/// Table names; Sell shows "1" as "Table 1".
fn tables(kind: BusinessType) -> &'static [&'static str] {
    match kind {
        BusinessType::Restaurant => &["1", "2", "3", "4", "5", "6", "7", "8"],
        BusinessType::Electronics
        | BusinessType::GeneralRetail
        | BusinessType::Cafe
        | BusinessType::Clothing
        | BusinessType::Hotel => &[],
    }
}

/// Sizes are not here: a drink's sizes are its variants. Choices start free,
/// because a price depends on the shop and its currency.
fn option_groups(kind: BusinessType) -> &'static [OptionGroup] {
    match kind {
        BusinessType::Cafe => &[
            OptionGroup {
                name: "Milk",
                max_choices: 1,
                choices: &["Full cream milk", "Skimmed milk", "Oat milk", "Almond milk"],
            },
            OptionGroup {
                name: "Extras",
                max_choices: 3,
                choices: &["Extra shot", "Vanilla syrup", "Caramel syrup"],
            },
        ],
        BusinessType::Electronics
        | BusinessType::GeneralRetail
        | BusinessType::Restaurant
        | BusinessType::Clothing
        | BusinessType::Hotel => &[],
    }
}

fn rooms(kind: BusinessType) -> &'static [&'static str] {
    match kind {
        BusinessType::Hotel => &["101", "102", "103", "104", "105", "106"],
        _ => &[],
    }
}

/// The room type the starter rooms share. Its price is the owner's, because it
/// depends on the hotel and its currency; without one, the type has no price.
const ROOM_TYPE: &str = "Standard room";

/// A part this type can start with, and the names of what it adds.
#[derive(Debug, Clone, Serialize)]
pub struct StarterOffer {
    part: StarterPart,
    names: Vec<&'static str>,
}

/// The parts this type has, for the owner to keep or skip.
pub fn offers(kind: BusinessType) -> Vec<StarterOffer> {
    [
        (
            StarterPart::Sections,
            sections(kind).iter().map(|(name, _)| *name).collect(),
        ),
        (StarterPart::Tables, tables(kind).to_vec()),
        (
            StarterPart::Options,
            option_groups(kind).iter().map(|group| group.name).collect(),
        ),
        (StarterPart::Rooms, rooms(kind).to_vec()),
    ]
    .into_iter()
    .map(|(part, names): (_, Vec<_>)| StarterOffer { part, names })
    .filter(|offer| !offer.names.is_empty())
    .collect()
}

/// Adds the kept parts of this type's starter setup, all or none with the
/// caller's transaction. A part the type does not have adds nothing, and a
/// name the shop already uses is left as it is.
pub async fn add_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    kind: BusinessType,
    kept: &[StarterPart],
    room_price: Option<&str>,
) -> Result<(), AppError> {
    if kept.contains(&StarterPart::Sections) {
        for (name, icon) in sections(kind) {
            let taken =
                "SELECT EXISTS(SELECT 1 FROM catalog_categories WHERE lower(name) = lower($1))";
            if !name_taken(tx, taken, name).await? {
                let write = CatalogCategoryWrite {
                    name: (*name).to_owned(),
                    colour: None,
                    icon: icon.map(str::to_owned),
                };
                create_category_tx(tx, actor_id, write).await?;
            }
        }
    }
    if kept.contains(&StarterPart::Tables) {
        for label in tables(kind) {
            let taken = "SELECT EXISTS(SELECT 1 FROM dining_tables WHERE lower(label) = lower($1))";
            if !name_taken(tx, taken, label).await? {
                let write = DiningTableWrite {
                    label: (*label).to_owned(),
                    area: None,
                    seats: None,
                    sort_order: None,
                };
                create_dining_table_tx(tx, actor_id, write).await?;
            }
        }
    }
    if kept.contains(&StarterPart::Options) {
        for group in option_groups(kind) {
            let taken = "SELECT EXISTS(SELECT 1 FROM option_groups WHERE is_active AND lower(name) = lower($1))";
            if !name_taken(tx, taken, group.name).await? {
                let write = OptionGroupWrite {
                    name: group.name.to_owned(),
                    min_choices: 0,
                    max_choices: group.max_choices,
                    choices: group
                        .choices
                        .iter()
                        .map(|choice| OptionChoiceWrite {
                            id: None,
                            name: (*choice).to_owned(),
                            price: "0".to_owned(),
                            ingredient_variant_id: None,
                            ingredient_quantity: None,
                        })
                        .collect(),
                    product_ids: Vec::new(),
                };
                save_option_group_tx(tx, actor_id, None, write).await?;
            }
        }
    }
    if kept.contains(&StarterPart::Rooms) && !rooms(kind).is_empty() {
        let taken = "SELECT EXISTS(SELECT 1 FROM rooms WHERE lower(label) = lower($1))";
        let mut free = Vec::new();
        for label in rooms(kind) {
            if !name_taken(tx, taken, label).await? {
                free.push(*label);
            }
        }
        if !free.is_empty() {
            let price = room_price.map(parse_nightly_price).transpose()?;
            let variant_id = create_room_type_tx(tx, actor_id, ROOM_TYPE, price).await?;
            for label in free {
                let write = RoomWrite {
                    label: label.to_owned(),
                    area: None,
                    variant_id: variant_id.clone(),
                };
                create_room_tx(tx, actor_id, write).await?;
            }
        }
    }
    Ok(())
}

/// Checked before the write: a refused INSERT would end the whole setup.
async fn name_taken(
    tx: &mut Transaction<'_, Postgres>,
    sql: &'static str,
    name: &str,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(sql)
        .bind(name)
        .fetch_one(&mut **tx)
        .await?)
}

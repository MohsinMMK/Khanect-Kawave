//! Item options (migration 0119, owner decision D3): the shop's option
//! groups such as Milk or Extras, each with its choices and what each choice
//! adds to the price, linked to the products they apply to. A group asks for
//! at least `min_choices` and at most `max_choices` choices.
//!
//! The catalog side here only describes the menu. A sale line that carries
//! options is priced and frozen by [`resolve_line_options`]: the server reads
//! each choice's price, checks the choices against the product's groups, and
//! the posted line keeps the group names, choice names and prices with a key
//! for the set, so later menu changes never alter a posted sale. Groups and
//! choices are turned off, never deleted.
use std::collections::{HashMap, HashSet};

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money, quantity_string};

const NAME_MAX_CHARS: usize = 60;
/// At most this many choices in one group.
pub const OPTION_CHOICES_MAX: usize = 40;
/// At most this many choices on one sale line.
pub const LINE_OPTIONS_MAX: usize = 40;
const MAX_CHOICES_LIMIT: i32 = 20;
const PRODUCTS_PER_GROUP_MAX: usize = 2000;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OptionChoiceWrite {
    /// An existing choice of this group; omitted for a new one.
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    /// What the choice adds to one unit; "0" or "0.00" for a free choice.
    pub price: String,
    /// A counted item this choice uses (migration 0124), such as coffee
    /// beans for an extra shot; set together with `ingredient_quantity`.
    #[serde(default)]
    pub ingredient_variant_id: Option<String>,
    /// How much of the ingredient's stock unit one unit uses.
    #[serde(default)]
    pub ingredient_quantity: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OptionGroupWrite {
    pub name: String,
    pub min_choices: i32,
    pub max_choices: i32,
    /// The whole list in order. Choices left out are turned off.
    pub choices: Vec<OptionChoiceWrite>,
    /// The products that ask for this group. Replaces the earlier list.
    pub product_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct OptionChoice {
    pub id: String,
    pub name: String,
    pub price: String,
    pub ingredient_variant_id: Option<String>,
    pub ingredient_quantity: Option<String>,
}

fn choice_from_row(row: &sqlx::postgres::PgRow) -> Result<OptionChoice, sqlx::Error> {
    Ok(OptionChoice {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        price: money_string(row.try_get::<Decimal, _>("price")?),
        ingredient_variant_id: row.try_get("ingredient_variant_id")?,
        ingredient_quantity: row
            .try_get::<Option<Decimal>, _>("ingredient_quantity")?
            .map(quantity_string),
    })
}

#[derive(Debug, Serialize)]
pub struct OptionGroup {
    pub id: String,
    pub name: String,
    pub min_choices: i32,
    pub max_choices: i32,
    pub choices: Vec<OptionChoice>,
    pub product_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct OptionGroups {
    pub groups: Vec<OptionGroup>,
    /// Whether this person may change the groups.
    pub can_edit: bool,
}

/// The shop's groups that are on, with their choices that are on, in order.
pub async fn list_option_groups(pool: &PgPool, can_edit: bool) -> Result<OptionGroups, AppError> {
    let group_rows = sqlx::query(
        "SELECT id, name, min_choices, max_choices FROM option_groups
         WHERE is_active ORDER BY sort_order, lower(name), id",
    )
    .fetch_all(pool)
    .await?;
    let choice_rows = sqlx::query(
        "SELECT c.id, c.group_id, c.name, c.price, c.ingredient_variant_id,
                c.ingredient_quantity
         FROM option_choices c
         JOIN option_groups g ON g.id = c.group_id AND g.is_active
         WHERE c.is_active ORDER BY c.sort_order, c.id",
    )
    .fetch_all(pool)
    .await?;
    let link_rows = sqlx::query(
        "SELECT l.group_id, l.product_id FROM product_option_groups l
         JOIN option_groups g ON g.id = l.group_id AND g.is_active
         JOIN products p ON p.id = l.product_id AND p.is_active
         ORDER BY l.product_id",
    )
    .fetch_all(pool)
    .await?;
    let mut choices: HashMap<String, Vec<OptionChoice>> = HashMap::new();
    for row in choice_rows {
        choices
            .entry(row.try_get("group_id")?)
            .or_default()
            .push(choice_from_row(&row)?);
    }
    let mut links: HashMap<String, Vec<String>> = HashMap::new();
    for row in link_rows {
        links
            .entry(row.try_get("group_id")?)
            .or_default()
            .push(row.try_get("product_id")?);
    }
    let mut groups = Vec::with_capacity(group_rows.len());
    for row in group_rows {
        let id: String = row.try_get("id")?;
        groups.push(OptionGroup {
            choices: choices.remove(&id).unwrap_or_default(),
            product_ids: links.remove(&id).unwrap_or_default(),
            name: row.try_get("name")?,
            min_choices: row.try_get("min_choices")?,
            max_choices: row.try_get("max_choices")?,
            id,
        });
    }
    Ok(OptionGroups { groups, can_edit })
}

struct CheckedChoice {
    id: Option<String>,
    name: String,
    price: Decimal,
    ingredient: Option<(String, Decimal)>,
}

struct CheckedGroup {
    name: String,
    min_choices: i32,
    max_choices: i32,
    choices: Vec<CheckedChoice>,
    product_ids: Vec<String>,
}

fn checked_name(value: &str, what: &str) -> Result<String, AppError> {
    let name = value.trim().to_string();
    if name.is_empty()
        || name.chars().count() > NAME_MAX_CHARS
        || name.chars().any(char::is_control)
    {
        return Err(AppError::validation(format!(
            "{what} has 1 to {NAME_MAX_CHARS} characters."
        )));
    }
    Ok(name)
}

fn check_group(write: OptionGroupWrite) -> Result<CheckedGroup, AppError> {
    let name = checked_name(&write.name, "A group name")?;
    if !(0..=MAX_CHOICES_LIMIT).contains(&write.min_choices)
        || !(1..=MAX_CHOICES_LIMIT).contains(&write.max_choices)
        || write.min_choices > write.max_choices
    {
        return Err(AppError::validation(format!(
            "A group asks for 0 to {MAX_CHOICES_LIMIT} choices, with the least no more than the most."
        )));
    }
    if write.choices.is_empty() || write.choices.len() > OPTION_CHOICES_MAX {
        return Err(AppError::validation(format!(
            "A group has 1 to {OPTION_CHOICES_MAX} choices."
        )));
    }
    let active_choices = i32::try_from(write.choices.len()).unwrap_or(i32::MAX);
    if write.min_choices > active_choices {
        return Err(AppError::validation(
            "A group cannot ask for more choices than it has.",
        ));
    }
    let mut names = HashSet::new();
    let mut ids = HashSet::new();
    let mut choices = Vec::with_capacity(write.choices.len());
    for choice in write.choices {
        let choice_name = checked_name(&choice.name, "A choice name")?;
        if !names.insert(choice_name.to_lowercase()) {
            return Err(AppError::validation(format!(
                "Two choices are named {choice_name}. Give each its own name."
            )));
        }
        if let Some(id) = &choice.id
            && !ids.insert(id.clone())
        {
            return Err(AppError::validation("A choice is listed twice."));
        }
        let price = parse_money(choice.price.trim())
            .map_err(|_| AppError::validation("Enter a choice price of zero or more."))?;
        if price < Decimal::ZERO {
            return Err(AppError::validation(
                "Enter a choice price of zero or more.",
            ));
        }
        let ingredient = match (choice.ingredient_variant_id, choice.ingredient_quantity) {
            (None, None) => None,
            (Some(id), Some(quantity)) if !id.trim().is_empty() => Some((
                id.trim().to_string(),
                super::recipes::ingredient_quantity(&quantity)?,
            )),
            _ => {
                return Err(AppError::validation(format!(
                    "Give {choice_name} both an ingredient and its quantity, or neither."
                )));
            }
        };
        choices.push(CheckedChoice {
            id: choice.id,
            name: choice_name,
            price,
            ingredient,
        });
    }
    if write.product_ids.len() > PRODUCTS_PER_GROUP_MAX {
        return Err(AppError::validation("This group names too many products."));
    }
    let mut product_ids: Vec<String> = write.product_ids;
    product_ids.sort();
    product_ids.dedup();
    Ok(CheckedGroup {
        name,
        min_choices: write.min_choices,
        max_choices: write.max_choices,
        choices,
        product_ids,
    })
}

fn name_taken(error: sqlx::Error) -> AppError {
    match &error {
        sqlx::Error::Database(db)
            if db.constraint() == Some("option_groups_active_name_unique") =>
        {
            AppError::conflict("Another option group already has this name.")
        }
        _ => AppError::from(error),
    }
}

/// Adds a group, or with `group_id` replaces one: its name, limits, choices
/// in order (choices left out are turned off) and the products it applies to.
pub async fn save_option_group(
    pool: &PgPool,
    user_id: &str,
    group_id: Option<&str>,
    write: OptionGroupWrite,
) -> Result<OptionGroup, AppError> {
    let mut tx = pool.begin().await?;
    let saved = save_option_group_tx(&mut tx, user_id, group_id, write).await?;
    tx.commit().await?;
    Ok(saved)
}

/// `save_option_group` inside the caller's transaction.
pub(crate) async fn save_option_group_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: &str,
    group_id: Option<&str>,
    write: OptionGroupWrite,
) -> Result<OptionGroup, AppError> {
    let group = check_group(write)?;
    let id = match group_id {
        Some(id) => {
            let updated = sqlx::query(
                "UPDATE option_groups
                 SET name = $2, min_choices = $3, max_choices = $4, updated_at = now()
                 WHERE id = $1 AND is_active",
            )
            .bind(id)
            .bind(&group.name)
            .bind(group.min_choices)
            .bind(group.max_choices)
            .execute(&mut **tx)
            .await
            .map_err(name_taken)?;
            if updated.rows_affected() == 0 {
                return Err(AppError::not_found("Option group not found."));
            }
            id.to_string()
        }
        None => {
            let id = new_id();
            sqlx::query(
                "INSERT INTO option_groups (id, name, min_choices, max_choices, sort_order)
                 VALUES ($1, $2, $3, $4,
                         (SELECT COALESCE(max(sort_order) + 1, 0) FROM option_groups))",
            )
            .bind(&id)
            .bind(&group.name)
            .bind(group.min_choices)
            .bind(group.max_choices)
            .execute(&mut **tx)
            .await
            .map_err(name_taken)?;
            id
        }
    };

    let kept: Vec<String> = group.choices.iter().filter_map(|c| c.id.clone()).collect();
    let known: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM option_choices WHERE group_id = $1 AND id = ANY($2) AND is_active",
    )
    .bind(&id)
    .bind(&kept)
    .fetch_one(&mut **tx)
    .await?;
    if known != i64::try_from(kept.len()).unwrap_or(i64::MAX) {
        return Err(AppError::validation(
            "A choice no longer belongs to this group. Reload and try again.",
        ));
    }
    // Turn off what is gone first, and park the kept names, so a rename that
    // swaps two names never trips the unique name rule midway.
    sqlx::query(
        "UPDATE option_choices SET is_active = false, updated_at = now()
         WHERE group_id = $1 AND is_active AND NOT (id = ANY($2))",
    )
    .bind(&id)
    .bind(&kept)
    .execute(&mut **tx)
    .await?;
    sqlx::query(
        "UPDATE option_choices SET name = '~' || id, updated_at = now()
         WHERE group_id = $1 AND id = ANY($2)",
    )
    .bind(&id)
    .bind(&kept)
    .execute(&mut **tx)
    .await?;
    // An item counted in whole units is used in whole units.
    for (ingredient, quantity) in group.choices.iter().filter_map(|c| c.ingredient.as_ref()) {
        super::catalog_units::validate_ingredient_quantity(tx, ingredient, *quantity).await?;
    }
    for (position, choice) in group.choices.iter().enumerate() {
        let sort_order = i32::try_from(position).unwrap_or(i32::MAX);
        match &choice.id {
            Some(choice_id) => {
                sqlx::query(
                    "UPDATE option_choices SET name = $2, price = $3, sort_order = $4,
                            ingredient_variant_id = $5, ingredient_quantity = $6,
                            updated_at = now()
                     WHERE id = $1",
                )
                .bind(choice_id)
                .bind(&choice.name)
                .bind(choice.price)
                .bind(sort_order)
                .bind(choice.ingredient.as_ref().map(|(id, _)| id))
                .bind(choice.ingredient.as_ref().map(|(_, quantity)| *quantity))
                .execute(&mut **tx)
                .await
                .map_err(super::recipes::recipe_rule_error)?;
            }
            None => {
                sqlx::query(
                    "INSERT INTO option_choices
                         (id, group_id, name, price, sort_order,
                          ingredient_variant_id, ingredient_quantity)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)",
                )
                .bind(new_id())
                .bind(&id)
                .bind(&choice.name)
                .bind(choice.price)
                .bind(sort_order)
                .bind(choice.ingredient.as_ref().map(|(id, _)| id))
                .bind(choice.ingredient.as_ref().map(|(_, quantity)| *quantity))
                .execute(&mut **tx)
                .await
                .map_err(super::recipes::recipe_rule_error)?;
            }
        }
    }

    let products: i64 =
        sqlx::query_scalar("SELECT count(*) FROM products WHERE id = ANY($1) AND is_active")
            .bind(&group.product_ids)
            .fetch_one(&mut **tx)
            .await?;
    if products != i64::try_from(group.product_ids.len()).unwrap_or(i64::MAX) {
        return Err(AppError::validation(
            "A product for this group no longer exists. Reload and try again.",
        ));
    }
    sqlx::query("DELETE FROM product_option_groups WHERE group_id = $1")
        .bind(&id)
        .execute(&mut **tx)
        .await?;
    sqlx::query(
        "INSERT INTO product_option_groups (product_id, group_id, sort_order)
         SELECT product_id, $2, (SELECT sort_order FROM option_groups WHERE id = $2)
         FROM unnest($1::text[]) AS product_id",
    )
    .bind(&group.product_ids)
    .bind(&id)
    .execute(&mut **tx)
    .await?;

    let saved = read_group(tx, &id).await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'option_group.save', 'option_group', $3, $4)",
    )
    .bind(new_id())
    .bind(user_id)
    .bind(&id)
    .bind(serde_json::json!({
        "name": saved.name,
        "min_choices": saved.min_choices,
        "max_choices": saved.max_choices,
        "choices": saved.choices.iter().map(|c| serde_json::json!({
            "id": c.id, "name": c.name, "price": c.price,
            "ingredient_variant_id": c.ingredient_variant_id,
            "ingredient_quantity": c.ingredient_quantity,
        })).collect::<Vec<_>>(),
        "product_ids": saved.product_ids,
    }))
    .execute(&mut **tx)
    .await?;
    Ok(saved)
}

/// Turns a group off: Sell stops asking for it. Posted sales keep the names
/// and prices they froze.
pub async fn archive_option_group(
    pool: &PgPool,
    user_id: &str,
    group_id: &str,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    let updated = sqlx::query(
        "UPDATE option_groups SET is_active = false, updated_at = now()
         WHERE id = $1 AND is_active",
    )
    .bind(group_id)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::not_found("Option group not found."));
    }
    sqlx::query("DELETE FROM product_option_groups WHERE group_id = $1")
        .bind(group_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'option_group.archive', 'option_group', $3, '{}'::jsonb)",
    )
    .bind(new_id())
    .bind(user_id)
    .bind(group_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn read_group(tx: &mut Transaction<'_, Postgres>, id: &str) -> Result<OptionGroup, AppError> {
    let row = sqlx::query("SELECT name, min_choices, max_choices FROM option_groups WHERE id = $1")
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
    let choices = sqlx::query(
        "SELECT id, name, price, ingredient_variant_id, ingredient_quantity
         FROM option_choices
         WHERE group_id = $1 AND is_active ORDER BY sort_order, id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?
    .iter()
    .map(choice_from_row)
    .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let product_ids = sqlx::query_scalar(
        "SELECT product_id FROM product_option_groups WHERE group_id = $1 ORDER BY product_id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(OptionGroup {
        id: id.to_string(),
        name: row.try_get("name")?,
        min_choices: row.try_get("min_choices")?,
        max_choices: row.try_get("max_choices")?,
        choices,
        product_ids,
    })
}

/// The options frozen on one sale line.
#[derive(Debug, Clone)]
pub struct ResolvedOptions {
    /// What the choices add to one unit.
    pub unit_total: Decimal,
    /// `[{"group", "name", "price"}]` in the menu's order.
    pub frozen: serde_json::Value,
    /// The chosen ids, sorted and joined: one line per item and set.
    pub key: String,
    /// What the chosen options use per unit (migration 0124).
    pub ingredients: Vec<(String, Decimal)>,
}

/// The key a line's options make: the distinct choice ids, sorted and
/// joined. A line without options has the empty key.
pub fn options_key(choice_ids: &[String]) -> String {
    let mut ids: Vec<&str> = choice_ids.iter().map(String::as_str).collect();
    ids.sort_unstable();
    ids.dedup();
    ids.join(",")
}

/// Prices and checks a line's chosen options for the item's product. Every
/// choice must be on, in a group that is on and linked to the product, and
/// every linked group gets between its least and most choices, so a group
/// with a least above zero is required. `None` when nothing was chosen and
/// nothing is required.
pub async fn resolve_line_options(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    choice_ids: &[String],
) -> Result<Option<ResolvedOptions>, AppError> {
    if choice_ids.len() > LINE_OPTIONS_MAX {
        return Err(AppError::validation("Too many options on one line."));
    }
    let unique: HashSet<&str> = choice_ids.iter().map(String::as_str).collect();
    if unique.len() != choice_ids.len() || unique.iter().any(|id| id.is_empty()) {
        return Err(AppError::validation("An option is chosen twice."));
    }
    // Locks the product's links and groups for this posting, so a change to
    // the menu waits for the sale or comes before it.
    let groups = sqlx::query(
        "SELECT g.id, g.name, g.min_choices, g.max_choices
         FROM variants v
         JOIN product_option_groups l ON l.product_id = v.product_id
         JOIN option_groups g ON g.id = l.group_id AND g.is_active
         WHERE v.id = $1
         ORDER BY l.sort_order, lower(g.name), g.id
         FOR SHARE OF l, g",
    )
    .bind(variant_id)
    .fetch_all(&mut **tx)
    .await?;
    let chosen = sqlx::query(
        "SELECT c.id, c.group_id, c.name, c.price, c.ingredient_variant_id,
                c.ingredient_quantity
         FROM option_choices c
         WHERE c.id = ANY($1) AND c.is_active
         ORDER BY c.sort_order, c.id
         FOR SHARE",
    )
    .bind(choice_ids)
    .fetch_all(&mut **tx)
    .await?;
    if chosen.len() != choice_ids.len() {
        return Err(AppError::validation(
            "An option is no longer on the menu. Remove it and try again.",
        ));
    }
    let mut by_group: HashMap<String, Vec<(String, Decimal)>> = HashMap::new();
    let mut ingredients = Vec::new();
    for row in chosen {
        if let (Some(ingredient), Some(quantity)) = (
            row.try_get::<Option<String>, _>("ingredient_variant_id")?,
            row.try_get::<Option<Decimal>, _>("ingredient_quantity")?,
        ) {
            ingredients.push((ingredient, quantity));
        }
        by_group
            .entry(row.try_get("group_id")?)
            .or_default()
            .push((row.try_get("name")?, row.try_get("price")?));
    }
    let mut unit_total = Decimal::ZERO;
    let mut frozen = Vec::with_capacity(choice_ids.len());
    for group in &groups {
        let group_id: String = group.try_get("id")?;
        let group_name: String = group.try_get("name")?;
        let min: i32 = group.try_get("min_choices")?;
        let max: i32 = group.try_get("max_choices")?;
        let picked = by_group.remove(&group_id).unwrap_or_default();
        let count = i32::try_from(picked.len()).unwrap_or(i32::MAX);
        if count < min {
            return Err(AppError::validation(format!(
                "Choose {group_name} for this item."
            )));
        }
        if count > max {
            return Err(AppError::validation(format!(
                "Choose at most {max} for {group_name}."
            )));
        }
        for (name, price) in picked {
            unit_total += price;
            frozen.push(serde_json::json!({
                "group": group_name,
                "name": name,
                "price": money_string(price),
            }));
        }
    }
    if !by_group.is_empty() {
        return Err(AppError::validation(
            "An option does not belong to this item.",
        ));
    }
    if frozen.is_empty() {
        return Ok(None);
    }
    Ok(Some(ResolvedOptions {
        unit_total,
        frozen: serde_json::Value::Array(frozen),
        key: options_key(choice_ids),
        ingredients,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_key_is_order_free() {
        let a = options_key(&["b".into(), "a".into()]);
        let b = options_key(&["a".into(), "b".into()]);
        assert_eq!(a, "a,b");
        assert_eq!(a, b);
        assert_eq!(options_key(&[]), "");
    }

    #[test]
    fn a_group_needs_sensible_limits() {
        let write = |min, max| OptionGroupWrite {
            name: "Milk".into(),
            min_choices: min,
            max_choices: max,
            choices: vec![
                OptionChoiceWrite {
                    id: None,
                    name: "Oat".into(),
                    price: "3".into(),
                    ingredient_variant_id: None,
                    ingredient_quantity: None,
                },
                OptionChoiceWrite {
                    id: None,
                    name: "Almond".into(),
                    price: "3.00".into(),
                    ingredient_variant_id: None,
                    ingredient_quantity: None,
                },
            ],
            product_ids: vec![],
        };
        assert!(check_group(write(1, 1)).is_ok());
        assert!(check_group(write(0, 2)).is_ok());
        assert!(check_group(write(2, 1)).is_err());
        assert!(check_group(write(0, 0)).is_err());
        assert!(check_group(write(3, 3)).is_err());
    }

    #[test]
    fn a_choice_needs_its_own_name_and_a_price() {
        let mut write = OptionGroupWrite {
            name: " Extras ".into(),
            min_choices: 0,
            max_choices: 3,
            choices: vec![
                OptionChoiceWrite {
                    id: None,
                    name: "Shot".into(),
                    price: "4".into(),
                    ingredient_variant_id: None,
                    ingredient_quantity: None,
                },
                OptionChoiceWrite {
                    id: None,
                    name: "shot".into(),
                    price: "4".into(),
                    ingredient_variant_id: None,
                    ingredient_quantity: None,
                },
            ],
            product_ids: vec![],
        };
        assert!(check_group(write).is_err());
        write = OptionGroupWrite {
            name: "Extras".into(),
            min_choices: 0,
            max_choices: 3,
            choices: vec![OptionChoiceWrite {
                id: None,
                name: "Shot".into(),
                price: "-1".into(),
                ingredient_variant_id: None,
                ingredient_quantity: None,
            }],
            product_ids: vec![],
        };
        assert!(check_group(write).is_err());
    }
}

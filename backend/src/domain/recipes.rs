//! Recipes (migration 0124, build step P5): the counted ingredients one unit
//! of a made-to-order item uses, each in the ingredient's own stock unit.
//! Option choices may add one ingredient each (see
//! [`super::item_options::ResolvedOptions::ingredients`]).
//!
//! A sale of the item issues each ingredient at its moving average cost as a
//! `recipe_use` stock event. No stock goes below zero: the sale takes the
//! free stock there is and the line freezes any shortfall, because a table's
//! bill is paid after the food is served. See [`plan_recipe_use`].
use std::collections::{BTreeMap, HashMap, HashSet};

use rust_decimal::{Decimal, RoundingStrategy};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_quantity, quantity_string, round_money};

/// At most this many ingredients in one recipe.
pub const RECIPE_LINES_MAX: usize = 40;
/// Largest quantity of one ingredient per unit (matches the 0124 check).
const INGREDIENT_QUANTITY_MAX: Decimal = Decimal::from_parts(1_000_000, 0, 0, false, 0);

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecipeLineWrite {
    pub ingredient_variant_id: String,
    /// How much of the ingredient's stock unit one unit uses.
    pub quantity: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecipeWrite {
    /// The whole recipe in order; an empty list removes it.
    pub lines: Vec<RecipeLineWrite>,
}

#[derive(Debug, Serialize)]
pub struct RecipeLine {
    pub ingredient_variant_id: String,
    pub quantity: String,
}

#[derive(Debug, Serialize)]
pub struct Recipe {
    pub variant_id: String,
    pub lines: Vec<RecipeLine>,
}

/// Parses an ingredient quantity: above zero, at most four decimal places.
pub fn ingredient_quantity(value: &str) -> Result<Decimal, AppError> {
    let quantity = parse_quantity(value.trim()).map_err(|_| {
        AppError::validation("Enter an ingredient quantity with at most 4 decimal places.")
    })?;
    if quantity <= Decimal::ZERO || quantity > INGREDIENT_QUANTITY_MAX {
        return Err(AppError::validation(
            "Enter an ingredient quantity above zero.",
        ));
    }
    Ok(quantity)
}

/// The database's recipe rules as plain messages.
pub fn recipe_rule_error(error: sqlx::Error) -> AppError {
    let constraint = match &error {
        sqlx::Error::Database(db) => db.constraint().map(str::to_owned),
        _ => None,
    };
    match constraint.as_deref() {
        Some("recipe_lines_item_made_to_order") => {
            AppError::validation("Only a made-to-order item has a recipe.")
        }
        Some(
            "recipe_lines_ingredient_counted"
            | "option_choices_ingredient_counted"
            | "recipe_lines_ingredient_variant_id_fkey"
            | "option_choices_ingredient_variant_id_fkey",
        ) => AppError::validation("An ingredient is a counted item kept by quantity."),
        Some("recipe_lines_not_itself") => {
            AppError::validation("An item cannot be its own ingredient.")
        }
        _ => AppError::from(error),
    }
}

async fn read_lines(
    executor: impl sqlx::PgExecutor<'_>,
    variant_id: &str,
) -> Result<Vec<RecipeLine>, AppError> {
    let rows = sqlx::query(
        "SELECT ingredient_variant_id, quantity FROM recipe_lines
         WHERE variant_id = $1 ORDER BY sort_order, id",
    )
    .bind(variant_id)
    .fetch_all(executor)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(RecipeLine {
                ingredient_variant_id: row.try_get("ingredient_variant_id")?,
                quantity: quantity_string(row.try_get("quantity")?),
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()
        .map_err(AppError::from)
}

/// An item's recipe; empty when it has none.
pub async fn get_recipe(pool: &PgPool, variant_id: &str) -> Result<Recipe, AppError> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM variants WHERE id = $1)")
        .bind(variant_id)
        .fetch_one(pool)
        .await?;
    if !exists {
        return Err(AppError::not_found("Item not found."));
    }
    Ok(Recipe {
        variant_id: variant_id.to_string(),
        lines: read_lines(pool, variant_id).await?,
    })
}

/// Replaces an item's recipe. Posted sales keep the use they froze.
pub async fn save_recipe(
    pool: &PgPool,
    user_id: &str,
    variant_id: &str,
    write: RecipeWrite,
) -> Result<Recipe, AppError> {
    if write.lines.len() > RECIPE_LINES_MAX {
        return Err(AppError::validation(format!(
            "A recipe has at most {RECIPE_LINES_MAX} ingredients."
        )));
    }
    let mut seen = HashSet::new();
    let mut lines = Vec::with_capacity(write.lines.len());
    for line in write.lines {
        let ingredient = line.ingredient_variant_id.trim().to_string();
        if ingredient.is_empty() {
            return Err(AppError::validation("Choose an ingredient."));
        }
        if ingredient == variant_id {
            return Err(AppError::validation(
                "An item cannot be its own ingredient.",
            ));
        }
        if !seen.insert(ingredient.clone()) {
            return Err(AppError::validation(
                "An ingredient is listed twice. Add the quantities together.",
            ));
        }
        lines.push((ingredient, ingredient_quantity(&line.quantity)?));
    }
    let mut tx = pool.begin().await?;
    super::stock::lock_variant_any_status(&mut tx, variant_id).await?;
    let mode: Option<String> =
        sqlx::query_scalar("SELECT stock_mode FROM variants WHERE id = $1 FOR UPDATE")
            .bind(variant_id)
            .fetch_optional(&mut *tx)
            .await?;
    match mode.as_deref() {
        None => return Err(AppError::not_found("Item not found.")),
        Some("made_to_order") => {}
        Some(_) if lines.is_empty() => {}
        Some(_) => {
            return Err(AppError::validation(
                "Only a made-to-order item has a recipe.",
            ));
        }
    }
    let ingredient_ids: Vec<String> = lines.iter().map(|(id, _)| id.clone()).collect();
    let active: i64 =
        sqlx::query_scalar("SELECT count(*) FROM variants WHERE id = ANY($1) AND is_active")
            .bind(&ingredient_ids)
            .fetch_one(&mut *tx)
            .await?;
    if active != i64::try_from(ingredient_ids.len()).unwrap_or(i64::MAX) {
        return Err(AppError::validation(
            "An ingredient is archived or no longer exists. Reload and try again.",
        ));
    }
    // An item counted in whole units is used in whole units.
    for (ingredient, quantity) in &lines {
        super::catalog_units::validate_ingredient_quantity(&mut tx, ingredient, *quantity).await?;
    }
    sqlx::query("DELETE FROM recipe_lines WHERE variant_id = $1")
        .bind(variant_id)
        .execute(&mut *tx)
        .await?;
    for (position, (ingredient, quantity)) in lines.iter().enumerate() {
        sqlx::query(
            "INSERT INTO recipe_lines (id, variant_id, ingredient_variant_id, quantity, sort_order)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(new_id())
        .bind(variant_id)
        .bind(ingredient)
        .bind(quantity)
        .bind(i32::try_from(position).unwrap_or(i32::MAX))
        .execute(&mut *tx)
        .await
        .map_err(recipe_rule_error)?;
    }
    let saved = read_lines(&mut *tx, variant_id).await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'recipe.save', 'variant', $3, $4)",
    )
    .bind(new_id())
    .bind(user_id)
    .bind(variant_id)
    .bind(serde_json::json!({
        "lines": saved.iter().map(|line| serde_json::json!({
            "ingredient_variant_id": line.ingredient_variant_id,
            "quantity": line.quantity,
        })).collect::<Vec<_>>(),
    }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Recipe {
        variant_id: variant_id.to_string(),
        lines: saved,
    })
}

/// One ingredient a sale line uses, frozen on the line.
#[derive(Debug, Clone)]
pub struct RecipeUse {
    pub variant_id: String,
    /// What the recipe and options asked for.
    pub needed: Decimal,
    /// What the sale took: the free stock, never more than needed.
    pub used: Decimal,
    /// Moving average before the take, for the stock event.
    pub unit_cost: Decimal,
    pub value: Decimal,
}

impl RecipeUse {
    pub fn frozen(&self) -> serde_json::Value {
        serde_json::json!({
            "variant_id": self.variant_id,
            "needed": quantity_string(self.needed),
            "used": quantity_string(self.used),
            "value": money_string(self.value),
        })
    }
}

/// What one unit of a made-to-order item uses: its recipe lines, read FOR
/// SHARE so a recipe change waits for the sale or comes before it.
pub async fn per_unit_ingredients(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<BTreeMap<String, Decimal>, AppError> {
    let rows = sqlx::query(
        "SELECT ingredient_variant_id, quantity FROM recipe_lines
         WHERE variant_id = $1 ORDER BY ingredient_variant_id FOR SHARE",
    )
    .bind(variant_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut per_unit = BTreeMap::new();
    for row in rows {
        let ingredient: String = row.try_get("ingredient_variant_id")?;
        let quantity: Decimal = row.try_get("quantity")?;
        *per_unit.entry(ingredient).or_insert(Decimal::ZERO) += quantity;
    }
    Ok(per_unit)
}

/// The quantity `per_unit × quantity` at stock precision.
pub fn needed_quantity(per_unit: Decimal, quantity: Decimal) -> Decimal {
    (per_unit * quantity).round_dp_with_strategy(4, RoundingStrategy::MidpointAwayFromZero)
}

/// Running stock of one variant at the sale's location, shared by the lines
/// of one posting: on hand, its value and the moving average.
pub type StockPool = HashMap<String, (Decimal, Decimal, Decimal)>;

/// Plans what one made-to-order line uses. Each ingredient goes through the
/// guards a counted line does (batch rules on back-dated sales, free stock
/// after other orders' holds, sellable batches), but a shortfall never
/// refuses the sale: the line takes what is free and records the rest.
/// `already` gives what earlier lines of this posting take of a variant.
pub async fn plan_recipe_use(
    tx: &mut Transaction<'_, Postgres>,
    location_id: &str,
    per_unit: &BTreeMap<String, Decimal>,
    quantity: Decimal,
    reservation_owner: Option<&str>,
    pool: &mut StockPool,
    already: impl Fn(&str) -> Decimal,
) -> Result<Vec<RecipeUse>, AppError> {
    let mut uses = Vec::with_capacity(per_unit.len());
    for (ingredient, per) in per_unit {
        let mut needed = needed_quantity(*per, quantity);
        if needed <= Decimal::ZERO {
            continue;
        }
        super::stock::lock_variant_any_status(tx, ingredient).await?;
        // A part of a whole unit uses the whole unit, such as a bun for half
        // a measured order.
        let precision: Option<String> =
            sqlx::query_scalar("SELECT stock_precision_class FROM variants WHERE id = $1")
                .bind(ingredient)
                .fetch_one(&mut **tx)
                .await?;
        if precision.as_deref() == Some("whole") {
            needed = needed.ceil();
        }
        super::transaction_date::reject_historical_lot(tx, ingredient).await?;
        let (on_hand, on_hand_value, avg) = match pool.get(ingredient) {
            Some(remaining) => *remaining,
            None => super::stock::accessory_on_hand(tx, ingredient, location_id).await?,
        };
        let reserved = super::reservations::active_reserved_quantity_excluding(
            tx,
            ingredient,
            location_id,
            reservation_owner,
        )
        .await?;
        let mut free = on_hand - reserved;
        if super::lots::lot_enforcing(tx, ingredient).await? {
            let sellable = super::lots::sellable_quantity(tx, ingredient, location_id).await?;
            free = free.min(sellable - reserved - already(ingredient));
        }
        let used = needed.min(free.max(Decimal::ZERO));
        let value = if used > Decimal::ZERO {
            super::cost::accessory_issue_value(used, on_hand, on_hand_value, avg)
                .map_err(|_| AppError::internal())?
        } else {
            Decimal::ZERO
        };
        if used > Decimal::ZERO {
            let left = on_hand - used;
            let left_value = on_hand_value - value;
            let left_avg = if left > Decimal::ZERO {
                round_money(left_value / left)
            } else {
                Decimal::ZERO
            };
            pool.insert(ingredient.clone(), (left, left_value, left_avg));
        }
        uses.push(RecipeUse {
            variant_id: ingredient.clone(),
            needed,
            used,
            unit_cost: avg,
            value,
        });
    }
    Ok(uses)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn needed_rounds_to_stock_precision() {
        let per = Decimal::new(18, 3); // 0.018 kg of beans
        assert_eq!(needed_quantity(per, Decimal::from(3)), Decimal::new(54, 3));
        let third = Decimal::new(3333, 4);
        assert_eq!(
            needed_quantity(third, Decimal::new(5, 1)),
            Decimal::new(1667, 4)
        );
    }

    #[test]
    fn ingredient_quantity_is_positive_and_precise() {
        assert!(ingredient_quantity("0.25").is_ok());
        assert!(ingredient_quantity("0").is_err());
        assert!(ingredient_quantity("-1").is_err());
        assert!(ingredient_quantity("0.00001").is_err());
        assert!(ingredient_quantity("1000001").is_err());
        assert!(ingredient_quantity("x").is_err());
    }
}

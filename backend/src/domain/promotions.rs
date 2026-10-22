use std::collections::{BTreeMap, HashSet};

use chrono::{DateTime, NaiveDateTime, Utc};
use rust_decimal::{Decimal, RoundingStrategy, prelude::ToPrimitive};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money, round_money};

use super::pricing::PricingSnapshot;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PromotionItemWrite {
    pub item_kind: String,
    pub item_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PromotionWrite {
    pub name: String,
    pub discount_kind: String,
    pub discount_value: String,
    pub priority: i32,
    /// Shop local `YYYY-MM-DDTHH:MM` (or seconds) converted to a UTC instant.
    pub starts_at_qatar: String,
    /// Shop local end, exclusive, converted to a UTC instant.
    pub ends_at_qatar: String,
    #[serde(default)]
    pub item_eligibilities: Vec<PromotionItemWrite>,
    #[serde(default)]
    pub category_ids: Vec<String>,
    #[serde(default)]
    pub customer_group_ids: Vec<String>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PromotionView {
    pub id: String,
    pub name: String,
    pub discount_kind: String,
    pub discount_value: String,
    pub priority: i32,
    pub starts_at: String,
    pub ends_at: String,
    pub is_active: bool,
    pub item_eligibilities: Vec<PromotionItemWrite>,
    pub category_ids: Vec<String>,
    pub customer_group_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromotionSnapshot {
    pub id: String,
    pub name: String,
    pub discount_kind: String,
    pub discount_value: String,
    pub priority: i32,
    pub starts_at: String,
    pub ends_at: String,
}

#[derive(Debug, Clone)]
pub struct DiscountLine {
    pub item_kind: String,
    pub item_id: String,
    pub gross: Decimal,
}

/// One staff per-line discount resolved to money (0081). `percent` is kept
/// only when staff entered a percent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LineDiscount {
    pub amount: Decimal,
    pub percent: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
pub struct PromotionPreviewLine {
    pub item_kind: String,
    pub item_id: String,
    pub gross: String,
    /// Optional staff line discount the editor intends to post. Any positive
    /// line discount means automatic promotions will not apply.
    #[serde(default)]
    pub discount_amount: Option<String>,
    #[serde(default)]
    pub discount_percent: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PromotionPreviewRequest {
    pub party_id: Option<String>,
    pub lines: Vec<PromotionPreviewLine>,
    /// Optional document manual discount the editor intends to post.
    #[serde(default)]
    pub manual_discount_amount: Option<String>,
}

/// `discount`/`net`/`token` always describe the automatic promotions the
/// active rules would give these lines, so a manual-discount replacement can
/// still send the token. `promotions_applied` says whether they will actually
/// apply when the sale posts with the supplied staff discounts.
#[derive(Debug, Serialize)]
pub struct PromotionPreview {
    pub discount: String,
    pub net: String,
    pub token: String,
    pub promotions_applied: bool,
    /// `line_discount` (no promotion, token unused, any staff) or
    /// `manual_discount` (owner/accountant replacement with a reason); null
    /// when promotions apply.
    pub promotions_replaced_by: Option<&'static str>,
}

fn preview_has_positive(value: Option<&str>, field: &str) -> Result<bool, AppError> {
    value
        .map(|text| {
            parse_money(text)
                .map(|amount| amount > Decimal::ZERO)
                .map_err(|_| {
                    AppError::validation(format!(
                        "The {field} must be an amount.",
                        field = crate::error::field_label(field)
                    ))
                })
        })
        .transpose()
        .map(|present| present.unwrap_or(false))
}

#[derive(Debug, Clone)]
struct PromotionRule {
    snapshot: PromotionSnapshot,
    item_eligibilities: HashSet<(String, String)>,
    category_ids: HashSet<String>,
    customer_group_ids: HashSet<String>,
}

pub async fn lock_promotion_truth(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    super::business_lock::lock_business_key(tx, "khanect.promotion.truth").await
}

/// Shop wall-clock time (the `_qatar` field names predate O17) converted to a
/// UTC instant in the shop's own time zone, daylight saving included.
async fn shop_local_instant(
    tx: &mut Transaction<'_, Postgres>,
    value: &str,
    field: &str,
) -> Result<DateTime<Utc>, AppError> {
    let value = value.trim();
    let naive = NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M")
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S"))
        .map_err(|_| {
            AppError::validation(format!(
                "The {field} must be a date and time in the shop's time zone.",
                field = crate::error::field_label(field)
            ))
        })?;
    Ok(
        sqlx::query_scalar("SELECT $1::timestamp AT TIME ZONE business_time_zone()")
            .bind(naive)
            .fetch_one(&mut **tx)
            .await?,
    )
}

fn valid_name(value: &str) -> Result<&str, AppError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 120 {
        return Err(AppError::validation(
            "The name must be 1 to 120 characters long.",
        ));
    }
    Ok(value)
}

/// A stored discount as text: a percentage at two places, a fixed amount at
/// the shop's minor units.
fn discount_value_text(row: &sqlx::postgres::PgRow) -> Result<String, sqlx::Error> {
    let kind: String = row.try_get("discount_kind")?;
    let value: Decimal = row.try_get("discount_value")?;
    Ok(if kind == "percentage" {
        crate::money::percent_string(value)
    } else {
        money_string(value)
    })
}

fn discount_value(kind: &str, value: &str) -> Result<Decimal, AppError> {
    // `fixed_qar` is the stored name of a fixed amount in the shop's currency.
    if !matches!(kind, "percentage" | "fixed_qar") {
        return Err(AppError::validation(
            "Choose a percentage or a fixed amount.",
        ));
    }
    let value = if kind == "percentage" {
        crate::money::parse_percent(value).map_err(|_| {
            AppError::validation("The discount percentage can have at most 2 decimal places.")
        })?
    } else {
        parse_money(value).map_err(|_| {
            AppError::validation(format!(
                "The discount can have {}.",
                crate::money::decimal_places_rule()
            ))
        })?
    };
    if value <= Decimal::ZERO || (kind == "percentage" && value > Decimal::from(100)) {
        return Err(AppError::validation(
            "The discount is outside the allowed range.",
        ));
    }
    Ok(value)
}

fn unique(values: impl IntoIterator<Item = String>, field: &str) -> Result<Vec<String>, AppError> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for value in values {
        let value = value.trim().to_owned();
        if value.is_empty() || !seen.insert(value.clone()) {
            return Err(AppError::validation(format!(
                "The {field} is empty or listed more than once.",
                field = crate::error::field_label(field)
            )));
        }
        result.push(value);
    }
    Ok(result)
}

async fn validate_eligibilities(
    tx: &mut Transaction<'_, Postgres>,
    items: &[PromotionItemWrite],
    categories: &[String],
    customer_groups: &[String],
) -> Result<(), AppError> {
    for item in items {
        let exists: bool = match item.item_kind.as_str() {
            "variant" => {
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM variants WHERE id=$1)")
                    .bind(&item.item_id)
                    .fetch_one(&mut **tx)
                    .await?
            }
            "service" => {
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM services WHERE id=$1)")
                    .bind(&item.item_id)
                    .fetch_one(&mut **tx)
                    .await?
            }
            _ => {
                return Err(AppError::validation("Choose an item or a service."));
            }
        };
        if !exists {
            return Err(AppError::validation("Item not found."));
        }
    }
    for id in categories {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM catalog_categories WHERE id=$1)")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?;
        if !exists {
            return Err(AppError::validation("Category not found."));
        }
    }
    for id in customer_groups {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM customer_groups WHERE id=$1)")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?;
        if !exists {
            return Err(AppError::validation("Customer group not found."));
        }
    }
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct PromotionSummary {
    pub id: String,
    pub name: String,
    pub discount_kind: String,
    pub discount_value: String,
    pub priority: i32,
    pub starts_at: String,
    pub ends_at: String,
    pub is_active: bool,
}

pub async fn list_promotions(pool: &PgPool) -> Result<Vec<PromotionSummary>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, discount_kind, discount_value, priority, starts_at, ends_at, is_active
         FROM promotions
         ORDER BY priority DESC, id",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(PromotionSummary {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                discount_kind: row.try_get("discount_kind")?,
                discount_value: discount_value_text(&row)?,
                priority: row.try_get("priority")?,
                starts_at: row.try_get::<DateTime<Utc>, _>("starts_at")?.to_rfc3339(),
                ends_at: row.try_get::<DateTime<Utc>, _>("ends_at")?.to_rfc3339(),
                is_active: row.try_get("is_active")?,
            })
        })
        .collect()
}

pub async fn get_promotion(pool: &PgPool, id: &str) -> Result<PromotionView, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION READ ONLY")
        .execute(&mut *tx)
        .await?;
    let view = load_promotion(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

pub async fn create_promotion(
    pool: &PgPool,
    actor_id: &str,
    write: PromotionWrite,
) -> Result<PromotionView, AppError> {
    let mut tx = pool.begin().await?;
    super::pricing::lock_pricing_truth(&mut tx).await?;
    lock_promotion_truth(&mut tx).await?;
    let result = save_promotion(&mut tx, actor_id, None, write).await?;
    tx.commit().await?;
    Ok(result)
}

pub async fn update_promotion(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: PromotionWrite,
) -> Result<PromotionView, AppError> {
    let mut tx = pool.begin().await?;
    super::pricing::lock_pricing_truth(&mut tx).await?;
    lock_promotion_truth(&mut tx).await?;
    let result = save_promotion(&mut tx, actor_id, Some(id), write).await?;
    tx.commit().await?;
    Ok(result)
}

async fn save_promotion(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    existing: Option<&str>,
    write: PromotionWrite,
) -> Result<PromotionView, AppError> {
    let name = valid_name(&write.name)?;
    let value = discount_value(&write.discount_kind, &write.discount_value)?;
    let starts_at = shop_local_instant(tx, &write.starts_at_qatar, "starts_at_qatar").await?;
    let ends_at = shop_local_instant(tx, &write.ends_at_qatar, "ends_at_qatar").await?;
    if ends_at <= starts_at {
        return Err(AppError::validation("The end must be after the start."));
    }
    let item_keys = unique(
        write
            .item_eligibilities
            .iter()
            .map(|item| format!("{}:{}", item.item_kind, item.item_id)),
        "promotion item",
    )?;
    if item_keys.len() != write.item_eligibilities.len() {
        return Err(AppError::validation(
            "The same item is listed twice in this promotion.",
        ));
    }
    let categories = unique(write.category_ids, "category_id")?;
    let customer_groups = unique(write.customer_group_ids, "customer_group_id")?;
    validate_eligibilities(tx, &write.item_eligibilities, &categories, &customer_groups).await?;
    let id = existing.map(str::to_owned).unwrap_or_else(new_id);
    let before = if existing.is_some() {
        Some(load_promotion(tx, &id).await?)
    } else {
        None
    };
    if existing.is_some() {
        let updated = sqlx::query("UPDATE promotions SET name=$2,discount_kind=$3,discount_value=$4,priority=$5,starts_at=$6,ends_at=$7,is_active=COALESCE($8,is_active),updated_at=now() WHERE id=$1")
            .bind(&id).bind(name).bind(&write.discount_kind).bind(value).bind(write.priority).bind(starts_at).bind(ends_at).bind(write.is_active)
            .execute(&mut **tx).await?;
        if updated.rows_affected() == 0 {
            return Err(AppError::not_found("Promotion not found."));
        }
        sqlx::query("DELETE FROM promotion_item_eligibilities WHERE promotion_id=$1")
            .bind(&id)
            .execute(&mut **tx)
            .await?;
        sqlx::query("DELETE FROM promotion_category_eligibilities WHERE promotion_id=$1")
            .bind(&id)
            .execute(&mut **tx)
            .await?;
        sqlx::query("DELETE FROM promotion_customer_group_eligibilities WHERE promotion_id=$1")
            .bind(&id)
            .execute(&mut **tx)
            .await?;
    } else {
        sqlx::query("INSERT INTO promotions (id,name,discount_kind,discount_value,priority,starts_at,ends_at,is_active,created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)")
            .bind(&id).bind(name).bind(&write.discount_kind).bind(value).bind(write.priority).bind(starts_at).bind(ends_at).bind(write.is_active.unwrap_or(true)).bind(actor_id).execute(&mut **tx).await?;
    }
    for item in &write.item_eligibilities {
        sqlx::query("INSERT INTO promotion_item_eligibilities (promotion_id,item_kind,item_id) VALUES ($1,$2,$3)").bind(&id).bind(&item.item_kind).bind(&item.item_id).execute(&mut **tx).await?;
    }
    for category in &categories {
        sqlx::query("INSERT INTO promotion_category_eligibilities (promotion_id,category_id) VALUES ($1,$2)").bind(&id).bind(category).execute(&mut **tx).await?;
    }
    for group in &customer_groups {
        sqlx::query("INSERT INTO promotion_customer_group_eligibilities (promotion_id,customer_group_id) VALUES ($1,$2)").bind(&id).bind(group).execute(&mut **tx).await?;
    }
    let after = load_promotion(tx, &id).await?;
    sqlx::query("INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload) VALUES ($1,$2,$3,'promotion',$4,$5)")
        .bind(new_id()).bind(actor_id).bind(if existing.is_some() { "promotion.update" } else { "promotion.create" }).bind(&id)
        .bind(serde_json::json!({"before":before,"after":after})).execute(&mut **tx).await?;
    Ok(after)
}

async fn load_promotion(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<PromotionView, AppError> {
    let row = sqlx::query("SELECT id,name,discount_kind,discount_value,priority,starts_at,ends_at,is_active FROM promotions WHERE id=$1")
        .bind(id).fetch_optional(&mut **tx).await?.ok_or_else(|| AppError::not_found("Promotion not found."))?;
    let item_rows=sqlx::query("SELECT item_kind,item_id FROM promotion_item_eligibilities WHERE promotion_id=$1 ORDER BY item_kind,item_id").bind(id).fetch_all(&mut **tx).await?;
    let category_ids=sqlx::query_scalar("SELECT category_id FROM promotion_category_eligibilities WHERE promotion_id=$1 ORDER BY category_id").bind(id).fetch_all(&mut **tx).await?;
    let customer_group_ids=sqlx::query_scalar("SELECT customer_group_id FROM promotion_customer_group_eligibilities WHERE promotion_id=$1 ORDER BY customer_group_id").bind(id).fetch_all(&mut **tx).await?;
    Ok(PromotionView {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        discount_kind: row.try_get("discount_kind")?,
        discount_value: discount_value_text(&row)?,
        priority: row.try_get("priority")?,
        starts_at: row.try_get::<DateTime<Utc>, _>("starts_at")?.to_rfc3339(),
        ends_at: row.try_get::<DateTime<Utc>, _>("ends_at")?.to_rfc3339(),
        is_active: row.try_get("is_active")?,
        item_eligibilities: item_rows
            .into_iter()
            .map(|row| {
                Ok(PromotionItemWrite {
                    item_kind: row.try_get("item_kind")?,
                    item_id: row.try_get("item_id")?,
                })
            })
            .collect::<Result<_, sqlx::Error>>()?,
        category_ids,
        customer_group_ids,
    })
}

async fn active_rules(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<PromotionRule>, AppError> {
    let rows=sqlx::query("SELECT id,name,discount_kind,discount_value,priority,starts_at,ends_at FROM promotions WHERE is_active AND starts_at <= now() AND ends_at > now() ORDER BY priority DESC,id ASC").fetch_all(&mut **tx).await?;
    let mut rules = Vec::with_capacity(rows.len());
    for row in rows {
        let id: String = row.try_get("id")?;
        let item_eligibilities = sqlx::query(
            "SELECT item_kind,item_id FROM promotion_item_eligibilities WHERE promotion_id=$1",
        )
        .bind(&id)
        .fetch_all(&mut **tx)
        .await?
        .into_iter()
        .map(|r| Ok((r.try_get("item_kind")?, r.try_get("item_id")?)))
        .collect::<Result<_, sqlx::Error>>()?;
        let category_ids = sqlx::query_scalar(
            "SELECT category_id FROM promotion_category_eligibilities WHERE promotion_id=$1",
        )
        .bind(&id)
        .fetch_all(&mut **tx)
        .await?;
        let customer_group_ids=sqlx::query_scalar("SELECT customer_group_id FROM promotion_customer_group_eligibilities WHERE promotion_id=$1").bind(&id).fetch_all(&mut **tx).await?;
        rules.push(PromotionRule {
            snapshot: PromotionSnapshot {
                id,
                name: row.try_get("name")?,
                discount_kind: row.try_get("discount_kind")?,
                discount_value: discount_value_text(&row)?,
                priority: row.try_get("priority")?,
                starts_at: row.try_get::<DateTime<Utc>, _>("starts_at")?.to_rfc3339(),
                ends_at: row.try_get::<DateTime<Utc>, _>("ends_at")?.to_rfc3339(),
            },
            item_eligibilities,
            category_ids: category_ids.into_iter().collect(),
            customer_group_ids: customer_group_ids.into_iter().collect(),
        });
    }
    Ok(rules)
}

async fn party_customer_group(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
) -> Result<Option<String>, AppError> {
    let Some(party_id) = party_id else {
        return Ok(None);
    };
    Ok(sqlx::query_scalar::<_, Option<String>>(
        "SELECT customer_group_id FROM parties WHERE id=$1 AND is_customer AND is_active",
    )
    .bind(party_id)
    .fetch_optional(&mut **tx)
    .await?
    .flatten())
}

async fn category_for_item(
    tx: &mut Transaction<'_, Postgres>,
    kind: &str,
    id: &str,
) -> Result<Option<String>, AppError> {
    if kind != "variant" {
        return Ok(None);
    }
    Ok(sqlx::query_scalar::<_, Option<String>>(
        "SELECT p.category_id FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=$1",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .flatten())
}

/// Applies winner selection then exact QAR allocations. Fixed QAR rule amount is
/// one document discount shared only by lines won by that rule; percentage is
/// line-based by using each winning rule's eligible gross base.
pub async fn apply_automatic_promotions(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    lines: &[DiscountLine],
    pricing: &mut [PricingSnapshot],
) -> Result<Decimal, AppError> {
    lock_promotion_truth(tx).await?;
    if lines.len() != pricing.len() {
        return Err(AppError::internal());
    }
    let rules = active_rules(tx).await?;
    let customer_group = party_customer_group(tx, party_id).await?;
    let mut winners: Vec<Option<PromotionRule>> = Vec::with_capacity(lines.len());
    for line in lines {
        let category = category_for_item(tx, &line.item_kind, &line.item_id).await?;
        winners.push(
            rules
                .iter()
                .find(|rule| {
                    (rule.customer_group_ids.is_empty()
                        || customer_group
                            .as_ref()
                            .is_some_and(|group| rule.customer_group_ids.contains(group)))
                        && (rule.item_eligibilities.is_empty() && rule.category_ids.is_empty()
                            || rule
                                .item_eligibilities
                                .contains(&(line.item_kind.clone(), line.item_id.clone()))
                            || category
                                .as_ref()
                                .is_some_and(|id| rule.category_ids.contains(id)))
                })
                .cloned(),
        );
    }
    let mut allocations = vec![Decimal::ZERO; lines.len()];
    let mut grouped: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (index, winner) in winners.iter().enumerate() {
        if let Some(winner) = winner {
            grouped
                .entry(winner.snapshot.id.clone())
                .or_default()
                .push(index);
        }
    }
    for (_, indexes) in grouped {
        let winner = winners[indexes[0]]
            .as_ref()
            .ok_or_else(AppError::internal)?;
        let total_gross = indexes
            .iter()
            .map(|index| lines[*index].gross)
            .sum::<Decimal>();
        if winner.snapshot.discount_kind == "fixed_qar" {
            let discount = parse_money(&winner.snapshot.discount_value)
                .map_err(|_| AppError::internal())?
                .min(total_gross);
            for (index, value) in largest_remainder(
                discount,
                &indexes
                    .iter()
                    .map(|index| lines[*index].gross)
                    .collect::<Vec<_>>(),
            )
            .into_iter()
            .enumerate()
            {
                allocations[indexes[index]] = value;
            }
        } else {
            let percent = crate::money::parse_percent(&winner.snapshot.discount_value)
                .map_err(|_| AppError::internal())?;
            for index in indexes {
                allocations[index] = round_money(lines[index].gross * percent / Decimal::from(100));
            }
        }
    }
    let mut total = Decimal::ZERO;
    for (index, snapshot) in pricing.iter_mut().enumerate() {
        let discount = allocations[index];
        total += discount;
        snapshot.discount_entitlement = Some(money_string(discount));
        snapshot.net_entitlement = Some(money_string(lines[index].gross - discount));
        snapshot.promotion = winners[index]
            .as_ref()
            .map(|winner| winner.snapshot.clone());
    }
    Ok(total)
}

pub async fn preview_automatic_promotions(
    pool: &PgPool,
    request: PromotionPreviewRequest,
) -> Result<PromotionPreview, AppError> {
    let mut line_discounted = false;
    for line in &request.lines {
        line_discounted |=
            preview_has_positive(line.discount_amount.as_deref(), "discount_amount")?;
        line_discounted |=
            preview_has_positive(line.discount_percent.as_deref(), "discount_percent")?;
    }
    let manual_discounted = preview_has_positive(
        request.manual_discount_amount.as_deref(),
        "manual_discount_amount",
    )?;
    let promotions_replaced_by = if line_discounted {
        Some("line_discount")
    } else if manual_discounted {
        Some("manual_discount")
    } else {
        None
    };
    let lines = request
        .lines
        .into_iter()
        .map(|line| {
            Ok(DiscountLine {
                item_kind: line.item_kind,
                item_id: line.item_id,
                gross: parse_money(&line.gross).map_err(|_| {
                    AppError::validation(
                        "This promotion could not be previewed. Reload and try again.",
                    )
                })?,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    if lines.is_empty() {
        return Err(AppError::validation(
            "Add at least one line to preview promotions.",
        ));
    }
    let gross: Decimal = lines.iter().map(|line| line.gross).sum();
    let mut pricing = lines
        .iter()
        .map(|line| PricingSnapshot {
            source_type: "preview".into(),
            source_label: "Promotion preview".into(),
            price_group_id: None,
            configured_price: None,
            final_unit_price: money_string(line.gross),
            overridden: false,
            promotion: None,
            discount_entitlement: None,
            net_entitlement: None,
            manual_discount_replacement_reason: None,
            line_discount_amount: None,
            line_discount_percent: None,
        })
        .collect::<Vec<_>>();
    let mut tx = pool.begin().await?;
    let discount =
        apply_automatic_promotions(&mut tx, request.party_id.as_deref(), &lines, &mut pricing)
            .await?;
    tx.rollback().await?;
    Ok(PromotionPreview {
        discount: money_string(discount),
        net: money_string(gross - discount),
        token: commercial_token(request.party_id.as_deref(), &lines, &pricing),
        promotions_applied: promotions_replaced_by.is_none(),
        promotions_replaced_by,
    })
}

pub fn commercial_token(
    party_id: Option<&str>,
    lines: &[DiscountLine],
    pricing: &[PricingSnapshot],
) -> String {
    super::ledger::hash_payload(&serde_json::json!({
        "party_id": party_id,
        "lines": lines.iter().map(|line| serde_json::json!({
            "item_kind": line.item_kind, "item_id": line.item_id, "gross": money_string(line.gross),
        })).collect::<Vec<_>>(),
        // Preview starts from an intentionally synthetic price-source snapshot;
        // token only includes promotion-derived commercial fields also produced at post.
        "pricing": pricing.iter().map(|snapshot| serde_json::json!({
            "promotion": snapshot.promotion,
            "discount_entitlement": snapshot.discount_entitlement,
            "net_entitlement": snapshot.net_entitlement,
        })).collect::<Vec<_>>(),
    }))
}

pub fn apply_manual_discount(
    lines: &[DiscountLine],
    pricing: &mut [PricingSnapshot],
    discount: Decimal,
    reason: Option<&str>,
) -> Result<(), AppError> {
    if discount > lines.iter().map(|line| line.gross).sum() {
        return Err(AppError::validation("Discount cannot exceed sale total."));
    }
    for (index, allocated) in largest_remainder(
        discount,
        &lines.iter().map(|line| line.gross).collect::<Vec<_>>(),
    )
    .into_iter()
    .enumerate()
    {
        pricing[index].discount_entitlement = Some(money_string(allocated));
        pricing[index].net_entitlement = Some(money_string(lines[index].gross - allocated));
        pricing[index].promotion = None;
        pricing[index].manual_discount_replacement_reason = reason.map(str::to_owned);
    }
    Ok(())
}

/// Staff line discounts (any staff, no reason) replace automatic promotions
/// for the whole document. Each line's entitlement is its own line discount
/// plus its largest-remainder share of an optional document manual discount,
/// weighted by the line amount after its line discount (stable line order
/// breaks cent ties). Returns the total document discount.
pub fn apply_line_discounts(
    lines: &[DiscountLine],
    pricing: &mut [PricingSnapshot],
    line_discounts: &[Option<LineDiscount>],
    manual: Decimal,
) -> Result<Decimal, AppError> {
    if lines.len() != pricing.len() || lines.len() != line_discounts.len() {
        return Err(AppError::internal());
    }
    let own: Vec<Decimal> = line_discounts
        .iter()
        .map(|discount| discount.map(|discount| discount.amount).unwrap_or_default())
        .collect();
    let remaining: Vec<Decimal> = lines
        .iter()
        .zip(&own)
        .map(|(line, own)| line.gross - own)
        .collect();
    if own.iter().any(|value| *value < Decimal::ZERO)
        || remaining.iter().any(|value| *value < Decimal::ZERO)
    {
        return Err(AppError::validation(
            "Line discount cannot exceed the line amount.",
        ));
    }
    if manual > remaining.iter().sum() {
        return Err(AppError::validation("Discount cannot exceed sale total."));
    }
    let shares = largest_remainder(manual, &remaining);
    let mut total = Decimal::ZERO;
    for (index, snapshot) in pricing.iter_mut().enumerate() {
        let entitlement = own[index] + shares[index];
        total += entitlement;
        snapshot.discount_entitlement = Some(money_string(entitlement));
        snapshot.net_entitlement = Some(money_string(lines[index].gross - entitlement));
        snapshot.promotion = None;
        snapshot.manual_discount_replacement_reason = None;
        snapshot.line_discount_amount = line_discounts[index].map(|d| money_string(d.amount));
        snapshot.line_discount_percent = line_discounts[index]
            .and_then(|d| d.percent)
            .map(crate::money::percent_string);
    }
    Ok(total)
}

pub fn largest_remainder(total: Decimal, weights: &[Decimal]) -> Vec<Decimal> {
    if weights.is_empty() {
        return Vec::new();
    }
    let weight_total = weights.iter().sum::<Decimal>();
    if total <= Decimal::ZERO || weight_total <= Decimal::ZERO {
        return vec![Decimal::ZERO; weights.len()];
    }
    let scale = crate::money::money_scale();
    let minor_unit = crate::money::minor_unit();
    let mut values = Vec::with_capacity(weights.len());
    let mut allocated = Decimal::ZERO;
    for (index, weight) in weights.iter().enumerate() {
        let raw = total * *weight / weight_total;
        let floor = raw.round_dp_with_strategy(scale, RoundingStrategy::ToZero);
        allocated += floor;
        values.push((index, floor, raw - floor));
    }
    // Leftover minor units (cents, fils, yen) go to the largest remainders.
    let mut cents = ((total - allocated) / minor_unit)
        .round_dp_with_strategy(0, RoundingStrategy::ToZero)
        .to_i64()
        .unwrap_or_default();
    values.sort_by(|left, right| right.2.cmp(&left.2).then_with(|| left.0.cmp(&right.0)));
    for (_, amount, _) in values.iter_mut() {
        if cents <= 0 {
            break;
        }
        *amount += minor_unit;
        cents -= 1;
    }
    values.sort_by_key(|value| value.0);
    values.into_iter().map(|(_, amount, _)| amount).collect()
}

pub async fn record_manual_replacement(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    document_id: &str,
    reason: &str,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload) VALUES ($1,$2,'promotion.manual_discount_replacement','document',$3,jsonb_build_object('reason',$4::text))")
        .bind(new_id()).bind(actor_id).bind(document_id).bind(reason).execute(&mut **tx).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        DiscountLine, LineDiscount, apply_line_discounts, commercial_token, largest_remainder,
    };
    use crate::domain::pricing::PricingSnapshot;
    use rust_decimal::Decimal;
    use std::str::FromStr;
    #[test]
    fn commercial_token_rejects_party_cart_and_review_changes() {
        let lines = vec![DiscountLine {
            item_kind: "variant".into(),
            item_id: "case".into(),
            gross: Decimal::new(1000, 2),
        }];
        let pricing = vec![PricingSnapshot {
            source_type: "promotion".into(),
            source_label: "Promo".into(),
            price_group_id: None,
            configured_price: Some("10.00".into()),
            final_unit_price: "9.00".into(),
            overridden: false,
            promotion: None,
            discount_entitlement: Some("1.00".into()),
            net_entitlement: Some("9.00".into()),
            manual_discount_replacement_reason: None,
            line_discount_amount: None,
            line_discount_percent: None,
        }];
        let reviewed = commercial_token(Some("party-a"), &lines, &pricing);
        let mut resolved_source = pricing.clone();
        resolved_source[0].source_type = "price_group".into();
        resolved_source[0].source_label = "Resolved retail".into();
        resolved_source[0].configured_price = Some("9.00".into());
        assert_eq!(
            reviewed,
            commercial_token(Some("party-a"), &lines, &resolved_source)
        );
        assert_ne!(
            reviewed,
            commercial_token(Some("party-b"), &lines, &pricing)
        );
        let mut changed_lines = lines.clone();
        changed_lines[0].gross = Decimal::new(1100, 2);
        assert_ne!(
            reviewed,
            commercial_token(Some("party-a"), &changed_lines, &pricing)
        );
        let mut changed_pricing = pricing.clone();
        changed_pricing[0].net_entitlement = Some("8.00".into());
        assert_ne!(
            reviewed,
            commercial_token(Some("party-a"), &lines, &changed_pricing)
        );
    }

    #[test]
    fn largest_remainder_uses_stable_line_order_for_cent_ties() {
        let values = largest_remainder(
            Decimal::new(1, 2),
            &[Decimal::ONE, Decimal::ONE, Decimal::ONE],
        );
        assert_eq!(
            values.iter().map(ToString::to_string).collect::<Vec<_>>(),
            vec!["0.01", "0.00", "0.00"]
        );
    }
    #[test]
    fn percentage_rounds_each_winning_line() {
        let percent = Decimal::from_str("10.00").unwrap();
        let line = Decimal::from_str("0.05").unwrap();
        assert_eq!(
            crate::money::round_money(line * percent / Decimal::from(100)),
            Decimal::from_str("0.01").unwrap()
        );
        assert_eq!(
            crate::money::round_money(line * percent / Decimal::from(100)) * Decimal::from(2),
            Decimal::from_str("0.02").unwrap()
        );
    }

    fn snapshot() -> PricingSnapshot {
        PricingSnapshot {
            source_type: "base_price".into(),
            source_label: "Base".into(),
            price_group_id: None,
            configured_price: None,
            final_unit_price: "0.00".into(),
            overridden: false,
            promotion: None,
            discount_entitlement: None,
            net_entitlement: None,
            manual_discount_replacement_reason: None,
            line_discount_amount: None,
            line_discount_percent: None,
        }
    }

    fn line(gross: &str) -> DiscountLine {
        DiscountLine {
            item_kind: "service".into(),
            item_id: gross.into(),
            gross: Decimal::from_str(gross).unwrap(),
        }
    }

    #[test]
    fn line_discounts_combine_with_a_manual_discount_over_remaining_amounts() {
        let lines = vec![line("100.00"), line("50.00"), line("0.03")];
        let mut pricing = vec![snapshot(), snapshot(), snapshot()];
        let discounts = vec![
            Some(LineDiscount {
                amount: Decimal::from_str("10.00").unwrap(),
                percent: Some(Decimal::from_str("10.00").unwrap()),
            }),
            None,
            Some(LineDiscount {
                amount: Decimal::from_str("0.01").unwrap(),
                percent: None,
            }),
        ];
        let total = apply_line_discounts(
            &lines,
            &mut pricing,
            &discounts,
            Decimal::from_str("1.00").unwrap(),
        )
        .unwrap();
        assert_eq!(total, Decimal::from_str("11.01").unwrap());
        // Manual 1.00 over remaining 90.00 / 50.00 / 0.02.
        assert_eq!(pricing[0].discount_entitlement.as_deref(), Some("10.64"));
        assert_eq!(pricing[1].discount_entitlement.as_deref(), Some("0.36"));
        assert_eq!(pricing[2].discount_entitlement.as_deref(), Some("0.01"));
        assert_eq!(pricing[0].net_entitlement.as_deref(), Some("89.36"));
        assert_eq!(pricing[0].line_discount_amount.as_deref(), Some("10.00"));
        assert_eq!(pricing[0].line_discount_percent.as_deref(), Some("10.00"));
        assert!(pricing[1].line_discount_amount.is_none());
        assert_eq!(pricing[2].line_discount_amount.as_deref(), Some("0.01"));
        assert!(pricing[2].line_discount_percent.is_none());
        let entitlements: Decimal = pricing
            .iter()
            .map(|p| Decimal::from_str(p.discount_entitlement.as_deref().unwrap()).unwrap())
            .sum();
        assert_eq!(entitlements, total);
    }

    #[test]
    fn manual_discount_cannot_exceed_amount_left_after_line_discounts() {
        let lines = vec![line("10.00")];
        let mut pricing = vec![snapshot()];
        let discounts = vec![Some(LineDiscount {
            amount: Decimal::from_str("9.00").unwrap(),
            percent: None,
        })];
        assert!(
            apply_line_discounts(
                &lines,
                &mut pricing,
                &discounts,
                Decimal::from_str("1.01").unwrap()
            )
            .is_err()
        );
        let full = vec![Some(LineDiscount {
            amount: Decimal::from_str("10.01").unwrap(),
            percent: None,
        })];
        assert!(apply_line_discounts(&lines, &mut pricing, &full, Decimal::ZERO).is_err());
    }

    #[test]
    fn line_discount_snapshot_fields_are_omitted_when_absent() {
        let json = serde_json::to_value(snapshot()).unwrap();
        assert!(json.get("line_discount_amount").is_none());
        assert!(json.get("line_discount_percent").is_none());
    }

    #[test]
    fn allocation_preserves_full_amount() {
        let values = largest_remainder(
            Decimal::from_str("1.00").unwrap(),
            &[Decimal::from(2), Decimal::from(3), Decimal::from(5)],
        );
        assert_eq!(
            values.into_iter().sum::<Decimal>(),
            Decimal::from_str("1.00").unwrap()
        );
    }
}

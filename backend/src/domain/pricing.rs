use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money};

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Serializes every mutation that can change resolved customer pricing with
/// acceptance-time snapshot capture. Keep this outermost in pricing writers.
pub async fn lock_pricing_truth(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    super::business_lock::lock_business_key(tx, "khanect.pricing.truth").await
}

fn price_group_payload(group: &PriceGroup) -> serde_json::Value {
    serde_json::json!({
        "name": group.name,
        "is_default": group.is_default,
        "is_active": group.is_active,
    })
}

fn customer_group_payload(group: &CustomerGroup) -> serde_json::Value {
    serde_json::json!({
        "name": group.name,
        "price_group_id": group.price_group_id,
        "payment_terms_days": group.payment_terms_days,
        "credit_limit": group.credit_limit,
        "is_active": group.is_active,
    })
}

fn item_pricing_payload(pricing: &ItemPricingView) -> serde_json::Value {
    serde_json::json!({
        "base_selling_price": pricing.base_selling_price,
        "group_prices": pricing.group_prices,
    })
}

async fn lock_default_price_groups(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<Vec<PriceGroup>, AppError> {
    super::business_lock::lock_business_key(tx, "khanect.price_group.default").await?;
    let rows = sqlx::query(
        "SELECT id, name, is_default, is_active
         FROM price_groups WHERE is_default FOR UPDATE",
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter().map(map_price_group).collect()
}

async fn audit_default_demotions(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    previous_defaults: Vec<PriceGroup>,
    selected_id: &str,
) -> Result<(), AppError> {
    for previous in previous_defaults {
        if previous.id == selected_id {
            continue;
        }
        let before = price_group_payload(&previous);
        let after = serde_json::json!({
            "name": previous.name,
            "is_default": false,
            "is_active": previous.is_active,
        });
        write_audit(
            tx,
            actor_id,
            "price_group.default_demoted",
            "price_group",
            &previous.id,
            serde_json::json!({ "before": before, "after": after }),
        )
        .await?;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct PriceGroup {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct PriceGroupWrite {
    pub name: String,
    pub is_default: Option<bool>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct CustomerGroup {
    pub id: String,
    pub name: String,
    pub price_group_id: Option<String>,
    pub price_group_name: Option<String>,
    pub payment_terms_days: i32,
    pub credit_limit: Option<String>,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct CustomerGroupWrite {
    pub name: String,
    pub price_group_id: Option<String>,
    pub payment_terms_days: i32,
    pub credit_limit: Option<String>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct ItemPricingWrite {
    pub base_selling_price: Option<String>,
    #[serde(default)]
    pub group_prices: Vec<GroupPriceWrite>,
}

#[derive(Debug, Deserialize)]
pub struct GroupPriceWrite {
    pub price_group_id: String,
    pub selling_price: String,
}

#[derive(Debug, Serialize)]
pub struct GroupPriceView {
    pub price_group_id: String,
    pub price_group_name: String,
    pub selling_price: String,
}

#[derive(Debug, Serialize)]
pub struct ItemPricingView {
    pub item_kind: String,
    pub item_id: String,
    pub base_selling_price: Option<String>,
    pub group_prices: Vec<GroupPriceView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ResolvedPrice {
    pub price: Option<String>,
    pub source_type: String,
    pub source_label: String,
    pub price_group_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PricingSnapshot {
    pub source_type: String,
    pub source_label: String,
    pub price_group_id: Option<String>,
    pub configured_price: Option<String>,
    pub final_unit_price: String,
    pub overridden: bool,
    /// Additive immutable commercial entitlement fields. Missing means legacy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub promotion: Option<super::promotions::PromotionSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_entitlement: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub net_entitlement: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manual_discount_replacement_reason: Option<String>,
    /// Staff per-line discount on a direct invoice line (0081), already part of
    /// `discount_entitlement`. Omitted when the line had none, so earlier
    /// snapshots and digests are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_discount_amount: Option<String>,
    /// The percent staff entered when the line discount was given as a percent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_discount_percent: Option<String>,
}

fn require_name<'a>(value: &'a str, field: &str) -> Result<&'a str, AppError> {
    let value = value.trim();
    if value.is_empty() || value.len() > 120 {
        return Err(AppError::validation(format!(
            "The {field} must be 1 to 120 characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(value)
}

fn positive_price(value: &str, field: &str) -> Result<Decimal, AppError> {
    let amount = parse_money(value).map_err(|_| {
        AppError::validation(format!(
            "The {field} can have {places}.",
            field = crate::error::field_label(field),
            places = crate::money::decimal_places_rule()
        ))
    })?;
    if amount <= Decimal::ZERO {
        return Err(AppError::validation(format!(
            "The {field} must be above zero.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(amount)
}

fn validate_terms(days: i32) -> Result<(), AppError> {
    if !(0..=3650).contains(&days) {
        return Err(AppError::validation(
            "Payment terms must be 0 to 3650 days.",
        ));
    }
    Ok(())
}

pub async fn list_price_groups(pool: &PgPool) -> Result<Vec<PriceGroup>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, is_default, is_active FROM price_groups ORDER BY is_default DESC, name",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_price_group).collect()
}

pub async fn create_price_group(
    pool: &PgPool,
    actor_id: &str,
    write: PriceGroupWrite,
) -> Result<PriceGroup, AppError> {
    let name = require_name(&write.name, "name")?;
    let id = new_id();
    let mut tx = pool.begin().await?;
    lock_pricing_truth(&mut tx).await?;
    let previous_defaults = if write.is_default.unwrap_or(false) {
        let groups = lock_default_price_groups(&mut tx).await?;
        sqlx::query("UPDATE price_groups SET is_default = FALSE, updated_at = now()")
            .execute(&mut *tx)
            .await?;
        groups
    } else {
        Vec::new()
    };
    sqlx::query(
        "INSERT INTO price_groups (id, name, is_default, is_active, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(&id)
    .bind(name)
    .bind(write.is_default.unwrap_or(false))
    .bind(write.is_active.unwrap_or(true))
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    let group = load_price_group(&mut tx, &id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "price_group.create",
        "price_group",
        &id,
        serde_json::json!({ "after": price_group_payload(&group) }),
    )
    .await?;
    audit_default_demotions(&mut tx, actor_id, previous_defaults, &id).await?;
    tx.commit().await?;
    Ok(group)
}

pub async fn update_price_group(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: PriceGroupWrite,
) -> Result<PriceGroup, AppError> {
    let name = require_name(&write.name, "name")?;
    let mut tx = pool.begin().await?;
    lock_pricing_truth(&mut tx).await?;
    let previous_defaults = if write.is_default == Some(true) {
        lock_default_price_groups(&mut tx).await?
    } else {
        Vec::new()
    };
    let before = load_price_group(&mut tx, id).await?;
    if write.is_default == Some(true) {
        sqlx::query("UPDATE price_groups SET is_default = FALSE, updated_at = now()")
            .execute(&mut *tx)
            .await?;
    }
    let result = sqlx::query(
        "UPDATE price_groups SET name = $2, is_default = COALESCE($3, is_default),
         is_active = COALESCE($4, is_active), updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(name)
    .bind(write.is_default)
    .bind(write.is_active)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Price group not found."));
    }
    let group = load_price_group(&mut tx, id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "price_group.update",
        "price_group",
        id,
        serde_json::json!({
            "before": price_group_payload(&before),
            "after": price_group_payload(&group),
        }),
    )
    .await?;
    audit_default_demotions(&mut tx, actor_id, previous_defaults, id).await?;
    tx.commit().await?;
    Ok(group)
}

pub async fn list_customer_groups(pool: &PgPool) -> Result<Vec<CustomerGroup>, AppError> {
    let rows = sqlx::query(
        "SELECT cg.id, cg.name, cg.price_group_id, pg.name AS price_group_name,
                cg.payment_terms_days, cg.credit_limit, cg.is_active
         FROM customer_groups cg
         LEFT JOIN price_groups pg ON pg.id = cg.price_group_id
         ORDER BY cg.name",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_customer_group).collect()
}

pub async fn create_customer_group(
    pool: &PgPool,
    actor_id: &str,
    write: CustomerGroupWrite,
) -> Result<CustomerGroup, AppError> {
    let name = require_name(&write.name, "name")?;
    validate_terms(write.payment_terms_days)?;
    super::credit::parse_limit(write.credit_limit.as_deref(), "credit_limit")?;
    validate_price_group(pool, write.price_group_id.as_deref()).await?;
    let id = new_id();
    let mut tx = pool.begin().await?;
    super::credit::lock_credit_truth(&mut tx).await?;
    lock_pricing_truth(&mut tx).await?;
    sqlx::query(
        "INSERT INTO customer_groups (
            id, name, price_group_id, payment_terms_days, credit_limit, is_active, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    )
    .bind(&id)
    .bind(name)
    .bind(write.price_group_id.as_deref())
    .bind(write.payment_terms_days)
    .bind(super::credit::parse_limit(write.credit_limit.as_deref(), "credit_limit")?)
    .bind(write.is_active.unwrap_or(true))
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    let group = load_customer_group(&mut tx, &id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "customer_group.create",
        "customer_group",
        &id,
        serde_json::json!({ "after": customer_group_payload(&group) }),
    )
    .await?;
    tx.commit().await?;
    Ok(group)
}

pub async fn update_customer_group(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: CustomerGroupWrite,
) -> Result<CustomerGroup, AppError> {
    let name = require_name(&write.name, "name")?;
    validate_terms(write.payment_terms_days)?;
    super::credit::parse_limit(write.credit_limit.as_deref(), "credit_limit")?;
    validate_price_group(pool, write.price_group_id.as_deref()).await?;
    let mut tx = pool.begin().await?;
    super::credit::lock_credit_truth(&mut tx).await?;
    lock_pricing_truth(&mut tx).await?;
    let before = load_customer_group(&mut tx, id).await?;
    let result = sqlx::query(
        "UPDATE customer_groups SET name = $2, price_group_id = $3,
         payment_terms_days = $4, credit_limit = $5, is_active = COALESCE($6, is_active), updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(name)
    .bind(write.price_group_id.as_deref())
    .bind(write.payment_terms_days)
    .bind(super::credit::parse_limit(write.credit_limit.as_deref(), "credit_limit")?)
    .bind(write.is_active)
    .execute(&mut *tx)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Customer group not found."));
    }
    let group = load_customer_group(&mut tx, id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "customer_group.update",
        "customer_group",
        id,
        serde_json::json!({
            "before": customer_group_payload(&before),
            "after": customer_group_payload(&group),
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(group)
}

pub async fn get_item_pricing(
    pool: &PgPool,
    item_kind: &str,
    item_id: &str,
) -> Result<ItemPricingView, AppError> {
    let mut tx = pool.begin().await?;
    let pricing = load_item_pricing(&mut tx, item_kind, item_id).await?;
    tx.commit().await?;
    Ok(pricing)
}

async fn load_item_pricing(
    tx: &mut Transaction<'_, Postgres>,
    item_kind: &str,
    item_id: &str,
) -> Result<ItemPricingView, AppError> {
    validate_item_tx(tx, item_kind, item_id).await?;
    let base: Option<Decimal> = match item_kind {
        "variant" => {
            sqlx::query_scalar("SELECT base_selling_price FROM variants WHERE id = $1")
                .bind(item_id)
                .fetch_one(&mut **tx)
                .await?
        }
        "service" => {
            sqlx::query_scalar("SELECT base_selling_price FROM services WHERE id = $1")
                .bind(item_id)
                .fetch_one(&mut **tx)
                .await?
        }
        _ => return Err(AppError::validation("Choose an item, device or service.")),
    };
    let rows = sqlx::query(
        "SELECT pgp.price_group_id, pg.name AS price_group_name, pgp.selling_price
         FROM price_group_prices pgp
         JOIN price_groups pg ON pg.id = pgp.price_group_id
         WHERE ($1 = 'variant' AND pgp.variant_id = $2)
            OR ($1 = 'service' AND pgp.service_id = $2)
         ORDER BY pg.is_default DESC, pg.name",
    )
    .bind(item_kind)
    .bind(item_id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(ItemPricingView {
        item_kind: item_kind.to_owned(),
        item_id: item_id.to_owned(),
        base_selling_price: base.map(money_string),
        group_prices: rows
            .into_iter()
            .map(|row| {
                Ok(GroupPriceView {
                    price_group_id: row.try_get("price_group_id")?,
                    price_group_name: row.try_get("price_group_name")?,
                    selling_price: money_string(row.try_get("selling_price")?),
                })
            })
            .collect::<Result<_, sqlx::Error>>()?,
    })
}

pub async fn replace_item_pricing(
    pool: &PgPool,
    actor_id: &str,
    item_kind: &str,
    item_id: &str,
    write: ItemPricingWrite,
) -> Result<ItemPricingView, AppError> {
    let base = write
        .base_selling_price
        .as_deref()
        .map(|value| positive_price(value, "base_selling_price"))
        .transpose()?;
    let mut seen = std::collections::HashSet::new();
    let mut group_prices = Vec::with_capacity(write.group_prices.len());
    for group_price in write.group_prices {
        if !seen.insert(group_price.price_group_id.clone()) {
            return Err(AppError::validation(
                "The same price group is listed twice.",
            ));
        }
        group_prices.push((
            group_price.price_group_id,
            positive_price(&group_price.selling_price, "selling_price")?,
        ));
    }

    let mut tx = pool.begin().await?;
    lock_pricing_truth(&mut tx).await?;
    lock_item_tx(&mut tx, item_kind, item_id).await?;
    let before = load_item_pricing(&mut tx, item_kind, item_id).await?;
    for (group_id, _) in &group_prices {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM price_groups WHERE id = $1)")
                .bind(group_id)
                .fetch_one(&mut *tx)
                .await?;
        if !exists {
            return Err(AppError::validation("Price group not found."));
        }
    }
    match item_kind {
        "variant" => {
            sqlx::query(
                "UPDATE variants SET base_selling_price = $2, updated_at = now() WHERE id = $1",
            )
            .bind(item_id)
            .bind(base)
            .execute(&mut *tx)
            .await?;
            sqlx::query("DELETE FROM price_group_prices WHERE variant_id = $1")
                .bind(item_id)
                .execute(&mut *tx)
                .await?;
        }
        "service" => {
            sqlx::query(
                "UPDATE services SET base_selling_price = $2, updated_at = now() WHERE id = $1",
            )
            .bind(item_id)
            .bind(base)
            .execute(&mut *tx)
            .await?;
            sqlx::query("DELETE FROM price_group_prices WHERE service_id = $1")
                .bind(item_id)
                .execute(&mut *tx)
                .await?;
        }
        _ => return Err(AppError::validation("Choose an item, device or service.")),
    }
    for (group_id, price) in group_prices {
        sqlx::query(
            "INSERT INTO price_group_prices (
                id, price_group_id, variant_id, service_id, selling_price
             ) VALUES ($1,$2,$3,$4,$5)",
        )
        .bind(new_id())
        .bind(group_id)
        .bind((item_kind == "variant").then_some(item_id))
        .bind((item_kind == "service").then_some(item_id))
        .bind(price)
        .execute(&mut *tx)
        .await?;
    }
    let after = load_item_pricing(&mut tx, item_kind, item_id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "item_pricing.replace",
        item_kind,
        item_id,
        serde_json::json!({
            "before": item_pricing_payload(&before),
            "after": item_pricing_payload(&after),
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(after)
}

pub async fn resolve_price_pool(
    pool: &PgPool,
    party_id: Option<&str>,
    item_kind: &str,
    item_id: &str,
) -> Result<ResolvedPrice, AppError> {
    let mut tx = pool.begin().await?;
    validate_item_tx(&mut tx, item_kind, item_id).await?;
    let resolved = resolve_price(&mut tx, party_id, item_kind, item_id).await?;
    tx.commit().await?;
    Ok(resolved)
}

/// The price groups a sale or order prices from: the customer's group (when
/// the customer is active and its group and price group are active) and the
/// shop's default price group. Read once per document, not once per line.
pub struct PriceGroups {
    party: Option<(String, String)>,
    default: Option<(String, String)>,
}

pub async fn price_groups(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
) -> Result<PriceGroups, AppError> {
    let rows = sqlx::query(
        "SELECT pg.id, pg.name, true AS is_party
         FROM parties p
         JOIN customer_groups cg ON cg.id = p.customer_group_id AND cg.is_active
         JOIN price_groups pg ON pg.id = cg.price_group_id AND pg.is_active
         WHERE p.id = $1 AND p.is_customer AND p.is_active
         UNION ALL
         (SELECT id, name, false AS is_party FROM price_groups
          WHERE is_default AND is_active LIMIT 1)",
    )
    .bind(party_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut groups = PriceGroups {
        party: None,
        default: None,
    };
    for row in rows {
        let group = (row.try_get("id")?, row.try_get("name")?);
        if row.try_get("is_party")? {
            groups.party = Some(group);
        } else {
            groups.default = Some(group);
        }
    }
    Ok(groups)
}

pub async fn resolve_price(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    item_kind: &str,
    item_id: &str,
) -> Result<ResolvedPrice, AppError> {
    if !matches!(item_kind, "variant" | "service") {
        return Err(AppError::validation("Choose an item, device or service."));
    }
    let groups = price_groups(tx, party_id).await?;
    resolve_price_in(tx, &groups, item_kind, item_id).await
}

/// The item's price: the customer's price group, then the default price
/// group, then the base selling price; otherwise a manual price is needed.
/// One query for the item, against groups read once with [`price_groups`].
pub async fn resolve_price_in(
    tx: &mut Transaction<'_, Postgres>,
    groups: &PriceGroups,
    item_kind: &str,
    item_id: &str,
) -> Result<ResolvedPrice, AppError> {
    let party_group = groups.party.as_ref().map(|(id, _)| id.as_str());
    let default_group = groups.default.as_ref().map(|(id, _)| id.as_str());
    let row = match item_kind {
        "variant" => {
            sqlx::query(
                "SELECT v.base_selling_price AS base,
                        (SELECT selling_price FROM price_group_prices
                         WHERE price_group_id = $2 AND variant_id = v.id) AS party_price,
                        (SELECT selling_price FROM price_group_prices
                         WHERE price_group_id = $3 AND variant_id = v.id) AS default_price
                 FROM variants v WHERE v.id = $1",
            )
            .bind(item_id)
            .bind(party_group)
            .bind(default_group)
            .fetch_one(&mut **tx)
            .await?
        }
        "service" => {
            sqlx::query(
                "SELECT s.base_selling_price AS base,
                        (SELECT selling_price FROM price_group_prices
                         WHERE price_group_id = $2 AND service_id = s.id) AS party_price,
                        (SELECT selling_price FROM price_group_prices
                         WHERE price_group_id = $3 AND service_id = s.id) AS default_price
                 FROM services s WHERE s.id = $1",
            )
            .bind(item_id)
            .bind(party_group)
            .bind(default_group)
            .fetch_one(&mut **tx)
            .await?
        }
        _ => return Err(AppError::validation("Choose an item, device or service.")),
    };
    for (column, group) in [
        ("party_price", &groups.party),
        ("default_price", &groups.default),
    ] {
        if let (Some(price), Some((group_id, group_name))) =
            (row.try_get::<Option<Decimal>, _>(column)?, group)
        {
            return Ok(ResolvedPrice {
                price: Some(money_string(price)),
                source_type: "price_group".into(),
                source_label: group_name.clone(),
                price_group_id: Some(group_id.clone()),
            });
        }
    }
    if let Some(price) = row.try_get::<Option<Decimal>, _>("base")? {
        return Ok(ResolvedPrice {
            price: Some(money_string(price)),
            source_type: "base".into(),
            source_label: "Base selling price".into(),
            price_group_id: None,
        });
    }
    Ok(ResolvedPrice {
        price: None,
        source_type: "manual".into(),
        source_label: "Manual price required".into(),
        price_group_id: None,
    })
}

pub fn snapshot_for_price(resolved: &ResolvedPrice, final_price: Decimal) -> PricingSnapshot {
    let configured = resolved.price.clone();
    PricingSnapshot {
        source_type: resolved.source_type.clone(),
        source_label: resolved.source_label.clone(),
        price_group_id: resolved.price_group_id.clone(),
        overridden: configured
            .as_deref()
            .and_then(|value| parse_money(value).ok())
            .is_some_and(|value| value != final_price),
        configured_price: configured,
        final_unit_price: money_string(final_price),
        promotion: None,
        discount_entitlement: None,
        net_entitlement: None,
        manual_discount_replacement_reason: None,
        line_discount_amount: None,
        line_discount_percent: None,
    }
}

async fn validate_price_group(pool: &PgPool, id: Option<&str>) -> Result<(), AppError> {
    let Some(id) = id else { return Ok(()) };
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM price_groups WHERE id = $1)")
            .bind(id)
            .fetch_one(pool)
            .await?;
    if !exists {
        return Err(AppError::validation("Price group not found."));
    }
    Ok(())
}

async fn validate_item_tx(
    tx: &mut Transaction<'_, Postgres>,
    kind: &str,
    id: &str,
) -> Result<(), AppError> {
    let exists: bool = match kind {
        "variant" => {
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM variants WHERE id = $1)")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?
        }
        "service" => {
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM services WHERE id = $1)")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?
        }
        _ => return Err(AppError::validation("Choose an item, device or service.")),
    };
    if !exists {
        return Err(AppError::not_found("Item not found."));
    }
    Ok(())
}

async fn lock_item_tx(
    tx: &mut Transaction<'_, Postgres>,
    kind: &str,
    id: &str,
) -> Result<(), AppError> {
    let found = match kind {
        "variant" => {
            sqlx::query_scalar::<_, String>("SELECT id FROM variants WHERE id = $1 FOR UPDATE")
                .bind(id)
                .fetch_optional(&mut **tx)
                .await?
        }
        "service" => {
            sqlx::query_scalar::<_, String>("SELECT id FROM services WHERE id = $1 FOR UPDATE")
                .bind(id)
                .fetch_optional(&mut **tx)
                .await?
        }
        _ => return Err(AppError::validation("Choose an item, device or service.")),
    };
    if found.is_none() {
        return Err(AppError::not_found("Item not found."));
    }
    Ok(())
}

async fn load_price_group(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<PriceGroup, AppError> {
    let row = sqlx::query(
        "SELECT id, name, is_default, is_active
         FROM price_groups WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Price group not found."))?;
    map_price_group(row)
}

async fn load_customer_group(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<CustomerGroup, AppError> {
    let row = sqlx::query(
        "SELECT cg.id, cg.name, cg.price_group_id, pg.name AS price_group_name,
                cg.payment_terms_days, cg.credit_limit, cg.is_active
         FROM customer_groups cg LEFT JOIN price_groups pg ON pg.id = cg.price_group_id
         WHERE cg.id = $1 FOR UPDATE OF cg",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Customer group not found."))?;
    map_customer_group(row)
}

fn map_price_group(row: sqlx::postgres::PgRow) -> Result<PriceGroup, AppError> {
    Ok(PriceGroup {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        is_default: row.try_get("is_default")?,
        is_active: row.try_get("is_active")?,
    })
}

fn map_customer_group(row: sqlx::postgres::PgRow) -> Result<CustomerGroup, AppError> {
    Ok(CustomerGroup {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        price_group_id: row.try_get("price_group_id")?,
        price_group_name: row.try_get("price_group_name")?,
        payment_terms_days: row.try_get("payment_terms_days")?,
        credit_limit: row
            .try_get::<Option<Decimal>, _>("credit_limit")?
            .map(money_string),
        is_active: row.try_get("is_active")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_prices_must_be_positive_and_exact() {
        assert!(positive_price("10.25", "price").is_ok());
        assert!(positive_price("0", "price").is_err());
        assert!(positive_price("10.255", "price").is_err());
    }

    #[test]
    fn snapshot_marks_only_configured_price_changes_as_overrides() {
        let configured = ResolvedPrice {
            price: Some("25.00".into()),
            source_type: "base".into(),
            source_label: "Base selling price".into(),
            price_group_id: None,
        };
        assert!(!snapshot_for_price(&configured, Decimal::new(2500, 2)).overridden);
        assert!(snapshot_for_price(&configured, Decimal::new(2400, 2)).overridden);

        let manual = ResolvedPrice {
            price: None,
            source_type: "manual".into(),
            source_label: "Manual price required".into(),
            price_group_id: None,
        };
        assert!(!snapshot_for_price(&manual, Decimal::new(2400, 2)).overridden);
    }
}

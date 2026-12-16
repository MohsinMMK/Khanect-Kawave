use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{parse_quantity, quantity_string};

#[derive(Debug, Deserialize)]
pub struct ReorderPolicyWrite {
    pub reorder_point: String,
    pub target_quantity: String,
    pub preferred_supplier_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ReorderSuggestion {
    pub variant_id: String,
    pub product_name: String,
    pub variant_name: String,
    pub sku: String,
    pub base_unit_symbol: String,
    pub active_pack_version_id: Option<String>,
    pub active_pack_name: Option<String>,
    pub active_pack_symbol: Option<String>,
    pub active_pack_stock_numerator: Option<String>,
    pub active_pack_stock_denominator: Option<String>,
    pub suggested_transaction_quantity: Option<String>,
    pub reorder_point: String,
    pub target_quantity: String,
    pub on_hand: String,
    pub outstanding_quantity: String,
    pub inventory_position: String,
    pub suggested_quantity: String,
    pub needs_reorder: bool,
    pub item_eligible: bool,
    pub item_unavailable_reason: Option<String>,
    pub preferred_supplier_id: Option<String>,
    pub preferred_supplier_name: Option<String>,
    pub preferred_supplier_active: Option<bool>,
    pub preferred_supplier_eligible: bool,
}

struct PolicySnapshot {
    reorder_point: Decimal,
    target_quantity: Decimal,
    preferred_supplier_id: Option<String>,
}

fn policy_json(policy: &PolicySnapshot) -> serde_json::Value {
    serde_json::json!({
        "reorder_point": quantity_string(policy.reorder_point),
        "target_quantity": quantity_string(policy.target_quantity),
        "preferred_supplier_id": policy.preferred_supplier_id,
    })
}

fn parse_nonnegative(value: &str, field: &str) -> Result<Decimal, AppError> {
    let quantity = parse_quantity(value).map_err(|_| {
        AppError::validation(format!(
            "The {field} must be a number with at most 4 decimal places.",
            field = crate::error::field_label(field)
        ))
    })?;
    if quantity < Decimal::ZERO {
        return Err(AppError::validation(format!(
            "The {field} cannot be below zero.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(quantity)
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    variant_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'variant_reorder_policy',$4,$5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(variant_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn lock_policy_write(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("reorder-policy:{variant_id}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn load_policy(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<Option<PolicySnapshot>, AppError> {
    let row = sqlx::query(
        "SELECT reorder_point, target_quantity, preferred_supplier_id
         FROM variant_reorder_policies WHERE variant_id = $1",
    )
    .bind(variant_id)
    .fetch_optional(&mut **tx)
    .await?;
    row.map(|row| {
        Ok(PolicySnapshot {
            reorder_point: row.try_get("reorder_point")?,
            target_quantity: row.try_get("target_quantity")?,
            preferred_supplier_id: row.try_get("preferred_supplier_id")?,
        })
    })
    .transpose()
}

pub async fn upsert_policy(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
    write: ReorderPolicyWrite,
) -> Result<ReorderSuggestion, AppError> {
    let reorder_point = parse_nonnegative(&write.reorder_point, "reorder_point")?;
    let target_quantity = parse_nonnegative(&write.target_quantity, "target_quantity")?;
    if target_quantity < reorder_point {
        return Err(AppError::validation(
            "The restock level must be at least the reorder level.",
        ));
    }
    let preferred_supplier_id = write
        .preferred_supplier_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);

    let mut tx = pool.begin().await?;
    lock_policy_write(&mut tx, variant_id).await?;
    let variant_exists = sqlx::query_scalar::<_, bool>(
        "SELECT TRUE FROM variants v
         JOIN products p ON p.id = v.product_id
         JOIN catalog_base_units u ON u.id = v.base_unit_id
         WHERE v.id = $1 AND v.tracking_mode = 'quantity' AND v.stock_mode = 'counted'
           AND v.is_active = TRUE AND p.is_active = TRUE AND u.is_active = TRUE
         FOR SHARE",
    )
    .bind(variant_id)
    .fetch_optional(&mut *tx)
    .await?
    .unwrap_or(false);
    if !variant_exists {
        return Err(AppError::validation(
            "Reorder rules need an active counted accessory with a product and a unit.",
        ));
    }
    if let Some(supplier_id) = preferred_supplier_id.as_deref() {
        let valid_supplier = sqlx::query_scalar::<_, bool>(
            "SELECT TRUE FROM parties
             WHERE id = $1 AND is_supplier = TRUE AND is_active = TRUE
             FOR SHARE",
        )
        .bind(supplier_id)
        .fetch_optional(&mut *tx)
        .await?
        .unwrap_or(false);
        if !valid_supplier {
            return Err(AppError::validation("Choose an active supplier."));
        }
    }
    let before = load_policy(&mut tx, variant_id).await?;
    sqlx::query(
        "INSERT INTO variant_reorder_policies (
            variant_id, reorder_point, target_quantity, preferred_supplier_id,
            updated_by_user_id
         ) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (variant_id) DO UPDATE SET
            reorder_point = EXCLUDED.reorder_point,
            target_quantity = EXCLUDED.target_quantity,
            preferred_supplier_id = EXCLUDED.preferred_supplier_id,
            updated_by_user_id = EXCLUDED.updated_by_user_id,
            updated_at = now()",
    )
    .bind(variant_id)
    .bind(reorder_point)
    .bind(target_quantity)
    .bind(preferred_supplier_id.as_deref())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    let after = PolicySnapshot {
        reorder_point,
        target_quantity,
        preferred_supplier_id,
    };
    write_audit(
        &mut tx,
        actor_id,
        if before.is_some() {
            "reorder_policy.update"
        } else {
            "reorder_policy.create"
        },
        variant_id,
        serde_json::json!({
            "before": before.as_ref().map(policy_json),
            "after": policy_json(&after),
        }),
    )
    .await?;
    // Read the answer inside the transaction, while the policy lock is held. Reading
    // it after commit let a queued delete (or update) of the same item land in
    // between, so the row was gone and a saved change answered 500.
    let view = load_suggestions(&mut *tx, Some(variant_id))
        .await?
        .into_iter()
        .next()
        .ok_or_else(AppError::internal)?;
    tx.commit().await?;
    Ok(view)
}

pub async fn delete_policy(
    pool: &PgPool,
    actor_id: &str,
    variant_id: &str,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    lock_policy_write(&mut tx, variant_id).await?;
    sqlx::query("SELECT id FROM variants WHERE id = $1 FOR SHARE")
        .bind(variant_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Item not found."))?;
    let before = load_policy(&mut tx, variant_id)
        .await?
        .ok_or_else(|| AppError::not_found("Reorder rule not found."))?;
    sqlx::query("DELETE FROM variant_reorder_policies WHERE variant_id = $1")
        .bind(variant_id)
        .execute(&mut *tx)
        .await?;
    write_audit(
        &mut tx,
        actor_id,
        "reorder_policy.delete",
        variant_id,
        serde_json::json!({ "before": policy_json(&before), "after": null }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

fn exact_transaction_quantity(
    stock_quantity: Decimal,
    numerator: Option<i64>,
    denominator: Option<i64>,
    precision: Option<&str>,
) -> Option<String> {
    let (numerator, denominator, precision) = (numerator?, denominator?, precision?);
    if stock_quantity <= Decimal::ZERO || numerator <= 0 || denominator <= 0 {
        return None;
    }
    let precision = match precision {
        "whole" => super::catalog_units::StockPrecisionClass::Whole,
        "measured" => super::catalog_units::StockPrecisionClass::Measured,
        _ => return None,
    };
    super::catalog_units::convert_stock_quantity_to_pack(
        stock_quantity,
        numerator,
        denominator,
        precision,
    )
    .map(quantity_string)
}

pub async fn list_suggestions(pool: &PgPool) -> Result<Vec<ReorderSuggestion>, AppError> {
    load_suggestions(pool, None).await
}

/// The same list on the caller's connection.
pub async fn list_suggestions_on(
    conn: &mut PgConnection,
) -> Result<Vec<ReorderSuggestion>, AppError> {
    load_suggestions(conn, None).await
}

/// Suggestions for every reorder rule, or only for `variant_id` when given.
async fn load_suggestions<'e, E>(
    executor: E,
    variant_id: Option<&str>,
) -> Result<Vec<ReorderSuggestion>, AppError>
where
    E: sqlx::PgExecutor<'e>,
{
    let rows = sqlx::query(
        "WITH current_shop AS (
             SELECT current_location_id FROM shop_settings WHERE id = 1
         ), on_hand AS (
             SELECT sce.variant_id, COALESCE(SUM(sce.quantity), 0) AS quantity
             FROM stock_cost_events sce
             JOIN current_shop cs ON cs.current_location_id = sce.location_id
             WHERE sce.device_id IS NULL
             GROUP BY sce.variant_id
         ), received AS (
             SELECT porl.purchase_order_line_id, COALESCE(SUM(porl.quantity), 0) AS quantity
             FROM purchase_order_receipt_lines porl
             GROUP BY porl.purchase_order_line_id
         ), active_pack AS (
             SELECT variant_id, MIN(id) AS id, MIN(name) AS name, MIN(symbol) AS symbol,
                    MIN(stock_numerator) AS stock_numerator,
                    MIN(stock_denominator) AS stock_denominator
             FROM catalog_pack_versions
             WHERE is_active
             GROUP BY variant_id
             HAVING COUNT(*) = 1
         ), outstanding AS (
             SELECT pol.variant_id,
                    COALESCE(SUM(GREATEST(pol.quantity - COALESCE(r.quantity, 0), 0)), 0)
                        AS quantity
             FROM purchase_order_lines pol
             JOIN purchase_orders po ON po.id = pol.purchase_order_id
             LEFT JOIN received r ON r.purchase_order_line_id = pol.id
             WHERE po.status = 'confirmed'
               AND pol.tracking_mode_snapshot = 'quantity'
             GROUP BY pol.variant_id
         )
         SELECT rp.variant_id, p.name AS product_name, v.name AS variant_name, v.sku,
                u.symbol AS base_unit_symbol, v.stock_precision_class,
                ap.id AS active_pack_version_id, ap.name AS active_pack_name,
                ap.symbol AS active_pack_symbol, ap.stock_numerator AS active_pack_stock_numerator,
                ap.stock_denominator AS active_pack_stock_denominator,
                rp.reorder_point, rp.target_quantity,
                COALESCE(oh.quantity, 0) AS on_hand,
                COALESCE(os.quantity, 0) AS outstanding_quantity,
                COALESCE(oh.quantity, 0) + COALESCE(os.quantity, 0) AS inventory_position,
                CASE
                    WHEN COALESCE(oh.quantity, 0) + COALESCE(os.quantity, 0) <= rp.reorder_point
                    THEN GREATEST(
                        rp.target_quantity - COALESCE(oh.quantity, 0) - COALESCE(os.quantity, 0),
                        0
                    )
                    ELSE 0
                END AS suggested_quantity,
                rp.preferred_supplier_id,
                supplier.display_name AS preferred_supplier_name,
                supplier.is_active AS preferred_supplier_active,
                (v.is_active AND p.is_active AND u.is_active
                    AND v.tracking_mode = 'quantity'
                    AND v.stock_mode = 'counted') AS item_eligible,
                CASE
                    WHEN NOT v.is_active THEN 'Variant is inactive'
                    WHEN NOT p.is_active THEN 'Product is inactive'
                    WHEN NOT u.is_active THEN 'Base unit is inactive'
                    WHEN v.tracking_mode <> 'quantity' THEN 'Item is no longer quantity-tracked'
                    WHEN v.stock_mode <> 'counted' THEN 'Item is made to order'
                    ELSE NULL
                END AS item_unavailable_reason,
                COALESCE(supplier.is_active AND supplier.is_supplier, FALSE)
                    AS preferred_supplier_eligible
         FROM variant_reorder_policies rp
         JOIN variants v ON v.id = rp.variant_id
         JOIN products p ON p.id = v.product_id
         JOIN catalog_base_units u ON u.id = v.base_unit_id
         LEFT JOIN on_hand oh ON oh.variant_id = rp.variant_id
         LEFT JOIN outstanding os ON os.variant_id = rp.variant_id
         LEFT JOIN active_pack ap ON ap.variant_id = rp.variant_id
         LEFT JOIN parties supplier ON supplier.id = rp.preferred_supplier_id
         WHERE ($1::text IS NULL OR rp.variant_id = $1)
         ORDER BY p.name, v.name, v.sku",
    )
    .bind(variant_id)
    .fetch_all(executor)
    .await?;

    rows.into_iter()
        .map(|row| {
            let reorder_point: Decimal = row.try_get("reorder_point")?;
            let target_quantity: Decimal = row.try_get("target_quantity")?;
            let on_hand: Decimal = row.try_get("on_hand")?;
            let outstanding_quantity: Decimal = row.try_get("outstanding_quantity")?;
            let inventory_position: Decimal = row.try_get("inventory_position")?;
            let suggested_quantity: Decimal = row.try_get("suggested_quantity")?;
            let item_eligible: bool = row.try_get("item_eligible")?;
            let active_pack_stock_numerator: Option<i64> =
                row.try_get("active_pack_stock_numerator")?;
            let active_pack_stock_denominator: Option<i64> =
                row.try_get("active_pack_stock_denominator")?;
            let stock_precision_class: Option<String> = row.try_get("stock_precision_class")?;
            Ok(ReorderSuggestion {
                variant_id: row.try_get("variant_id")?,
                product_name: row.try_get("product_name")?,
                variant_name: row.try_get("variant_name")?,
                sku: row.try_get("sku")?,
                base_unit_symbol: row.try_get("base_unit_symbol")?,
                active_pack_version_id: row.try_get("active_pack_version_id")?,
                active_pack_name: row.try_get("active_pack_name")?,
                active_pack_symbol: row.try_get("active_pack_symbol")?,
                active_pack_stock_numerator: active_pack_stock_numerator
                    .map(|value| value.to_string()),
                active_pack_stock_denominator: active_pack_stock_denominator
                    .map(|value| value.to_string()),
                suggested_transaction_quantity: exact_transaction_quantity(
                    suggested_quantity,
                    active_pack_stock_numerator,
                    active_pack_stock_denominator,
                    stock_precision_class.as_deref(),
                ),
                reorder_point: quantity_string(reorder_point),
                target_quantity: quantity_string(target_quantity),
                on_hand: quantity_string(on_hand),
                outstanding_quantity: quantity_string(outstanding_quantity),
                inventory_position: quantity_string(inventory_position),
                suggested_quantity: quantity_string(suggested_quantity),
                needs_reorder: item_eligible
                    && inventory_position <= reorder_point
                    && suggested_quantity > Decimal::ZERO,
                item_eligible,
                item_unavailable_reason: row.try_get("item_unavailable_reason")?,
                preferred_supplier_id: row.try_get("preferred_supplier_id")?,
                preferred_supplier_name: row.try_get("preferred_supplier_name")?,
                preferred_supplier_active: row.try_get("preferred_supplier_active")?,
                preferred_supplier_eligible: row.try_get("preferred_supplier_eligible")?,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transaction_equivalent_requires_one_exact_four_decimal_pack_quantity() {
        assert_eq!(
            exact_transaction_quantity(Decimal::from(12), Some(12), Some(1), Some("whole")),
            Some("1.0000".into())
        );
        assert_eq!(
            exact_transaction_quantity(Decimal::from(10), Some(12), Some(1), Some("whole")),
            None
        );
        assert_eq!(
            exact_transaction_quantity(Decimal::from(12), None, None, Some("whole")),
            None
        );
        assert_eq!(
            exact_transaction_quantity(
                Decimal::from_str_exact("1000000000000").unwrap(),
                Some(9_000_000_000_000_000_000),
                Some(9_000_000_000_000_000_000),
                Some("whole"),
            ),
            Some("1000000000000.0000".into())
        );
    }
}

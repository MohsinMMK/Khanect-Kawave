use rust_decimal::Decimal;
use sqlx::{Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::round_money;

use super::cost::{
    accessory_issue_value, moving_weighted_average, moving_weighted_average_with_value,
};

pub async fn original_stock_location(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    variant_id: &str,
    device_id: Option<&str>,
) -> Result<String, AppError> {
    let locations: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT location_id
         FROM stock_cost_events
         WHERE document_id = $1 AND variant_id = $2
           AND device_id IS NOT DISTINCT FROM $3::text",
    )
    .bind(document_id)
    .bind(variant_id)
    .bind(device_id)
    .fetch_all(&mut **tx)
    .await?;
    match locations.as_slice() {
        [location_id] => Ok(location_id.clone()),
        [] => Err(AppError::conflict(
            "The location the stock came from is missing.",
        )),
        _ => Err(AppError::conflict(
            "The original stock is spread over several locations, so it cannot be returned automatically. Contact support.",
        )),
    }
}

/// Advisory ordering lock without the active-variant posting guard.
/// Non-posting drafts covering stock-bearing inactive variants use this so
/// the shared lock order is preserved without reimposing posting rules.
pub async fn lock_variant_any_status(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("variant:{variant_id}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub async fn lock_variant(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<(String, String, Option<String>), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("variant:{variant_id}"))
        .execute(&mut **tx)
        .await?;
    let row = sqlx::query(
        "SELECT tracking_mode, required_identifier_kind, sku FROM variants
         WHERE id = $1 AND is_active = TRUE",
    )
    .bind(variant_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::validation("Item not found."))?;
    Ok((
        row.try_get("tracking_mode")?,
        row.try_get::<Option<String>, _>("required_identifier_kind")?
            .unwrap_or_default(),
        Some(row.try_get("sku")?),
    ))
}

/// Whether an item is made to order (migration 0118): it sells without
/// counted stock, so availability checks pass and nothing moves.
pub async fn made_to_order(
    executor: impl sqlx::PgExecutor<'_>,
    variant_id: &str,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE((SELECT stock_mode = 'made_to_order' FROM variants WHERE id = $1), FALSE)",
    )
    .bind(variant_id)
    .fetch_one(executor)
    .await?)
}

pub async fn accessory_on_hand(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<(Decimal, Decimal, Decimal), AppError> {
    let row = sqlx::query(
        "SELECT COALESCE(SUM(quantity), 0) AS qty, COALESCE(SUM(value_amount), 0) AS value
         FROM stock_cost_events
         WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?;
    let qty: Decimal = row.try_get("qty")?;
    let value: Decimal = row.try_get("value")?;
    let avg = if qty > Decimal::ZERO {
        round_money(value / qty)
    } else {
        Decimal::ZERO
    };
    Ok((qty, value, avg))
}

pub async fn insert_stock_event(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    device_id: Option<&str>,
    quantity: Decimal,
    unit_cost: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(), AppError> {
    insert_stock_event_with_value(
        tx,
        occurred_at,
        variant_id,
        device_id,
        quantity,
        unit_cost,
        round_money(quantity * unit_cost),
        event_kind,
        document_id,
        journal_id,
        actor_id,
        location_id,
        location_provenance,
    )
    .await
}

pub async fn insert_stock_event_with_value(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    device_id: Option<&str>,
    quantity: Decimal,
    unit_cost: Decimal,
    value_amount: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(), AppError> {
    super::transaction_date::require(tx).await?;
    sqlx::query(
        "INSERT INTO stock_cost_events (
            id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount,
            event_kind, document_id, journal_id, created_by_user_id,
            location_id, location_provenance
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
    )
    .bind(new_id())
    .bind(occurred_at)
    .bind(variant_id)
    .bind(device_id)
    .bind(quantity)
    .bind(unit_cost)
    .bind(value_amount)
    .bind(event_kind)
    .bind(document_id)
    .bind(journal_id)
    .bind(actor_id)
    .bind(location_id)
    .bind(location_provenance)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn receive_accessory(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    quantity: Decimal,
    unit_cost: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(Decimal, Decimal, Decimal), AppError> {
    let (qty, value, _) = accessory_on_hand(tx, variant_id, location_id).await?;
    let (new_qty, new_value, new_avg) = moving_weighted_average(qty, value, quantity, unit_cost)
        .map_err(|_| AppError::validation("The accessory quantity or cost is not valid."))?;
    insert_stock_event(
        tx,
        occurred_at,
        variant_id,
        None,
        quantity,
        unit_cost,
        event_kind,
        document_id,
        journal_id,
        actor_id,
        location_id,
        location_provenance,
    )
    .await?;
    Ok((new_qty, new_value, new_avg))
}

/// Stock-only movement without a journal (transfer legs conserve value
/// inside the same inventory control account, so no GL is posted).
pub async fn insert_stock_event_no_doc(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    device_id: Option<&str>,
    quantity: Decimal,
    unit_cost: Decimal,
    value_amount: Decimal,
    event_kind: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(), AppError> {
    super::transaction_date::require(tx).await?;
    sqlx::query(
        "INSERT INTO stock_cost_events (
            id, occurred_at, variant_id, device_id, quantity, unit_cost, value_amount,
            event_kind, created_by_user_id,
            location_id, location_provenance
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    )
    .bind(new_id())
    .bind(occurred_at)
    .bind(variant_id)
    .bind(device_id)
    .bind(quantity)
    .bind(unit_cost)
    .bind(value_amount)
    .bind(event_kind)
    .bind(actor_id)
    .bind(location_id)
    .bind(location_provenance)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn receive_accessory_with_value(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    quantity: Decimal,
    unit_cost: Decimal,
    value_amount: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(Decimal, Decimal, Decimal), AppError> {
    let (qty, value, _) = accessory_on_hand(tx, variant_id, location_id).await?;
    let (new_qty, new_value, new_avg) =
        moving_weighted_average_with_value(qty, value, quantity, value_amount)
            .map_err(|_| AppError::validation("The accessory quantity or cost is not valid."))?;
    insert_stock_event_with_value(
        tx,
        occurred_at,
        variant_id,
        None,
        quantity,
        unit_cost,
        value_amount,
        event_kind,
        document_id,
        journal_id,
        actor_id,
        location_id,
        location_provenance,
    )
    .await?;
    Ok((new_qty, new_value, new_avg))
}

/// Value-conserving receipt without a journal (transfer legs). Adds the
/// carried value into the destination average via the same weighted-average
/// rule as purchases.
pub async fn receive_accessory_value_no_doc(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    quantity: Decimal,
    unit_cost: Decimal,
    value_amount: Decimal,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(Decimal, Decimal, Decimal), AppError> {
    let (qty, value, _) = accessory_on_hand(tx, variant_id, location_id).await?;
    let (new_qty, new_value, new_avg) =
        moving_weighted_average_with_value(qty, value, quantity, value_amount)
            .map_err(|_| AppError::validation("The accessory quantity or cost is not valid."))?;
    insert_stock_event_no_doc(
        tx,
        occurred_at,
        variant_id,
        None,
        quantity,
        unit_cost,
        value_amount,
        "adjustment",
        actor_id,
        location_id,
        location_provenance,
    )
    .await?;
    Ok((new_qty, new_value, new_avg))
}

pub async fn issue_accessory(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    quantity: Decimal,
    unit_cost: Decimal,
    value_amount: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<Decimal, AppError> {
    let (qty, value, avg) = accessory_on_hand(tx, variant_id, location_id).await?;
    if quantity > qty {
        return Err(AppError::conflict("Not enough stock of this accessory."));
    }
    if qty <= Decimal::ZERO {
        return Err(AppError::conflict("This accessory has no stock."));
    }
    let expected = accessory_issue_value(quantity, qty, value, avg)
        .map_err(|_| AppError::conflict("Not enough stock of this accessory."))?;
    if expected != value_amount {
        return Err(AppError::internal());
    }
    insert_stock_event_with_value(
        tx,
        occurred_at,
        variant_id,
        None,
        -quantity,
        unit_cost,
        -value_amount,
        event_kind,
        document_id,
        journal_id,
        actor_id,
        location_id,
        location_provenance,
    )
    .await?;
    Ok(value_amount)
}

pub async fn return_accessory_at_cost(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    quantity: Decimal,
    unit_cost: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(), AppError> {
    return_accessory_with_value(
        tx,
        occurred_at,
        variant_id,
        quantity,
        unit_cost,
        round_money(quantity * unit_cost),
        event_kind,
        document_id,
        journal_id,
        actor_id,
        location_id,
        location_provenance,
    )
    .await
}

pub async fn return_accessory_with_value(
    tx: &mut Transaction<'_, Postgres>,
    occurred_at: chrono::DateTime<chrono::Utc>,
    variant_id: &str,
    quantity: Decimal,
    unit_cost: Decimal,
    value_amount: Decimal,
    event_kind: &str,
    document_id: &str,
    journal_id: &str,
    actor_id: &str,
    location_id: &str,
    location_provenance: &str,
) -> Result<(), AppError> {
    insert_stock_event_with_value(
        tx,
        occurred_at,
        variant_id,
        None,
        quantity,
        unit_cost,
        value_amount,
        event_kind,
        document_id,
        journal_id,
        actor_id,
        location_id,
        location_provenance,
    )
    .await
}

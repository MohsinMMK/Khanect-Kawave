use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

/// Business-scoped lock name for current-location selection, location
/// activation and every stock location write. The stock-location triggers
/// (migration 0094, replacing the database-wide key of 0018 and 0019) take
/// `(hashtext(current_schema()), hashtext('location_state'))`, the same key
/// `lock_business_key` derives, so this call and the triggers are one lock.
pub(crate) const LOCATION_STATE_LOCK_NAME: &str = "location_state";

#[derive(Debug, Clone, Serialize)]
pub struct InventoryLocation {
    pub id: String,
    pub code: String,
    pub name: String,
    pub is_active: bool,
    pub is_current: bool,
    pub can_be_current: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateLocation {
    pub code: String,
    pub name: String,
    pub is_current: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateLocation {
    pub code: Option<String>,
    pub name: Option<String>,
    pub is_active: Option<bool>,
    pub is_current: Option<bool>,
}

pub async fn list_locations(pool: &PgPool) -> Result<Vec<InventoryLocation>, AppError> {
    let rows = sqlx::query(
        "SELECT l.id, l.code, l.name, l.is_active,
                l.id = s.current_location_id AS is_current,
                l.is_active AND l.id <> 'loc_transit' AND (
                    l.id = s.current_location_id
                    OR NOT EXISTS (SELECT 1 FROM stock_cost_events)
                ) AS can_be_current,
                l.created_at, l.updated_at
         FROM inventory_locations l
         CROSS JOIN shop_settings s
         WHERE s.id = 1
         ORDER BY is_current DESC, l.name, l.id",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_location).collect()
}

pub async fn create_location(
    pool: &PgPool,
    actor_id: &str,
    write: CreateLocation,
) -> Result<InventoryLocation, AppError> {
    let code = normalize_code(&write.code)?;
    let name = normalize_name(&write.name)?;
    let id = new_id();
    let mut tx = pool.begin().await?;
    lock_location_state(&mut tx).await?;
    crate::domain::plan_limits::ensure_room_here_tx(
        &mut tx,
        crate::domain::plan_limits::Limit::Locations,
        1,
    )
    .await?;
    sqlx::query(
        "INSERT INTO inventory_locations (
            id, code, name, created_by_user_id, updated_by_user_id
         ) VALUES ($1,$2,$3,$4,$4)",
    )
    .bind(&id)
    .bind(&code)
    .bind(&name)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    if write.is_current.unwrap_or(false) {
        set_current(&mut tx, &id).await?;
    }
    let location = load_location(&mut tx, &id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "inventory_location.create",
        &id,
        serde_json::json!({ "after": location }),
    )
    .await?;
    tx.commit().await?;
    Ok(location)
}

pub async fn update_location(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: UpdateLocation,
) -> Result<InventoryLocation, AppError> {
    if write.is_current == Some(false) {
        return Err(AppError::validation(
            "Choose another main location instead of removing it.",
        ));
    }
    let mut tx = pool.begin().await?;
    lock_location_state(&mut tx).await?;
    let before = load_location_for_update(&mut tx, id).await?;
    let code = match write.code {
        Some(value) => normalize_code(&value)?,
        None => before.code.clone(),
    };
    let name = match write.name {
        Some(value) => normalize_name(&value)?,
        None => before.name.clone(),
    };
    let is_active = write.is_active.unwrap_or(before.is_active);
    if write.is_current == Some(true) && !is_active {
        return Err(AppError::validation("The main location must stay active."));
    }
    if is_active && !before.is_active && id != "loc_transit" {
        crate::domain::plan_limits::ensure_room_here_tx(
            &mut tx,
            crate::domain::plan_limits::Limit::Locations,
            1,
        )
        .await?;
    }
    sqlx::query(
        "UPDATE inventory_locations SET code = $2, name = $3, is_active = $4,
                updated_at = now(), updated_by_user_id = $5
         WHERE id = $1",
    )
    .bind(id)
    .bind(&code)
    .bind(&name)
    .bind(is_active)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    if write.is_current == Some(true) {
        set_current(&mut tx, id).await?;
    }
    let after = load_location(&mut tx, id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "inventory_location.update",
        id,
        serde_json::json!({ "before": before, "after": after }),
    )
    .await?;
    tx.commit().await?;
    Ok(after)
}

fn normalize_code(value: &str) -> Result<String, AppError> {
    let code = value.trim().to_ascii_uppercase();
    if !(2..=24).contains(&code.len())
        || !code.chars().enumerate().all(|(index, character)| {
            character.is_ascii_uppercase()
                || character.is_ascii_digit()
                || (index > 0 && character == '-')
        })
    {
        return Err(AppError::validation(
            "Location code must be 2 to 24 letters, numbers, or hyphens.",
        ));
    }
    Ok(code)
}

fn normalize_name(value: &str) -> Result<String, AppError> {
    let name = value.trim().to_string();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::validation(
            "Location name must be 1 to 120 characters.",
        ));
    }
    Ok(name)
}

fn map_location(row: sqlx::postgres::PgRow) -> Result<InventoryLocation, AppError> {
    Ok(InventoryLocation {
        id: row.try_get("id")?,
        code: row.try_get("code")?,
        name: row.try_get("name")?,
        is_active: row.try_get("is_active")?,
        is_current: row.try_get("is_current")?,
        can_be_current: row.try_get("can_be_current")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

async fn load_location(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<InventoryLocation, AppError> {
    let row = sqlx::query(
        "SELECT l.id, l.code, l.name, l.is_active,
                l.id = s.current_location_id AS is_current,
                l.is_active AND l.id <> 'loc_transit' AND (
                    l.id = s.current_location_id
                    OR NOT EXISTS (SELECT 1 FROM stock_cost_events)
                ) AS can_be_current,
                l.created_at, l.updated_at
         FROM inventory_locations l
         CROSS JOIN shop_settings s
         WHERE s.id = 1 AND l.id = $1",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Location not found."))?;
    map_location(row)
}

async fn load_location_for_update(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<InventoryLocation, AppError> {
    sqlx::query("SELECT id FROM inventory_locations WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::not_found("Location not found."))?;
    load_location(tx, id).await
}

pub(crate) async fn lock_location_state(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<(), AppError> {
    crate::domain::business_lock::lock_business_key(tx, LOCATION_STATE_LOCK_NAME).await
}

pub(crate) async fn current_stock_location(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<String, AppError> {
    lock_location_state(tx).await?;
    sqlx::query_scalar(
        "SELECT l.id
         FROM shop_settings s
         JOIN inventory_locations l ON l.id = s.current_location_id
         WHERE s.id = 1 AND l.is_active = TRUE
         FOR KEY SHARE OF l",
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::conflict("The main stock location is not available."))
}

async fn set_current(tx: &mut Transaction<'_, Postgres>, id: &str) -> Result<(), AppError> {
    if id == "loc_transit" {
        return Err(AppError::validation(
            "The in-transit location cannot be the main location.",
        ));
    }
    let is_active: bool =
        sqlx::query_scalar("SELECT is_active FROM inventory_locations WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::not_found("Location not found."))?;
    if !is_active {
        return Err(AppError::validation("The main location must stay active."));
    }
    let current_id: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1 FOR UPDATE")
            .fetch_one(&mut **tx)
            .await?;
    if current_id == id {
        return Ok(());
    }
    // The UPDATE trigger takes the stock table lock after this shop row lock.
    // Keeping that order here also serializes safely with direct SQL updates.
    sqlx::query(
        "UPDATE shop_settings SET current_location_id = $1, updated_at = now() WHERE id = 1",
    )
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'inventory_location',$4,$5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(entity_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{normalize_code, normalize_name};

    #[test]
    fn canonicalizes_location_codes() {
        assert_eq!(normalize_code(" doha-2 ").unwrap(), "DOHA-2");
        assert!(normalize_code("-bad").is_err());
        assert!(normalize_code("bad space").is_err());
    }

    #[test]
    fn validates_location_names() {
        assert_eq!(normalize_name(" Doha counter ").unwrap(), "Doha counter");
        assert!(normalize_name("   ").is_err());
    }
}

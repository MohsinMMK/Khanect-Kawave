//! The shop's table plan (migration 0121): each table's name, the area it
//! stands in and its seats. Sell offers these names when an order is for a
//! table, and Open orders groups held orders by them. Held orders and sales
//! keep the table as text, so removing a table changes nothing they say.
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

use super::working_state::{MAX_ID_CHARS, audit_tx, optional_id, timestamp};

/// At most this many tables per shop.
pub const DINING_TABLES_MAX: i64 = 300;
const NAME_MAX_CHARS: usize = 40;
const AUDIT_ENTITY: &str = "dining_table";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DiningTable {
    pub id: String,
    pub label: String,
    pub area: Option<String>,
    pub seats: Option<i32>,
    pub sort_order: i32,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiningTableWrite {
    pub label: String,
    #[serde(default)]
    pub area: Option<String>,
    #[serde(default)]
    pub seats: Option<i32>,
    /// Where the table sits in the list; a new table goes last when omitted.
    #[serde(default)]
    pub sort_order: Option<i32>,
}

struct CheckedTable {
    label: String,
    area: Option<String>,
    seats: Option<i32>,
}

fn check(write: &DiningTableWrite) -> Result<CheckedTable, AppError> {
    let label = write.label.trim();
    if label.is_empty() {
        return Err(AppError::validation("Enter the table name."));
    }
    if label.chars().count() > NAME_MAX_CHARS || label.chars().any(char::is_control) {
        return Err(AppError::validation(format!(
            "Use at most {NAME_MAX_CHARS} characters for the table name."
        )));
    }
    let area = write
        .area
        .as_deref()
        .map(str::trim)
        .filter(|area| !area.is_empty());
    if area.is_some_and(|area| {
        area.chars().count() > NAME_MAX_CHARS || area.chars().any(char::is_control)
    }) {
        return Err(AppError::validation(format!(
            "Use at most {NAME_MAX_CHARS} characters for the area."
        )));
    }
    if write.seats.is_some_and(|seats| !(1..=99).contains(&seats)) {
        return Err(AppError::validation("Seats must be from 1 to 99."));
    }
    if write.sort_order.is_some_and(|order| order < 0) {
        return Err(AppError::validation("The table position is not valid."));
    }
    Ok(CheckedTable {
        label: label.to_string(),
        area: area.map(str::to_string),
        seats: write.seats,
    })
}

fn map_write_error(error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(database) = &error
        && database.constraint() == Some("dining_tables_label_unique")
    {
        return AppError::conflict("Another table already has this name.");
    }
    error.into()
}

fn map_table(row: &sqlx::postgres::PgRow) -> Result<DiningTable, AppError> {
    Ok(DiningTable {
        id: row.try_get("id")?,
        label: row.try_get("label")?,
        area: row.try_get("area")?,
        seats: row.try_get("seats")?,
        sort_order: row.try_get("sort_order")?,
        updated_at: timestamp(row.try_get("updated_at")?),
    })
}

/// Every table, in plan order.
pub async fn list_dining_tables(pool: &PgPool) -> Result<Vec<DiningTable>, AppError> {
    sqlx::query(
        "SELECT id, label, area, seats, sort_order, updated_at FROM dining_tables
         ORDER BY sort_order, lower(label), id",
    )
    .fetch_all(pool)
    .await?
    .iter()
    .map(map_table)
    .collect()
}

pub async fn create_dining_table(
    pool: &PgPool,
    actor_id: &str,
    write: DiningTableWrite,
) -> Result<DiningTable, AppError> {
    let mut tx = pool.begin().await?;
    let table = create_dining_table_tx(&mut tx, actor_id, write).await?;
    tx.commit().await?;
    Ok(table)
}

/// `create_dining_table` inside the caller's transaction.
pub(crate) async fn create_dining_table_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    write: DiningTableWrite,
) -> Result<DiningTable, AppError> {
    let checked = check(&write)?;
    sqlx::query("LOCK TABLE dining_tables IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut **tx)
        .await?;
    let (count, next): (i64, i32) =
        sqlx::query_as("SELECT count(*), COALESCE(max(sort_order) + 1, 0) FROM dining_tables")
            .fetch_one(&mut **tx)
            .await?;
    if count >= DINING_TABLES_MAX {
        return Err(AppError::validation(format!(
            "A shop can list at most {DINING_TABLES_MAX} tables."
        )));
    }
    let id = new_id();
    let row = sqlx::query(
        "INSERT INTO dining_tables (id, label, area, seats, sort_order)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, label, area, seats, sort_order, updated_at",
    )
    .bind(&id)
    .bind(&checked.label)
    .bind(&checked.area)
    .bind(checked.seats)
    .bind(write.sort_order.unwrap_or(next))
    .fetch_one(&mut **tx)
    .await
    .map_err(map_write_error)?;
    audit_tx(
        tx,
        AUDIT_ENTITY,
        actor_id,
        "dining_table.create",
        &id,
        json!({"label": checked.label}),
    )
    .await?;
    map_table(&row)
}

pub async fn replace_dining_table(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: DiningTableWrite,
) -> Result<DiningTable, AppError> {
    optional_id(Some(id), "table_id", MAX_ID_CHARS)?;
    let checked = check(&write)?;
    let mut tx = pool.begin().await?;
    let row = sqlx::query(
        "UPDATE dining_tables
         SET label = $2, area = $3, seats = $4, sort_order = COALESCE($5, sort_order),
             updated_at = clock_timestamp()
         WHERE id = $1
         RETURNING id, label, area, seats, sort_order, updated_at",
    )
    .bind(id)
    .bind(&checked.label)
    .bind(&checked.area)
    .bind(checked.seats)
    .bind(write.sort_order)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_write_error)?
    .ok_or_else(|| AppError::not_found("Table not found."))?;
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "dining_table.update",
        id,
        json!({"label": checked.label}),
    )
    .await?;
    tx.commit().await?;
    map_table(&row)
}

pub async fn remove_dining_table(pool: &PgPool, actor_id: &str, id: &str) -> Result<(), AppError> {
    optional_id(Some(id), "table_id", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    let label: String =
        sqlx::query_scalar("DELETE FROM dining_tables WHERE id = $1 RETURNING label")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Table not found."))?;
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor_id,
        "dining_table.remove",
        id,
        json!({"label": label}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(label: &str, area: Option<&str>, seats: Option<i32>) -> DiningTableWrite {
        DiningTableWrite {
            label: label.into(),
            area: area.map(str::to_string),
            seats,
            sort_order: None,
        }
    }

    #[test]
    fn table_writes_are_trimmed_and_bounded() {
        let checked = check(&write("  T1 ", Some("  "), Some(4))).unwrap();
        assert_eq!(checked.label, "T1");
        assert_eq!(checked.area, None);
        assert!(check(&write(" ", None, None)).is_err());
        assert!(check(&write("T1", None, Some(0))).is_err());
        assert!(check(&write("T1", None, Some(100))).is_err());
        assert!(check(&write(&"x".repeat(41), None, None)).is_err());
        assert!(check(&write("T1", Some(&"x".repeat(41)), None)).is_err());
    }
}

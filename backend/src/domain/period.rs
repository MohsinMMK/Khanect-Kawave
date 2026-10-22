use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

#[derive(Debug, Serialize)]
pub struct Period {
    pub id: String,
    pub name: String,
    pub starts_on: NaiveDate,
    pub ends_on: NaiveDate,
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct OpenPeriod {
    pub id: String,
    pub name: String,
    pub starts_on: NaiveDate,
    pub ends_on: NaiveDate,
}

#[derive(Debug, Deserialize)]
pub struct PeriodWrite {
    pub name: String,
    pub starts_on: NaiveDate,
    pub ends_on: NaiveDate,
}

pub async fn list_periods(pool: &PgPool) -> Result<Vec<Period>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, starts_on, ends_on, status FROM accounting_periods ORDER BY starts_on",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_period).collect()
}

pub async fn list_open_periods(pool: &PgPool) -> Result<Vec<OpenPeriod>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, starts_on, ends_on FROM accounting_periods WHERE status = 'open' ORDER BY starts_on",
    )
    .fetch_all(pool)
    .await?;
    use sqlx::Row;
    rows.into_iter()
        .map(|row| {
            Ok(OpenPeriod {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                starts_on: row.try_get("starts_on")?,
                ends_on: row.try_get("ends_on")?,
            })
        })
        .collect()
}

pub async fn create_period(
    pool: &PgPool,
    actor_id: &str,
    write: PeriodWrite,
) -> Result<Period, AppError> {
    let name = write.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::validation("Name must be 1 to 80 characters."));
    }
    if write.starts_on > write.ends_on {
        return Err(AppError::validation(
            "The start date must be on or before the end date.",
        ));
    }
    let mut tx = pool.begin().await?;
    // Serialize creates so two overlapping periods cannot both pass the check below.
    super::business_lock::lock_business_key(&mut tx, "accounting_period_create").await?;
    let overlap: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM accounting_periods
         WHERE daterange(starts_on, ends_on, '[]') && daterange($1, $2, '[]')",
    )
    .bind(write.starts_on)
    .bind(write.ends_on)
    .fetch_one(&mut *tx)
    .await?;
    if overlap > 0 {
        return Err(AppError::conflict(
            "This accounting period overlaps another one.",
        ));
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id)
         VALUES ($1,$2,$3,$4,'open',$5)",
    )
    .bind(&id)
    .bind(name)
    .bind(write.starts_on)
    .bind(write.ends_on)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_period(pool, &id).await
}

/// Opens the current calendar year (shop time) when the business has no accounting
/// period yet, so a new shop can sell as soon as setup finishes. Runs inside the
/// caller's transaction; returns the period it opened, if any.
pub async fn open_first_year_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
) -> Result<Option<Period>, AppError> {
    // Same key as `create_period`, so a manual create cannot overlap this one.
    super::business_lock::lock_business_key(tx, "accounting_period_create").await?;
    let row = sqlx::query(
        "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id)
         SELECT $1, year::text, make_date(year, 1, 1), make_date(year, 12, 31), 'open', $2
         FROM (SELECT EXTRACT(YEAR FROM clock_timestamp() AT TIME ZONE business_time_zone())::int AS year) today
         WHERE NOT EXISTS (SELECT 1 FROM accounting_periods)
         RETURNING id, name, starts_on, ends_on, status",
    )
    .bind(new_id())
    .bind(actor_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let period = map_period(row)?;
    audit_period_change(
        tx,
        actor_id,
        "period.open_first_year",
        &period.id,
        serde_json::json!({
            "name": period.name,
            "starts_on": period.starts_on,
            "ends_on": period.ends_on,
        }),
    )
    .await?;
    Ok(Some(period))
}

pub async fn get_period(pool: &PgPool, id: &str) -> Result<Period, AppError> {
    let row = sqlx::query(
        "SELECT id, name, starts_on, ends_on, status FROM accounting_periods WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Accounting period not found."))?;
    map_period(row)
}

/// Locks the period row and returns it with the prior closer, so close and reopen
/// decide and write under one lock.
async fn lock_period_for_change(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<sqlx::postgres::PgRow, AppError> {
    sqlx::query(
        "SELECT id, name, starts_on, ends_on, status, closed_at, closed_by_user_id
         FROM accounting_periods WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Accounting period not found."))
}

async fn audit_period_change(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'accounting_period', $4, $5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn close_period(pool: &PgPool, actor_id: &str, id: &str) -> Result<Period, AppError> {
    use sqlx::Row;
    let mut tx = pool.begin().await?;
    let row = lock_period_for_change(&mut tx, id).await?;
    let status: String = row.try_get("status")?;
    if status == "closed" {
        return Err(AppError::conflict(
            "This accounting period is already closed.",
        ));
    }
    sqlx::query(
        "UPDATE accounting_periods
         SET status = 'closed', closed_at = now(), closed_by_user_id = $2
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    audit_period_change(
        &mut tx,
        actor_id,
        "period.close",
        id,
        serde_json::json!({
            "name": row.try_get::<String, _>("name")?,
            "starts_on": row.try_get::<NaiveDate, _>("starts_on")?,
            "ends_on": row.try_get::<NaiveDate, _>("ends_on")?,
        }),
    )
    .await?;
    tx.commit().await?;
    get_period(pool, id).await
}

pub async fn reopen_period(pool: &PgPool, actor_id: &str, id: &str) -> Result<Period, AppError> {
    use sqlx::Row;
    let mut tx = pool.begin().await?;
    let row = lock_period_for_change(&mut tx, id).await?;
    let status: String = row.try_get("status")?;
    if status == "open" {
        return Err(AppError::conflict(
            "This accounting period is already open.",
        ));
    }
    let prior_closed_at: Option<chrono::DateTime<chrono::Utc>> = row.try_get("closed_at")?;
    let prior_closed_by: Option<String> = row.try_get("closed_by_user_id")?;
    sqlx::query(
        "UPDATE accounting_periods
         SET status = 'open', closed_at = NULL, closed_by_user_id = NULL
         WHERE id = $1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    audit_period_change(
        &mut tx,
        actor_id,
        "period.reopen",
        id,
        serde_json::json!({
            "name": row.try_get::<String, _>("name")?,
            "prior_closed_at": prior_closed_at.map(|value| value.to_rfc3339()),
            "prior_closed_by_user_id": prior_closed_by,
        }),
    )
    .await?;
    tx.commit().await?;
    get_period(pool, id).await
}

/// Takes the period row lock without checking the period, so a posting can lock it
/// before any till (`cash_sessions` row) or the `card_clearing` key while its own
/// checks keep their usual order. Lock order for money postings: period, then
/// `card_clearing`, then till. `lock_open_period` (directly or through
/// `post_ledger`) still validates the same period later; locking the same row
/// again in one transaction does not wait. An unknown id locks nothing and fails
/// later exactly as before.
pub async fn lock_period_row(
    tx: &mut Transaction<'_, Postgres>,
    period_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT 1 FROM accounting_periods WHERE id = $1 FOR UPDATE")
        .bind(period_id)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(())
}

pub async fn lock_open_period(
    tx: &mut Transaction<'_, Postgres>,
    period_id: &str,
) -> Result<Period, AppError> {
    let row = sqlx::query(
        "SELECT id, name, starts_on, ends_on, status
         FROM accounting_periods WHERE id = $1 FOR UPDATE",
    )
    .bind(period_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(AppError::period_closed)?;
    let period = map_period(row)?;
    if period.status != "open" {
        return Err(AppError::period_closed());
    }
    if let Some(context) = super::transaction_date::current(tx).await?
        && (context.transaction_date < period.starts_on
            || context.transaction_date > period.ends_on)
    {
        return Err(AppError::new(
            axum::http::StatusCode::BAD_REQUEST,
            "transaction_date_outside_period",
            "The date must be inside the selected accounting period.",
        ));
    }
    Ok(period)
}

fn map_period(row: sqlx::postgres::PgRow) -> Result<Period, AppError> {
    use sqlx::Row;
    Ok(Period {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        starts_on: row.try_get("starts_on")?,
        ends_on: row.try_get("ends_on")?,
        status: row.try_get("status")?,
    })
}

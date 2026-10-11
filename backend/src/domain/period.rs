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
    if write.name.trim().is_empty() || write.name.len() > 80 {
        return Err(AppError::validation("Name must be 1 to 80 characters."));
    }
    if write.starts_on > write.ends_on {
        return Err(AppError::validation(
            "The start date must be on or before the end date.",
        ));
    }
    let overlap: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM accounting_periods
         WHERE daterange(starts_on, ends_on, '[]') && daterange($1, $2, '[]')",
    )
    .bind(write.starts_on)
    .bind(write.ends_on)
    .fetch_one(pool)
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
    .bind(write.name.trim())
    .bind(write.starts_on)
    .bind(write.ends_on)
    .bind(actor_id)
    .execute(pool)
    .await?;
    get_period(pool, &id).await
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

pub async fn close_period(pool: &PgPool, actor_id: &str, id: &str) -> Result<Period, AppError> {
    let result = sqlx::query(
        "UPDATE accounting_periods
         SET status = 'closed', closed_at = now(), closed_by_user_id = $2
         WHERE id = $1 AND status = 'open'",
    )
    .bind(id)
    .bind(actor_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        let existing = get_period(pool, id).await?;
        if existing.status == "closed" {
            return Err(AppError::conflict(
                "This accounting period is already closed.",
            ));
        }
        return Err(AppError::not_found("Accounting period not found."));
    }
    get_period(pool, id).await
}

pub async fn reopen_period(pool: &PgPool, actor_id: &str, id: &str) -> Result<Period, AppError> {
    let _ = actor_id;
    let result = sqlx::query(
        "UPDATE accounting_periods
         SET status = 'open', closed_at = NULL, closed_by_user_id = NULL
         WHERE id = $1 AND status = 'closed'",
    )
    .bind(id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        let existing = get_period(pool, id).await?;
        if existing.status == "open" {
            return Err(AppError::conflict(
                "This accounting period is already open.",
            ));
        }
        return Err(AppError::not_found("Accounting period not found."));
    }
    get_period(pool, id).await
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

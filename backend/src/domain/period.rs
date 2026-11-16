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
    ensure_no_overlap(&mut tx, write.starts_on, write.ends_on).await?;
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
    audit_period_change(
        &mut tx,
        actor_id,
        "period.create",
        &id,
        serde_json::json!({
            "name": name,
            "starts_on": write.starts_on,
            "ends_on": write.ends_on,
        }),
    )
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

/// Most years the sweep opens nothing; a shop that was offline for years catches
/// up at most this many periods per run and the rest on the next run.
const NEXT_PERIOD_CATCH_UP_STEPS: usize = 5;

/// Opens the period after the latest one once business today is within 30 days of
/// its end, so posting does not stop when the year turns. See `period_after` for
/// its dates. Does nothing when the business has no period yet (setup opens the
/// first year). Never changes an existing period, open or closed. Each period
/// opens in its own transaction; returns how many opened. Idempotent; safe to run
/// concurrently.
pub async fn open_next_period(pool: &PgPool, actor_id: &str) -> Result<usize, AppError> {
    let mut opened = 0;
    for _ in 0..NEXT_PERIOD_CATCH_UP_STEPS {
        let mut tx = pool.begin().await?;
        // Same key as `create_period`, so a manual create cannot overlap this one.
        super::business_lock::lock_business_key(&mut tx, "accounting_period_create").await?;
        let latest: Option<(NaiveDate, NaiveDate)> = sqlx::query_as(
            "SELECT starts_on, ends_on
             FROM (SELECT starts_on, ends_on FROM accounting_periods
                   ORDER BY ends_on DESC LIMIT 1) latest
             WHERE (now() AT TIME ZONE business_time_zone())::date >= latest.ends_on - 30",
        )
        .fetch_optional(&mut *tx)
        .await?;
        let Some((starts_on, ends_on)) =
            latest.and_then(|(starts_on, ends_on)| period_after(starts_on, ends_on))
        else {
            tx.rollback().await?;
            break;
        };
        ensure_no_overlap(&mut tx, starts_on, ends_on).await?;
        let id = new_id();
        let name = next_period_name(starts_on, ends_on);
        sqlx::query(
            "INSERT INTO accounting_periods (id, name, starts_on, ends_on, status, created_by_user_id)
             VALUES ($1,$2,$3,$4,'open',$5)",
        )
        .bind(&id)
        .bind(&name)
        .bind(starts_on)
        .bind(ends_on)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
        audit_period_change(
            &mut tx,
            actor_id,
            "period.open_next",
            &id,
            serde_json::json!({
                "name": name,
                "starts_on": starts_on,
                "ends_on": ends_on,
            }),
        )
        .await?;
        tx.commit().await?;
        opened += 1;
    }
    Ok(opened)
}

/// The period after `starts_on..=ends_on` starts the day after it ends. A
/// latest period of 28 to 31 days is a month and is followed by the next
/// month, so a month anchored on the 29th to 31st stays monthly through
/// February; anything else, a year, a part-year stub or a short manual period,
/// is followed by twelve months. So the stub "Open the books" makes for 15 Mar
/// to 31 Dec is followed by the next calendar year. `None` only past chrono's range.
fn period_after(starts_on: NaiveDate, ends_on: NaiveDate) -> Option<(NaiveDate, NaiveDate)> {
    use chrono::Months;
    let next_start = ends_on.succ_opt()?;
    let monthly = (28..=31).contains(&(next_start - starts_on).num_days());
    let length = Months::new(if monthly { 1 } else { 12 });
    let next_end = next_start.checked_add_months(length)?.pred_opt()?;
    Some((next_start, next_end))
}

/// "2027" for a calendar year, otherwise the date range, e.g. "1 Jul 2026 – 30 Jun 2027".
fn next_period_name(starts_on: NaiveDate, ends_on: NaiveDate) -> String {
    use chrono::Datelike;
    if starts_on.year() == ends_on.year()
        && (starts_on.month(), starts_on.day()) == (1, 1)
        && (ends_on.month(), ends_on.day()) == (12, 31)
    {
        return starts_on.year().to_string();
    }
    format!(
        "{} – {}",
        starts_on.format("%-d %b %Y"),
        ends_on.format("%-d %b %Y")
    )
}

async fn ensure_no_overlap(
    tx: &mut Transaction<'_, Postgres>,
    starts_on: NaiveDate,
    ends_on: NaiveDate,
) -> Result<(), AppError> {
    let overlap: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM accounting_periods
         WHERE daterange(starts_on, ends_on, '[]') && daterange($1, $2, '[]')",
    )
    .bind(starts_on)
    .bind(ends_on)
    .fetch_one(&mut **tx)
    .await?;
    if overlap > 0 {
        return Err(AppError::conflict(
            "This accounting period overlaps another one.",
        ));
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").expect("date")
    }

    #[test]
    fn period_after_follows_a_month_or_runs_twelve_months() {
        let after = |starts_on: &str, ends_on: &str| {
            period_after(date(starts_on), date(ends_on)).expect("next period")
        };
        // A stub to 31 Dec is followed by the full calendar year, then years.
        assert_eq!(
            after("2026-03-15", "2026-12-31"),
            (date("2027-01-01"), date("2027-12-31"))
        );
        assert_eq!(
            after("2027-01-01", "2027-12-31"),
            (date("2028-01-01"), date("2028-12-31"))
        );
        // A fiscal year runs on as one.
        assert_eq!(
            after("2026-07-01", "2027-06-30"),
            (date("2027-07-01"), date("2028-06-30"))
        );
        // One calendar month is followed by the next month, February included.
        assert_eq!(
            after("2027-01-01", "2027-01-31"),
            (date("2027-02-01"), date("2027-02-28"))
        );
        assert_eq!(
            after("2028-01-01", "2028-01-31"),
            (date("2028-02-01"), date("2028-02-29"))
        );
        assert_eq!(
            after("2026-12-01", "2026-12-31"),
            (date("2027-01-01"), date("2027-01-31"))
        );
        assert_eq!(
            after("2027-01-15", "2027-02-14"),
            (date("2027-02-15"), date("2027-03-14"))
        );
        // A month anchored late in the month stays monthly through February.
        assert_eq!(
            after("2026-12-31", "2027-01-30"),
            (date("2027-01-31"), date("2027-02-27"))
        );
        assert_eq!(
            after("2027-01-31", "2027-02-27"),
            (date("2027-02-28"), date("2027-03-27"))
        );
        assert_eq!(
            after("2027-01-29", "2027-02-28"),
            (date("2027-03-01"), date("2027-03-31"))
        );
        // A short or odd period does not repeat its length.
        assert_eq!(
            after("2027-04-10", "2027-04-10"),
            (date("2027-04-11"), date("2028-04-10"))
        );
        assert_eq!(
            after("2027-01-01", "2027-01-20"),
            (date("2027-01-21"), date("2028-01-20"))
        );
        assert_eq!(
            after("2027-01-01", "2027-02-15"),
            (date("2027-02-16"), date("2028-02-15"))
        );
    }

    #[test]
    fn next_period_name_uses_the_year_or_the_date_range() {
        assert_eq!(
            next_period_name(date("2027-01-01"), date("2027-12-31")),
            "2027"
        );
        assert_eq!(
            next_period_name(date("2026-07-01"), date("2027-06-30")),
            "1 Jul 2026 – 30 Jun 2027"
        );
        assert_eq!(
            next_period_name(date("2027-01-01"), date("2027-01-31")),
            "1 Jan 2027 – 31 Jan 2027"
        );
    }
}

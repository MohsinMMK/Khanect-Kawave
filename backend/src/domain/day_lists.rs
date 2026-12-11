//! The shop's opening and closing lists and its handover notes (migration
//! 0132). Ticks belong to the shop's business day, so every list starts empty
//! each morning. Working state: nothing here posts.
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;

use super::working_state::{MAX_ID_CHARS, audit_tx, bounded_text, optional_id, timestamp};

/// At most this many tasks on one list.
const TASKS_MAX: usize = 40;
const TASK_MAX_CHARS: usize = 120;
const NOTE_MAX_CHARS: usize = 2000;
/// How many handover notes the page shows, newest first.
const NOTES_SHOWN: i64 = 10;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DayList {
    Opening,
    Closing,
}

impl DayList {
    fn as_str(self) -> &'static str {
        match self {
            Self::Opening => "opening",
            Self::Closing => "closing",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DayTask {
    pub id: String,
    pub list: String,
    pub label: String,
    pub ticked_by_name: Option<String>,
    pub ticked_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct HandoverNote {
    pub id: String,
    pub note: String,
    pub written_by_name: String,
    pub written_at: String,
}

#[derive(Debug, Serialize)]
pub struct DayLists {
    /// The shop's business day the ticks are for.
    pub business_date: String,
    pub tasks: Vec<DayTask>,
    pub notes: Vec<HandoverNote>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DayListWrite {
    /// Every task of the list, in order.
    pub tasks: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DayTaskTick {
    pub ticked: bool,
    /// The day the screen showed, so one left open past midnight never ticks
    /// the next day.
    pub business_date: NaiveDate,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HandoverNoteWrite {
    /// Made by the screen, so a retry saves the note once.
    pub id: String,
    pub note: String,
}

const TODAY: &str = "SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date";

pub async fn day_lists(pool: &PgPool) -> Result<DayLists, AppError> {
    let mut conn = pool.acquire().await?;
    let today: NaiveDate = sqlx::query_scalar(TODAY).fetch_one(&mut *conn).await?;
    let tasks = sqlx::query(concat!(
        "SELECT i.id, i.list, i.label, t.ticked_at, CASE WHEN t.item_id IS NULL THEN NULL ELSE ",
        crate::staff_name_sql!("u."),
        " END AS ticked_by_name
         FROM day_list_items i
         LEFT JOIN day_list_ticks t ON t.item_id = i.id AND t.business_date = $1
         LEFT JOIN users u ON u.id = t.ticked_by_user_id
         WHERE i.removed_at IS NULL
         ORDER BY i.list DESC, i.sort_order, i.id"
    ))
    .bind(today)
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|row| {
        Ok(DayTask {
            id: row.try_get("id")?,
            list: row.try_get("list")?,
            label: row.try_get("label")?,
            ticked_by_name: row.try_get("ticked_by_name")?,
            ticked_at: row
                .try_get::<Option<DateTime<Utc>>, _>("ticked_at")?
                .map(timestamp),
        })
    })
    .collect::<Result<_, AppError>>()?;
    let notes = sqlx::query(concat!(
        "SELECT n.id, n.note, n.written_at, ",
        crate::staff_name_sql!("u."),
        " AS written_by_name
         FROM handover_notes n JOIN users u ON u.id = n.written_by_user_id
         ORDER BY n.written_at DESC, n.id DESC LIMIT $1"
    ))
    .bind(NOTES_SHOWN)
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|row| {
        Ok(HandoverNote {
            id: row.try_get("id")?,
            note: row.try_get("note")?,
            written_by_name: row.try_get("written_by_name")?,
            written_at: timestamp(row.try_get("written_at")?),
        })
    })
    .collect::<Result<_, AppError>>()?;
    Ok(DayLists {
        business_date: today.to_string(),
        tasks,
        notes,
    })
}

/// Replaces one list. A task that keeps its words keeps its row, so today's
/// tick stays on it.
pub async fn save_day_list(
    pool: &PgPool,
    actor_id: &str,
    list: DayList,
    write: DayListWrite,
) -> Result<(), AppError> {
    let mut labels: Vec<String> = Vec::new();
    for task in &write.tasks {
        let label = task.trim();
        if label.is_empty() {
            continue;
        }
        bounded_text(Some(label), "task", TASK_MAX_CHARS, false)?;
        if labels
            .iter()
            .any(|other| other.to_lowercase() == label.to_lowercase())
        {
            return Err(AppError::validation(format!(
                "\"{label}\" is on the list twice."
            )));
        }
        labels.push(label.to_string());
    }
    if labels.len() > TASKS_MAX {
        return Err(AppError::validation(format!(
            "A list can hold at most {TASKS_MAX} tasks."
        )));
    }
    let mut tx = pool.begin().await?;
    sqlx::query("LOCK TABLE day_list_items IN SHARE ROW EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE day_list_items SET removed_at = clock_timestamp()
         WHERE list = $1 AND removed_at IS NULL AND NOT (label = ANY($2))",
    )
    .bind(list.as_str())
    .bind(&labels)
    .execute(&mut *tx)
    .await?;
    for (index, label) in labels.iter().enumerate() {
        sqlx::query(
            "INSERT INTO day_list_items (id, list, label, sort_order) VALUES ($1, $2, $3, $4)
             ON CONFLICT (list, lower(label)) WHERE removed_at IS NULL
             DO UPDATE SET sort_order = EXCLUDED.sort_order",
        )
        .bind(new_id())
        .bind(list.as_str())
        .bind(label)
        .bind(index as i32)
        .execute(&mut *tx)
        .await?;
    }
    audit_tx(
        &mut tx,
        "day_list",
        actor_id,
        "day_list.update",
        list.as_str(),
        json!({ "tasks": labels }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn tick_day_task(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    tick: DayTaskTick,
) -> Result<(), AppError> {
    optional_id(Some(id), "task", MAX_ID_CHARS)?;
    let mut tx = pool.begin().await?;
    let today: NaiveDate = sqlx::query_scalar(TODAY).fetch_one(&mut *tx).await?;
    if tick.business_date != today {
        return Err(AppError::conflict(
            "A new day has started. Reload to see today's list.",
        ));
    }
    let listed: Option<i32> = sqlx::query_scalar(
        "SELECT 1 FROM day_list_items WHERE id = $1 AND removed_at IS NULL FOR SHARE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    if listed.is_none() {
        return Err(AppError::not_found("This task is no longer on the list."));
    }
    let query = if tick.ticked {
        // The first tick keeps its name and time.
        sqlx::query(
            "INSERT INTO day_list_ticks (item_id, business_date, ticked_by_user_id)
             VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(today)
        .bind(actor_id)
    } else {
        sqlx::query("DELETE FROM day_list_ticks WHERE item_id = $1 AND business_date = $2")
            .bind(id)
            .bind(today)
    };
    query.execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn add_handover_note(
    pool: &PgPool,
    actor_id: &str,
    write: HandoverNoteWrite,
) -> Result<(), AppError> {
    optional_id(Some(&write.id), "note", MAX_ID_CHARS)?;
    let note = write.note.trim();
    if note.is_empty() {
        return Err(AppError::validation("Write the note first."));
    }
    bounded_text(Some(note), "note", NOTE_MAX_CHARS, true)?;
    sqlx::query(
        "INSERT INTO handover_notes (id, note, written_by_user_id) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO NOTHING",
    )
    .bind(&write.id)
    .bind(note)
    .bind(actor_id)
    .execute(pool)
    .await?;
    Ok(())
}

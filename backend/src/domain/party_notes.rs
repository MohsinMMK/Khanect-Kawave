//! Staff notes about a customer or supplier, each with an optional follow-up
//! date. Notes are descriptive only: they never change roles, terms, credit,
//! balances or documents, and nothing reads them to decide anything. The author
//! or the owner may correct a note's text or follow-up date; a follow-up is
//! marked done, and a note is removed rather than deleted.
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;

pub const MAX_NOTE_CHARS: usize = 2000;
/// The newest notes shown for one party; older ones stay stored.
const NOTE_LIST_LIMIT: i64 = 200;

#[derive(Debug, Serialize)]
pub struct PartyNote {
    pub id: String,
    pub party_id: String,
    pub body: String,
    pub follow_up_on: Option<String>,
    pub created_by_user_id: String,
    pub created_by_name: String,
    pub created_at: String,
    pub done_at: Option<String>,
    pub done_by_name: Option<String>,
    pub edited_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PartyNoteList {
    pub rows: Vec<PartyNote>,
}

/// A new note. `idempotency_key` is one per attempt, reused on retry: the
/// same key and note return the saved note instead of adding a copy.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyNoteCreate {
    pub body: String,
    pub follow_up_on: Option<String>,
    #[serde(default)]
    pub idempotency_key: String,
}

/// A corrected note's text and follow-up date.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyNoteEdit {
    pub body: String,
    pub follow_up_on: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyNoteDone {
    pub done: bool,
}

macro_rules! note_select_sql {
    () => {
        concat!(
            "SELECT n.id, n.party_id, n.body, n.follow_up_on, n.created_by_user_id,
            ",
            crate::staff_name_sql!("cu."),
            " AS created_by_name, n.created_at, n.done_at, ",
            crate::staff_name_sql!("du."),
            " AS done_by_name,
            n.edited_at
         FROM party_notes n
         JOIN users cu ON cu.id = n.created_by_user_id
         LEFT JOIN users du ON du.id = n.done_by_user_id "
        )
    };
}

fn map_note(row: sqlx::postgres::PgRow) -> Result<PartyNote, AppError> {
    Ok(PartyNote {
        id: row.try_get("id")?,
        party_id: row.try_get("party_id")?,
        body: row.try_get("body")?,
        follow_up_on: row
            .try_get::<Option<NaiveDate>, _>("follow_up_on")?
            .map(|date| date.to_string()),
        created_by_user_id: row.try_get("created_by_user_id")?,
        created_by_name: row.try_get("created_by_name")?,
        created_at: row.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
        done_at: row
            .try_get::<Option<DateTime<Utc>>, _>("done_at")?
            .map(|value| value.to_rfc3339()),
        done_by_name: row.try_get("done_by_name")?,
        edited_at: row
            .try_get::<Option<DateTime<Utc>>, _>("edited_at")?
            .map(|value| value.to_rfc3339()),
    })
}

/// Notes of an archived customer or supplier stay readable but do not change
/// until it is restored. Locks the party row against a concurrent archive.
async fn lock_active_party(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    party_id: &str,
) -> Result<(), AppError> {
    let active =
        sqlx::query_scalar::<_, bool>("SELECT is_active FROM parties WHERE id = $1 FOR SHARE")
            .bind(party_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    if !active {
        return Err(super::party::party_archived());
    }
    Ok(())
}

async fn require_party(pool: &PgPool, party_id: &str) -> Result<(), AppError> {
    sqlx::query_scalar::<_, String>("SELECT id FROM parties WHERE id = $1")
        .bind(party_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::not_found("Customer or supplier not found."))?;
    Ok(())
}

async fn get_note(pool: &PgPool, party_id: &str, note_id: &str) -> Result<PartyNote, AppError> {
    let row = sqlx::query(concat!(
        note_select_sql!(),
        "WHERE n.id = $1 AND n.party_id = $2 AND n.removed_at IS NULL"
    ))
    .bind(note_id)
    .bind(party_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("This note was not found. It may have been removed."))?;
    map_note(row)
}

/// The newest notes first. Removed notes are left out.
pub async fn list_party_notes(pool: &PgPool, party_id: &str) -> Result<PartyNoteList, AppError> {
    require_party(pool, party_id).await?;
    let rows = sqlx::query(concat!(
        note_select_sql!(),
        "WHERE n.party_id = $1 AND n.removed_at IS NULL
         ORDER BY n.created_at DESC, n.id DESC LIMIT $2"
    ))
    .bind(party_id)
    .bind(NOTE_LIST_LIMIT)
    .fetch_all(pool)
    .await?;
    Ok(PartyNoteList {
        rows: rows.into_iter().map(map_note).collect::<Result<_, _>>()?,
    })
}

fn validate_note(
    body: &str,
    follow_up_on: Option<&str>,
) -> Result<(String, Option<NaiveDate>), AppError> {
    let body = body.trim();
    if body.is_empty() || body.chars().count() > MAX_NOTE_CHARS {
        return Err(AppError::validation(
            "Write a note of 1 to 2000 characters.",
        ));
    }
    if body
        .chars()
        .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
    {
        return Err(AppError::validation(
            "The note contains characters that are not allowed.",
        ));
    }
    let follow_up_on = match follow_up_on.map(str::trim) {
        None | Some("") => None,
        Some(value) => {
            let date = NaiveDate::parse_from_str(value, "%Y-%m-%d")
                .map_err(|_| AppError::validation("Choose a valid follow-up date."))?;
            let earliest = NaiveDate::from_ymd_opt(2000, 1, 1).expect("valid date");
            let latest = NaiveDate::from_ymd_opt(2100, 12, 31).expect("valid date");
            if !(earliest..=latest).contains(&date) {
                return Err(AppError::validation("Choose a valid follow-up date."));
            }
            Some(date)
        }
    };
    Ok((body.to_string(), follow_up_on))
}

/// The note's facts for idempotency, compared on a retry with the same key.
fn create_hash(party_id: &str, body: &str, follow_up_on: Option<NaiveDate>) -> String {
    super::ledger::hash_payload(&serde_json::json!({
        "route": "party_note_create",
        "party_id": party_id,
        "body": body,
        "follow_up_on": follow_up_on.map(|date| date.to_string()),
    }))
}

pub async fn create_party_note(
    pool: &PgPool,
    actor_id: &str,
    party_id: &str,
    request: PartyNoteCreate,
) -> Result<PartyNote, AppError> {
    super::ledger::require_idempotency_key(&request.idempotency_key)?;
    let key = request.idempotency_key.trim();
    let (body, follow_up_on) = validate_note(&request.body, request.follow_up_on.as_deref())?;
    let hash = create_hash(party_id, &body, follow_up_on);
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("party-note:{actor_id}:{key}"))
        .execute(&mut *tx)
        .await?;
    let saved = sqlx::query_as::<_, (String, String, String)>(
        "SELECT id, party_id, request_hash FROM party_notes
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, saved_party, saved_hash)) = saved {
        if saved_hash != hash {
            return Err(AppError::idempotency_mismatch());
        }
        tx.commit().await?;
        return get_note(pool, &saved_party, &id).await;
    }
    lock_active_party(&mut tx, party_id).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO party_notes
            (id, party_id, body, follow_up_on, created_by_user_id, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(&id)
    .bind(party_id)
    .bind(&body)
    .bind(follow_up_on)
    .bind(actor_id)
    .bind(key)
    .bind(&hash)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'party_note.create', 'party', $3,
            jsonb_build_object('note_id', $4::text, 'follow_up_on', $5::date))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(party_id)
    .bind(&id)
    .bind(follow_up_on)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_note(pool, party_id, &id).await
}

/// Marks a follow-up done or open again. Notes without a follow-up date have
/// nothing to complete.
pub async fn set_party_note_done(
    pool: &PgPool,
    actor_id: &str,
    party_id: &str,
    note_id: &str,
    request: PartyNoteDone,
) -> Result<PartyNote, AppError> {
    let mut tx = pool.begin().await?;
    lock_active_party(&mut tx, party_id).await?;
    let row = sqlx::query(
        "SELECT follow_up_on, done_at FROM party_notes
         WHERE id = $1 AND party_id = $2 AND removed_at IS NULL FOR UPDATE",
    )
    .bind(note_id)
    .bind(party_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("This note was not found. It may have been removed."))?;
    if row
        .try_get::<Option<NaiveDate>, _>("follow_up_on")?
        .is_none()
    {
        return Err(AppError::validation(
            "Only a note with a follow-up date can be marked done.",
        ));
    }
    let already_done = row
        .try_get::<Option<DateTime<Utc>>, _>("done_at")?
        .is_some();
    if already_done != request.done {
        sqlx::query(
            "UPDATE party_notes
             SET done_at = CASE WHEN $3 THEN clock_timestamp() END,
                 done_by_user_id = CASE WHEN $3 THEN $4 END
             WHERE id = $1 AND party_id = $2",
        )
        .bind(note_id)
        .bind(party_id)
        .bind(request.done)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, $3, 'party', $4, jsonb_build_object('note_id', $5::text))",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(if request.done {
            "party_note.done"
        } else {
            "party_note.reopen"
        })
        .bind(party_id)
        .bind(note_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    get_note(pool, party_id, note_id).await
}

/// Corrects a note's text or follow-up date. Only its author or the owner may
/// edit it. Changing or clearing the follow-up date opens the follow-up again.
pub async fn edit_party_note(
    pool: &PgPool,
    actor_id: &str,
    actor_is_owner: bool,
    party_id: &str,
    note_id: &str,
    request: PartyNoteEdit,
) -> Result<PartyNote, AppError> {
    let (body, follow_up_on) = validate_note(&request.body, request.follow_up_on.as_deref())?;
    let mut tx = pool.begin().await?;
    lock_active_party(&mut tx, party_id).await?;
    let row = sqlx::query(
        "SELECT created_by_user_id, body, follow_up_on FROM party_notes
         WHERE id = $1 AND party_id = $2 AND removed_at IS NULL FOR UPDATE",
    )
    .bind(note_id)
    .bind(party_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("This note was not found. It may have been removed."))?;
    let author: String = row.try_get("created_by_user_id")?;
    if author != actor_id && !actor_is_owner {
        return Err(AppError::forbidden());
    }
    let old_body: String = row.try_get("body")?;
    let old_follow_up: Option<NaiveDate> = row.try_get("follow_up_on")?;
    if old_body != body || old_follow_up != follow_up_on {
        sqlx::query(
            "UPDATE party_notes
             SET body = $3, follow_up_on = $4,
                 done_at = CASE WHEN follow_up_on IS NOT DISTINCT FROM $4 THEN done_at END,
                 done_by_user_id = CASE WHEN follow_up_on IS NOT DISTINCT FROM $4
                     THEN done_by_user_id END,
                 edited_at = clock_timestamp(), edited_by_user_id = $5
             WHERE id = $1 AND party_id = $2",
        )
        .bind(note_id)
        .bind(party_id)
        .bind(&body)
        .bind(follow_up_on)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'party_note.edit', 'party', $3,
                jsonb_build_object('note_id', $4::text,
                    'before', jsonb_build_object('body', $5::text, 'follow_up_on', $6::date),
                    'after', jsonb_build_object('body', $7::text, 'follow_up_on', $8::date)))",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(party_id)
        .bind(note_id)
        .bind(&old_body)
        .bind(old_follow_up)
        .bind(&body)
        .bind(follow_up_on)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    get_note(pool, party_id, note_id).await
}

/// Removes a note from the list. Only its author or the owner may remove it;
/// the row and its audit trail stay stored.
pub async fn remove_party_note(
    pool: &PgPool,
    actor_id: &str,
    actor_is_owner: bool,
    party_id: &str,
    note_id: &str,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;
    lock_active_party(&mut tx, party_id).await?;
    let author = sqlx::query_scalar::<_, String>(
        "SELECT created_by_user_id FROM party_notes
         WHERE id = $1 AND party_id = $2 AND removed_at IS NULL FOR UPDATE",
    )
    .bind(note_id)
    .bind(party_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("This note was not found. It may have been removed."))?;
    if author != actor_id && !actor_is_owner {
        return Err(AppError::forbidden());
    }
    sqlx::query(
        "UPDATE party_notes SET removed_at = clock_timestamp(), removed_by_user_id = $3
         WHERE id = $1 AND party_id = $2",
    )
    .bind(note_id)
    .bind(party_id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'party_note.remove', 'party', $3, jsonb_build_object('note_id', $4::text))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(party_id)
    .bind(note_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn validate_create(
        request: &(String, Option<String>),
    ) -> Result<(String, Option<NaiveDate>), AppError> {
        validate_note(&request.0, request.1.as_deref())
    }

    fn create(body: &str, follow_up_on: Option<&str>) -> (String, Option<String>) {
        (body.to_string(), follow_up_on.map(str::to_string))
    }

    #[test]
    fn retry_hash_follows_the_saved_note() {
        let date = NaiveDate::from_ymd_opt(2026, 10, 20);
        let first = create_hash("party-1", "Call back", date);
        assert_eq!(first, create_hash("party-1", "Call back", date));
        assert_ne!(first, create_hash("party-2", "Call back", date));
        assert_ne!(first, create_hash("party-1", "Call back later", date));
        assert_ne!(first, create_hash("party-1", "Call back", None));
    }

    #[test]
    fn note_text_is_trimmed_and_bounded() {
        assert_eq!(
            validate_create(&create("  Call back about the order \n", None))
                .unwrap()
                .0,
            "Call back about the order"
        );
        assert!(validate_create(&create(" \n ", None)).is_err());
        assert!(validate_create(&create(&"م".repeat(2000), None)).is_ok());
        assert!(validate_create(&create(&"م".repeat(2001), None)).is_err());
        assert!(validate_create(&create("bell \u{7}", None)).is_err());
        assert!(validate_create(&create("line one\nline two\tend", None)).is_ok());
    }

    #[test]
    fn follow_up_date_is_optional_and_strict() {
        assert_eq!(validate_create(&create("a", Some(""))).unwrap().1, None);
        assert_eq!(
            validate_create(&create("a", Some("2026-10-20"))).unwrap().1,
            NaiveDate::from_ymd_opt(2026, 10, 20)
        );
        for bad in [
            "20-10-2026",
            "2026-02-30",
            "1999-12-31",
            "2101-01-01",
            "soon",
        ] {
            assert!(validate_create(&create("a", Some(bad))).is_err(), "{bad}");
        }
    }
}

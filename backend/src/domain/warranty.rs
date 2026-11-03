use std::collections::HashMap;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

use super::devices::IdentifierView;

#[derive(Debug, Serialize)]
pub struct WarrantyPolicy {
    pub id: String,
    pub name: String,
    pub duration_days: Option<i32>,
    pub coverage_text: String,
    pub not_legal_guidance: bool,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub struct PolicyWrite {
    pub name: String,
    pub duration_days: Option<i32>,
    pub coverage_text: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DeviceWarrantyView {
    pub id: String,
    pub device_id: String,
    pub policy_id: Option<String>,
    pub sale_document_id: Option<String>,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
    pub coverage_text: String,
    pub status: String,
    pub not_legal_guidance: bool,
}

#[derive(Debug, Serialize)]
pub struct WarrantyClaim {
    pub id: String,
    pub warranty_id: String,
    pub document_id: Option<String>,
    pub status: String,
    pub notes: String,
    pub version: i32,
    pub device_id: String,
    pub sale_document_id: Option<String>,
    pub coverage_text: String,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub events: Vec<WarrantyClaimEvent>,
}

#[derive(Debug, Serialize)]
pub struct WarrantyClaimEvent {
    pub from_status: Option<String>,
    pub to_status: String,
    pub notes_snapshot: String,
    pub actor_user_id: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ClaimWrite {
    pub warranty_id: String,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ClaimPatch {
    #[serde(default)]
    pub expected_version: Option<i32>,
    pub status: Option<String>,
    pub notes: Option<String>,
}

pub async fn list_device_warranties(
    pool: &PgPool,
    device_id: Option<&str>,
) -> Result<Vec<DeviceWarrantyView>, AppError> {
    let rows = sqlx::query(
        "SELECT id, device_id, policy_id, sale_document_id, starts_on, ends_on, coverage_text, status
         FROM device_warranties
         WHERE $1::text IS NULL OR device_id = $1
         ORDER BY created_at DESC
         LIMIT 200",
    )
    .bind(device_id)
    .fetch_all(pool)
    .await?;
    rows.into_iter().map(map_device_warranty).collect()
}

pub async fn list_warranties_for_devices(
    pool: &PgPool,
    device_ids: &[String],
) -> Result<HashMap<String, Vec<DeviceWarrantyView>>, AppError> {
    let rows = sqlx::query(
        "SELECT id, device_id, policy_id, sale_document_id, starts_on, ends_on, coverage_text, status
         FROM (
             SELECT id, device_id, policy_id, sale_document_id, starts_on, ends_on,
                    coverage_text, status, created_at,
                    ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY created_at DESC, id DESC) AS row_number
             FROM device_warranties
             WHERE device_id = ANY($1)
         ) ranked
         WHERE row_number <= 200
         ORDER BY device_id, created_at DESC, id DESC",
    )
    .bind(device_ids)
    .fetch_all(pool)
    .await?;
    let mut warranties = HashMap::new();
    for row in rows {
        let warranty = map_device_warranty(row)?;
        warranties
            .entry(warranty.device_id.clone())
            .or_insert_with(Vec::new)
            .push(warranty);
    }
    Ok(warranties)
}

fn map_device_warranty(row: PgRow) -> Result<DeviceWarrantyView, AppError> {
    Ok(DeviceWarrantyView {
        id: row.try_get("id")?,
        device_id: row.try_get("device_id")?,
        policy_id: row.try_get("policy_id")?,
        sale_document_id: row.try_get("sale_document_id")?,
        starts_on: row
            .try_get::<Option<chrono::NaiveDate>, _>("starts_on")?
            .map(|value| value.to_string()),
        ends_on: row
            .try_get::<Option<chrono::NaiveDate>, _>("ends_on")?
            .map(|value| value.to_string()),
        coverage_text: row.try_get("coverage_text")?,
        status: row.try_get("status")?,
        not_legal_guidance: true,
    })
}

pub async fn list_policies(pool: &PgPool) -> Result<Vec<WarrantyPolicy>, AppError> {
    let rows = sqlx::query(
        "SELECT id, name, duration_days, coverage_text, not_legal_guidance, is_active
         FROM warranty_policies ORDER BY name",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(WarrantyPolicy {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                duration_days: row.try_get("duration_days")?,
                coverage_text: row.try_get("coverage_text")?,
                not_legal_guidance: row.try_get("not_legal_guidance")?,
                is_active: row.try_get("is_active")?,
            })
        })
        .collect()
}

pub async fn create_policy(
    pool: &PgPool,
    actor_id: &str,
    write: PolicyWrite,
) -> Result<WarrantyPolicy, AppError> {
    if write.name.trim().is_empty() {
        return Err(AppError::validation("Enter a name for the warranty terms."));
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO warranty_policies (id, name, duration_days, coverage_text, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(&id)
    .bind(write.name.trim())
    .bind(write.duration_days)
    .bind(write.coverage_text.unwrap_or_default())
    .bind(actor_id)
    .execute(pool)
    .await?;
    list_policies(pool)
        .await?
        .into_iter()
        .find(|row| row.id == id)
        .ok_or_else(AppError::internal)
}

/// Background sweep: active warranties whose end date has passed in the
/// shop's time zone become 'expired'. A warranty is still good on its end
/// date. No per-row audit, like returns and cancellations that void one; the
/// row keeps its dates, so the reason is plain. Idempotent and safe to run
/// concurrently. Returns how many warranties were expired.
pub async fn expire_ended_warranties(pool: &PgPool) -> Result<u64, AppError> {
    let result = sqlx::query(
        "UPDATE device_warranties SET status = 'expired'
         WHERE status = 'active' AND ends_on IS NOT NULL
           AND ends_on < (now() AT TIME ZONE business_time_zone())::date",
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// Claim notes are counted in Unicode characters, on create and on update.
const MAX_CLAIM_NOTES_CHARS: usize = 4000;

pub async fn create_claim(
    pool: &PgPool,
    actor_id: &str,
    write: ClaimWrite,
) -> Result<WarrantyClaim, AppError> {
    if write
        .notes
        .as_deref()
        .is_some_and(|notes| notes.chars().count() > MAX_CLAIM_NOTES_CHARS)
    {
        return Err(AppError::validation("The notes are too long."));
    }
    let mut tx = pool.begin().await?;
    // FOR SHARE holds the warranty until the claim commits, so a sale
    // cancellation or the expiry sweep cannot end it underneath the claim.
    // The end date is checked here too: the sweep runs once a minute, so an
    // ended warranty can still read 'active' for a short while.
    let warranty = sqlx::query(
        "SELECT ends_on,
                ends_on IS NOT NULL
                  AND ends_on < (now() AT TIME ZONE business_time_zone())::date AS ended
         FROM device_warranties WHERE id = $1 AND status = 'active' FOR SHARE",
    )
    .bind(&write.warranty_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::validation("Active warranty not found."))?;
    if warranty.try_get::<bool, _>("ended")? {
        let ends_on: NaiveDate = warranty.try_get("ends_on")?;
        return Err(AppError::validation(format!(
            "This warranty ended on {}, so a claim cannot be opened.",
            ends_on.format("%-d %b %Y")
        )));
    }
    let document_id = new_id();
    let doc_number =
        super::ledger::document_snapshot::allocate_document_number(&mut tx, "warranty_claim", "WC")
            .await?;
    sqlx::query(
        "INSERT INTO documents (id, doc_type, status, doc_number, memo, posted_at, posted_by_user_id, created_by_user_id)
         VALUES ($1,'warranty_claim','posted',$2,$3,now(),$4,$4)",
    )
    .bind(&document_id)
    .bind(doc_number)
    .bind(write.notes.clone().unwrap_or_default())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    super::ledger::document_snapshot::capture_issue_identity(&mut tx, &document_id).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO warranty_claims (id, warranty_id, document_id, status, notes, created_by_user_id)
         VALUES ($1,$2,$3,'open',$4,$5)",
    )
    .bind(&id)
    .bind(&write.warranty_id)
    .bind(&document_id)
    .bind(write.notes.clone().unwrap_or_default())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO warranty_claim_events
         (id,claim_id,from_status,to_status,notes_snapshot,actor_user_id)
         VALUES ($1,$2,NULL,'open',$3,$4)",
    )
    .bind(new_id())
    .bind(&id)
    .bind(write.notes.unwrap_or_default())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    write_claim_audit(&mut tx, actor_id, "warranty_claim.create", &id).await?;
    tx.commit().await?;
    get_claim(pool, &id).await
}

pub async fn get_claim(pool: &PgPool, id: &str) -> Result<WarrantyClaim, AppError> {
    load_claim(pool, id).await
}

pub async fn patch_claim(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    patch: ClaimPatch,
) -> Result<WarrantyClaim, AppError> {
    let mut tx = pool.begin().await?;
    let row =
        sqlx::query("SELECT status,notes,version FROM warranty_claims WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Warranty claim not found."))?;
    let current_status: String = row.try_get("status")?;
    let current_notes: String = row.try_get("notes")?;
    let version: i32 = row.try_get("version")?;
    if patch
        .expected_version
        .is_some_and(|expected_version| version != expected_version)
    {
        return Err(AppError::conflict(
            "This warranty claim changed. Reload and try again.",
        ));
    }
    let status = patch.status.unwrap_or_else(|| current_status.clone());
    if !matches!(status.as_str(), "open" | "noted" | "closed") {
        return Err(AppError::validation("Choose open, noted or closed."));
    }
    if current_status == "closed" && status != "closed" {
        return Err(AppError::conflict(
            "Closed warranty claims cannot be reopened.",
        ));
    }
    let notes = patch.notes.unwrap_or(current_notes);
    if notes.chars().count() > MAX_CLAIM_NOTES_CHARS {
        return Err(AppError::validation("The notes are too long."));
    }
    let next_version = version + 1;
    sqlx::query(
        "UPDATE warranty_claims SET status=$2,notes=$3,version=$4,updated_by_user_id=$5,updated_at=now()
         WHERE id=$1",
    )
    .bind(id)
    .bind(&status)
    .bind(&notes)
    .bind(next_version)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO warranty_claim_events
         (id,claim_id,from_status,to_status,notes_snapshot,actor_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(new_id())
    .bind(id)
    .bind(current_status)
    .bind(status)
    .bind(notes)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    write_claim_audit(&mut tx, actor_id, "warranty_claim.patch", id).await?;
    tx.commit().await?;
    get_claim(pool, id).await
}

#[derive(Debug, Serialize)]
pub struct WarrantyClaimSummary {
    pub id: String,
    pub warranty_id: String,
    pub document_id: Option<String>,
    pub status: String,
    pub notes: String,
    pub version: i32,
    pub device_id: String,
    pub created_at: String,
    pub updated_at: String,
}

pub async fn list_claims(pool: &PgPool) -> Result<Vec<WarrantyClaimSummary>, AppError> {
    let rows = sqlx::query(
        "SELECT c.id, c.warranty_id, c.document_id, c.status, c.notes, c.version,
                c.created_at, c.updated_at, w.device_id
         FROM warranty_claims c
         JOIN device_warranties w ON w.id = c.warranty_id
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT 200",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(WarrantyClaimSummary {
                id: row.try_get("id")?,
                warranty_id: row.try_get("warranty_id")?,
                document_id: row.try_get("document_id")?,
                status: row.try_get("status")?,
                notes: row.try_get("notes")?,
                version: row.try_get("version")?,
                device_id: row.try_get("device_id")?,
                created_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
                    .to_rfc3339(),
                updated_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
                    .to_rfc3339(),
            })
        })
        .collect()
}

#[derive(Debug, Serialize)]
pub struct ClaimDeviceContext {
    pub id: String,
    pub identifiers: Vec<IdentifierView>,
}

#[derive(Debug, Serialize)]
pub struct ClaimPageRecord {
    pub claim: WarrantyClaimSummary,
    pub snapshot: DeviceWarrantyView,
    pub device: ClaimDeviceContext,
}

#[derive(Debug, Serialize)]
pub struct ClaimPage {
    pub items: Vec<ClaimPageRecord>,
    pub next_cursor: Option<String>,
}

pub async fn list_claim_page(
    pool: &PgPool,
    search: Option<&str>,
    status: Option<&str>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<ClaimPage, AppError> {
    if !(1..=100).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    if status.is_some_and(|value| !matches!(value, "open" | "noted" | "closed")) {
        return Err(AppError::validation("This status is not recognised."));
    }
    let search = search.map(str::trim).filter(|value| !value.is_empty());
    if search.is_some_and(|value| value.len() > 200) {
        return Err(AppError::validation("The search is too long."));
    }
    let parsed_cursor = cursor.map(parse_claim_cursor).transpose()?;
    let cursor_time = parsed_cursor.as_ref().map(|value| value.0);
    let cursor_id = parsed_cursor.as_ref().map(|value| value.1.as_str());
    let rows = sqlx::query(
        "SELECT c.id AS claim_id, c.warranty_id, c.document_id,
                c.status AS claim_status, c.notes, c.version,
                c.created_at AS claim_created_at, c.updated_at AS claim_updated_at,
                w.id, w.device_id, w.policy_id, w.sale_document_id,
                w.starts_on, w.ends_on, w.coverage_text, w.status
         FROM warranty_claims c
         JOIN device_warranties w ON w.id = c.warranty_id
         WHERE ($1::text IS NULL OR c.status = $1)
           AND ($2::text IS NULL OR
                strpos(lower(concat_ws(' ', c.id, c.status, c.notes,
                                            w.coverage_text, w.device_id)), lower($2)) > 0
                OR EXISTS (
                    SELECT 1 FROM device_identifiers i
                    WHERE i.device_id = w.device_id
                      AND strpos(lower(concat_ws(' ', i.identifier_type, i.value,
                                                    i.manufacturer_scope)), lower($2)) > 0
                ))
           AND ($3::timestamptz IS NULL OR (c.created_at, c.id) < ($3, $4))
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT $5",
    )
    .bind(status)
    .bind(search)
    .bind(cursor_time)
    .bind(cursor_id)
    .bind(limit + 1)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let selected_rows: Vec<PgRow> = rows.into_iter().take(limit as usize).collect();
    let device_ids: Vec<String> = selected_rows
        .iter()
        .map(|row| row.try_get("device_id"))
        .collect::<Result<_, sqlx::Error>>()?;
    let identifiers = load_device_identifiers(pool, &device_ids).await?;
    let mut items = Vec::with_capacity(selected_rows.len());
    for row in selected_rows {
        let device_id: String = row.try_get("device_id")?;
        items.push(ClaimPageRecord {
            claim: WarrantyClaimSummary {
                id: row.try_get("claim_id")?,
                warranty_id: row.try_get("warranty_id")?,
                document_id: row.try_get("document_id")?,
                status: row.try_get("claim_status")?,
                notes: row.try_get("notes")?,
                version: row.try_get("version")?,
                device_id: device_id.clone(),
                created_at: row
                    .try_get::<DateTime<Utc>, _>("claim_created_at")?
                    .to_rfc3339(),
                updated_at: row
                    .try_get::<DateTime<Utc>, _>("claim_updated_at")?
                    .to_rfc3339(),
            },
            snapshot: map_device_warranty(row)?,
            device: ClaimDeviceContext {
                id: device_id.clone(),
                identifiers: identifiers.get(&device_id).cloned().unwrap_or_default(),
            },
        });
    }
    let next_cursor = if has_more {
        items
            .last()
            .map(|item| format!("{}~{}", item.claim.created_at, item.claim.id))
    } else {
        None
    };
    Ok(ClaimPage { items, next_cursor })
}

fn parse_claim_cursor(value: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let (timestamp, id) = value
        .rsplit_once('~')
        .filter(|(_, id)| !id.is_empty() && id.len() <= 128)
        .ok_or_else(|| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?;
    let timestamp = DateTime::parse_from_rfc3339(timestamp)
        .map_err(|_| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?
        .with_timezone(&Utc);
    Ok((timestamp, id.to_string()))
}

#[derive(Debug, Serialize)]
pub struct WarrantySnapshotPageRecord {
    pub snapshot: DeviceWarrantyView,
    pub device: ClaimDeviceContext,
}

#[derive(Debug, Serialize)]
pub struct WarrantySnapshotPage {
    pub items: Vec<WarrantySnapshotPageRecord>,
    pub next_cursor: Option<String>,
}

/// Bounded current-POS read over saved warranty snapshots. Filters apply
/// before deterministic `created_at DESC, id DESC` paging; the cursor marks a
/// position and requires unchanged search/status between requests, while limit
/// may vary as page size only.
/// Search matches saved `coverage_text` or identifier type/value/scope
/// literally (case-insensitive substring, `%`/`_` have no wildcard meaning)
/// and never reads latest policy text. No per-device cap; identifiers load in
/// one batch query.
pub async fn list_warranty_snapshot_page(
    pool: &PgPool,
    search: Option<&str>,
    status: Option<&str>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<WarrantySnapshotPage, AppError> {
    if !(1..=100).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    if status.is_some_and(|value| !matches!(value, "none" | "active" | "expired" | "voided")) {
        return Err(AppError::validation("This status is not recognised."));
    }
    let search = search.map(str::trim).filter(|value| !value.is_empty());
    if search.is_some_and(|value| value.len() > 200) {
        return Err(AppError::validation("The search is too long."));
    }
    let parsed_cursor = cursor.map(parse_warranty_cursor).transpose()?;
    let cursor_time = parsed_cursor.as_ref().map(|value| value.0);
    let cursor_id = parsed_cursor.as_ref().map(|value| value.1.as_str());
    let rows = sqlx::query(
        "SELECT w.id, w.device_id, w.policy_id, w.sale_document_id,
                w.starts_on, w.ends_on, w.coverage_text, w.status,
                w.created_at AS warranty_created_at
         FROM device_warranties w
         WHERE ($1::text IS NULL OR w.status = $1)
           AND ($2::text IS NULL OR
                strpos(lower(w.coverage_text), lower($2)) > 0
                OR EXISTS (
                    SELECT 1 FROM device_identifiers i
                    WHERE i.device_id = w.device_id
                      AND strpos(lower(concat_ws(' ', i.identifier_type, i.value,
                                                    i.manufacturer_scope)), lower($2)) > 0
                ))
           AND ($3::timestamptz IS NULL OR (w.created_at, w.id) < ($3, $4))
         ORDER BY w.created_at DESC, w.id DESC
         LIMIT $5",
    )
    .bind(status)
    .bind(search)
    .bind(cursor_time)
    .bind(cursor_id)
    .bind(limit + 1)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let selected_rows: Vec<PgRow> = rows.into_iter().take(limit as usize).collect();
    let device_ids: Vec<String> = selected_rows
        .iter()
        .map(|row| row.try_get("device_id"))
        .collect::<Result<_, sqlx::Error>>()?;
    let identifiers = load_device_identifiers(pool, &device_ids).await?;
    let mut items = Vec::with_capacity(selected_rows.len());
    let mut cursors = Vec::with_capacity(selected_rows.len());
    for row in selected_rows {
        let device_id: String = row.try_get("device_id")?;
        let created_at = row.try_get::<DateTime<Utc>, _>("warranty_created_at")?;
        let snapshot = map_device_warranty(row)?;
        cursors.push(format!("{}~{}", created_at.to_rfc3339(), snapshot.id));
        items.push(WarrantySnapshotPageRecord {
            snapshot,
            device: ClaimDeviceContext {
                id: device_id.clone(),
                identifiers: identifiers.get(&device_id).cloned().unwrap_or_default(),
            },
        });
    }
    let next_cursor = if has_more { cursors.pop() } else { None };
    Ok(WarrantySnapshotPage { items, next_cursor })
}

/// One saved warranty snapshot in the paged row shape
/// (`{snapshot, device: {id, identifiers}}`, cost-free) so a link opens any
/// warranty, however old. The pool is the caller's business pool, so another
/// business's id is simply absent and reads as not found.
pub async fn get_warranty_snapshot(
    pool: &PgPool,
    id: &str,
) -> Result<WarrantySnapshotPageRecord, AppError> {
    if !is_plausible_record_id(id) {
        return Err(warranty_snapshot_not_found());
    }
    let row = sqlx::query(
        "SELECT id, device_id, policy_id, sale_document_id, starts_on, ends_on, coverage_text, status
         FROM device_warranties WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(warranty_snapshot_not_found)?;
    let snapshot = map_device_warranty(row)?;
    let device_id = snapshot.device_id.clone();
    let mut identifiers = load_device_identifiers(pool, std::slice::from_ref(&device_id)).await?;
    Ok(WarrantySnapshotPageRecord {
        snapshot,
        device: ClaimDeviceContext {
            identifiers: identifiers.remove(&device_id).unwrap_or_default(),
            id: device_id,
        },
    })
}

/// Record ids are server-generated and short; an empty or oversized path
/// segment cannot name a warranty, so it is not found without a query.
fn is_plausible_record_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128
}

fn warranty_snapshot_not_found() -> AppError {
    AppError::not_found("This device warranty could not be found.")
}

/// Identifiers for a batch of devices, keyed by device id, in
/// `identifier_type, value` order.
async fn load_device_identifiers(
    pool: &PgPool,
    device_ids: &[String],
) -> Result<HashMap<String, Vec<IdentifierView>>, AppError> {
    let identifier_rows = sqlx::query(
        "SELECT device_id, id, identifier_type, value, manufacturer_scope
         FROM device_identifiers WHERE device_id = ANY($1)
         ORDER BY device_id, identifier_type, value",
    )
    .bind(device_ids)
    .fetch_all(pool)
    .await?;
    let mut identifiers: HashMap<String, Vec<IdentifierView>> = HashMap::new();
    for row in identifier_rows {
        let device_id: String = row.try_get("device_id")?;
        identifiers
            .entry(device_id)
            .or_default()
            .push(IdentifierView {
                id: row.try_get("id")?,
                identifier_type: row.try_get("identifier_type")?,
                value: row.try_get("value")?,
                manufacturer_scope: row.try_get("manufacturer_scope")?,
            });
    }
    Ok(identifiers)
}

fn parse_warranty_cursor(value: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let (timestamp, id) = value
        .rsplit_once('~')
        .filter(|(_, id)| !id.is_empty() && id.len() <= 128)
        .ok_or_else(|| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?;
    let timestamp = DateTime::parse_from_rfc3339(timestamp)
        .map_err(|_| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?
        .with_timezone(&Utc);
    Ok((timestamp, id.to_string()))
}

async fn load_claim(pool: &PgPool, id: &str) -> Result<WarrantyClaim, AppError> {
    let row = sqlx::query(
        "SELECT c.id,c.warranty_id,c.document_id,c.status,c.notes,c.version,c.created_at,c.updated_at,
                w.device_id,w.sale_document_id,w.coverage_text,w.starts_on,w.ends_on
         FROM warranty_claims c JOIN device_warranties w ON w.id=c.warranty_id WHERE c.id=$1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Warranty claim not found."))?;
    let events = sqlx::query(
        "SELECT from_status,to_status,notes_snapshot,actor_user_id,created_at
         FROM warranty_claim_events WHERE claim_id=$1 ORDER BY created_at,id",
    )
    .bind(id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(|event| {
        Ok(WarrantyClaimEvent {
            from_status: event.try_get("from_status")?,
            to_status: event.try_get("to_status")?,
            notes_snapshot: event.try_get("notes_snapshot")?,
            actor_user_id: event.try_get("actor_user_id")?,
            created_at: event
                .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
                .to_rfc3339(),
        })
    })
    .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(WarrantyClaim {
        id: row.try_get("id")?,
        warranty_id: row.try_get("warranty_id")?,
        document_id: row.try_get("document_id")?,
        status: row.try_get("status")?,
        notes: row.try_get("notes")?,
        version: row.try_get("version")?,
        device_id: row.try_get("device_id")?,
        sale_document_id: row.try_get("sale_document_id")?,
        coverage_text: row.try_get("coverage_text")?,
        starts_on: row
            .try_get::<Option<chrono::NaiveDate>, _>("starts_on")?
            .map(|value| value.to_string()),
        ends_on: row
            .try_get::<Option<chrono::NaiveDate>, _>("ends_on")?
            .map(|value| value.to_string()),
        created_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
            .to_rfc3339(),
        updated_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
            .to_rfc3339(),
        events,
    })
}

async fn write_claim_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    claim_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES ($1,$2,$3,'warranty_claim',$4,'{}'::jsonb)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(claim_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use axum::http::StatusCode;
    use axum::response::IntoResponse;
    use http_body_util::BodyExt;

    use super::{is_plausible_record_id, warranty_snapshot_not_found};

    #[test]
    fn only_short_non_empty_ids_reach_the_database() {
        assert!(is_plausible_record_id("snap-warranty-0001"));
        assert!(is_plausible_record_id(&"w".repeat(128)));
        assert!(!is_plausible_record_id(""));
        assert!(!is_plausible_record_id(&"w".repeat(129)));
    }

    #[tokio::test]
    async fn missing_warranty_is_a_404_in_the_standard_envelope() {
        let response = warranty_snapshot_not_found().into_response();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["error"]["code"], "not_found");
        assert_eq!(
            body["error"]["message"],
            "This device warranty could not be found."
        );
    }
}

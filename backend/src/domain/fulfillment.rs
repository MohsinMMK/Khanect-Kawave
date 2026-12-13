use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{parse_quantity, quantity_string};

use super::ledger::{
    LineIdentityView, hash_payload, line_identity_from_snapshot, require_idempotency_key,
};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FulfillmentLineWrite {
    pub line_no: i32,
    pub quantity: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FulfillmentCreate {
    pub idempotency_key: String,
    pub mode: String,
    pub address: Option<String>,
    pub notes: Option<String>,
    pub lines: Vec<FulfillmentLineWrite>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FulfillmentTransition {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FulfillmentEventView {
    pub from_status: Option<String>,
    pub to_status: String,
    pub note: String,
    pub actor_user_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FulfillmentLineView {
    pub document_line_id: String,
    pub line_no: i32,
    pub line_kind: String,
    pub quantity: String,
    pub device_id: Option<String>,
    pub variant_id: Option<String>,
    pub service_id: Option<String>,
    pub identity: LineIdentityView,
}

#[derive(Debug, Clone, Serialize)]
pub struct FulfillmentRecordView {
    pub id: String,
    pub sale_document_id: String,
    pub mode: String,
    pub status: String,
    pub version: i32,
    pub address_snapshot: String,
    pub notes: String,
    pub created_at: String,
    pub updated_at: String,
    pub lines: Vec<FulfillmentLineView>,
    pub events: Vec<FulfillmentEventView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FulfillmentEligibleLine {
    pub document_line_id: String,
    pub line_no: i32,
    pub line_kind: String,
    pub sold_quantity: String,
    pub returned_quantity: String,
    pub assigned_quantity: String,
    pub remaining_quantity: String,
    pub device_id: Option<String>,
    pub variant_id: Option<String>,
    pub service_id: Option<String>,
    pub identity: LineIdentityView,
}

#[derive(Debug, Clone, Serialize)]
pub struct FulfillmentWorkspaceView {
    pub sale_document_id: String,
    pub sale_status: String,
    pub delivery_enabled: bool,
    pub immediate_services_enabled: bool,
    pub records: Vec<FulfillmentRecordView>,
    pub eligible_lines: Vec<FulfillmentEligibleLine>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FulfillmentPreview {
    pub document_title: String,
    pub notification_subject: String,
    pub notification_body: String,
    pub address: String,
    pub external_sending: bool,
}

fn normalized_text(value: Option<String>, field: &str, max: usize) -> Result<String, AppError> {
    let value = value.unwrap_or_default().trim().to_string();
    if value.len() > max {
        return Err(AppError::validation(format!(
            "The {field} is too long.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(value)
}

fn validate_mode(mode: &str) -> Result<(), AppError> {
    if matches!(mode, "pickup" | "delivery" | "immediate_service") {
        Ok(())
    } else {
        Err(AppError::validation(
            "Choose pickup, delivery or immediate service.",
        ))
    }
}

fn transition_allowed(mode: &str, from: &str, to: &str) -> bool {
    matches!(
        (mode, from, to),
        ("pickup", "pending", "ready")
            | ("pickup", "ready", "collected")
            | ("pickup", "pending", "cancelled")
            | ("pickup", "ready", "cancelled")
            | ("delivery", "pending", "ready")
            | ("delivery", "ready", "out_for_delivery")
            | ("delivery", "out_for_delivery", "delivered")
            | ("delivery", "pending", "cancelled")
            | ("delivery", "ready", "cancelled")
            | ("delivery", "out_for_delivery", "cancelled")
            | ("immediate_service", "pending", "completed")
            | ("immediate_service", "pending", "cancelled")
    )
}

async fn load_record(pool: &PgPool, id: &str) -> Result<FulfillmentRecordView, AppError> {
    let mut conn = pool.acquire().await?;
    load_record_with(&mut conn, id).await
}

async fn load_record_with(
    conn: &mut PgConnection,
    id: &str,
) -> Result<FulfillmentRecordView, AppError> {
    let row = sqlx::query(
        "SELECT id,sale_document_id,mode,status,version,address_snapshot,notes,created_at,updated_at
         FROM fulfillment_records WHERE id=$1",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| AppError::not_found("Pickup or delivery not found."))?;
    let lines = sqlx::query(
        "SELECT fl.document_line_id,dl.line_no,dl.line_kind,fl.quantity,dl.device_id,
                dl.variant_id,dl.service_id,dl.identity_snapshot
         FROM fulfillment_record_lines fl
         JOIN document_lines dl ON dl.id=fl.document_line_id
         WHERE fl.fulfillment_id=$1 ORDER BY dl.line_no",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|line| {
        Ok(FulfillmentLineView {
            document_line_id: line.try_get("document_line_id")?,
            line_no: line.try_get("line_no")?,
            line_kind: line.try_get("line_kind")?,
            quantity: quantity_string(line.try_get("quantity")?),
            device_id: line.try_get("device_id")?,
            variant_id: line.try_get("variant_id")?,
            service_id: line.try_get("service_id")?,
            identity: line_identity_from_snapshot(line.try_get("identity_snapshot")?),
        })
    })
    .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let events = sqlx::query(
        "SELECT from_status,to_status,note,actor_user_id,created_at
         FROM fulfillment_events WHERE fulfillment_id=$1 ORDER BY created_at,id",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|event| {
        Ok(FulfillmentEventView {
            from_status: event.try_get("from_status")?,
            to_status: event.try_get("to_status")?,
            note: event.try_get("note")?,
            actor_user_id: event.try_get("actor_user_id")?,
            created_at: event
                .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
                .to_rfc3339(),
        })
    })
    .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(FulfillmentRecordView {
        id: row.try_get("id")?,
        sale_document_id: row.try_get("sale_document_id")?,
        mode: row.try_get("mode")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        address_snapshot: row.try_get("address_snapshot")?,
        notes: row.try_get("notes")?,
        created_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
            .to_rfc3339(),
        updated_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
            .to_rfc3339(),
        lines,
        events,
    })
}

async fn returned_quantity(
    tx: &mut Transaction<'_, Postgres>,
    sale_document_id: &str,
    kind: &str,
    device_id: Option<&str>,
    variant_id: Option<&str>,
    service_id: Option<&str>,
    options_key: &str,
) -> Result<Decimal, AppError> {
    let quantity = sqlx::query_scalar(
        "SELECT COALESCE(SUM(dl.quantity),0)
         FROM document_lines dl JOIN documents d ON d.id=dl.document_id
         WHERE d.originating_document_id=$1 AND d.doc_type='sale_return' AND d.status='posted'
           AND dl.line_kind=$2
           AND ($3::text IS NULL OR dl.device_id=$3)
           AND ($4::text IS NULL OR dl.variant_id=$4)
           AND ($5::text IS NULL OR dl.service_id=$5)
           AND COALESCE(dl.identity_snapshot->>'options_key','')=$6",
    )
    .bind(sale_document_id)
    .bind(kind)
    .bind(device_id)
    .bind(variant_id)
    .bind(service_id)
    .bind(options_key)
    .fetch_one(&mut **tx)
    .await?;
    Ok(quantity)
}

async fn eligible_lines(
    tx: &mut Transaction<'_, Postgres>,
    sale_document_id: &str,
) -> Result<Vec<FulfillmentEligibleLine>, AppError> {
    let rows = sqlx::query(
        "SELECT dl.id,dl.line_no,dl.line_kind,dl.quantity,dl.device_id,dl.variant_id,
                dl.service_id,dl.identity_snapshot,
                (SELECT COALESCE(SUM(fl.quantity),0)
                 FROM fulfillment_record_lines fl
                 JOIN fulfillment_records f ON f.id=fl.fulfillment_id
                 WHERE fl.document_line_id=dl.id AND f.status<>'cancelled') AS assigned
         FROM document_lines dl
         WHERE dl.document_id=$1 AND dl.line_kind IN ('device','accessory','service')
         ORDER BY dl.line_no",
    )
    .bind(sale_document_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut result = Vec::with_capacity(rows.len());
    for row in rows {
        let document_line_id: String = row.try_get("id")?;
        let kind: String = row.try_get("line_kind")?;
        let device_id: Option<String> = row.try_get("device_id")?;
        let variant_id: Option<String> = row.try_get("variant_id")?;
        let service_id: Option<String> = row.try_get("service_id")?;
        let sold: Decimal = row.try_get("quantity")?;
        let identity_snapshot: Option<serde_json::Value> = row.try_get("identity_snapshot")?;
        // Each option set (0119) is its own line, so its returns count apart.
        let returned = returned_quantity(
            tx,
            sale_document_id,
            &kind,
            device_id.as_deref(),
            variant_id.as_deref(),
            service_id.as_deref(),
            crate::domain::returns::line_options_key(identity_snapshot.as_ref()),
        )
        .await?;
        let assigned: Decimal = row.try_get("assigned")?;
        let remaining = (sold - returned - assigned).max(Decimal::ZERO);
        result.push(FulfillmentEligibleLine {
            document_line_id,
            line_no: row.try_get("line_no")?,
            line_kind: kind,
            sold_quantity: quantity_string(sold),
            returned_quantity: quantity_string(returned),
            assigned_quantity: quantity_string(assigned),
            remaining_quantity: quantity_string(remaining),
            device_id,
            variant_id,
            service_id,
            identity: line_identity_from_snapshot(identity_snapshot),
        });
    }
    Ok(result)
}

async fn lock_sale(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    allow_reversed: bool,
) -> Result<String, AppError> {
    sale_status(tx, id, allow_reversed, true).await
}

/// The sale's status for pickups and deliveries. Writers `lock` the sale row;
/// the read-only workspace view reads it from its snapshot without a lock, so
/// opening it never waits behind, or holds up, posting on that sale.
async fn sale_status(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    allow_reversed: bool,
    lock: bool,
) -> Result<String, AppError> {
    let row = if lock {
        sqlx::query(
            "SELECT d.doc_type,d.status,
                    EXISTS(SELECT 1 FROM documents r
                           WHERE r.originating_document_id=d.id
                             AND r.doc_type='reversal' AND r.status='posted') AS has_reversal
             FROM documents d WHERE d.id=$1 FOR UPDATE OF d",
        )
    } else {
        sqlx::query(
            "SELECT d.doc_type,d.status,
                    EXISTS(SELECT 1 FROM documents r
                           WHERE r.originating_document_id=d.id
                             AND r.doc_type='reversal' AND r.status='posted') AS has_reversal
             FROM documents d WHERE d.id=$1",
        )
    }
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Sale not found."))?;
    let persisted_status: String = row.try_get("status")?;
    let status = if persisted_status == "reversed" || row.try_get::<bool, _>("has_reversal")? {
        "reversed".to_string()
    } else {
        persisted_status
    };
    if row.try_get::<String, _>("doc_type")? != "sale"
        || (status != "posted" && !(allow_reversed && status == "reversed"))
    {
        return Err(AppError::validation(
            "Pickups and deliveries are only available for saved sales.",
        ));
    }
    Ok(status)
}

async fn ensure_record_remains_fulfillable(
    tx: &mut Transaction<'_, Postgres>,
    fulfillment_id: &str,
    sale_document_id: &str,
) -> Result<(), AppError> {
    let rows = sqlx::query(
        "SELECT dl.id,dl.line_kind,dl.quantity,dl.device_id,dl.variant_id,dl.service_id,
                dl.identity_snapshot
         FROM fulfillment_record_lines target
         JOIN document_lines dl ON dl.id=target.document_line_id
         WHERE target.fulfillment_id=$1",
    )
    .bind(fulfillment_id)
    .fetch_all(&mut **tx)
    .await?;
    for row in rows {
        let document_line_id: String = row.try_get("id")?;
        let kind: String = row.try_get("line_kind")?;
        let device_id: Option<String> = row.try_get("device_id")?;
        let variant_id: Option<String> = row.try_get("variant_id")?;
        let service_id: Option<String> = row.try_get("service_id")?;
        let sold: Decimal = row.try_get("quantity")?;
        let identity_snapshot: Option<serde_json::Value> = row.try_get("identity_snapshot")?;
        // Each option set (0119) is its own line, so its returns count apart.
        let returned = returned_quantity(
            tx,
            sale_document_id,
            &kind,
            device_id.as_deref(),
            variant_id.as_deref(),
            service_id.as_deref(),
            crate::domain::returns::line_options_key(identity_snapshot.as_ref()),
        )
        .await?;
        let assigned: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(fl.quantity),0)
             FROM fulfillment_record_lines fl
             JOIN fulfillment_records f ON f.id=fl.fulfillment_id
             WHERE fl.document_line_id=$1 AND f.status<>'cancelled'",
        )
        .bind(document_line_id)
        .fetch_one(&mut **tx)
        .await?;
        if assigned > sold - returned {
            return Err(AppError::conflict(
                "Returns on this sale leave less than is waiting to be picked up or delivered. Cancel the pending pickup or delivery first.",
            ));
        }
    }
    Ok(())
}

async fn lock_idempotency_key(
    tx: &mut Transaction<'_, Postgres>,
    namespace: &str,
    actor_id: &str,
    idempotency_key: &str,
) -> Result<(), AppError> {
    let lock_key = format!(
        "khanect.fulfillment.{namespace}.{actor_id}.{}",
        idempotency_key.trim()
    );
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(lock_key)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub async fn list_for_sale(
    pool: &PgPool,
    sale_document_id: &str,
) -> Result<FulfillmentWorkspaceView, AppError> {
    // One read-only snapshot: the sale, its records and what is left to
    // assign agree with each other, and no row is locked.
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let sale_status = sale_status(&mut tx, sale_document_id, true, false).await?;
    let (delivery_enabled, immediate_services_enabled): (bool, bool) = sqlx::query_as(
        "SELECT capability_delivery,capability_immediate_services FROM shop_settings WHERE id=1",
    )
    .fetch_one(&mut *tx)
    .await?;
    let ids = sqlx::query_scalar::<_, String>(
        "SELECT id FROM fulfillment_records WHERE sale_document_id=$1 ORDER BY created_at,id",
    )
    .bind(sale_document_id)
    .fetch_all(&mut *tx)
    .await?;
    let lines = eligible_lines(&mut tx, sale_document_id).await?;
    let mut records = Vec::with_capacity(ids.len());
    for id in ids {
        records.push(load_record_with(&mut tx, &id).await?);
    }
    tx.commit().await?;
    Ok(FulfillmentWorkspaceView {
        sale_document_id: sale_document_id.to_string(),
        sale_status,
        delivery_enabled,
        immediate_services_enabled,
        records,
        eligible_lines: lines,
    })
}

pub async fn create(
    pool: &PgPool,
    actor_id: &str,
    sale_document_id: &str,
    write: FulfillmentCreate,
) -> Result<FulfillmentRecordView, AppError> {
    require_idempotency_key(&write.idempotency_key)?;
    validate_mode(&write.mode)?;
    if write.lines.is_empty() {
        return Err(AppError::validation("Choose at least one line."));
    }
    let notes = normalized_text(write.notes.clone(), "notes", 1000)?;
    let address = normalized_text(write.address.clone(), "address", 500)?;
    if write.mode == "delivery" && address.is_empty() {
        return Err(AppError::validation("Enter a delivery address."));
    }
    if write.mode != "delivery" && !address.is_empty() {
        return Err(AppError::validation(
            "An address is only needed for delivery.",
        ));
    }
    let payload_hash = hash_payload(&json!({
        "sale_document_id": sale_document_id,
        "write": &write,
    }));
    let mut tx = pool.begin().await?;
    lock_idempotency_key(&mut tx, "create", actor_id, &write.idempotency_key).await?;
    if let Some(existing) = sqlx::query(
        "SELECT id,payload_hash FROM fulfillment_records
         WHERE created_by_user_id=$1 AND idempotency_key=$2 FOR UPDATE",
    )
    .bind(actor_id)
    .bind(write.idempotency_key.trim())
    .fetch_optional(&mut *tx)
    .await?
    {
        if existing.try_get::<String, _>("payload_hash")? != payload_hash {
            return Err(AppError::idempotency_mismatch());
        }
        let id: String = existing.try_get("id")?;
        tx.commit().await?;
        return load_record(pool, &id).await;
    }
    lock_sale(&mut tx, sale_document_id, false).await?;
    let (delivery_enabled, immediate_services_enabled): (bool, bool) = sqlx::query_as(
        "SELECT capability_delivery,capability_immediate_services FROM shop_settings WHERE id=1 FOR SHARE",
    )
    .fetch_one(&mut *tx)
    .await?;
    if write.mode == "delivery" && !delivery_enabled {
        return Err(AppError::conflict(
            "Delivery is turned off. An owner can turn it on in Settings, Features.",
        ));
    }
    if write.mode == "immediate_service" && !immediate_services_enabled {
        return Err(AppError::conflict(
            "Immediate services are turned off. An owner can turn them on in Settings, Features.",
        ));
    }
    let available = eligible_lines(&mut tx, sale_document_id).await?;
    let mut seen = std::collections::HashSet::new();
    let mut prepared = Vec::with_capacity(write.lines.len());
    for line in &write.lines {
        if !seen.insert(line.line_no) {
            return Err(AppError::validation("The same line is listed twice."));
        }
        let quantity = parse_quantity(&line.quantity).map_err(|_| {
            AppError::validation("Enter a quantity above zero with at most 4 decimal places.")
        })?;
        if quantity <= Decimal::ZERO {
            return Err(AppError::validation("Enter a quantity above zero."));
        }
        let source = available
            .iter()
            .find(|candidate| candidate.line_no == line.line_no)
            .ok_or_else(|| AppError::validation("Sale line not found."))?;
        let kind_allowed = if write.mode == "immediate_service" {
            source.line_kind == "service"
        } else {
            matches!(source.line_kind.as_str(), "device" | "accessory")
        };
        if !kind_allowed {
            return Err(AppError::validation(
                "The chosen lines do not fit pickup, delivery or service.",
            ));
        }
        if source.line_kind == "device" && quantity != Decimal::ONE {
            return Err(AppError::validation(
                "A device is picked up or delivered one at a time.",
            ));
        }
        let remaining =
            parse_quantity(&source.remaining_quantity).map_err(|_| AppError::internal())?;
        if quantity > remaining {
            return Err(AppError::conflict(
                "That is more than was sold, after returns and earlier pickups or deliveries.",
            ));
        }
        prepared.push((source.document_line_id.clone(), quantity));
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO fulfillment_records
         (id,sale_document_id,mode,status,address_snapshot,notes,created_by_user_id,updated_by_user_id,idempotency_key,payload_hash)
         VALUES ($1,$2,$3,'pending',$4,$5,$6,$6,$7,$8)",
    )
    .bind(&id)
    .bind(sale_document_id)
    .bind(&write.mode)
    .bind(&address)
    .bind(&notes)
    .bind(actor_id)
    .bind(write.idempotency_key.trim())
    .bind(&payload_hash)
    .execute(&mut *tx)
    .await?;
    for (document_line_id, quantity) in prepared {
        sqlx::query(
            "INSERT INTO fulfillment_record_lines (id,fulfillment_id,document_line_id,quantity)
             VALUES ($1,$2,$3,$4)",
        )
        .bind(new_id())
        .bind(&id)
        .bind(document_line_id)
        .bind(quantity)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "INSERT INTO fulfillment_events (id,fulfillment_id,from_status,to_status,note,actor_user_id)
         VALUES ($1,$2,NULL,'pending',$3,$4)",
    )
    .bind(new_id())
    .bind(&id)
    .bind(&notes)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor_id,
        "fulfillment.create",
        &id,
        json!({"mode":write.mode}),
    )
    .await?;
    tx.commit().await?;
    load_record(pool, &id).await
}

pub async fn transition(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: FulfillmentTransition,
) -> Result<FulfillmentRecordView, AppError> {
    require_idempotency_key(&write.idempotency_key)?;
    let note = normalized_text(write.note.clone(), "note", 1000)?;
    let payload_hash = hash_payload(&serde_json::to_value(&write).unwrap_or_default());
    let mut tx = pool.begin().await?;
    lock_idempotency_key(&mut tx, "transition", actor_id, &write.idempotency_key).await?;
    if let Some(existing) = sqlx::query(
        "SELECT payload_hash,fulfillment_id FROM fulfillment_transition_idempotency
         WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE",
    )
    .bind(actor_id)
    .bind(write.idempotency_key.trim())
    .fetch_optional(&mut *tx)
    .await?
    {
        if existing.try_get::<String, _>("payload_hash")? != payload_hash
            || existing.try_get::<String, _>("fulfillment_id")? != id
        {
            return Err(AppError::idempotency_mismatch());
        }
        tx.commit().await?;
        return load_record(pool, id).await;
    }
    super::locations::lock_location_state(&mut tx).await?;
    let sale_document_id: String =
        sqlx::query_scalar("SELECT sale_document_id FROM fulfillment_records WHERE id=$1")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Pickup or delivery not found."))?;
    let sale_status = lock_sale(&mut tx, &sale_document_id, true).await?;
    let row =
        sqlx::query("SELECT mode,status,version FROM fulfillment_records WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Pickup or delivery not found."))?;
    let mode: String = row.try_get("mode")?;
    let from: String = row.try_get("status")?;
    let version: i32 = row.try_get("version")?;
    if version != write.expected_version {
        return Err(AppError::conflict(
            "This pickup or delivery changed. Reload and try again.",
        ));
    }
    if !transition_allowed(&mode, &from, &write.status) {
        return Err(AppError::conflict(
            "This pickup or delivery cannot move to that status.",
        ));
    }
    if write.status != "cancelled" {
        if sale_status != "posted" {
            return Err(AppError::conflict(
                "A cancelled sale cannot be picked up or delivered.",
            ));
        }
        ensure_record_remains_fulfillable(&mut tx, id, &sale_document_id).await?;
    }
    let next_version = version + 1;
    sqlx::query(
        "UPDATE fulfillment_records SET status=$2,version=$3,notes=CASE WHEN $4='' THEN notes ELSE $4 END,
                updated_by_user_id=$5,updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(&write.status)
    .bind(next_version)
    .bind(&note)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO fulfillment_events (id,fulfillment_id,from_status,to_status,note,actor_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(new_id())
    .bind(id)
    .bind(&from)
    .bind(&write.status)
    .bind(&note)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO fulfillment_transition_idempotency
         (actor_user_id,idempotency_key,payload_hash,fulfillment_id,resulting_version)
         VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(actor_id)
    .bind(write.idempotency_key.trim())
    .bind(payload_hash)
    .bind(id)
    .bind(next_version)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor_id,
        "fulfillment.transition",
        id,
        json!({"from":from,"to":write.status,"version":next_version}),
    )
    .await?;
    tx.commit().await?;
    load_record(pool, id).await
}

pub async fn preview(pool: &PgPool, id: &str) -> Result<FulfillmentPreview, AppError> {
    let record = load_record(pool, id).await?;
    let row = sqlx::query(
        "SELECT d.doc_number,COALESCE(p.display_name,'Walk-in customer') AS customer,s.shop_name
         FROM documents d CROSS JOIN shop_settings s
         LEFT JOIN parties p ON p.id=d.party_id WHERE d.id=$1",
    )
    .bind(&record.sale_document_id)
    .fetch_one(pool)
    .await?;
    let doc_number: String = row.try_get("doc_number")?;
    let customer: String = row.try_get("customer")?;
    let shop_name: String = row.try_get("shop_name")?;
    let mode_label = record.mode.replace('_', " ");
    let status_label = record.status.replace('_', " ");
    Ok(FulfillmentPreview {
        document_title: format!("{} · {}", doc_number, mode_label),
        notification_subject: format!("{} update from {}", mode_label, shop_name),
        notification_body: format!(
            "Hello {customer}, your {mode_label} for {doc_number} is {status_label}. This is a local preview and has not been sent."
        ),
        address: record.address_snapshot,
        external_sending: false,
    })
}

async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES ($1,$2,$3,'fulfillment_record',$4,$5)",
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

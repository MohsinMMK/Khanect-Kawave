use std::collections::HashMap;

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};

use crate::domain::custom_properties::CustomRecordQuery;
use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, credit, debit, hash_payload, load_document,
    lock_idempotency, post_ledger, record_idempotency, require_idempotency_key,
};
use super::warranty::{DeviceWarrantyView, list_device_warranties, list_warranties_for_devices};

#[derive(Debug, Serialize)]
pub struct DeviceView {
    pub id: String,
    pub variant_id: String,
    /// Catalog identity for the row, joined so screens need no catalog fetch.
    pub product_name: String,
    pub product_brand: String,
    /// The product's catalog category ("Laptops"), when it has one.
    pub product_category: Option<String>,
    /// The product's linked catalog brand, when it has one, and whether that
    /// brand has a logo, so the device hero needs no brand list.
    pub brand_id: Option<String>,
    pub brand_has_logo: bool,
    pub variant_name: String,
    pub sku: String,
    pub condition_at_acquisition: String,
    pub status: String,
    pub acquisition_cost: Option<String>,
    pub current_cost: Option<String>,
    pub notes: String,
    pub location_id: Option<String>,
    pub location_code: Option<String>,
    pub location_name: Option<String>,
    pub identifiers: Vec<IdentifierView>,
    pub warranties: Vec<DeviceWarrantyView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IdentifierView {
    pub id: String,
    pub identifier_type: String,
    pub value: String,
    pub manufacturer_scope: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct IdentifierCorrection {
    pub identifier_id: String,
    pub new_value: String,
    pub manufacturer_scope: Option<String>,
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct DevicePage {
    pub items: Vec<DeviceView>,
    pub next_cursor: Option<String>,
}

/// Legacy positional form kept for existing callers and tests.
#[cfg(test)]
pub async fn list_devices(
    pool: &PgPool,
    imei: Option<&str>,
    serial: Option<&str>,
    status: Option<&str>,
) -> Result<Vec<DeviceView>, AppError> {
    list_devices_filtered(
        pool,
        DeviceFilter {
            imei,
            serial,
            status,
            ..DeviceFilter::default()
        },
    )
    .await
}

/// Exact optional filters applied before paging. `variant_id` lets the invoice
/// and quote editors list one serialized model's units directly;
/// `location_id` narrows them to one stock location (the transfer picker);
/// `ids` names exactly the devices a screen shows, so their IMEI or serial
/// is read without loading the whole capped list. `custom` holds device
/// property filters (`cp_filter`); a property sort is not offered here,
/// since the pages follow the device id.
#[derive(Debug, Clone, Copy, Default)]
pub struct DeviceFilter<'a> {
    pub imei: Option<&'a str>,
    pub serial: Option<&'a str>,
    pub status: Option<&'a str>,
    pub variant_id: Option<&'a str>,
    pub location_id: Option<&'a str>,
    pub ids: Option<&'a [String]>,
    pub custom: Option<&'a CustomRecordQuery>,
}

pub async fn list_devices_filtered(
    pool: &PgPool,
    filter: DeviceFilter<'_>,
) -> Result<Vec<DeviceView>, AppError> {
    Ok(list_device_page_filtered(pool, filter, None, 200)
        .await?
        .items)
}

#[cfg(test)]
pub async fn list_device_page(
    pool: &PgPool,
    imei: Option<&str>,
    serial: Option<&str>,
    status: Option<&str>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<DevicePage, AppError> {
    list_device_page_filtered(
        pool,
        DeviceFilter {
            imei,
            serial,
            status,
            ..DeviceFilter::default()
        },
        cursor,
        limit,
    )
    .await
}

pub async fn list_device_page_filtered(
    pool: &PgPool,
    filter: DeviceFilter<'_>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<DevicePage, AppError> {
    let no_custom = CustomRecordQuery::default();
    let custom = filter.custom.unwrap_or(&no_custom);
    if custom.has_sort() {
        return Err(AppError::validation(
            "The devices list cannot be sorted by a property.",
        ));
    }
    let query = sqlx::query(concat!(
        "SELECT d.id, d.variant_id, d.condition_at_acquisition, d.status,
                d.acquisition_cost, d.current_cost, d.notes, d.location_id,
                l.code AS location_code, l.name AS location_name,
                p.name AS product_name, COALESCE(b.name, p.brand) AS product_brand,
                p.brand_id, (b.logo IS NOT NULL) AS brand_has_logo,
                c.name AS product_category, v.name AS variant_name, v.sku
         FROM devices d
         JOIN variants v ON v.id = d.variant_id
         JOIN products p ON p.id = v.product_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN catalog_categories c ON c.id = p.category_id
         LEFT JOIN inventory_locations l ON l.id = d.location_id
         WHERE ($1::text IS NULL OR EXISTS (
                   SELECT 1 FROM device_identifiers i
                   WHERE i.device_id = d.id AND i.identifier_type = 'imei' AND i.value = $1
               ))
           AND ($2::text IS NULL OR EXISTS (
                   SELECT 1 FROM device_identifiers i
                   WHERE i.device_id = d.id AND i.identifier_type = 'serial' AND i.value = $2
               ))
           AND ($3::text IS NULL OR d.status = $3)
           AND ($4::text IS NULL OR d.id > $4)
           AND ($6::text IS NULL OR d.variant_id = $6)
           AND ($7::text IS NULL OR d.location_id = $7)
           AND ($8::text[] IS NULL OR d.id = ANY($8))
           AND ",
        crate::custom_property_filter_sql!("d.id", "$9", "$10", "$11"),
        "
         ORDER BY d.id
         LIMIT $5",
    ))
    .bind(filter.imei)
    .bind(filter.serial)
    .bind(filter.status)
    .bind(cursor)
    .bind(limit + 1)
    .bind(filter.variant_id)
    .bind(filter.location_id)
    .bind(filter.ids);
    let rows = custom.bind_filters(query).fetch_all(pool).await?;
    let has_more = rows.len() as i64 > limit;
    let selected_rows: Vec<PgRow> = rows.into_iter().take(limit as usize).collect();
    let device_ids: Vec<String> = selected_rows
        .iter()
        .map(|row| row.try_get("id"))
        .collect::<Result<_, sqlx::Error>>()?;
    if device_ids.is_empty() {
        return Ok(DevicePage {
            items: Vec::new(),
            next_cursor: None,
        });
    }
    let identifier_rows = sqlx::query(
        "SELECT device_id, id, identifier_type, value, manufacturer_scope
         FROM device_identifiers
         WHERE device_id = ANY($1)
         ORDER BY device_id, identifier_type, value",
    )
    .bind(&device_ids)
    .fetch_all(pool)
    .await?;
    let mut identifiers: HashMap<String, Vec<IdentifierView>> = HashMap::new();
    for row in identifier_rows {
        let device_id: String = row.try_get("device_id")?;
        identifiers
            .entry(device_id)
            .or_default()
            .push(map_identifier(row)?);
    }
    let mut warranties = list_warranties_for_devices(pool, &device_ids).await?;
    let mut items = Vec::with_capacity(selected_rows.len());
    for row in selected_rows {
        let id: String = row.try_get("id")?;
        items.push(map_device(
            row,
            identifiers.remove(&id).unwrap_or_default(),
            warranties.remove(&id).unwrap_or_default(),
        )?);
    }
    Ok(DevicePage {
        next_cursor: has_more.then(|| device_ids[device_ids.len() - 1].clone()),
        items,
    })
}

pub async fn get_device(pool: &PgPool, id: &str) -> Result<DeviceView, AppError> {
    let row = sqlx::query(
        "SELECT d.id, d.variant_id, d.condition_at_acquisition, d.status,
                d.acquisition_cost, d.current_cost, d.notes, d.location_id,
                l.code AS location_code, l.name AS location_name,
                p.name AS product_name, COALESCE(b.name, p.brand) AS product_brand,
                p.brand_id, (b.logo IS NOT NULL) AS brand_has_logo,
                c.name AS product_category, v.name AS variant_name, v.sku
         FROM devices d
         JOIN variants v ON v.id = d.variant_id
         JOIN products p ON p.id = v.product_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN catalog_categories c ON c.id = p.category_id
         LEFT JOIN inventory_locations l ON l.id = d.location_id
         WHERE d.id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Device not found."))?;
    let identifiers = sqlx::query(
        "SELECT id, identifier_type, value, manufacturer_scope
         FROM device_identifiers WHERE device_id = $1 ORDER BY identifier_type, value",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    let identifiers = identifiers
        .into_iter()
        .map(map_identifier)
        .collect::<Result<Vec<_>, AppError>>()?;
    map_device(
        row,
        identifiers,
        list_device_warranties(pool, Some(id)).await?,
    )
}

fn map_identifier(row: PgRow) -> Result<IdentifierView, AppError> {
    Ok(IdentifierView {
        id: row.try_get("id")?,
        identifier_type: row.try_get("identifier_type")?,
        value: row.try_get("value")?,
        manufacturer_scope: row.try_get("manufacturer_scope")?,
    })
}

fn map_device(
    row: PgRow,
    identifiers: Vec<IdentifierView>,
    warranties: Vec<DeviceWarrantyView>,
) -> Result<DeviceView, AppError> {
    Ok(DeviceView {
        id: row.try_get("id")?,
        variant_id: row.try_get("variant_id")?,
        product_name: row.try_get("product_name")?,
        product_brand: row.try_get("product_brand")?,
        product_category: row.try_get("product_category")?,
        brand_id: row.try_get("brand_id")?,
        brand_has_logo: row.try_get("brand_has_logo")?,
        variant_name: row.try_get("variant_name")?,
        sku: row.try_get("sku")?,
        condition_at_acquisition: row.try_get("condition_at_acquisition")?,
        status: row.try_get("status")?,
        acquisition_cost: row
            .try_get::<Option<Decimal>, _>("acquisition_cost")?
            .map(money_string),
        current_cost: row
            .try_get::<Option<Decimal>, _>("current_cost")?
            .map(money_string),
        notes: row.try_get("notes")?,
        location_id: row.try_get("location_id")?,
        location_code: row.try_get("location_code")?,
        location_name: row.try_get("location_name")?,
        identifiers,
        warranties,
    })
}

pub async fn correct_identifier(
    pool: &PgPool,
    actor_id: &str,
    device_id: &str,
    body: IdentifierCorrection,
) -> Result<DeviceView, AppError> {
    let reason = body.reason.trim();
    if reason.is_empty() {
        return Err(AppError::validation("Enter a reason."));
    }
    if reason.chars().count() > 500 {
        return Err(AppError::validation(
            "Keep the reason to 500 characters or fewer.",
        ));
    }
    let new_value = body.new_value.trim();
    if new_value.is_empty() {
        return Err(AppError::validation("Enter the new IMEI or serial number."));
    }
    let mut tx = pool.begin().await?;
    let row = sqlx::query(
        "SELECT id, identifier_type, value, manufacturer_scope
         FROM device_identifiers WHERE id = $1 AND device_id = $2 FOR UPDATE",
    )
    .bind(&body.identifier_id)
    .bind(device_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("IMEI or serial number not found."))?;
    let identifier_type: String = row.try_get("identifier_type")?;
    let old_value: String = row.try_get("value")?;
    let old_scope: Option<String> = row.try_get("manufacturer_scope")?;
    let scope: Option<String> = if identifier_type == "serial" {
        Some(
            body.manufacturer_scope
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .or(old_scope.as_deref())
                .ok_or_else(|| {
                    AppError::validation("A serial number needs the make or brand it belongs to.")
                })?
                .to_string(),
        )
    } else {
        None
    };
    // A correction must change something; an identical one would only add a
    // misleading correction record and audit event.
    if new_value == old_value && scope == old_scope {
        return Err(AppError::validation("Nothing to correct."));
    }
    sqlx::query("UPDATE device_identifiers SET value = $2, manufacturer_scope = $3 WHERE id = $1")
        .bind(&body.identifier_id)
        .bind(new_value)
        .bind(&scope)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO device_identifier_corrections (
            id, device_id, identifier_id, identifier_type, old_value, new_value, reason, actor_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(new_id())
    .bind(device_id)
    .bind(&body.identifier_id)
    .bind(&identifier_type)
    .bind(&old_value)
    .bind(new_value)
    .bind(body.reason.trim())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'device.identifier_correct','device',$3,jsonb_build_object('old',$4,'new',$5))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(device_id)
    .bind(&old_value)
    .bind(new_value)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_device(pool, device_id).await
}

/// Staff-editable device fields. Only the shop's own notes change here; cost,
/// status, location and identifiers keep their own audited workflows.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DevicePatch {
    pub notes: Option<String>,
}

const MAX_DEVICE_NOTES_CHARS: usize = 2000;

pub async fn update_device(
    pool: &PgPool,
    actor_id: &str,
    device_id: &str,
    patch: DevicePatch,
) -> Result<DeviceView, AppError> {
    let Some(notes) = patch.notes else {
        return get_device(pool, device_id).await;
    };
    let notes = notes.trim();
    if notes.chars().count() > MAX_DEVICE_NOTES_CHARS {
        return Err(AppError::validation(
            "Notes must be 2000 characters or fewer.",
        ));
    }
    let mut tx = pool.begin().await?;
    let previous: String = sqlx::query_scalar("SELECT notes FROM devices WHERE id = $1 FOR UPDATE")
        .bind(device_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Device not found."))?;
    if previous != notes {
        sqlx::query("UPDATE devices SET notes = $2, updated_at = now() WHERE id = $1")
            .bind(device_id)
            .bind(notes)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1,$2,'device.notes_update','device',$3,jsonb_build_object('old',$4,'new',$5))",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(device_id)
        .bind(&previous)
        .bind(notes)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    get_device(pool, device_id).await
}

pub async fn release_hold(
    pool: &PgPool,
    actor_id: &str,
    device_id: &str,
) -> Result<DeviceView, AppError> {
    let result = sqlx::query(
        "UPDATE devices SET status = 'available', updated_at = now()
         WHERE id = $1 AND status = 'return_hold'",
    )
    .bind(device_id)
    .execute(pool)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::conflict(
            "This device is not awaiting inspection.",
        ));
    }
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'device.release_hold','device',$3,'{}'::jsonb)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(device_id)
    .execute(pool)
    .await?;
    get_device(pool, device_id).await
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WriteOffRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub memo: Option<String>,
}

pub async fn write_off(
    pool: &PgPool,
    actor_id: &str,
    device_id: &str,
    request: WriteOffRequest,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let hash = hash_payload(&serde_json::json!({
        "device_id": device_id,
        "period_id": request.period_id,
        "memo": request.memo,
    }));
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("device:{device_id}"))
        .execute(&mut *tx)
        .await?;
    let row = sqlx::query(
        "SELECT variant_id, status, current_cost, location_id
         FROM devices WHERE id = $1 FOR UPDATE",
    )
    .bind(device_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Device not found."))?;
    let status: String = row.try_get("status")?;
    if status != "return_hold" && status != "available" {
        return Err(AppError::conflict(
            "Only devices that are in stock or awaiting inspection can be written off.",
        ));
    }
    // R1=A: a write-off takes the device out of stock, so it respects an
    // order's active hold like every other outgoing path.
    super::reservations::check_device_atp(&mut tx, device_id, None).await?;
    let cost: Decimal = row.try_get("current_cost")?;
    let variant_id: String = row.try_get("variant_id")?;
    let location_id: String = row.try_get("location_id")?;
    let opex = account_by_purpose(&mut tx, "opex").await?;
    let inv = account_by_purpose(&mut tx, "inventory_device").await?;
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "inventory_adjustment",
            number_prefix: "WO",
            period_id: request.period_id.clone(),
            party_id: None,
            originating_document_id: None,
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_else(|| "write-off".into()),
            lines: vec![
                debit(opex, cost, None, "write-off"),
                credit(inv, cost, None, "write-off"),
            ],
            reversal_of_journal_id: None,
            source: "inventory_adjustment",
        },
    )
    .await?;
    sqlx::query(
        "UPDATE devices
         SET status = 'written_off', current_cost = 0, location_id = NULL,
             location_provenance = NULL, updated_at = now()
         WHERE id = $1",
    )
    .bind(device_id)
    .execute(&mut *tx)
    .await?;
    super::stock::insert_stock_event(
        &mut tx,
        posted.posted_at,
        &variant_id,
        Some(device_id),
        -Decimal::ONE,
        cost,
        "adjustment",
        &posted.document_id,
        &posted.journal_id,
        actor_id,
        &location_id,
        "inherited_device_state",
    )
    .await?;
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &posted.document_id,
        Some(&posted.journal_id),
    )
    .await?;
    let view = load_document(&mut tx, &posted.document_id).await?;
    tx.commit().await?;
    Ok(view)
}

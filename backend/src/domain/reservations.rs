use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, quantity_string};

use super::ledger::hash_payload;

/// One availability hold on an accepted sales order line. Holds are
/// stock-availability facts only: they never post GL, stock-cost events,
/// documents, or settlements. ATP at a location is physical on-hand minus
/// active unexpired holds; transit is excluded because holds always name a
/// selectable (non-TRANSIT) location.
#[derive(Debug, Clone, Serialize)]
pub struct ReservationView {
    pub id: String,
    pub work_item_id: String,
    pub work_line_id: String,
    pub variant_id: Option<String>,
    pub device_id: Option<String>,
    pub location_id: String,
    pub location_code: Option<String>,
    pub quantity: String,
    pub status: String,
    pub expires_at: Option<String>,
    pub release_reason: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ReserveLineRequest {
    pub work_line_id: String,
    pub quantity: Option<String>,
    pub device_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ReserveRequest {
    pub idempotency_key: String,
    pub location_id: Option<String>,
    pub expires_at: Option<String>,
    pub lines: Vec<ReserveLineRequest>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReleaseRequest {
    pub reason: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ExtendRequest {
    pub reason: String,
    pub expires_at: Option<String>,
}

fn validate_reason(reason: &str) -> Result<String, AppError> {
    let reason = reason.trim().to_string();
    if reason.is_empty() || reason.chars().count() > 500 {
        return Err(AppError::validation(
            "Enter a reason of 500 characters or fewer.",
        ));
    }
    Ok(reason)
}

pub fn parse_optional_expires_at(
    value: Option<&str>,
) -> Result<Option<chrono::DateTime<chrono::Utc>>, AppError> {
    let Some(value) = value else {
        return Ok(None);
    };
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    // Persist UTC instants; Asia/Qatar rendering happens at display
    // boundaries (frontend). Accept RFC3339; require a future instant.
    let instant: chrono::DateTime<chrono::Utc> = value
        .parse()
        .map_err(|_| AppError::validation("Enter a valid expiry date and time."))?;
    if instant <= chrono::Utc::now() {
        return Err(AppError::validation("The expiry must be in the future."));
    }
    Ok(Some(instant))
}

fn map_reservation(row: &sqlx::postgres::PgRow) -> Result<ReservationView, AppError> {
    let quantity: Decimal = row.try_get("quantity").map_err(|_| AppError::internal())?;
    let expires_at: Option<chrono::DateTime<chrono::Utc>> = row
        .try_get("expires_at")
        .map_err(|_| AppError::internal())?;
    let created_at: chrono::DateTime<chrono::Utc> = row
        .try_get("created_at")
        .map_err(|_| AppError::internal())?;
    let updated_at: chrono::DateTime<chrono::Utc> = row
        .try_get("updated_at")
        .map_err(|_| AppError::internal())?;
    Ok(ReservationView {
        id: row.try_get("id").map_err(|_| AppError::internal())?,
        work_item_id: row
            .try_get("work_item_id")
            .map_err(|_| AppError::internal())?,
        work_line_id: row
            .try_get("work_line_id")
            .map_err(|_| AppError::internal())?,
        variant_id: row
            .try_get("variant_id")
            .map_err(|_| AppError::internal())?,
        device_id: row.try_get("device_id").map_err(|_| AppError::internal())?,
        location_id: row
            .try_get("location_id")
            .map_err(|_| AppError::internal())?,
        location_code: row.try_get("location_code").unwrap_or_default(),
        quantity: quantity_string(quantity),
        status: row.try_get("status").map_err(|_| AppError::internal())?,
        expires_at: expires_at.map(|v| v.to_rfc3339()),
        release_reason: row
            .try_get::<String, _>("release_reason")
            .map_err(|_| AppError::internal())?,
        created_at: created_at.to_rfc3339(),
        updated_at: updated_at.to_rfc3339(),
    })
}

/// Idempotent expiry sweep. Rows whose instant has passed are no longer
/// active for ATP even before this runs; this call only marks them
/// `expired` with an audit fact. Safe to call on any inventory access and
/// from the periodic server job. Predicates use `clock_timestamp()` (wall
/// clock), never `now()`: `now()` freezes at transaction start, so a
/// transaction that waits across a deadline would otherwise keep counting
/// elapsed holds as active.
pub async fn expire_due_reservations(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
) -> Result<i64, AppError> {
    let rows = sqlx::query(
        "SELECT id, work_item_id FROM sales_order_reservations
         WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= clock_timestamp()
         FOR UPDATE SKIP LOCKED",
    )
    .fetch_all(&mut **tx)
    .await?;
    let count = rows.len() as i64;
    for row in &rows {
        let id: String = row.try_get("id").map_err(|_| AppError::internal())?;
        let work_item_id: String = row
            .try_get("work_item_id")
            .map_err(|_| AppError::internal())?;
        sqlx::query(
            "UPDATE sales_order_reservations
             SET status = 'expired', updated_at = now() WHERE id = $1 AND status = 'active'",
        )
        .bind(&id)
        .execute(&mut **tx)
        .await?;
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'sales_work.reservation_expire', 'sales_work_item', $3, $4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(&work_item_id)
        .bind(serde_json::json!({"reservation_id": id}))
        .execute(&mut **tx)
        .await?;
        let _ = money_string(Decimal::ZERO);
    }
    Ok(count)
}

/// Active (ATP-blocking) reserved quantity for a variant at a location.
/// Expired rows never count, even before the sweep marks them.
pub async fn active_reserved_quantity(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Decimal, AppError> {
    active_reserved_quantity_excluding(tx, variant_id, location_id, None).await
}

/// Same as [`active_reserved_quantity`], excluding one order's own holds so
/// its fulfillment never blocks on itself (holds are consumed atomically
/// in the same transaction instead).
pub async fn active_reserved_quantity_excluding(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    exclude_work_item_id: Option<&str>,
) -> Result<Decimal, AppError> {
    let qty: Option<Decimal> = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0) FROM sales_order_reservations
         WHERE variant_id = $1 AND location_id = $2 AND status = 'active'
           AND (expires_at IS NULL OR expires_at > clock_timestamp())
           AND ($3::text IS NULL OR work_item_id <> $3)",
    )
    .bind(variant_id)
    .bind(location_id)
    .bind(exclude_work_item_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(qty.unwrap_or(Decimal::ZERO))
}

/// Owning work item of an ATP-blocking device hold, if any.
pub async fn active_device_hold_owner(
    tx: &mut Transaction<'_, Postgres>,
    device_id: &str,
) -> Result<Option<String>, AppError> {
    sqlx::query_scalar(
        "SELECT work_item_id FROM sales_order_reservations
         WHERE device_id = $1 AND status = 'active'
           AND (expires_at IS NULL OR expires_at > clock_timestamp()) LIMIT 1",
    )
    .bind(device_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|_| AppError::internal())
}

/// Available-to-promise for a quantity variant at a location: physical
/// on-hand minus active unexpired holds. Transit is excluded by
/// construction (holds never name TRANSIT; on-hand is location-scoped).
pub async fn available_to_promise(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Decimal, AppError> {
    let (on_hand, _, _) = super::stock::accessory_on_hand(tx, variant_id, location_id).await?;
    Ok(on_hand - active_reserved_quantity(tx, variant_id, location_id).await?)
}

/// ATP from the perspective of one order: its own holds do not reduce what
/// it may consume, because fulfillment consumes them atomically.
pub async fn available_to_promise_for_order(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    work_item_id: &str,
) -> Result<Decimal, AppError> {
    let (on_hand, _, _) = super::stock::accessory_on_hand(tx, variant_id, location_id).await?;
    Ok(on_hand
        - active_reserved_quantity_excluding(tx, variant_id, location_id, Some(work_item_id))
            .await?)
}

/// Enforce ATP for a quantity take at a location against all active holds.
/// `already_planned` tracks same-transaction takes on the same variant so
/// multi-line documents cannot overspend the shared pool.
pub async fn check_quantity_atp(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    quantity: Decimal,
    already_planned: Decimal,
) -> Result<(), AppError> {
    check_quantity_atp_excluding(tx, variant_id, location_id, quantity, already_planned, None).await
}

/// Same as [`check_quantity_atp`], excluding one order's own holds.
pub async fn check_quantity_atp_excluding(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    quantity: Decimal,
    already_planned: Decimal,
    exclude_work_item_id: Option<&str>,
) -> Result<(), AppError> {
    let (on_hand, _, _) = super::stock::accessory_on_hand(tx, variant_id, location_id).await?;
    let reserved =
        active_reserved_quantity_excluding(tx, variant_id, location_id, exclude_work_item_id)
            .await?;
    if quantity + already_planned > on_hand - reserved {
        return Err(AppError::conflict(
            "Not enough free stock. The rest is reserved for other orders.",
        ));
    }
    Ok(())
}

/// Enforce sellable-minus-reserved for takes that consume identified lots
/// FEFO including expired stock (supplier returns, negative adjustments).
/// `identified_lots` orders by expiry ascending, so expired identified
/// stock is consumed before anything sellable; a take is therefore safe
/// exactly when it fits in unreserved sellable plus expired identified:
/// `quantity + already_planned <= max(sellable - reserved, 0) + expired`.
/// This keeps allowing removal of unreserved expired stock while never
/// letting quarantined-inflated physical quantity mask the consumption of
/// sellable units backing active holds (quarantine itself is never
/// consumed: `consume_identified` excludes NULL-lot balances).
/// Inactive lot tracking without history reduces to the physical check,
/// which callers already enforce, so this is a no-op there.
pub async fn check_sellable_atp_excluding(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    quantity: Decimal,
    already_planned: Decimal,
    exclude_work_item_id: Option<&str>,
) -> Result<(), AppError> {
    if !super::lots::lot_enforcing(tx, variant_id).await? {
        return Ok(());
    }
    let sellable = super::lots::sellable_quantity(tx, variant_id, location_id).await?;
    let reserved =
        active_reserved_quantity_excluding(tx, variant_id, location_id, exclude_work_item_id)
            .await?;
    let expired = super::lots::expired_balance_at(tx, variant_id, location_id).await?;
    if quantity + already_planned > (sellable - reserved).max(Decimal::ZERO) + expired {
        return Err(AppError::conflict(
            "Not enough free stock. The rest is reserved for other orders.",
        ));
    }
    Ok(())
}

/// Enforce a device hold owned by another order.
pub async fn check_device_atp(
    tx: &mut Transaction<'_, Postgres>,
    device_id: &str,
    requesting_work_item_id: Option<&str>,
) -> Result<(), AppError> {
    if let Some(owner) = active_device_hold_owner(tx, device_id).await?
        && requesting_work_item_id.is_none_or(|want| want != owner)
    {
        return Err(AppError::conflict(
            "This device is reserved for another order.",
        ));
    }
    Ok(())
}

fn parse_reserve_quantity(value: Option<&str>) -> Result<Decimal, AppError> {
    let raw = value.unwrap_or("").trim();
    if raw.is_empty() {
        return Err(AppError::validation("Enter a quantity."));
    }
    let quantity: Decimal = raw
        .parse()
        .map_err(|_| AppError::validation("Enter a quantity above zero."))?;
    if quantity <= Decimal::ZERO || quantity.scale() > 4 {
        return Err(AppError::validation(
            "Enter a quantity above zero with at most 4 decimal places.",
        ));
    }
    Ok(quantity)
}

pub async fn list_reservations(
    pool: &PgPool,
    work_item_id: &str,
) -> Result<Vec<ReservationView>, AppError> {
    let rows = sqlx::query(
        "SELECT r.*, l.code AS location_code FROM sales_order_reservations r
         LEFT JOIN inventory_locations l ON l.id = r.location_id
         WHERE r.work_item_id = $1 ORDER BY r.created_at, r.id",
    )
    .bind(work_item_id)
    .fetch_all(pool)
    .await?;
    rows.iter().map(map_reservation).collect()
}

/// Explicit owner/accountant reserve on an accepted order. Each request is
/// all-or-fail: every line must be fully satisfiable at the named location
/// or nothing is held. Staff may reserve less than the order remainder.
pub async fn reserve(
    pool: &PgPool,
    actor_id: &str,
    work_item_id: &str,
    request: ReserveRequest,
) -> Result<Vec<ReservationView>, AppError> {
    use super::ledger::require_idempotency_key;
    require_idempotency_key(&request.idempotency_key)?;
    if request.lines.is_empty() {
        return Err(AppError::validation("Choose at least one line to reserve."));
    }
    // The payload fingerprint covers the owning order, so a key reused on
    // a different order can never replay another order's holds.
    let payload_hash =
        hash_payload(&serde_json::json!({"work_item_id": work_item_id, "request": &request}));
    let mut tx = pool.begin().await?;
    // Lock order matches fulfillment: the order row first, then location
    // state, then variant/device advisory locks in stable order. Fulfillment
    // holds the order row while sale posting requests location state, so
    // taking location state first here could deadlock the two paths.
    let header = sqlx::query("SELECT kind, status FROM sales_work_items WHERE id = $1 FOR UPDATE")
        .bind(work_item_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Sales order not found."))?;
    // Authenticated, payload-and-order-matched replays resolve before any
    // mutable lifecycle or location validation, so an exact retry still
    // returns the prior result after cancellation, complete fulfillment,
    // or expiry. New requests remain subject to the accepted-order checks
    // below. The lookup itself takes no row locks; reservation row locks
    // (including the expiry sweep) always come after location state,
    // matching release's location-before-row order, so the two paths
    // cannot wait on each other.
    if let Some(row) = sqlx::query(
        "SELECT id, work_item_id, payload_hash FROM sales_order_reservations
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(request.idempotency_key.trim())
    .fetch_optional(&mut *tx)
    .await?
    {
        let stored_item: String = row
            .try_get("work_item_id")
            .map_err(|_| AppError::internal())?;
        let stored: String = row
            .try_get("payload_hash")
            .map_err(|_| AppError::internal())?;
        if stored_item != work_item_id || stored != payload_hash {
            return Err(AppError::idempotency_mismatch());
        }
        // Sweep on the replay path too so the returned view is truthful
        // (expired, not stale active) — after location state, so no
        // reservation lock precedes it.
        super::locations::lock_location_state(&mut tx).await?;
        expire_due_reservations(&mut tx, actor_id).await?;
        tx.commit().await?;
        return list_reservations(pool, work_item_id).await;
    }
    if header
        .try_get::<String, _>("kind")
        .map_err(|_| AppError::internal())?
        != "sales_order"
    {
        return Err(AppError::conflict(
            "Stock can only be reserved for an accepted order.",
        ));
    }
    if !matches!(
        header
            .try_get::<String, _>("status")
            .map_err(|_| AppError::internal())?
            .as_str(),
        "accepted" | "partially_fulfilled"
    ) {
        return Err(AppError::conflict(
            "Stock can only be reserved for an accepted order.",
        ));
    }
    let location_id = match request.location_id.as_deref() {
        Some(explicit) => {
            super::locations::lock_location_state(&mut tx).await?;
            super::adjustments::load_selectable_location(&mut tx, explicit)
                .await
                .map(|(id, _)| id)?
        }
        None => super::locations::current_stock_location(&mut tx).await?,
    };
    expire_due_reservations(&mut tx, actor_id).await?;
    let expires_at = parse_optional_expires_at(request.expires_at.as_deref())?;
    // Stable lock order for contention with sales/transfers/returns.
    let mut variant_ids: Vec<String> = Vec::new();
    let mut device_ids: Vec<String> = Vec::new();
    let line_rows = sqlx::query(
        "SELECT swl.id, swl.kind, swl.device_id, swl.variant_id, swl.service_id,
                swl.quantity,
                COALESCE((SELECT SUM(swfl.quantity)
                          FROM sales_work_fulfillment_lines swfl
                          WHERE swfl.work_line_id = swl.id), 0) AS fulfilled,
                COALESCE((SELECT SUM(r.quantity)
                          FROM sales_order_reservations r
                          WHERE r.work_line_id = swl.id AND r.status = 'active'
                            AND (r.expires_at IS NULL OR r.expires_at > clock_timestamp())), 0) AS held
         FROM sales_work_lines swl WHERE swl.work_item_id = $1",
    )
    .bind(work_item_id)
    .fetch_all(&mut *tx)
    .await?;
    let mut seen_lines = std::collections::HashSet::new();
    for line in &request.lines {
        if !seen_lines.insert(line.work_line_id.clone()) {
            return Err(AppError::validation("The same order line is listed twice."));
        }
    }
    for line in &request.lines {
        let found = line_rows
            .iter()
            .find(|r| {
                r.try_get::<String, _>("id").ok().as_deref() == Some(line.work_line_id.as_str())
            })
            .ok_or_else(|| AppError::validation("That reserved stock is not on this order."))?;
        let kind: String = found.try_get("kind").map_err(|_| AppError::internal())?;
        if kind == "service" {
            return Err(AppError::validation("Services cannot be reserved."));
        }
        if kind == "device" {
            let want = line
                .device_id
                .as_deref()
                .ok_or_else(|| AppError::validation("Choose the device to reserve."))?;
            let expected: Option<String> = found
                .try_get("device_id")
                .map_err(|_| AppError::internal())?;
            if expected.as_deref() != Some(want) {
                return Err(AppError::validation(
                    "That device is not the one on the order line.",
                ));
            }
            device_ids.push(want.to_string());
        } else {
            let variant_id: String = found
                .try_get("variant_id")
                .map_err(|_| AppError::internal())?;
            variant_ids.push(variant_id);
        }
    }
    variant_ids.sort();
    variant_ids.dedup();
    device_ids.sort();
    device_ids.dedup();
    for variant_id in &variant_ids {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(format!("variant:{variant_id}"))
            .execute(&mut *tx)
            .await?;
    }
    for device_id in &device_ids {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(format!("device:{device_id}"))
            .execute(&mut *tx)
            .await?;
    }
    // The deadline was validated against transaction-start time on entry;
    // advisory locks may have waited across it, so recheck the wall clock
    // before writing a hold that would be born expired.
    let wall: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut *tx)
        .await?;
    if expires_at.is_some_and(|deadline| deadline <= wall) {
        return Err(AppError::validation("The expiry must be in the future."));
    }
    // All-or-fail validation against live ATP before writing any hold.
    struct Validated {
        work_line_id: String,
        variant_id: Option<String>,
        device_id: Option<String>,
        quantity: Decimal,
    }
    let mut validated: Vec<Validated> = Vec::with_capacity(request.lines.len());
    let mut planned: std::collections::HashMap<String, Decimal> = std::collections::HashMap::new();
    for line in &request.lines {
        let found = line_rows
            .iter()
            .find(|r| {
                r.try_get::<String, _>("id").ok().as_deref() == Some(line.work_line_id.as_str())
            })
            .ok_or_else(AppError::internal)?;
        let kind: String = found.try_get("kind").map_err(|_| AppError::internal())?;
        let ordered: Decimal = found
            .try_get("quantity")
            .map_err(|_| AppError::internal())?;
        let fulfilled: Decimal = found
            .try_get("fulfilled")
            .map_err(|_| AppError::internal())?;
        let held: Decimal = found.try_get("held").map_err(|_| AppError::internal())?;
        if kind == "device" {
            let device_id = line.device_id.clone().ok_or_else(AppError::internal)?;
            if fulfilled + held + Decimal::ONE > ordered {
                return Err(AppError::conflict(
                    "That is more than is left to reserve on this order.",
                ));
            }
            if line
                .quantity
                .as_deref()
                .is_some_and(|q| q.trim() != "1" && !q.trim().is_empty())
            {
                return Err(AppError::validation("A device is reserved one at a time."));
            }
            let status: Option<String> =
                sqlx::query_scalar("SELECT status FROM devices WHERE id = $1")
                    .bind(&device_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| AppError::validation("Device not found."))?;
            if status.as_deref() != Some("available") {
                return Err(AppError::conflict("Device is not available to reserve."));
            }
            let device_location: Option<String> =
                sqlx::query_scalar("SELECT location_id FROM devices WHERE id = $1")
                    .bind(&device_id)
                    .fetch_one(&mut *tx)
                    .await?;
            if device_location.as_deref() != Some(location_id.as_str()) {
                return Err(AppError::conflict(
                    "This device is not at the location where stock is being reserved.",
                ));
            }
            check_device_atp(&mut tx, &device_id, Some(work_item_id)).await?;
            validated.push(Validated {
                work_line_id: line.work_line_id.clone(),
                variant_id: found.try_get("variant_id").ok().flatten(),
                device_id: Some(device_id),
                quantity: Decimal::ONE,
            });
        } else {
            let quantity = parse_reserve_quantity(line.quantity.as_deref())?;
            if fulfilled + held + quantity > ordered {
                return Err(AppError::conflict(
                    "That is more than is left to reserve on this order.",
                ));
            }
            let variant_id: String = found
                .try_get("variant_id")
                .map_err(|_| AppError::internal())?;
            let already = planned.get(&variant_id).copied().unwrap_or(Decimal::ZERO);
            check_quantity_atp(&mut tx, &variant_id, &location_id, quantity, already).await?;
            // Quarantined/expired lot stock is not reservable: holds cover
            // sellable ATP only.
            if super::lots::lot_enforcing(&mut tx, &variant_id).await? {
                let sellable =
                    super::lots::sellable_quantity(&mut tx, &variant_id, &location_id).await?;
                let reserved = active_reserved_quantity(&mut tx, &variant_id, &location_id).await?;
                if quantity + already > sellable - reserved {
                    return Err(AppError::conflict(
                        "Not enough sellable stock in batches. Expired stock and stock on hold cannot be reserved.",
                    ));
                }
            }
            planned.insert(variant_id.clone(), already + quantity);
            validated.push(Validated {
                work_line_id: line.work_line_id.clone(),
                variant_id: Some(variant_id),
                device_id: None,
                quantity,
            });
        }
    }
    let mut created_ids: Vec<String> = Vec::with_capacity(validated.len());
    for item in &validated {
        let id = new_id();
        sqlx::query(
            "INSERT INTO sales_order_reservations (
                 id, work_item_id, work_line_id, variant_id, device_id, location_id,
                 quantity, status, expires_at, created_by_user_id, idempotency_key, payload_hash
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$10,$11)",
        )
        .bind(&id)
        .bind(work_item_id)
        .bind(&item.work_line_id)
        .bind(&item.variant_id)
        .bind(&item.device_id)
        .bind(&location_id)
        .bind(item.quantity)
        .bind(expires_at)
        .bind(actor_id)
        .bind(format!("{}:{id}", request.idempotency_key.trim()))
        .bind(&payload_hash)
        .execute(&mut *tx)
        .await?;
        created_ids.push(id);
    }
    // Anchor idempotency on the first row so exact replays return the order view.
    sqlx::query("UPDATE sales_order_reservations SET idempotency_key = $2 WHERE id = $1")
        .bind(&created_ids[0])
        .bind(request.idempotency_key.trim())
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'sales_work.reserve', 'sales_work_item', $3, $4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(work_item_id)
    .bind(serde_json::json!({
        "reservation_ids": created_ids,
        "location_id": location_id,
        "expires_at": expires_at.map(|v| v.to_rfc3339()),
    }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    list_reservations(pool, work_item_id).await
}

/// Reasoned manual release of one hold. Idempotent: releasing an already
/// released hold with the same reason returns it unchanged.
pub async fn release_reservation(
    pool: &PgPool,
    actor_id: &str,
    reservation_id: &str,
    request: ReleaseRequest,
) -> Result<ReservationView, AppError> {
    let reason = validate_reason(&request.reason)?;
    let mut tx = pool.begin().await?;
    super::locations::lock_location_state(&mut tx).await?;
    let row = sqlx::query("SELECT * FROM sales_order_reservations WHERE id = $1 FOR UPDATE")
        .bind(reservation_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Reserved stock not found."))?;
    let status: String = row.try_get("status").map_err(|_| AppError::internal())?;
    let work_item_id: String = row
        .try_get("work_item_id")
        .map_err(|_| AppError::internal())?;
    if status == "released" {
        let existing: String = row
            .try_get("release_reason")
            .map_err(|_| AppError::internal())?;
        if existing != reason {
            return Err(AppError::conflict(
                "This reserved stock was already released.",
            ));
        }
        tx.rollback().await?;
        return get_reservation(pool, reservation_id).await;
    }
    if status != "active" {
        return Err(AppError::conflict(
            "Only active reserved stock can be released.",
        ));
    }
    sqlx::query(
        "UPDATE sales_order_reservations
         SET status = 'released', released_by_user_id = $2, release_reason = $3,
             released_at = now(), updated_at = now() WHERE id = $1",
    )
    .bind(reservation_id)
    .bind(actor_id)
    .bind(&reason)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'sales_work.reservation_release', 'sales_work_item', $3, $4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(&work_item_id)
    .bind(serde_json::json!({"reservation_id": reservation_id, "reason": reason}))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_reservation(pool, reservation_id).await
}

/// Reasoned manual extension of one active hold. `expires_at` is optional:
/// a supplied future instant replaces the hold deadline, an empty value
/// clears it (holds carry no default TTL either way).
pub async fn extend_reservation(
    pool: &PgPool,
    actor_id: &str,
    reservation_id: &str,
    request: ExtendRequest,
) -> Result<ReservationView, AppError> {
    let reason = validate_reason(&request.reason)?;
    let expires_at = parse_optional_expires_at(request.expires_at.as_deref())?;
    let mut tx = pool.begin().await?;
    super::locations::lock_location_state(&mut tx).await?;
    expire_due_reservations(&mut tx, actor_id).await?;
    let row = sqlx::query(
        "SELECT status, work_item_id FROM sales_order_reservations WHERE id = $1 FOR UPDATE",
    )
    .bind(reservation_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Reserved stock not found."))?;
    // Revalidate under the row lock with the wall clock: this transaction
    // may have waited across the deadline, and `now()` would still read
    // the stale transaction-start time. An elapsed hold expires here
    // instead of being extended.
    let marked: u64 = sqlx::query(
        "UPDATE sales_order_reservations SET status = 'expired', updated_at = now()
         WHERE id = $1 AND status = 'active' AND expires_at <= clock_timestamp()",
    )
    .bind(reservation_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if marked > 0 {
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'sales_work.reservation_expire', 'sales_work_item', $3, $4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(
            row.try_get::<String, _>("work_item_id")
                .map_err(|_| AppError::internal())?,
        )
        .bind(serde_json::json!({"reservation_id": reservation_id}))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        return Err(AppError::conflict(
            "Only active reserved stock can be extended.",
        ));
    }
    if row
        .try_get::<String, _>("status")
        .map_err(|_| AppError::internal())?
        != "active"
    {
        return Err(AppError::conflict(
            "Only active reserved stock can be extended.",
        ));
    }
    // The new deadline was validated against transaction-start time on
    // entry; recheck it against the wall clock after the wait.
    let wall: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT clock_timestamp()")
        .fetch_one(&mut *tx)
        .await?;
    if expires_at.is_some_and(|deadline| deadline <= wall) {
        return Err(AppError::validation("The expiry must be in the future."));
    }
    let work_item_id: String = row
        .try_get("work_item_id")
        .map_err(|_| AppError::internal())?;
    sqlx::query(
        "UPDATE sales_order_reservations
         SET expires_at = $2, updated_at = now() WHERE id = $1",
    )
    .bind(reservation_id)
    .bind(expires_at)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'sales_work.reservation_extend', 'sales_work_item', $3, $4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(&work_item_id)
    .bind(serde_json::json!({
        "reservation_id": reservation_id,
        "reason": reason,
        "expires_at": expires_at.map(|v| v.to_rfc3339()),
    }))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    get_reservation(pool, reservation_id).await
}

pub async fn get_reservation(
    pool: &PgPool,
    reservation_id: &str,
) -> Result<ReservationView, AppError> {
    let row = sqlx::query(
        "SELECT r.*, l.code AS location_code FROM sales_order_reservations r
         LEFT JOIN inventory_locations l ON l.id = r.location_id
         WHERE r.id = $1",
    )
    .bind(reservation_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Reserved stock not found."))?;
    map_reservation(&row)
}

/// Atomically consume an order's own holds during fulfillment. Quantity
/// holds are consumed FIFO **at the issue location only**: fulfillment
/// issues stock at one location, so a remote hold must never be consumed
/// for it — otherwise the surviving local hold would be left backed by
/// depleted inventory. A hold larger than the fulfilled remainder is split
/// so only the unconsumed remainder stays held. Device holds consume
/// exactly by device identity (unique, and the device cannot move while
/// held because dispatch respects holds), so no location confusion applies.
pub async fn consume_for_fulfillment(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    work_item_id: &str,
    fulfillment_id: &str,
    location_id: &str,
    takes: &[(String, Option<String>, Decimal)],
) -> Result<(), AppError> {
    for (work_line_id, device_id, quantity) in takes.iter() {
        if let Some(device_id) = device_id {
            let updated = sqlx::query(
                "UPDATE sales_order_reservations SET status = 'consumed',
                     consumed_fulfillment_id = $3, consumed_at = now(), updated_at = now()
                 WHERE device_id = $1 AND work_line_id = $2 AND work_item_id = $4
                   AND status = 'active'
                   AND (expires_at IS NULL OR expires_at > clock_timestamp())",
            )
            .bind(device_id)
            .bind(work_line_id)
            .bind(fulfillment_id)
            .bind(work_item_id)
            .execute(&mut **tx)
            .await?;
            if updated.rows_affected() == 0 {
                // Unreserved fulfillment: the sale path already enforced ATP.
                continue;
            }
        } else {
            let mut remaining = *quantity;
            let holds = sqlx::query(
                "SELECT id, quantity FROM sales_order_reservations
                 WHERE work_line_id = $1 AND work_item_id = $2 AND status = 'active'
                   AND location_id = $3
                   AND (expires_at IS NULL OR expires_at > clock_timestamp())
                 ORDER BY created_at, id FOR UPDATE",
            )
            .bind(work_line_id)
            .bind(work_item_id)
            .bind(location_id)
            .fetch_all(&mut **tx)
            .await?;
            for hold in &holds {
                if remaining <= Decimal::ZERO {
                    break;
                }
                let id: String = hold.try_get("id").map_err(|_| AppError::internal())?;
                let held: Decimal = hold.try_get("quantity").map_err(|_| AppError::internal())?;
                if held <= remaining {
                    sqlx::query(
                        "UPDATE sales_order_reservations SET status = 'consumed',
                             consumed_fulfillment_id = $2, consumed_at = now(), updated_at = now()
                         WHERE id = $1",
                    )
                    .bind(&id)
                    .bind(fulfillment_id)
                    .execute(&mut **tx)
                    .await?;
                    remaining -= held;
                } else {
                    // Split: keep the unconsumed remainder held, record the
                    // consumed part as its own audited row.
                    sqlx::query(
                        "UPDATE sales_order_reservations
                         SET quantity = quantity - $2, updated_at = now() WHERE id = $1",
                    )
                    .bind(&id)
                    .bind(remaining)
                    .execute(&mut **tx)
                    .await?;
                    let source = sqlx::query(
                        "SELECT variant_id, location_id, expires_at, created_by_user_id
                         FROM sales_order_reservations WHERE id = $1",
                    )
                    .bind(&id)
                    .fetch_one(&mut **tx)
                    .await?;
                    sqlx::query(
                        "INSERT INTO sales_order_reservations (
                             id, work_item_id, work_line_id, variant_id, location_id, quantity,
                             status, consumed_fulfillment_id, consumed_at,
                             created_by_user_id, idempotency_key, payload_hash
                         ) VALUES ($1,$2,$3,$4,$5,$6,'consumed',$7,now(),$8,$9,$10)",
                    )
                    .bind(new_id())
                    .bind(work_item_id)
                    .bind(work_line_id)
                    .bind(
                        source
                            .try_get::<Option<String>, _>("variant_id")
                            .map_err(|_| AppError::internal())?,
                    )
                    .bind(
                        source
                            .try_get::<String, _>("location_id")
                            .map_err(|_| AppError::internal())?,
                    )
                    .bind(remaining)
                    .bind(fulfillment_id)
                    .bind(actor_id)
                    .bind(format!("consume:{fulfillment_id}:{id}"))
                    .bind(hash_payload(
                        &serde_json::json!({"consume": fulfillment_id, "from": id}),
                    ))
                    .execute(&mut **tx)
                    .await?;
                    remaining = Decimal::ZERO;
                }
            }
        }
    }
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, 'sales_work.reservation_consume', 'sales_work_item', $3, $4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(work_item_id)
    .bind(serde_json::json!({"fulfillment_id": fulfillment_id}))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Reconcile holds left in excess of remaining order demand after a
/// fulfillment. Consumption is scoped to the issue location, so a remote
/// hold can outlive the demand it was backing (e.g. five units held at a
/// branch while five unreserved current-shop units fulfill the whole
/// order). For each fulfilled line, active holds beyond the remaining
/// demand are released atomically, remote-location holds first, with an
/// audited reason — they never linger as phantom ATP blocks. Device
/// lines cannot go surplus (exact identity, quantity one), so only
/// quantity holds are considered.
pub async fn reconcile_surplus_holds(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    work_item_id: &str,
    fulfillment_id: &str,
    issue_location_id: &str,
    work_line_ids: &[String],
) -> Result<i64, AppError> {
    let mut released = 0i64;
    for work_line_id in work_line_ids {
        let line = sqlx::query(
            "SELECT kind, quantity FROM sales_work_lines WHERE id = $1 AND work_item_id = $2",
        )
        .bind(work_line_id)
        .bind(work_item_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(AppError::internal)?;
        if line
            .try_get::<String, _>("kind")
            .map_err(|_| AppError::internal())?
            != "accessory"
        {
            continue;
        }
        let ordered: Decimal = line.try_get("quantity").map_err(|_| AppError::internal())?;
        let fulfilled: Option<Decimal> = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity), 0) FROM sales_work_fulfillment_lines
             WHERE work_line_id = $1",
        )
        .bind(work_line_id)
        .fetch_one(&mut **tx)
        .await?;
        let remaining = (ordered - fulfilled.unwrap_or(Decimal::ZERO)).max(Decimal::ZERO);
        let holds = sqlx::query(
            "SELECT id, location_id, quantity FROM sales_order_reservations
             WHERE work_line_id = $1 AND work_item_id = $2 AND status = 'active'
               AND (expires_at IS NULL OR expires_at > clock_timestamp())
             ORDER BY CASE WHEN location_id <> $3 THEN 0 ELSE 1 END, created_at, id
             FOR UPDATE",
        )
        .bind(work_line_id)
        .bind(work_item_id)
        .bind(issue_location_id)
        .fetch_all(&mut **tx)
        .await?;
        let total: Decimal = holds
            .iter()
            .map(|r| r.try_get::<Decimal, _>("quantity"))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| AppError::internal())?
            .into_iter()
            .sum();
        let mut surplus = (total - remaining).max(Decimal::ZERO);
        for hold in &holds {
            if surplus <= Decimal::ZERO {
                break;
            }
            let id: String = hold.try_get("id").map_err(|_| AppError::internal())?;
            let held: Decimal = hold.try_get("quantity").map_err(|_| AppError::internal())?;
            let release_qty = surplus.min(held);
            if release_qty >= held {
                sqlx::query(
                    "UPDATE sales_order_reservations
                     SET status = 'released', released_by_user_id = $2,
                         release_reason = 'fulfilled order demand covers held quantity',
                         released_at = now(), updated_at = now() WHERE id = $1",
                )
                .bind(&id)
                .bind(actor_id)
                .execute(&mut **tx)
                .await?;
            } else {
                sqlx::query(
                    "UPDATE sales_order_reservations
                     SET quantity = quantity - $2, updated_at = now() WHERE id = $1",
                )
                .bind(&id)
                .bind(release_qty)
                .execute(&mut **tx)
                .await?;
                let source = sqlx::query(
                    "SELECT variant_id, location_id, expires_at, created_by_user_id
                     FROM sales_order_reservations WHERE id = $1",
                )
                .bind(&id)
                .fetch_one(&mut **tx)
                .await?;
                sqlx::query(
                    "INSERT INTO sales_order_reservations (
                         id, work_item_id, work_line_id, variant_id, location_id, quantity,
                         status, released_by_user_id, release_reason, released_at,
                         created_by_user_id, idempotency_key, payload_hash
                     ) VALUES ($1,$2,$3,$4,$5,$6,'released',$7,
                         'fulfilled order demand covers held quantity',now(),$8,$9,$10)",
                )
                .bind(new_id())
                .bind(work_item_id)
                .bind(work_line_id)
                .bind(
                    source
                        .try_get::<Option<String>, _>("variant_id")
                        .map_err(|_| AppError::internal())?,
                )
                .bind(
                    source
                        .try_get::<String, _>("location_id")
                        .map_err(|_| AppError::internal())?,
                )
                .bind(release_qty)
                .bind(actor_id)
                .bind(actor_id)
                // Split audit rows are keyed by fulfillment identity: the
                // same hold can split again on a later partial
                // fulfillment, and reusing one key would violate the
                // per-actor idempotency unique constraint and abort it.
                .bind(format!("reconcile:{fulfillment_id}:{id}"))
                .bind(hash_payload(
                    &serde_json::json!({"reconcile": work_line_id, "from": id}),
                ))
                .execute(&mut **tx)
                .await?;
            }
            surplus -= release_qty;
            released += 1;
        }
    }
    if released > 0 {
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'sales_work.reservation_reconcile', 'sales_work_item', $3, $4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(work_item_id)
        .bind(serde_json::json!({"released_holds": released}))
        .execute(&mut **tx)
        .await?;
    }
    Ok(released)
}

/// Order cancellation releases only that order's active holds, atomically
/// with the status change. Cashier cancellation authority is unchanged and
/// grants no general reservation-release power.
pub async fn release_order_holds(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    work_item_id: &str,
    reason: &str,
) -> Result<i64, AppError> {
    let rows = sqlx::query(
        "SELECT id FROM sales_order_reservations
         WHERE work_item_id = $1 AND status = 'active' FOR UPDATE",
    )
    .bind(work_item_id)
    .fetch_all(&mut **tx)
    .await?;
    let count = rows.len() as i64;
    for row in &rows {
        let id: String = row.try_get("id").map_err(|_| AppError::internal())?;
        sqlx::query(
            "UPDATE sales_order_reservations
             SET status = 'released', released_by_user_id = $2, release_reason = $3,
                 released_at = now(), updated_at = now() WHERE id = $1",
        )
        .bind(&id)
        .bind(actor_id)
        .bind(reason)
        .execute(&mut **tx)
        .await?;
    }
    if count > 0 {
        sqlx::query(
            "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
             VALUES ($1, $2, 'sales_work.reservation_release', 'sales_work_item', $3, $4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(work_item_id)
        .bind(serde_json::json!({"reason": reason, "released": count}))
        .execute(&mut **tx)
        .await?;
    }
    Ok(count)
}

/// Periodic server-job entry point: sweep expired holds with audit facts.
/// Idempotent; safe to run concurrently (rows are SKIP LOCKED).
pub async fn sweep_expired(pool: &PgPool, actor_id: &str) -> Result<i64, AppError> {
    let mut tx = pool.begin().await?;
    let count = expire_due_reservations(&mut tx, actor_id).await?;
    tx.commit().await?;
    Ok(count)
}

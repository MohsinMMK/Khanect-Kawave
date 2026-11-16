use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_quantity, quantity_string, round_money};

use super::adjustments::{TRANSIT_LOCATION_ID, load_selectable_location, normalize_reason};
use super::cost::accessory_issue_value;
use super::ledger::{
    LedgerPost, account_by_purpose, credit, debit, hash_payload, lock_idempotency, post_ledger,
    record_idempotency, require_idempotency_key,
};

// Same-business internal transfers (T2=A). Business ownership continues in
// transit; transit stock is unavailable for sale or reservation because sale
// and reservation paths only touch available stock at selectable locations.
// Value moves source -> TRANSIT -> destination at the exact carried source
// issue value; destination averages absorb the carried value with no
// historical recosting. Received legs are final: moving stock back needs a
// new reverse-direction transfer. Only transit loss posts GL (dedicated
// inventory-loss expense, owner-only with reason).
//
// Lock order everywhere: location state -> transfer row -> variants sorted
// -> devices -> open period (loss leg only, inside post_ledger).

/// Same cap as every other idempotency key (`require_idempotency_key`).
const MAX_IDEMPOTENCY_KEY_LEN: usize = 80;

#[derive(Debug, Serialize)]
pub struct TransferLineView {
    pub id: String,
    pub variant_id: String,
    pub device_id: Option<String>,
    pub requested_quantity: String,
    pub dispatched_quantity: String,
    pub received_quantity: String,
    pub returned_quantity: String,
    pub lost_quantity: String,
    pub carried_unit_cost: String,
    pub carried_value: String,
}

#[derive(Debug, Serialize)]
pub struct TransferView {
    pub id: String,
    pub source_location_id: String,
    pub dest_location_id: String,
    pub status: String,
    pub note: String,
    pub lines: Vec<TransferLineView>,
    pub created_at: String,
    pub updated_at: String,
    pub dispatched_at: Option<String>,
    pub completed_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TransferLineInput {
    pub variant_id: String,
    pub device_id: Option<String>,
    pub quantity: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateTransfer {
    pub source_location_id: String,
    pub dest_location_id: String,
    pub note: Option<String>,
    pub idempotency_key: Option<String>,
    pub lines: Vec<TransferLineInput>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct TransferLegInput {
    pub variant_id: String,
    pub device_id: Option<String>,
    pub quantity: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransferAction {
    pub idempotency_key: String,
    pub lines: Option<Vec<TransferLegInput>>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TransferLossRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub reason_code: String,
    pub note: Option<String>,
    pub lines: Option<Vec<TransferLegInput>>,
}

fn opt_time(value: Option<DateTime<Utc>>) -> Option<String> {
    value.map(|v| v.to_rfc3339())
}

/// Complete request fingerprint for stock-only legs: transfer, action, and
/// normalized legs. A reused key with different quantities, lines, action,
/// or transfer must mismatch instead of replaying another request's result.
fn action_fingerprint(transfer_id: &str, action: &str, legs: &[LegRequest]) -> String {
    hash_payload(&serde_json::json!({
        "transfer_id": transfer_id,
        "action": action,
        "legs": legs.iter().map(|leg| serde_json::json!({
            "variant_id": leg.variant_id,
            "device_id": leg.device_id,
            "quantity": quantity_string(leg.qty),
        })).collect::<Vec<_>>(),
    }))
}

pub async fn create_transfer(
    pool: &PgPool,
    actor_id: &str,
    request: CreateTransfer,
) -> Result<TransferView, AppError> {
    let note = request.note.unwrap_or_default().trim().to_string();
    if note.chars().count() > 500 {
        return Err(AppError::validation(
            "Note must be 500 characters or fewer.",
        ));
    }
    if request.lines.is_empty() || request.lines.len() > 200 {
        return Err(AppError::validation("Add between 1 and 200 lines."));
    }
    let mut tx = pool.begin().await?;
    super::locations::lock_location_state(&mut tx).await?;
    let (source, _) = load_selectable_location(&mut tx, request.source_location_id.trim()).await?;
    let (dest, _) = load_selectable_location(&mut tx, request.dest_location_id.trim()).await?;
    if source == dest {
        return Err(AppError::validation(
            "The sending and receiving locations must be different.",
        ));
    }
    if let Some(key) = request
        .idempotency_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty())
    {
        if key.len() > MAX_IDEMPOTENCY_KEY_LEN {
            return Err(AppError::validation(
                "Something went wrong with this request. Reload the page and try again.",
            ));
        }
        let existing: Option<(String, String, String, String, Option<String>)> = sqlx::query_as(
            "SELECT id, source_location_id, dest_location_id, note, created_by_user_id
             FROM inventory_transfers WHERE idempotency_key = $1",
        )
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((id, stored_source, stored_dest, stored_note, stored_actor)) = existing {
            // The key column is unique across users, so a replay by someone
            // else must not return (or reveal) another person's transfer.
            if stored_actor.as_deref() != Some(actor_id) {
                return Err(AppError::conflict(
                    "This transfer was already saved with different details. Start a new one.",
                ));
            }
            // Same key with a different route or note is a payload mismatch.
            // Line-level comparison happens below after normalization; the
            // route/note fast path rejects the common mismatch early.
            if stored_source != source || stored_dest != dest || stored_note != note {
                return Err(AppError::idempotency_mismatch());
            }
            let stored_lines: Vec<(String, Option<String>, Decimal)> = sqlx::query_as(
                "SELECT variant_id, device_id, requested_quantity
                 FROM inventory_transfer_lines WHERE transfer_id = $1
                 ORDER BY variant_id, device_id NULLS FIRST",
            )
            .bind(&id)
            .fetch_all(&mut *tx)
            .await?;
            let mut requested: Vec<(String, Option<String>, Decimal)> = Vec::new();
            for line in &request.lines {
                let qty = parse_quantity(&line.quantity).map_err(|_| {
                    AppError::validation("The quantity can have at most 4 decimal places.")
                })?;
                requested.push((
                    line.variant_id.trim().to_string(),
                    line.device_id.as_deref().map(|v| v.trim().to_string()),
                    qty,
                ));
            }
            requested.sort();
            let mut stored_sorted = stored_lines;
            stored_sorted.sort();
            if stored_sorted != requested {
                return Err(AppError::idempotency_mismatch());
            }
            tx.rollback().await?;
            return load_transfer(pool, &id).await;
        }
    }
    let mut normalized = Vec::with_capacity(request.lines.len());
    for line in &request.lines {
        let qty = parse_quantity(&line.quantity)
            .map_err(|_| AppError::validation("The quantity can have at most 4 decimal places."))?;
        if qty <= Decimal::ZERO {
            return Err(AppError::validation("Enter a quantity above zero."));
        }
        let variant_id = line.variant_id.trim().to_string();
        let device_id = line.device_id.as_deref().map(|v| v.trim().to_string());
        let row = sqlx::query("SELECT tracking_mode FROM variants WHERE id = $1")
            .bind(&variant_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::validation("Item not found."))?;
        let tracking: String = row.try_get("tracking_mode")?;
        match (tracking.as_str(), device_id.as_deref()) {
            ("quantity", None) => {}
            ("quantity", Some(_)) => {
                return Err(AppError::validation(
                    "Accessories are transferred by quantity, not by device.",
                ));
            }
            ("serialized", Some(device_id)) => {
                if qty != Decimal::ONE {
                    return Err(AppError::validation(
                        "Devices are transferred one at a time.",
                    ));
                }
                let device = sqlx::query("SELECT variant_id FROM devices WHERE id = $1")
                    .bind(device_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| AppError::validation("Device not found."))?;
                if device.try_get::<String, _>("variant_id")? != variant_id {
                    return Err(AppError::validation(
                        "This device is not part of the selected item.",
                    ));
                }
            }
            ("serialized", None) => {
                return Err(AppError::validation(
                    "Choose the specific device to transfer.",
                ));
            }
            _ => {
                return Err(AppError::validation(
                    "This item's tracking setting is not recognised. Check the product.",
                ));
            }
        }
        normalized.push((variant_id, device_id, qty));
    }
    normalized.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    let mut seen = std::collections::BTreeSet::new();
    for (variant_id, device_id, _) in &normalized {
        let key = format!("{variant_id}~{}", device_id.as_deref().unwrap_or(""));
        if !seen.insert(key) {
            return Err(AppError::validation("The same line is listed twice."));
        }
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO inventory_transfers (
            id, source_location_id, dest_location_id, note,
            idempotency_key, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&id)
    .bind(&source)
    .bind(&dest)
    .bind(&note)
    .bind(
        request
            .idempotency_key
            .as_deref()
            .map(str::trim)
            .filter(|k| !k.is_empty()),
    )
    .bind(actor_id)
    .execute(&mut *tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => AppError::conflict(
            "This transfer was already saved with different details. Start a new one.",
        ),
        _ => AppError::from(error),
    })?;
    for (variant_id, device_id, qty) in &normalized {
        sqlx::query(
            "INSERT INTO inventory_transfer_lines (
                id, transfer_id, variant_id, device_id, requested_quantity
             ) VALUES ($1,$2,$3,$4,$5)",
        )
        .bind(new_id())
        .bind(&id)
        .bind(variant_id)
        .bind(device_id.as_deref())
        .bind(qty)
        .execute(&mut *tx)
        .await?;
    }
    write_transfer_audit(
        &mut tx,
        actor_id,
        "inventory_transfer.create",
        &id,
        serde_json::json!({
            "source_location_id": source, "dest_location_id": dest, "lines": normalized.len(),
        }),
    )
    .await?;
    tx.commit().await?;
    load_transfer(pool, &id).await
}

pub async fn cancel_transfer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
) -> Result<TransferView, AppError> {
    let mut tx = pool.begin().await?;
    super::locations::lock_location_state(&mut tx).await?;
    let status: String =
        sqlx::query_scalar("SELECT status FROM inventory_transfers WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Transfer not found."))?;
    if status != "draft" {
        return Err(AppError::conflict("Only draft transfers can be cancelled."));
    }
    sqlx::query(
        "UPDATE inventory_transfers SET status = 'cancelled', updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    write_transfer_audit(
        &mut tx,
        actor_id,
        "inventory_transfer.cancel",
        id,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    load_transfer(pool, id).await
}

pub async fn dispatch_transfer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: TransferAction,
) -> Result<TransferView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    if request.lines.is_some() {
        return Err(AppError::validation(
            "A transfer is sent in full. Remove the lines you do not want to send.",
        ));
    }
    // Replay is checked before lifecycle validation so retrying a successful
    // final dispatch returns its idempotent result instead of a conflict.
    let dispatch_fingerprint = action_fingerprint(id, "dispatch", &[]);
    let mut tx = pool.begin().await?;
    if replay_action(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        id,
        "dispatch",
        &dispatch_fingerprint,
    )
    .await?
    {
        tx.commit().await?;
        return load_transfer(pool, id).await;
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = sqlx::query(
        "SELECT source_location_id, dest_location_id, status
         FROM inventory_transfers WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Transfer not found."))?;
    if header.try_get::<String, _>("status")? != "draft" {
        return Err(AppError::conflict("Only draft transfers can be sent."));
    }
    // Revalidate both endpoints under the location lock: either may have
    // been deactivated after draft creation, and legs must never create
    // stock at an inactive location.
    let source: String = header.try_get("source_location_id")?;
    let dest: String = header.try_get("dest_location_id")?;
    load_selectable_location(&mut tx, &source).await?;
    load_selectable_location(&mut tx, &dest).await?;
    let lines = sqlx::query(
        "SELECT id, variant_id, device_id, requested_quantity
         FROM inventory_transfer_lines WHERE transfer_id = $1 ORDER BY variant_id",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let occurred_at = Utc::now();
    for line in &lines {
        super::stock::lock_variant(&mut tx, &line.try_get::<String, _>("variant_id")?).await?;
    }
    for line in &lines {
        let line_id: String = line.try_get("id")?;
        let variant_id: String = line.try_get("variant_id")?;
        let device_id: Option<String> = line.try_get("device_id")?;
        let requested: Decimal = line.try_get("requested_quantity")?;
        match device_id {
            None => {
                let (qty, value, avg) =
                    super::stock::accessory_on_hand(&mut tx, &variant_id, &source).await?;
                if requested > qty {
                    return Err(AppError::conflict("Not enough stock to send."));
                }
                // R1=A: dispatch respects other orders' holds at source.
                super::reservations::expire_due_reservations(&mut tx, actor_id).await?;
                super::reservations::check_quantity_atp(
                    &mut tx,
                    &variant_id,
                    &source,
                    requested,
                    Decimal::ZERO,
                )
                .await
                .map_err(|_| {
                    AppError::conflict(
                        "Not enough free stock to send. Some is reserved for orders.",
                    )
                })?;
                // Quarantined/expired stock cannot be dispatched even after
                // opt-out: the NULL-lot marker is location-scoped and would
                // otherwise be laundered into sellable destination stock.
                if super::lots::lot_enforcing(&mut tx, &variant_id).await? {
                    let sellable =
                        super::lots::sellable_quantity(&mut tx, &variant_id, &source).await?;
                    // Holds cover sellable ATP only: dispatching sellable
                    // stock backing another order's hold must fail even when
                    // physical ATP still covers the request.
                    let reserved = super::reservations::active_reserved_quantity(
                        &mut tx,
                        &variant_id,
                        &source,
                    )
                    .await?;
                    if requested > sellable - reserved {
                        return Err(AppError::conflict(
                            "Not enough sellable stock in batches to send. Stock that is expired, on hold or reserved cannot be sent.",
                        ));
                    }
                }
                let issued = accessory_issue_value(requested, qty, value, avg)
                    .map_err(|_| AppError::conflict("Not enough stock to send."))?;
                let unit = round_money(issued / requested);
                // Source issue then transit receipt at the exact carried value.
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &variant_id,
                    None,
                    -requested,
                    unit,
                    -issued,
                    "adjustment",
                    actor_id,
                    &source,
                    "transfer_dispatch",
                )
                .await?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &variant_id,
                    None,
                    requested,
                    unit,
                    issued,
                    "adjustment",
                    actor_id,
                    TRANSIT_LOCATION_ID,
                    "transfer_dispatch",
                )
                .await?;
                // Dispatch-time provenance: identified units taken FEFO plus
                // any untracked/legacy remainder. The remainder budget lets
                // later settlement honor this state even if tracking is
                // re-enabled before receipt/return/loss.
                let taken = super::lots::move_lots_fefo(
                    &mut tx,
                    &variant_id,
                    &source,
                    TRANSIT_LOCATION_ID,
                    requested,
                    "transfer_dispatch",
                    Some(id),
                    actor_id,
                )
                .await?;
                let taken_total: Decimal = taken.iter().map(|(_, qty)| *qty).sum();
                let legacy_remainder = (requested - taken_total).max(Decimal::ZERO);
                sqlx::query(
                    "UPDATE inventory_transfer_lines
                     SET dispatched_quantity = $2, carried_unit_cost = $3, carried_value = $4,
                         lot_legacy_remaining = $5
                     WHERE id = $1",
                )
                .bind(&line_id)
                .bind(requested)
                .bind(unit)
                .bind(issued)
                .bind(legacy_remainder)
                .execute(&mut *tx)
                .await?;
            }
            Some(device_id) => {
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut *tx)
                    .await?;
                let device = sqlx::query(
                    "SELECT status, current_cost, location_id
                     FROM devices WHERE id = $1 FOR UPDATE",
                )
                .bind(&device_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| AppError::validation("Device not found."))?;
                let status: String = device.try_get("status")?;
                // Receipt and return restore `available`, which would silently
                // clear a quality hold. Staff must release the hold first.
                if status == "return_hold" {
                    return Err(AppError::conflict(
                        "This device is awaiting inspection after a return. Release it for sale first, then move it.",
                    ));
                }
                if status != "available" {
                    return Err(AppError::conflict("This device is not in stock to send."));
                }
                if device
                    .try_get::<Option<String>, _>("location_id")?
                    .as_deref()
                    != Some(source.as_str())
                {
                    return Err(AppError::conflict(
                        "This device is not at the sending location.",
                    ));
                }
                // R1=A: dispatch respects other orders' device holds.
                super::reservations::check_device_atp(&mut tx, &device_id, None).await?;
                let cost: Decimal = device.try_get("current_cost")?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &variant_id,
                    Some(&device_id),
                    -Decimal::ONE,
                    cost,
                    -cost,
                    "adjustment",
                    actor_id,
                    &source,
                    "transfer_dispatch",
                )
                .await?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &variant_id,
                    Some(&device_id),
                    Decimal::ONE,
                    cost,
                    cost,
                    "adjustment",
                    actor_id,
                    TRANSIT_LOCATION_ID,
                    "transfer_dispatch",
                )
                .await?;
                sqlx::query(
                    "UPDATE devices SET status = 'in_transit', location_id = $2,
                            location_provenance = 'transfer_dispatch', updated_at = now()
                     WHERE id = $1",
                )
                .bind(&device_id)
                .bind(TRANSIT_LOCATION_ID)
                .execute(&mut *tx)
                .await?;
                sqlx::query(
                    "UPDATE inventory_transfer_lines
                     SET dispatched_quantity = 1, carried_unit_cost = $2, carried_value = $2
                     WHERE id = $1",
                )
                .bind(&line_id)
                .bind(cost)
                .execute(&mut *tx)
                .await?;
            }
        }
    }
    sqlx::query(
        "UPDATE inventory_transfers
         SET status = 'dispatched', dispatched_at = now(), updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    record_action(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        id,
        "dispatch",
        &dispatch_fingerprint,
    )
    .await?;
    write_transfer_audit(
        &mut tx,
        actor_id,
        "inventory_transfer.dispatch",
        id,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    load_transfer(pool, id).await
}

struct LegRequest {
    variant_id: String,
    device_id: Option<String>,
    qty: Decimal,
}

fn normalize_legs(lines: Option<Vec<TransferLegInput>>) -> Result<Vec<LegRequest>, AppError> {
    let lines = lines
        .filter(|v| !v.is_empty())
        .ok_or_else(|| AppError::validation("Choose at least one line."))?;
    if lines.len() > 200 {
        return Err(AppError::validation(
            "A transfer can have at most 200 lines.",
        ));
    }
    let mut out = Vec::with_capacity(lines.len());
    for line in &lines {
        let qty = parse_quantity(&line.quantity)
            .map_err(|_| AppError::validation("The quantity can have at most 4 decimal places."))?;
        if qty <= Decimal::ZERO {
            return Err(AppError::validation("Enter a quantity above zero."));
        }
        if line.device_id.is_some() && qty != Decimal::ONE {
            return Err(AppError::validation(
                "Devices are transferred one at a time.",
            ));
        }
        out.push(LegRequest {
            variant_id: line.variant_id.trim().to_string(),
            device_id: line.device_id.as_deref().map(|v| v.trim().to_string()),
            qty,
        });
    }
    out.sort_by(|a, b| {
        a.variant_id
            .cmp(&b.variant_id)
            .then(a.device_id.cmp(&b.device_id))
    });
    let mut seen = std::collections::BTreeSet::new();
    for leg in &out {
        let key = format!(
            "{}~{}",
            leg.variant_id,
            leg.device_id.as_deref().unwrap_or("")
        );
        if !seen.insert(key) {
            return Err(AppError::validation("The same line is listed twice."));
        }
    }
    Ok(out)
}

struct StoredLine {
    id: String,
    variant_id: String,
    dispatched: Decimal,
    received: Decimal,
    returned: Decimal,
    lost: Decimal,
    carried_value: Decimal,
    received_value: Decimal,
    returned_value: Decimal,
    lost_value: Decimal,
}

async fn load_stored_lines(
    tx: &mut Transaction<'_, Postgres>,
    transfer_id: &str,
) -> Result<Vec<(StoredLine, Option<String>)>, AppError> {
    let rows = sqlx::query(
        "SELECT id, variant_id, device_id, dispatched_quantity, received_quantity,
                returned_quantity, lost_quantity, carried_value,
                received_value, returned_value, lost_value
         FROM inventory_transfer_lines WHERE transfer_id = $1 ORDER BY variant_id",
    )
    .bind(transfer_id)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok((
                StoredLine {
                    id: row.try_get("id")?,
                    variant_id: row.try_get("variant_id")?,
                    dispatched: row.try_get("dispatched_quantity")?,
                    received: row.try_get("received_quantity")?,
                    returned: row.try_get("returned_quantity")?,
                    lost: row.try_get("lost_quantity")?,
                    carried_value: row.try_get("carried_value")?,
                    received_value: row.try_get("received_value")?,
                    returned_value: row.try_get("returned_value")?,
                    lost_value: row.try_get("lost_value")?,
                },
                row.try_get("device_id")?,
            ))
        })
        .collect()
}

/// Exact remaining-value allocation for a partial leg. The leg settles
/// against carried value not yet settled by any prior receipt, return, or
/// loss leg, so mixed orderings conserve value exactly and the final leg
/// exhausts residual cents. Never multiplies by the rounded carried unit
/// cost: tiny pools (e.g. 3 units worth QAR0.02) would otherwise over-allocate
/// and drive the final settlement negative.
fn allocate_leg_value(line: &StoredLine, qty: Decimal) -> Decimal {
    let settled_qty = line.received + line.returned + line.lost;
    let settled_value = line.received_value + line.returned_value + line.lost_value;
    let remaining_qty = line.dispatched - settled_qty;
    let remaining_value = line.carried_value - settled_value;
    if qty >= remaining_qty {
        return remaining_value;
    }
    if remaining_qty <= Decimal::ZERO {
        return Decimal::ZERO;
    }
    round_money(remaining_value * qty / remaining_qty)
}

pub async fn receive_transfer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: TransferAction,
) -> Result<TransferView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let legs = normalize_legs(request.lines)?;
    // Replay precedes lifecycle validation so a retried successful final
    // leg returns its idempotent result instead of a terminal conflict.
    let receive_fingerprint = action_fingerprint(id, "receive", &legs);
    let mut tx = pool.begin().await?;
    if replay_action(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        id,
        "receive",
        &receive_fingerprint,
    )
    .await?
    {
        tx.commit().await?;
        return load_transfer(pool, id).await;
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = sqlx::query(
        "SELECT dest_location_id, status FROM inventory_transfers WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Transfer not found."))?;
    // The destination may have been deactivated after dispatch (empty
    // locations stay deactivatable); never receipt stock into it.
    let dest: String = header.try_get("dest_location_id")?;
    load_selectable_location(&mut tx, &dest).await?;
    match header.try_get::<String, _>("status")?.as_str() {
        "dispatched" | "partially_received" => {}
        "draft" => return Err(AppError::conflict("This transfer has not been sent yet.")),
        _ => {
            return Err(AppError::conflict(
                "Received stock cannot be changed. Make a new transfer in the other direction.",
            ));
        }
    }
    let stored = load_stored_lines(&mut tx, id).await?;
    // Ordering lock only: stock already dispatched must be able to land,
    // come back or be written off even if the item was made inactive since.
    for leg in &legs {
        super::stock::lock_variant_any_status(&mut tx, &leg.variant_id).await?;
    }
    let occurred_at = Utc::now();
    for leg in &legs {
        let (line, device_id) = stored
            .iter()
            .find(|(line, device_id)| {
                line.variant_id == leg.variant_id && *device_id == leg.device_id
            })
            .ok_or_else(|| AppError::validation("That line is not on this transfer."))?;
        let in_transit = line.dispatched - line.received - line.returned - line.lost;
        if leg.qty > in_transit {
            return Err(AppError::conflict("That is more than is still on its way."));
        }
        match (&leg.device_id, device_id) {
            (None, None) => {
                // Transit balance guard: no negative/duplicate transit stock.
                let (t_qty, _, _) =
                    super::stock::accessory_on_hand(&mut tx, &leg.variant_id, TRANSIT_LOCATION_ID)
                        .await?;
                if leg.qty > t_qty {
                    return Err(AppError::conflict("Not enough stock is on its way."));
                }
                let value = allocate_leg_value(line, leg.qty);
                let unit = if leg.qty.is_zero() {
                    Decimal::ZERO
                } else {
                    round_money(value / leg.qty)
                };
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    None,
                    -leg.qty,
                    unit,
                    -value,
                    "adjustment",
                    actor_id,
                    TRANSIT_LOCATION_ID,
                    "transfer_receipt",
                )
                .await?;
                // Receipt adds the carried value into the destination average
                // (moving_weighted_average inside receive_accessory_with_value).
                super::stock::receive_accessory_value_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    leg.qty,
                    unit,
                    value,
                    actor_id,
                    &dest,
                    "transfer_receipt",
                )
                .await
                .map_err(|_| AppError::validation("Enter a valid quantity received."))?;
                // Transfer-scoped identity: only this transfer's dispatched
                // lots move, including lots that expired after dispatch
                // (non-sale movement; expiry quarantine is preserved).
                super::lots::move_transfer_lots(
                    &mut tx,
                    &leg.variant_id,
                    TRANSIT_LOCATION_ID,
                    Some(&dest),
                    leg.qty,
                    "transfer_receipt",
                    None,
                    id,
                    actor_id,
                    true,
                )
                .await?;
                sqlx::query(
                    "UPDATE inventory_transfer_lines
                     SET received_quantity = received_quantity + $2,
                         received_value = received_value + $3
                     WHERE id = $1",
                )
                .bind(&line.id)
                .bind(leg.qty)
                .bind(value)
                .execute(&mut *tx)
                .await?;
            }
            (Some(device_id), Some(_)) => {
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut *tx)
                    .await?;
                let device = sqlx::query(
                    "SELECT status, current_cost, location_id
                     FROM devices WHERE id = $1 FOR UPDATE",
                )
                .bind(device_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| AppError::validation("Device not found."))?;
                if device.try_get::<String, _>("status")? != "in_transit" {
                    return Err(AppError::conflict(
                        "This device is not on its way between locations.",
                    ));
                }
                if device
                    .try_get::<Option<String>, _>("location_id")?
                    .as_deref()
                    != Some(TRANSIT_LOCATION_ID)
                {
                    return Err(AppError::conflict(
                        "This device is not on its way between locations.",
                    ));
                }
                let cost: Decimal = device.try_get("current_cost")?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    Some(device_id),
                    -Decimal::ONE,
                    cost,
                    -cost,
                    "adjustment",
                    actor_id,
                    TRANSIT_LOCATION_ID,
                    "transfer_receipt",
                )
                .await?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    Some(device_id),
                    Decimal::ONE,
                    cost,
                    cost,
                    "adjustment",
                    actor_id,
                    &dest,
                    "transfer_receipt",
                )
                .await?;
                sqlx::query(
                    "UPDATE devices SET status = 'available', location_id = $2,
                            location_provenance = 'transfer_receipt', updated_at = now()
                     WHERE id = $1",
                )
                .bind(device_id)
                .bind(&dest)
                .execute(&mut *tx)
                .await?;
                sqlx::query(
                    "UPDATE inventory_transfer_lines
                     SET received_quantity = 1, received_value = carried_value WHERE id = $1",
                )
                .bind(&line.id)
                .execute(&mut *tx)
                .await?;
            }
            _ => {
                return Err(AppError::validation(
                    "That line does not match the transfer. Reload and try again.",
                ));
            }
        }
    }
    advance_transfer_status(&mut tx, id).await?;
    record_action(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        id,
        "receive",
        &receive_fingerprint,
    )
    .await?;
    write_transfer_audit(
        &mut tx,
        actor_id,
        "inventory_transfer.receive",
        id,
        serde_json::json!({
            "lines": legs.len(),
        }),
    )
    .await?;
    tx.commit().await?;
    load_transfer(pool, id).await
}

pub async fn return_transfer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: TransferAction,
) -> Result<TransferView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let legs = normalize_legs(request.lines)?;
    let return_fingerprint = action_fingerprint(id, "return", &legs);
    let mut tx = pool.begin().await?;
    if replay_action(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        id,
        "return",
        &return_fingerprint,
    )
    .await?
    {
        tx.commit().await?;
        return load_transfer(pool, id).await;
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = sqlx::query(
        "SELECT source_location_id, status FROM inventory_transfers WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Transfer not found."))?;
    // Returns land back in the source pool, so the source gets the same
    // eligibility recheck as a receipt destination.
    let source: String = header.try_get("source_location_id")?;
    load_selectable_location(&mut tx, &source).await?;
    match header.try_get::<String, _>("status")?.as_str() {
        "dispatched" | "partially_received" => {}
        "draft" => return Err(AppError::conflict("This transfer has not been sent yet.")),
        _ => {
            return Err(AppError::conflict(
                "Received stock cannot be changed. Make a new transfer in the other direction.",
            ));
        }
    }
    let stored = load_stored_lines(&mut tx, id).await?;
    // Ordering lock only: stock already dispatched must be able to land,
    // come back or be written off even if the item was made inactive since.
    for leg in &legs {
        super::stock::lock_variant_any_status(&mut tx, &leg.variant_id).await?;
    }
    let occurred_at = Utc::now();
    for leg in &legs {
        let (line, device_id) = stored
            .iter()
            .find(|(line, device_id)| {
                line.variant_id == leg.variant_id && *device_id == leg.device_id
            })
            .ok_or_else(|| AppError::validation("That line is not on this transfer."))?;
        let in_transit = line.dispatched - line.received - line.returned - line.lost;
        if leg.qty > in_transit {
            return Err(AppError::conflict("That is more than is still on its way."));
        }
        match (&leg.device_id, device_id) {
            (None, None) => {
                let (t_qty, _, _) =
                    super::stock::accessory_on_hand(&mut tx, &leg.variant_id, TRANSIT_LOCATION_ID)
                        .await?;
                if leg.qty > t_qty {
                    return Err(AppError::conflict("Not enough stock is on its way."));
                }
                let value = allocate_leg_value(line, leg.qty);
                let unit = if leg.qty.is_zero() {
                    Decimal::ZERO
                } else {
                    round_money(value / leg.qty)
                };
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    None,
                    -leg.qty,
                    unit,
                    -value,
                    "adjustment",
                    actor_id,
                    TRANSIT_LOCATION_ID,
                    "transfer_return",
                )
                .await?;
                // Returns re-enter the source average at carried value.
                super::stock::receive_accessory_value_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    leg.qty,
                    unit,
                    value,
                    actor_id,
                    &source,
                    "transfer_return",
                )
                .await
                .map_err(|_| AppError::validation("Enter a valid quantity returned."))?;
                super::lots::move_transfer_lots(
                    &mut tx,
                    &leg.variant_id,
                    TRANSIT_LOCATION_ID,
                    Some(&source),
                    leg.qty,
                    "transfer_return",
                    None,
                    id,
                    actor_id,
                    true,
                )
                .await?;
                sqlx::query(
                    "UPDATE inventory_transfer_lines
                     SET returned_quantity = returned_quantity + $2,
                         returned_value = returned_value + $3
                     WHERE id = $1",
                )
                .bind(&line.id)
                .bind(leg.qty)
                .bind(value)
                .execute(&mut *tx)
                .await?;
            }
            (Some(device_id), Some(_)) => {
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut *tx)
                    .await?;
                let device = sqlx::query(
                    "SELECT status, current_cost, location_id
                     FROM devices WHERE id = $1 FOR UPDATE",
                )
                .bind(device_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| AppError::validation("Device not found."))?;
                if device.try_get::<String, _>("status")? != "in_transit" {
                    return Err(AppError::conflict(
                        "This device is not on its way between locations.",
                    ));
                }
                let cost: Decimal = device.try_get("current_cost")?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    Some(device_id),
                    -Decimal::ONE,
                    cost,
                    -cost,
                    "adjustment",
                    actor_id,
                    TRANSIT_LOCATION_ID,
                    "transfer_return",
                )
                .await?;
                super::stock::insert_stock_event_no_doc(
                    &mut tx,
                    occurred_at,
                    &leg.variant_id,
                    Some(device_id),
                    Decimal::ONE,
                    cost,
                    cost,
                    "adjustment",
                    actor_id,
                    &source,
                    "transfer_return",
                )
                .await?;
                sqlx::query(
                    "UPDATE devices SET status = 'available', location_id = $2,
                            location_provenance = 'transfer_return', updated_at = now()
                     WHERE id = $1",
                )
                .bind(device_id)
                .bind(&source)
                .execute(&mut *tx)
                .await?;
                sqlx::query(
                    "UPDATE inventory_transfer_lines
                     SET returned_quantity = 1, returned_value = carried_value WHERE id = $1",
                )
                .bind(&line.id)
                .execute(&mut *tx)
                .await?;
            }
            _ => {
                return Err(AppError::validation(
                    "That line does not match the transfer. Reload and try again.",
                ));
            }
        }
    }
    advance_transfer_status(&mut tx, id).await?;
    record_action(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        id,
        "return",
        &return_fingerprint,
    )
    .await?;
    write_transfer_audit(
        &mut tx,
        actor_id,
        "inventory_transfer.return",
        id,
        serde_json::json!({
            "lines": legs.len(),
        }),
    )
    .await?;
    tx.commit().await?;
    load_transfer(pool, id).await
}

pub async fn loss_transfer(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: TransferLossRequest,
) -> Result<TransferView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    // The transfer id binds the key: the same key and body against another
    // transfer must mismatch instead of replaying this transfer's document.
    let hash = hash_payload(&serde_json::json!({
        "transfer_id": id,
        "request": serde_json::to_value(&request).unwrap_or_default(),
    }));
    let (reason_code, note) = normalize_reason(&request.reason_code, request.note.as_deref())?;
    let legs = normalize_legs(request.lines)?;
    let mut tx = pool.begin().await?;
    if let Some((existing, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        // Loss legs post a document; replay returns current transfer state.
        let _ = existing;
        tx.commit().await?;
        return load_transfer(pool, id).await;
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = sqlx::query("SELECT status FROM inventory_transfers WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Transfer not found."))?;
    match header.try_get::<String, _>("status")?.as_str() {
        "dispatched" | "partially_received" => {}
        "draft" => return Err(AppError::conflict("This transfer has not been sent yet.")),
        _ => {
            return Err(AppError::conflict(
                "Received stock cannot be changed. Make a new transfer in the other direction.",
            ));
        }
    }
    let stored = load_stored_lines(&mut tx, id).await?;
    // Ordering lock only: stock already dispatched must be able to land,
    // come back or be written off even if the item was made inactive since.
    for leg in &legs {
        super::stock::lock_variant_any_status(&mut tx, &leg.variant_id).await?;
    }
    let loss_account = account_by_purpose(&mut tx, "inventory_loss").await?;
    let inv_qty = account_by_purpose(&mut tx, "inventory_accessory").await?;
    let inv_dev = account_by_purpose(&mut tx, "inventory_device").await?;
    let occurred_at = Utc::now();
    let mut loss_total = Decimal::ZERO;
    let mut device_total = Decimal::ZERO;
    struct Settled {
        line_id: String,
        variant_id: String,
        device_id: Option<String>,
        qty: Decimal,
        value: Decimal,
    }
    let mut settled = Vec::new();
    for leg in &legs {
        let (line, _) = stored
            .iter()
            .find(|(line, device_id)| {
                line.variant_id == leg.variant_id && *device_id == leg.device_id
            })
            .ok_or_else(|| AppError::validation("That line is not on this transfer."))?;
        let in_transit = line.dispatched - line.received - line.returned - line.lost;
        if leg.qty > in_transit {
            return Err(AppError::conflict(
                "The loss is more than what is still on its way.",
            ));
        }
        match &leg.device_id {
            None => {
                let (t_qty, _, _) =
                    super::stock::accessory_on_hand(&mut tx, &leg.variant_id, TRANSIT_LOCATION_ID)
                        .await?;
                if leg.qty > t_qty {
                    return Err(AppError::conflict("Not enough stock is on its way."));
                }
                let value = allocate_leg_value(line, leg.qty);
                loss_total += value;
                settled.push(Settled {
                    line_id: line.id.clone(),
                    variant_id: leg.variant_id.clone(),
                    device_id: None,
                    qty: leg.qty,
                    value,
                });
            }
            Some(device_id) => {
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut *tx)
                    .await?;
                let device = sqlx::query(
                    "SELECT status, current_cost FROM devices WHERE id = $1 FOR UPDATE",
                )
                .bind(device_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| AppError::validation("Device not found."))?;
                if device.try_get::<String, _>("status")? != "in_transit" {
                    return Err(AppError::conflict(
                        "This device is not on its way between locations.",
                    ));
                }
                let cost: Decimal = device.try_get("current_cost")?;
                device_total += cost;
                settled.push(Settled {
                    line_id: line.id.clone(),
                    variant_id: leg.variant_id.clone(),
                    device_id: Some(device_id.clone()),
                    qty: Decimal::ONE,
                    value: cost,
                });
            }
        }
    }
    let memo = format!("transfer loss {reason_code} {note}")
        .trim()
        .to_string();
    let mut gl = vec![debit(
        loss_account,
        loss_total + device_total,
        None,
        "transit_loss",
    )];
    if loss_total > Decimal::ZERO {
        gl.push(credit(inv_qty, loss_total, None, "transit_loss_qty"));
    }
    if device_total > Decimal::ZERO {
        gl.push(credit(inv_dev, device_total, None, "transit_loss_device"));
    }
    // A valueless remainder (tiny-pool residual exhausts to QAR0.00) still
    // settles atomically through a journal shell: period validation, stock
    // movement, audit, and idempotency hold with no invented value.
    let loss_post = LedgerPost {
        document_id: new_id(),
        doc_type: "inventory_adjustment",
        number_prefix: "TRL",
        period_id: request.period_id.clone(),
        party_id: None,
        originating_document_id: None,
        linked_document_id: None,
        offset_amount: None,
        memo,
        lines: gl,
        reversal_of_journal_id: None,
        source: "inventory_adjustment",
    };
    let posted = if loss_total + device_total > Decimal::ZERO {
        post_ledger(&mut tx, actor_id, loss_post).await?
    } else {
        use super::ledger::post_zero_effect_ledger;
        post_zero_effect_ledger(&mut tx, actor_id, loss_post).await?
    };
    let mut line_no = 0;
    for row in &settled {
        line_no += 1;
        let unit = if row.qty.is_zero() {
            Decimal::ZERO
        } else {
            round_money(row.value / row.qty)
        };
        super::stock::insert_stock_event_with_value(
            &mut tx,
            occurred_at,
            &row.variant_id,
            row.device_id.as_deref(),
            -row.qty,
            unit,
            -row.value,
            "adjustment",
            &posted.document_id,
            &posted.journal_id,
            actor_id,
            TRANSIT_LOCATION_ID,
            "transfer_loss",
        )
        .await?;
        if row.device_id.is_none() {
            super::lots::move_transfer_lots(
                &mut tx,
                &row.variant_id,
                TRANSIT_LOCATION_ID,
                None,
                row.qty,
                "transfer_loss",
                Some(&posted.document_id),
                id,
                actor_id,
                true,
            )
            .await?;
        }
        if let Some(device_id) = &row.device_id {
            sqlx::query(
                "UPDATE devices SET status = 'written_off', current_cost = 0,
                        location_id = NULL, location_provenance = NULL, updated_at = now()
                 WHERE id = $1",
            )
            .bind(device_id)
            .execute(&mut *tx)
            .await?;
        }
        super::ledger::insert_document_line_snapshot(
            &mut tx,
            &posted.document_id,
            line_no,
            if row.device_id.is_some() {
                "device"
            } else {
                "accessory"
            },
            Some(&row.variant_id),
            row.device_id.as_deref(),
            None,
            -row.qty,
            Decimal::ZERO,
            Some(unit),
            -row.value,
            "transfer_loss",
            None,
        )
        .await?;
        sqlx::query(
            "UPDATE inventory_transfer_lines
             SET lost_quantity = lost_quantity + $2,
                 lost_value = lost_value + $3
             WHERE id = $1",
        )
        .bind(&row.line_id)
        .bind(row.qty)
        .bind(row.value)
        .execute(&mut *tx)
        .await?;
    }
    advance_transfer_status(&mut tx, id).await?;
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &hash,
        &posted.document_id,
        Some(&posted.journal_id),
    )
    .await?;
    write_transfer_audit(
        &mut tx,
        actor_id,
        "inventory_transfer.loss",
        id,
        serde_json::json!({ "reason_code": reason_code, "document_id": posted.document_id }),
    )
    .await?;
    let view = load_transfer_tx(&mut tx, id).await?;
    tx.commit().await?;
    Ok(view)
}

async fn advance_transfer_status(
    tx: &mut Transaction<'_, Postgres>,
    transfer_id: &str,
) -> Result<(), AppError> {
    let rows = sqlx::query(
        "SELECT dispatched_quantity, received_quantity, returned_quantity, lost_quantity
         FROM inventory_transfer_lines WHERE transfer_id = $1",
    )
    .bind(transfer_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut any_settled = false;
    let mut all_settled = true;
    for row in rows {
        let dispatched: Decimal = row.try_get("dispatched_quantity")?;
        let settled: Decimal = row.try_get::<Decimal, _>("received_quantity")?
            + row.try_get::<Decimal, _>("returned_quantity")?
            + row.try_get::<Decimal, _>("lost_quantity")?;
        if settled > Decimal::ZERO {
            any_settled = true;
        }
        if settled != dispatched {
            all_settled = false;
        }
    }
    let status = if all_settled {
        "closed"
    } else if any_settled {
        "partially_received"
    } else {
        "dispatched"
    };
    if all_settled {
        sqlx::query(
            "UPDATE inventory_transfers
             SET status = 'closed', completed_at = now(), updated_at = now() WHERE id = $1",
        )
        .bind(transfer_id)
        .execute(&mut **tx)
        .await?;
    } else {
        sqlx::query("UPDATE inventory_transfers SET status = $2, updated_at = now() WHERE id = $1")
            .bind(transfer_id)
            .bind(status)
            .execute(&mut **tx)
            .await?;
    }
    // A fully received transfer without remainder closes as received history.
    if status == "closed" {
        let only_received: bool = sqlx::query_scalar(
            "SELECT NOT EXISTS (
                SELECT 1 FROM inventory_transfer_lines
                WHERE transfer_id = $1 AND (returned_quantity > 0 OR lost_quantity > 0)
             )",
        )
        .bind(transfer_id)
        .fetch_one(&mut **tx)
        .await?;
        if only_received {
            sqlx::query("UPDATE inventory_transfers SET status = 'received' WHERE id = $1")
                .bind(transfer_id)
                .execute(&mut **tx)
                .await?;
        }
    }
    Ok(())
}

async fn replay_action(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    transfer_id: &str,
    action: &str,
    fingerprint: &str,
) -> Result<bool, AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))")
        .bind(format!("transfer:{transfer_id}:{action}"))
        .bind(format!("{actor_id}:{key}"))
        .execute(&mut **tx)
        .await?;
    let row = sqlx::query(
        "SELECT transfer_id, action, payload_hash FROM inventory_transfer_actions
         WHERE actor_user_id = $1 AND request_key = $2",
    )
    .bind(actor_id)
    .bind(key.trim())
    .fetch_optional(&mut **tx)
    .await?;
    match row {
        None => Ok(false),
        Some(row) => {
            let stored_transfer: String = row.try_get("transfer_id")?;
            let stored_action: String = row.try_get("action")?;
            let stored_hash: String = row.try_get("payload_hash")?;
            if stored_transfer != transfer_id
                || stored_action != action
                || stored_hash != fingerprint
            {
                return Err(AppError::idempotency_mismatch());
            }
            Ok(true)
        }
    }
}

async fn record_action(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    key: &str,
    transfer_id: &str,
    action: &str,
    fingerprint: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO inventory_transfer_actions (
            actor_user_id, request_key, transfer_id, action, payload_hash
         ) VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(actor_id)
    .bind(key.trim())
    .bind(transfer_id)
    .bind(action)
    .bind(fingerprint)
    .execute(&mut **tx)
    .await
    .map_err(|_| AppError::conflict("This step was already done."))?;
    Ok(())
}

async fn write_transfer_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'inventory_transfer',$4,$5)",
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

#[derive(Debug, Serialize)]
pub struct TransferSummary {
    pub id: String,
    pub source_location_id: String,
    pub dest_location_id: String,
    pub status: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
    pub dispatched_at: Option<String>,
    pub completed_at: Option<String>,
}

pub async fn list_transfers(pool: &PgPool) -> Result<Vec<TransferSummary>, AppError> {
    let rows = sqlx::query(
        "SELECT id, source_location_id, dest_location_id, status, note,
                created_at, updated_at, dispatched_at, completed_at
         FROM inventory_transfers
         -- Open transfers (draft, dispatched, partly received) come first.
         ORDER BY status IN ('received', 'closed', 'cancelled'), created_at DESC, id DESC
         LIMIT 100",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(TransferSummary {
                id: row.try_get("id")?,
                source_location_id: row.try_get("source_location_id")?,
                dest_location_id: row.try_get("dest_location_id")?,
                status: row.try_get("status")?,
                note: row.try_get("note")?,
                created_at: row.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
                updated_at: row.try_get::<DateTime<Utc>, _>("updated_at")?.to_rfc3339(),
                dispatched_at: opt_time(row.try_get("dispatched_at")?),
                completed_at: opt_time(row.try_get("completed_at")?),
            })
        })
        .collect()
}

pub async fn load_transfer(pool: &PgPool, id: &str) -> Result<TransferView, AppError> {
    let mut tx = pool.begin().await?;
    let view = load_transfer_tx(&mut tx, id).await?;
    tx.rollback().await?;
    Ok(view)
}

async fn load_transfer_tx(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<TransferView, AppError> {
    let header = sqlx::query(
        "SELECT id, source_location_id, dest_location_id, status, note,
                created_at, updated_at, dispatched_at, completed_at
         FROM inventory_transfers WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Transfer not found."))?;
    let rows = sqlx::query(
        "SELECT id, variant_id, device_id, requested_quantity, dispatched_quantity,
                received_quantity, returned_quantity, lost_quantity,
                carried_unit_cost, carried_value
         FROM inventory_transfer_lines WHERE transfer_id = $1 ORDER BY variant_id",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(TransferView {
        id: header.try_get("id")?,
        source_location_id: header.try_get("source_location_id")?,
        dest_location_id: header.try_get("dest_location_id")?,
        status: header.try_get("status")?,
        note: header.try_get("note")?,
        lines: rows
            .into_iter()
            .map(|row| {
                Ok(TransferLineView {
                    id: row.try_get("id")?,
                    variant_id: row.try_get("variant_id")?,
                    device_id: row.try_get("device_id")?,
                    requested_quantity: quantity_string(row.try_get("requested_quantity")?),
                    dispatched_quantity: quantity_string(row.try_get("dispatched_quantity")?),
                    received_quantity: quantity_string(row.try_get("received_quantity")?),
                    returned_quantity: quantity_string(row.try_get("returned_quantity")?),
                    lost_quantity: quantity_string(row.try_get("lost_quantity")?),
                    carried_unit_cost: money_string(row.try_get("carried_unit_cost")?),
                    carried_value: money_string(row.try_get("carried_value")?),
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
        created_at: header
            .try_get::<DateTime<Utc>, _>("created_at")?
            .to_rfc3339(),
        updated_at: header
            .try_get::<DateTime<Utc>, _>("updated_at")?
            .to_rfc3339(),
        dispatched_at: opt_time(header.try_get("dispatched_at")?),
        completed_at: opt_time(header.try_get("completed_at")?),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn final_leg_exhausts_residual_cents() {
        let line = StoredLine {
            id: "l".into(),
            variant_id: "v".into(),
            dispatched: "3".parse().unwrap(),
            received: "2".parse().unwrap(),
            returned: "0".parse().unwrap(),
            lost: "0".parse().unwrap(),
            carried_value: "10.00".parse().unwrap(),
            received_value: "6.66".parse().unwrap(),
            returned_value: Decimal::ZERO,
            lost_value: Decimal::ZERO,
        };
        assert_eq!(
            money_string(allocate_leg_value(&line, "1".parse().unwrap())),
            "3.34"
        );
    }

    #[test]
    fn mixed_return_then_receive_conserves_value() {
        // Dispatch 4 units worth 40.00, return 1 unit (10.00), then receive
        // the remaining 3: the receipt must carry 30.00, not the full 40.00.
        let after_return = StoredLine {
            id: "l".into(),
            variant_id: "v".into(),
            dispatched: "4".parse().unwrap(),
            received: "0".parse().unwrap(),
            returned: "1".parse().unwrap(),
            lost: "0".parse().unwrap(),
            carried_value: "40.00".parse().unwrap(),
            received_value: Decimal::ZERO,
            returned_value: "10.00".parse().unwrap(),
            lost_value: Decimal::ZERO,
        };
        assert_eq!(
            money_string(allocate_leg_value(&after_return, "3".parse().unwrap())),
            "30.00"
        );
    }

    #[test]
    fn tiny_pool_partial_leg_never_over_allocates() {
        // 3 units worth 0.02: a 2.9-unit leg must not exceed total value,
        // and the final 0.1-unit leg stays non-negative.
        let line = StoredLine {
            id: "l".into(),
            variant_id: "v".into(),
            dispatched: "3".parse().unwrap(),
            received: "0".parse().unwrap(),
            returned: "0".parse().unwrap(),
            lost: "0".parse().unwrap(),
            carried_value: "0.02".parse().unwrap(),
            received_value: Decimal::ZERO,
            returned_value: Decimal::ZERO,
            lost_value: Decimal::ZERO,
        };
        let first = allocate_leg_value(&line, "2.9".parse().unwrap());
        assert!(first <= "0.02".parse().unwrap());
        let rest = StoredLine {
            received_value: first,
            received: "2.9".parse().unwrap(),
            ..line
        };
        let last = allocate_leg_value(&rest, "0.1".parse().unwrap());
        assert!(last >= Decimal::ZERO);
        assert_eq!(money_string(first + last), "0.02");
    }

    #[test]
    fn legs_reject_empty_and_duplicates() {
        assert!(normalize_legs(None).is_err());
        assert!(normalize_legs(Some(vec![])).is_err());
        assert!(
            normalize_legs(Some(vec![
                TransferLegInput {
                    variant_id: "v".into(),
                    device_id: None,
                    quantity: "1".into()
                },
                TransferLegInput {
                    variant_id: "v".into(),
                    device_id: None,
                    quantity: "1".into()
                },
            ]))
            .is_err()
        );
    }
}

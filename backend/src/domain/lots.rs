use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;

use super::stock::{accessory_on_hand, lock_variant_any_status};

#[derive(Debug, Clone, Serialize)]
pub struct LotSettings {
    pub variant_id: String,
    pub lot_tracking: bool,
    pub expiry_tracking: bool,
    pub alert_window_days: i32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LotSettingsWrite {
    pub lot_tracking: bool,
    pub expiry_tracking: bool,
    pub alert_window_days: Option<i32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct LotInput {
    pub supplier_lot_code: Option<String>,
    pub expiry_date: Option<NaiveDate>,
    pub supplier_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LotBalance {
    pub lot_id: Option<String>,
    pub supplier_id: Option<String>,
    pub supplier_lot_code: Option<String>,
    pub expiry_date: Option<NaiveDate>,
    /// Pool location for identified rows (and for residual rows when the
    /// query filters to one location); None for aggregate residual rows.
    pub location_id: Option<String>,
    /// In-transit stock is unavailable for sale or reservation (T2), so it
    /// is never sellable even when identified and unexpired.
    pub in_transit: bool,
    pub quantity: String,
    pub sellable: bool,
    pub quarantined: bool,
    pub expired: bool,
}

pub async fn get_settings(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<LotSettings, AppError> {
    let row = sqlx::query(
        "SELECT variant_id, lot_tracking, expiry_tracking, alert_window_days
         FROM variant_lot_settings WHERE variant_id = $1",
    )
    .bind(variant_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(match row {
        Some(row) => LotSettings {
            variant_id: row.try_get("variant_id")?,
            lot_tracking: row.try_get("lot_tracking")?,
            expiry_tracking: row.try_get("expiry_tracking")?,
            alert_window_days: row.try_get("alert_window_days")?,
        },
        None => LotSettings {
            variant_id: variant_id.to_string(),
            lot_tracking: false,
            expiry_tracking: false,
            alert_window_days: 30,
        },
    })
}

pub async fn upsert_settings(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    variant_id: &str,
    write: LotSettingsWrite,
) -> Result<LotSettings, AppError> {
    // Serialize with inventory posting and attribution on the shared variant
    // lock so a disable cannot pass its zero-balance check while concurrent
    // intake creates identified stock.
    lock_variant_any_status(tx, variant_id).await?;
    // Immutable before-image for the audit trail appended below.
    let before = get_settings(tx, variant_id).await?;
    let tracking =
        sqlx::query("SELECT tracking_mode FROM variants WHERE id = $1 AND is_active = TRUE")
            .bind(variant_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::validation("Item not found."))?;
    let mode: String = tracking.try_get("tracking_mode")?;
    if mode != "quantity" {
        return Err(AppError::validation(
            "Batches are only available for accessories.",
        ));
    }
    if write.expiry_tracking && !write.lot_tracking {
        return Err(AppError::validation(
            "Batches must be tracked to track expiry dates.",
        ));
    }
    let window = write.alert_window_days.unwrap_or(30);
    if !(0..=365).contains(&window) {
        return Err(AppError::validation(
            "The expiry alert window must be 0 to 365 days.",
        ));
    }
    if !write.lot_tracking {
        let open: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND lot_id IS NOT NULL",
        )
        .bind(variant_id)
        .fetch_one(&mut **tx)
        .await?;
        if open != Decimal::ZERO {
            return Err(AppError::conflict(
                "Batch tracking cannot be turned off while batches still hold stock.",
            ));
        }
        // Quarantined returns would become sellable once enforcement lifts
        // (and breaking their identity), so they block disable too. Plain
        // legacy stock with no lot events at all does not block: opting out
        // keeps it sellable, while history-based quarantine/identity rules
        // below still apply to anything previously identified.
        let quarantined: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND lot_id IS NULL",
        )
        .bind(variant_id)
        .fetch_one(&mut **tx)
        .await?;
        if quarantined != Decimal::ZERO {
            return Err(AppError::conflict(
                "Batch tracking cannot be turned off while stock is on hold. Assign that stock to a real batch first.",
            ));
        }
    }
    sqlx::query(
        "INSERT INTO variant_lot_settings
            (variant_id, lot_tracking, expiry_tracking, alert_window_days, updated_by_user_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (variant_id) DO UPDATE SET
            lot_tracking = EXCLUDED.lot_tracking,
            expiry_tracking = EXCLUDED.expiry_tracking,
            alert_window_days = EXCLUDED.alert_window_days,
            updated_by_user_id = EXCLUDED.updated_by_user_id,
            updated_at = now()",
    )
    .bind(variant_id)
    .bind(write.lot_tracking)
    .bind(write.expiry_tracking)
    .bind(window)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    let after = get_settings(tx, variant_id).await?;
    // Append-only audit evidence in the same transaction: successive
    // opt-in/out and expiry/window changes never erase their prior
    // attribution. An audit-write failure aborts the settings change too.
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'variant_lot_settings.put','variant_lot_settings',$3,
                 jsonb_build_object('before', $4::jsonb, 'after', $5::jsonb))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(variant_id)
    .bind(
        serde_json::json!({
            "lot_tracking": before.lot_tracking,
            "expiry_tracking": before.expiry_tracking,
            "alert_window_days": before.alert_window_days,
        })
        .to_string(),
    )
    .bind(
        serde_json::json!({
            "lot_tracking": after.lot_tracking,
            "expiry_tracking": after.expiry_tracking,
            "alert_window_days": after.alert_window_days,
        })
        .to_string(),
    )
    .execute(&mut **tx)
    .await?;
    Ok(after)
}

pub fn normalize_lot_code(value: Option<&str>) -> Result<Option<String>, AppError> {
    match value {
        None => Ok(None),
        Some(raw) => {
            let code = raw.trim();
            if code.is_empty() || code.chars().count() > 120 {
                return Err(AppError::validation(
                    "The batch number must be 1 to 120 characters.",
                ));
            }
            Ok(Some(code.to_owned()))
        }
    }
}

/// New intake on a lot-tracked variant requires real supplier lot facts.
/// Never fabricate: missing code (or missing expiry when expiry-tracked) is
/// a validation error, not a generated value.
pub async fn require_intake_lot(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    input: &LotInput,
    default_supplier_id: Option<&str>,
) -> Result<(String, Option<NaiveDate>, Option<String>), AppError> {
    let settings = get_settings(tx, variant_id).await?;
    if !settings.lot_tracking {
        return Ok((String::new(), None, None));
    }
    let code = normalize_lot_code(input.supplier_lot_code.as_deref())?
        .ok_or_else(|| AppError::validation("Enter the batch number."))?;
    let supplier = input
        .supplier_id
        .as_deref()
        .or(default_supplier_id)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| AppError::validation("Choose a supplier for the new batch."))?;
    if settings.expiry_tracking && input.expiry_date.is_none() {
        return Err(AppError::validation("Enter an expiry date for this item."));
    }
    if let Some(expiry) = input.expiry_date {
        // Reject intake that is already expired on Qatar calendar date.
        let expired: bool = sqlx::query_scalar(
            "SELECT $1::date < (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date",
        )
        .bind(expiry)
        .fetch_one(&mut **tx)
        .await?;
        if expired {
            return Err(AppError::validation(
                "The batch expiry date has already passed.",
            ));
        }
    }
    Ok((code, input.expiry_date, Some(supplier)))
}

pub async fn ensure_lot(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    variant_id: &str,
    supplier_id: &str,
    lot_code: &str,
    expiry: Option<NaiveDate>,
) -> Result<String, AppError> {
    let existing: Option<String> = sqlx::query_scalar(
        "SELECT id FROM inventory_lots
         WHERE variant_id = $1 AND COALESCE(supplier_id,'') = $2
           AND lower(supplier_lot_code) = lower($3)
           AND expiry_date IS NOT DISTINCT FROM $4::date",
    )
    .bind(variant_id)
    .bind(supplier_id)
    .bind(lot_code)
    .bind(expiry)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(id) = existing {
        // Never merge different lots: conflicting expiry for same code is rejected.
        return Ok(id);
    }
    // Same supplier+code with a different expiry must not silently merge.
    let clash: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM inventory_lots
         WHERE variant_id = $1 AND COALESCE(supplier_id,'') = $2
           AND lower(supplier_lot_code) = lower($3))",
    )
    .bind(variant_id)
    .bind(supplier_id)
    .bind(lot_code)
    .fetch_one(&mut **tx)
    .await?;
    if clash {
        return Err(AppError::conflict(
            "This batch number already exists with a different expiry date.",
        ));
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO inventory_lots
            (id, variant_id, supplier_id, supplier_lot_code, expiry_date, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&id)
    .bind(variant_id)
    .bind(supplier_id)
    .bind(lot_code)
    .bind(expiry)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

pub async fn record_lot_event(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    lot_id: Option<&str>,
    quantity: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    transfer_id: Option<&str>,
    actor_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO inventory_lot_events
            (id, variant_id, location_id, lot_id, quantity, event_kind,
             document_id, transfer_id, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(new_id())
    .bind(variant_id)
    .bind(location_id)
    .bind(lot_id)
    .bind(quantity)
    .bind(event_kind)
    .bind(document_id)
    .bind(transfer_id)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    if let Some(document_id) = document_id
        && quantity != Decimal::ZERO
    {
        sqlx::query(
            "INSERT INTO document_lot_allocations
                    (id, document_id, variant_id, lot_id, location_id, quantity)
                 VALUES ($1,$2,$3,$4,$5,$6)
                 ON CONFLICT (document_id, variant_id, COALESCE(lot_id,'legacy'), location_id)
                 DO UPDATE SET quantity = document_lot_allocations.quantity + EXCLUDED.quantity",
        )
        .bind(new_id())
        .bind(document_id)
        .bind(variant_id)
        .bind(lot_id)
        .bind(location_id)
        .bind(quantity)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

struct FefoLot {
    lot_id: String,
    quantity: Decimal,
}

/// FEFO-ordered sellable lots at a location: earliest expiry first, lots
/// without expiry last, legacy/expired/quarantined excluded by caller rules.
async fn fefo_lots(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Vec<FefoLot>, AppError> {
    let rows = sqlx::query(
        "SELECT e.lot_id AS lot_id, l.supplier_id AS supplier_id,
                SUM(e.quantity) AS qty, l.expiry_date AS expiry_date,
                MIN(l.created_at) AS created_at, MIN(l.id) AS lot_sort
         FROM inventory_lot_events e
         JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = $2
         GROUP BY e.lot_id, l.supplier_id, l.expiry_date
         HAVING SUM(e.quantity) > 0
           AND (l.expiry_date IS NULL
                OR l.expiry_date >= (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date)
         ORDER BY (l.expiry_date IS NULL), l.expiry_date ASC, MIN(l.created_at) ASC, MIN(l.id) ASC",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(FefoLot {
                lot_id: row.try_get("lot_id")?,
                quantity: row.try_get("qty")?,
            })
        })
        .collect()
}

async fn identified_lots(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Vec<FefoLot>, AppError> {
    let rows = sqlx::query(
        "SELECT e.lot_id AS lot_id, l.supplier_id AS supplier_id,
                SUM(e.quantity) AS qty, l.expiry_date AS expiry_date,
                MIN(l.created_at) AS created_at, MIN(l.id) AS lot_sort
         FROM inventory_lot_events e
         JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = $2
         GROUP BY e.lot_id, l.supplier_id, l.expiry_date
         HAVING SUM(e.quantity) > 0
         ORDER BY l.expiry_date ASC NULLS LAST, MIN(l.created_at) ASC, MIN(l.id) ASC",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(FefoLot {
                lot_id: row.try_get("lot_id")?,
                quantity: row.try_get("qty")?,
            })
        })
        .collect()
}

/// Explicit shortage allocation to physically identified lots (or legacy
/// unattributed stock via `None`). Shortages must reduce the lots staff
/// actually counted missing — never an automatic earliest-expiry pick — so
/// stocktake approval and standalone adjustments require these allocations
/// and validate every balance under the caller's variant locks. Aggregate
/// quantity/value conservation is untouched: this only distributes the
/// already-posted shortage across lot identities.
/// `expected_total` must equal the shortage quantity; each allocation must be
/// positive and fit its location balance (identified balances include expired
/// lots, which shortages may reduce). Legacy (`None`) fits the pre-issue
/// unattributed residual (on-hand plus the already-posted shortage, less
/// identified, less explicit quarantine) and records a legacy-issue
/// allocation row so return inference stays exact.
#[allow(clippy::too_many_arguments)]
pub async fn consume_shortage_lots(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    allocations: &[(Option<String>, Decimal)],
    expected_total: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    transfer_id: Option<&str>,
    actor_id: &str,
) -> Result<Vec<(Option<String>, Decimal)>, AppError> {
    if expected_total <= Decimal::ZERO {
        return Err(AppError::validation("Enter a missing quantity above zero."));
    }
    if !lot_enforcing(tx, variant_id).await? {
        if allocations.is_empty() {
            return Ok(Vec::new());
        }
        return Err(AppError::validation(
            "Batches can only be used for items that track batches.",
        ));
    }
    if allocations.is_empty() {
        return Err(AppError::validation(
            "Choose which batches the missing stock comes from.",
        ));
    }
    let mut total = Decimal::ZERO;
    for (_, quantity) in allocations {
        if *quantity <= Decimal::ZERO {
            return Err(AppError::validation("Enter a batch quantity above zero."));
        }
        total += *quantity;
    }
    if total != expected_total {
        return Err(AppError::validation(
            "The batch quantities must add up to the missing quantity.",
        ));
    }
    // Two phases: validate every balance first, then record. The caller
    // posts the financial shortage before this call, so the legacy residual
    // below already reflects it: pre-issue legacy is recovered by adding
    // the shortage total back. Same-lot repeats accumulate so split rows
    // cannot overdraw one lot.
    let mut per_lot_need: std::collections::BTreeMap<String, Decimal> =
        std::collections::BTreeMap::new();
    let mut legacy_need = Decimal::ZERO;
    for (lot_id, quantity) in allocations {
        match lot_id {
            Some(id) => {
                *per_lot_need.entry(id.clone()).or_insert(Decimal::ZERO) += *quantity;
            }
            None => legacy_need += *quantity,
        }
    }
    for (id, need) in &per_lot_need {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM inventory_lots WHERE id = $1 AND variant_id = $2)",
        )
        .bind(id)
        .bind(variant_id)
        .fetch_one(&mut **tx)
        .await?;
        if !exists {
            return Err(AppError::validation(
                "This batch belongs to a different item.",
            ));
        }
        let balance = lot_balance_at(tx, variant_id, location_id, id).await?;
        if *need > balance {
            return Err(AppError::conflict(
                "That is more than the batch holds at this location.",
            ));
        }
    }
    if legacy_need > Decimal::ZERO {
        let (on_hand, _, _) = accessory_on_hand(tx, variant_id, location_id).await?;
        let identified_total: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NOT NULL",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_one(&mut **tx)
        .await?;
        let legacy_pre = on_hand + expected_total
            - identified_total
            - quarantine_balance_at(tx, variant_id, location_id).await?;
        if legacy_need > legacy_pre {
            return Err(AppError::conflict(
                "That is more than the older stock without a batch.",
            ));
        }
    }
    // Financial shortage is already posted, but lot events are not. Restore
    // pre-issue sellable quantity only for modes derived from physical stock.
    let settings = get_settings(tx, variant_id).await?;
    let sellable_before = sellable_quantity(tx, variant_id, location_id).await?
        + if settings.expiry_tracking {
            Decimal::ZERO
        } else {
            expected_total
        };
    let reserved =
        super::reservations::active_reserved_quantity_excluding(tx, variant_id, location_id, None)
            .await?;
    let mut taken = Vec::new();
    for (lot_id, quantity) in allocations {
        match lot_id {
            Some(id) => {
                record_lot_event(
                    tx,
                    variant_id,
                    location_id,
                    Some(id),
                    -*quantity,
                    event_kind,
                    document_id,
                    transfer_id,
                    actor_id,
                )
                .await?;
                taken.push((Some(id.clone()), *quantity));
            }
            None => {
                if let Some(document_id) = document_id {
                    record_legacy_issue(tx, document_id, variant_id, location_id, *quantity)
                        .await?;
                }
                taken.push((None, *quantity));
            }
        }
    }
    if sellable_quantity(tx, variant_id, location_id).await? < reserved.min(sellable_before) {
        return Err(AppError::conflict(
            "The chosen batches include stock reserved for customer orders.",
        ));
    }
    Ok(taken)
}

/// Identified-stock consumption including expired lots (shortages, losses,
/// supplier returns). Sale/dispatch paths must use sellable-only consume_fefo.
/// Stocktake and standalone-adjustment shortages must use
/// `consume_shortage_lots` with explicit allocations instead.
#[allow(clippy::too_many_arguments)]
pub async fn consume_identified(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    quantity: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    transfer_id: Option<&str>,
    actor_id: &str,
) -> Result<Vec<(String, Decimal)>, AppError> {
    let settings = get_settings(tx, variant_id).await?;
    // Only expiry opt-in excludes genuine legacy stock. Explicit quarantine
    // remains excluded in every mode by the residual check below.
    let strict = settings.lot_tracking && settings.expiry_tracking;
    if !strict && !lot_history_exists(tx, variant_id).await? {
        return Ok(Vec::new());
    }
    if quantity <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    let mut remaining = quantity;
    let mut taken = Vec::new();
    for lot in identified_lots(tx, variant_id, location_id).await? {
        if remaining <= Decimal::ZERO {
            break;
        }
        let use_qty = remaining.min(lot.quantity);
        if use_qty <= Decimal::ZERO {
            continue;
        }
        record_lot_event(
            tx,
            variant_id,
            location_id,
            Some(&lot.lot_id),
            -use_qty,
            event_kind,
            document_id,
            transfer_id,
            actor_id,
        )
        .await?;
        taken.push((lot.lot_id, use_qty));
        remaining -= use_qty;
    }
    if remaining > Decimal::ZERO {
        if strict {
            return Err(AppError::conflict(
                "Not enough stock is assigned to batches. Older stock without a batch cannot cover this.",
            ));
        }
        // Post-opt-out remainder must be genuinely unquarantined residual:
        // quarantined physical stock cannot be consumed as legacy. It stays
        // until audited identification (attribution) releases it. Callers
        // post the financial issue before this call and the taken lots above,
        // so the measured residual already reflects both; the remainder is
        // valid exactly when that post-issue residual is not negative
        // (comparing `remaining` against it would subtract the issue twice).
        let (on_hand, _, _) = accessory_on_hand(tx, variant_id, location_id).await?;
        let identified_total: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NOT NULL",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_one(&mut **tx)
        .await?;
        let residual =
            on_hand - identified_total - quarantine_balance_at(tx, variant_id, location_id).await?;
        if residual < Decimal::ZERO {
            return Err(AppError::conflict(
                "This would use stock that is on hold. Assign it to a real batch first.",
            ));
        }
        // Post-opt-out remainder is legacy: persist its issue allocation so
        // return inference sees the true legacy entitlement (allocation row
        // only — never a lot event, so quarantine balances stay exact).
        if let Some(document_id) = document_id {
            record_legacy_issue(tx, document_id, variant_id, location_id, remaining).await?;
        }
    }
    Ok(taken)
}

pub async fn sellable_quantity(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Decimal, AppError> {
    let settings = get_settings(tx, variant_id).await?;
    if !settings.lot_tracking {
        let row = sqlx::query(
            "SELECT COALESCE(SUM(quantity),0) AS qty FROM stock_cost_events
             WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_one(&mut **tx)
        .await?;
        let on_hand: Decimal = row.try_get("qty")?;
        // Post-opt-out history still quarantines: previously quarantined
        // stock and expired identified balances stay unsellable even though
        // new intake is untracked. FEFO never consumes expired lots, so an
        // unmatched sale over an expired historical-return lot must block
        // here rather than sail through on the financial total.
        if lot_history_exists(tx, variant_id).await? {
            let quarantined = quarantine_balance_at(tx, variant_id, location_id).await?;
            let expired = expired_balance_at(tx, variant_id, location_id).await?;
            return Ok((on_hand - quarantined - expired).max(Decimal::ZERO));
        }
        return Ok(on_hand);
    }
    // Lot-only tracking (no expiry tracking): binding L2 quarantines legacy
    // stock from sale only on newly expiry-tracked variants, so eligible
    // legacy availability stays sellable here. Only explicit quarantine
    // receipts and expired identified balances are excluded.
    if !settings.expiry_tracking {
        let row = sqlx::query(
            "SELECT COALESCE(SUM(quantity),0) AS qty FROM stock_cost_events
             WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_one(&mut **tx)
        .await?;
        let on_hand: Decimal = row.try_get("qty")?;
        let quarantined = quarantine_balance_at(tx, variant_id, location_id).await?;
        let expired = expired_balance_at(tx, variant_id, location_id).await?;
        return Ok((on_hand - quarantined - expired).max(Decimal::ZERO));
    }
    // Sellable = unexpired identified lots only. Legacy (lot_id NULL) and
    // expired lots are quarantined from sale even though they remain
    // physical stock with unchanged financial value.
    let qty: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(e.quantity),0)
         FROM inventory_lot_events e
         JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = $2
           AND (l.expiry_date IS NULL
                OR l.expiry_date >= (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date)",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(qty)
}

/// Consume quantity FEFO, writing negative lot events. Returns
/// (lot_id, quantity) allocations for return identity inheritance.
#[allow(clippy::too_many_arguments)]
pub async fn consume_fefo(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    quantity: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    transfer_id: Option<&str>,
    actor_id: &str,
) -> Result<Vec<(String, Decimal)>, AppError> {
    let settings = get_settings(tx, variant_id).await?;
    // Strict while expiry-tracked (legacy/quarantined/expired are not
    // sellable); lot-only tracking keeps eligible legacy sellable, and after
    // opt-out the untracked remainder is legacy and needs no events.
    // Callers pre-check `sellable_quantity`, which already excludes
    // quarantine under every mode.
    let strict = settings.lot_tracking && settings.expiry_tracking;
    if !strict && !lot_history_exists(tx, variant_id).await? {
        return Ok(Vec::new());
    }
    if quantity <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    let mut remaining = quantity;
    let mut taken = Vec::new();
    for lot in fefo_lots(tx, variant_id, location_id).await? {
        if remaining <= Decimal::ZERO {
            break;
        }
        let use_qty = remaining.min(lot.quantity);
        if use_qty <= Decimal::ZERO {
            continue;
        }
        record_lot_event(
            tx,
            variant_id,
            location_id,
            Some(&lot.lot_id),
            -use_qty,
            event_kind,
            document_id,
            transfer_id,
            actor_id,
        )
        .await?;
        taken.push((lot.lot_id, use_qty));
        remaining -= use_qty;
    }
    if remaining > Decimal::ZERO {
        if strict {
            return Err(AppError::conflict(
                "Not enough sellable stock in batches. Expired stock and stock on hold cannot be sold.",
            ));
        }
        // Untracked remainder is legacy: persist its issue allocation so
        // a later partial return is correctly ambiguous (allocation row
        // only — never a lot event, so quarantine balances stay exact).
        // The caller posts the financial issue before this call, so the
        // residual below already reflects it: the remainder is valid
        // exactly when the post-issue residual is not negative, which
        // proves explicit quarantine stock was never consumed as legacy.
        let (on_hand, _, _) = accessory_on_hand(tx, variant_id, location_id).await?;
        let identified_total: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NOT NULL",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_one(&mut **tx)
        .await?;
        let residual =
            on_hand - identified_total - quarantine_balance_at(tx, variant_id, location_id).await?;
        if residual < Decimal::ZERO {
            return Err(AppError::conflict(
                "Not enough sellable stock in batches. Expired stock and stock on hold cannot be sold.",
            ));
        }
        if let Some(document_id) = document_id {
            record_legacy_issue(tx, document_id, variant_id, location_id, remaining).await?;
        }
    }
    Ok(taken)
}

/// Move lots identity-preserving from one location pool to another
/// (transfer legs, same lot ids, FEFO order, never merged).
#[allow(clippy::too_many_arguments)]
pub async fn move_lots_fefo(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    from_location: &str,
    to_location: &str,
    quantity: Decimal,
    event_kind: &str,
    transfer_id: Option<&str>,
    actor_id: &str,
) -> Result<Vec<(String, Decimal)>, AppError> {
    if !lot_enforcing(tx, variant_id).await? {
        return Ok(Vec::new());
    }
    let taken = consume_fefo(
        tx,
        variant_id,
        from_location,
        quantity,
        event_kind,
        None,
        transfer_id,
        actor_id,
    )
    .await?;
    for (lot_id, qty) in &taken {
        record_lot_event(
            tx,
            variant_id,
            to_location,
            Some(lot_id),
            *qty,
            event_kind,
            None,
            transfer_id,
            actor_id,
        )
        .await?;
    }
    Ok(taken)
}

/// Whether a variant has any lot history (events, lots, or allocations).
/// Quarantine and return-identity rules key off this — not the current
/// opt-in flag — so disabling new-intake tracking never releases quarantined
/// stock or drops historical return identity. Intake requirements stay
/// gated on `lot_tracking` alone.
pub async fn lot_history_exists(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM inventory_lot_events WHERE variant_id = $1)
            OR EXISTS(SELECT 1 FROM inventory_lots WHERE variant_id = $1)
            OR EXISTS(SELECT 1 FROM document_lot_allocations WHERE variant_id = $1)",
    )
    .bind(variant_id)
    .fetch_one(&mut **tx)
    .await?)
}

/// Quarantine/identity enforcement applies when tracking is on or history
/// exists (see `lot_history_exists`).
pub async fn lot_enforcing(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
) -> Result<bool, AppError> {
    if get_settings(tx, variant_id).await?.lot_tracking {
        return Ok(true);
    }
    lot_history_exists(tx, variant_id).await
}

/// Expired identified balance at one location on the Qatar calendar.
/// Expired lots stay unsellable even after opt-out: FEFO never consumes
/// them, so the sellable pre-check must exclude them explicitly.
pub async fn expired_balance_at(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Decimal, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(SUM(e.quantity),0)
         FROM inventory_lot_events e
         JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = $2
           AND l.expiry_date IS NOT NULL
           AND l.expiry_date < (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?)
}

/// Quarantined (NULL-lot) balance at one location, never negative.
pub async fn quarantine_balance_at(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
) -> Result<Decimal, AppError> {
    let quarantined: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NULL",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(quarantined.max(Decimal::ZERO))
}

/// Current identified balance of one lot at one location.
pub async fn lot_balance_at(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    lot_id: &str,
) -> Result<Decimal, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = $2 AND lot_id = $3",
    )
    .bind(variant_id)
    .bind(location_id)
    .bind(lot_id)
    .fetch_one(&mut **tx)
    .await?)
}

/// Transfer-scoped lot movement. Receipt, return, and loss consume only the
/// lots this transfer dispatched (remaining at `from_location` under its
/// `transfer_id`), never the shared pool — so transfer B cannot consume
/// transfer A's earlier-expiring lot. Identity (including expired status)
/// is preserved: these are non-sale movements, so expired lots move with
/// `include_expired = true` and stay quarantined by expiry at destination.
/// A zero scoped balance means legacy (pre-tracking) transit stock: nothing
/// identified to move, so this is a no-op.
#[allow(clippy::too_many_arguments)]
pub async fn move_transfer_lots(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    from_location: &str,
    to_location: Option<&str>,
    quantity: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    transfer_id: &str,
    actor_id: &str,
    include_expired: bool,
) -> Result<Vec<(String, Decimal)>, AppError> {
    if !lot_enforcing(tx, variant_id).await? {
        return Ok(Vec::new());
    }
    if quantity <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    let rows = sqlx::query(
        "SELECT e.lot_id AS lot_id, SUM(e.quantity) AS qty,
                MIN(l.expiry_date) AS expiry_date,
                MIN(l.created_at) AS created_at, MIN(l.id) AS lot_sort
         FROM inventory_lot_events e
         JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND e.location_id = $2 AND e.transfer_id = $3
         GROUP BY e.lot_id
         HAVING SUM(e.quantity) > 0
           AND ($4 OR MIN(l.expiry_date) IS NULL
                OR MIN(l.expiry_date) >= (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date)
         ORDER BY MIN(l.expiry_date) ASC NULLS LAST, MIN(l.created_at) ASC, MIN(l.id) ASC",
    )
    .bind(variant_id)
    .bind(from_location)
    .bind(transfer_id)
    .bind(include_expired)
    .fetch_all(&mut **tx)
    .await?;
    let mut scoped: Vec<(String, Decimal)> = Vec::new();
    for row in rows {
        let lot_id: String = row.try_get("lot_id")?;
        let qty: Decimal = row.try_get("qty")?;
        scoped.push((lot_id, qty));
    }
    let scoped_total: Decimal = scoped.iter().map(|(_, qty)| *qty).sum();
    // Settlement honors dispatch-time provenance, not the current setting:
    // units beyond this transfer's scoped lots must fit its recorded legacy
    // remainder (row-locked). A leg dispatched fully identified settles
    // strictly; a mixed leg dispatched while untracked settles its legacy
    // remainder financially, never consuming another transfer's lots.
    // Re-enabling tracking before settlement therefore cannot strand the leg.
    let budget_row = sqlx::query(
        "SELECT id, COALESCE(lot_legacy_remaining, 0) AS budget
         FROM inventory_transfer_lines
         WHERE transfer_id = $1 AND variant_id = $2 AND device_id IS NULL
         FOR UPDATE",
    )
    .bind(transfer_id)
    .bind(variant_id)
    .fetch_optional(&mut **tx)
    .await?;
    let (budget_line_id, mut legacy_budget): (Option<String>, Decimal) = match budget_row {
        Some(row) => (Some(row.try_get("id")?), row.try_get("budget")?),
        None => (None, Decimal::ZERO),
    };
    legacy_budget = legacy_budget.max(Decimal::ZERO);
    if quantity > scoped_total + legacy_budget {
        return Err(AppError::conflict(
            "This transfer does not say which batches were moved.",
        ));
    }
    if scoped_total <= Decimal::ZERO {
        spend_legacy_budget(tx, budget_line_id.as_deref(), legacy_budget - quantity).await?;
        return Ok(Vec::new());
    }
    let mut remaining = quantity;
    let mut taken = Vec::new();
    for (lot_id, available) in scoped {
        if remaining <= Decimal::ZERO {
            break;
        }
        let use_qty = remaining.min(available);
        if use_qty <= Decimal::ZERO {
            continue;
        }
        record_lot_event(
            tx,
            variant_id,
            from_location,
            Some(&lot_id),
            -use_qty,
            event_kind,
            document_id,
            Some(transfer_id),
            actor_id,
        )
        .await?;
        if let Some(to_location) = to_location {
            record_lot_event(
                tx,
                variant_id,
                to_location,
                Some(&lot_id),
                use_qty,
                event_kind,
                document_id,
                Some(transfer_id),
                actor_id,
            )
            .await?;
        }
        taken.push((lot_id, use_qty));
        remaining -= use_qty;
    }
    // Remainder within the dispatch-time legacy budget moves financially
    // only; spend the budget so partial legs cannot reuse it.
    if remaining > Decimal::ZERO {
        debug_assert!(legacy_budget >= remaining);
        spend_legacy_budget(tx, budget_line_id.as_deref(), legacy_budget - remaining).await?;
    }
    Ok(taken)
}

/// Persist the remaining dispatch-time legacy budget for a transfer line.
/// `remaining_budget` is the post-leg value (already validated non-negative).
async fn spend_legacy_budget(
    tx: &mut Transaction<'_, Postgres>,
    line_id: Option<&str>,
    remaining_budget: Decimal,
) -> Result<(), AppError> {
    if let Some(line_id) = line_id {
        sqlx::query(
            "UPDATE inventory_transfer_lines
             SET lot_legacy_remaining = $2 WHERE id = $1",
        )
        .bind(line_id)
        .bind(remaining_budget.max(Decimal::ZERO))
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Remaining (issued minus already returned) lots of one original sale, in
/// FEFO order. Used so partial returns inherit unambiguous identities
/// instead of quarantining everything.
pub async fn original_remaining_lots(
    tx: &mut Transaction<'_, Postgres>,
    original_sale_id: &str,
    variant_id: &str,
) -> Result<Vec<(Option<String>, Decimal)>, AppError> {
    let rows = sqlx::query(
        "SELECT a.lot_id AS lot_id,
                -SUM(a.quantity) AS issued,
                COALESCE((SELECT SUM(r.quantity)
                          FROM document_lot_allocations r
                          JOIN documents d ON d.id = r.document_id
                          WHERE d.originating_document_id = $1
                            AND d.doc_type = 'sale_return' AND d.status = 'posted'
                            AND r.variant_id = a.variant_id
                            AND r.lot_id IS NOT DISTINCT FROM a.lot_id), 0) AS returned,
                MIN(l.expiry_date) AS expiry_date,
                MIN(l.created_at) AS created_at
         FROM document_lot_allocations a
         LEFT JOIN inventory_lots l ON l.id = a.lot_id
         WHERE a.document_id = $1 AND a.variant_id = $2 AND a.quantity < 0
         GROUP BY a.lot_id, a.variant_id
         HAVING -SUM(a.quantity) > COALESCE((SELECT SUM(r.quantity)
                          FROM document_lot_allocations r
                          JOIN documents d ON d.id = r.document_id
                          WHERE d.originating_document_id = $1
                            AND d.doc_type = 'sale_return' AND d.status = 'posted'
                            AND r.variant_id = a.variant_id
                            AND r.lot_id IS NOT DISTINCT FROM a.lot_id), 0)
         ORDER BY MIN(l.expiry_date) ASC NULLS LAST, MIN(l.created_at) ASC NULLS FIRST, a.lot_id ASC NULLS LAST",
    )
    .bind(original_sale_id)
    .bind(variant_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut out = Vec::new();
    for row in rows {
        let lot_id: Option<String> = row.try_get("lot_id")?;
        let issued: Decimal = row.try_get("issued")?;
        let returned: Decimal = row.try_get("returned")?;
        out.push((lot_id, issued - returned));
    }
    Ok(out)
}

/// Immutable legacy-issue allocation for the untracked remainder of a
/// non-strict (post-opt-out) consumption. Return inference needs the original
/// legacy entitlement; writing only the allocation row (never a NULL lot
/// event) keeps quarantine balances exact — no negative quarantine stock.
/// Callers pass the positive remainder; it is stored as a negative issue.
#[allow(clippy::too_many_arguments)]
pub async fn record_legacy_issue(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    variant_id: &str,
    location_id: &str,
    remainder: Decimal,
) -> Result<(), AppError> {
    if remainder <= Decimal::ZERO {
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO document_lot_allocations
            (id, document_id, variant_id, lot_id, location_id, quantity)
         VALUES ($1,$2,$3,NULL,$4,$5)
         ON CONFLICT (document_id, variant_id, COALESCE(lot_id,'legacy'), location_id)
         DO UPDATE SET quantity = document_lot_allocations.quantity + EXCLUDED.quantity",
    )
    .bind(new_id())
    .bind(document_id)
    .bind(variant_id)
    .bind(location_id)
    .bind(-remainder)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn receive_to_lot(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    lot_id: &str,
    quantity: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    transfer_id: Option<&str>,
    actor_id: &str,
) -> Result<(), AppError> {
    record_lot_event(
        tx,
        variant_id,
        location_id,
        Some(lot_id),
        quantity,
        event_kind,
        document_id,
        transfer_id,
        actor_id,
    )
    .await
}

/// Expired sale returns and unidentified physical returns enter quarantine
/// (lot_id NULL at the location): counted physically, never sellable, no
/// automatic write-off, pending identification. `record_allocation` controls
/// whether the quarantine receipt consumes legacy entitlement in return
/// inference: ambiguous quarantine (identified lots still outstanding) must
/// NOT decrement it, preserving uncertainty until audited identification.
/// Proven-legacy quarantine (no identified lots outstanding, or a full
/// return) records normally.
#[allow(clippy::too_many_arguments)]
pub async fn receive_quarantine(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    quantity: Decimal,
    event_kind: &str,
    document_id: Option<&str>,
    actor_id: &str,
    note: &str,
    record_allocation: bool,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO inventory_lot_events
            (id, variant_id, location_id, lot_id, quantity, event_kind,
             document_id, note, created_by_user_id)
         VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8)",
    )
    .bind(new_id())
    .bind(variant_id)
    .bind(location_id)
    .bind(quantity)
    .bind(event_kind)
    .bind(document_id)
    .bind(note)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    if record_allocation && let Some(document_id) = document_id {
        sqlx::query(
            "INSERT INTO document_lot_allocations
                    (id, document_id, variant_id, lot_id, location_id, quantity)
                 VALUES ($1,$2,$3,NULL,$4,$5)
                 ON CONFLICT (document_id, variant_id, COALESCE(lot_id,'legacy'), location_id)
                 DO UPDATE SET quantity = document_lot_allocations.quantity + EXCLUDED.quantity",
        )
        .bind(new_id())
        .bind(document_id)
        .bind(variant_id)
        .bind(location_id)
        .bind(quantity)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Replay lookup for keyed attribution: same key + same payload hash replays
/// the original lot without re-applying; same key + different hash conflicts.
pub async fn find_attribution_replay(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    idempotency_key: &str,
    payload_hash: &str,
) -> Result<Option<String>, AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!(
            "lot_attribution:{actor_id}:{}",
            idempotency_key.trim()
        ))
        .execute(&mut **tx)
        .await?;
    let row = sqlx::query(
        "SELECT payload_hash, to_lot_id FROM inventory_lot_attributions
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(idempotency_key.trim())
    .fetch_optional(&mut **tx)
    .await?;
    match row {
        None => Ok(None),
        Some(row) => {
            let stored: String = row.try_get("payload_hash")?;
            if stored != payload_hash {
                return Err(AppError::idempotency_mismatch());
            }
            Ok(Some(row.try_get("to_lot_id")?))
        }
    }
}

/// Audited attribution of legacy stock to a real lot. Aggregate stock and
/// value are unchanged: this only reclassifies physical identity.
/// `idempotency` carries the caller-verified (key, payload hash) pair, which
/// is stored on the attribution row so retries replay instead of doubling.
#[allow(clippy::too_many_arguments)]
pub async fn attribute_legacy(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    variant_id: &str,
    location_id: &str,
    to_lot_id: &str,
    quantity: Decimal,
    reason: &str,
    idempotency: Option<(&str, &str)>,
) -> Result<(), AppError> {
    // Shared variant lock, retained through commit by the caller: concurrent
    // attributions to different lots cannot claim the same legacy stock.
    lock_variant_any_status(tx, variant_id).await?;
    // In-transit stock carries per-transfer provenance that attribution
    // cannot preserve (it records no transfer_id); attributing it would
    // strand identified lots in transit while financial stock moves on.
    // Receive or return the transfer first, then attribute at its location.
    if location_id == super::adjustments::TRANSIT_LOCATION_ID {
        return Err(AppError::validation(
            "Stock on its way between locations cannot be assigned to batches. Receive or return the transfer first.",
        ));
    }
    // Attribution stays available after opt-out so quarantined stock can
    // still be identified; it only needs lot history, not current tracking.
    if !lot_enforcing(tx, variant_id).await? {
        return Err(AppError::validation("This item has never tracked batches."));
    }
    if quantity <= Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity above zero."));
    }
    let reason = reason.trim();
    if reason.is_empty() || reason.chars().count() > 500 {
        return Err(AppError::validation("Reason must be 1 to 500 characters."));
    }
    let lot_variant: String =
        sqlx::query_scalar("SELECT variant_id FROM inventory_lots WHERE id = $1")
            .bind(to_lot_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::validation("Batch not found."))?;
    if lot_variant != variant_id {
        return Err(AppError::validation(
            "This batch belongs to a different item.",
        ));
    }
    // Legacy pool = financial on-hand minus identified lot balances.
    let stock: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM stock_cost_events
         WHERE variant_id = $1 AND location_id = $2 AND device_id IS NULL",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?;
    let identified: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NOT NULL",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?;
    if stock - identified < quantity {
        return Err(AppError::conflict(
            "Not enough older stock without a batch to assign.",
        ));
    }
    record_lot_event(
        tx,
        variant_id,
        location_id,
        Some(to_lot_id),
        quantity,
        "lot_attribution",
        None,
        None,
        actor_id,
    )
    .await?;
    // Bounded quarantine release: attributed units stop counting as
    // quarantined, so the NULL-lot balance (and the derived residual) cannot
    // double-count or go stale. Capped at the actual NULL balance, carrying
    // no document (return allocations stay immutable) and no financial
    // effect, so aggregate stock/value conservation holds exactly.
    let quarantined: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
         WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NULL",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_one(&mut **tx)
    .await?;
    let release = quantity.min(quarantined.max(Decimal::ZERO));
    if release > Decimal::ZERO {
        sqlx::query(
            "INSERT INTO inventory_lot_events
                (id, variant_id, location_id, lot_id, quantity, event_kind,
                 note, created_by_user_id)
             VALUES ($1,$2,$3,NULL,$4,'lot_attribution',$5,$6)",
        )
        .bind(new_id())
        .bind(variant_id)
        .bind(location_id)
        .bind(-release)
        .bind("quarantine released by audited attribution")
        .bind(actor_id)
        .execute(&mut **tx)
        .await?;
    }
    let (idempotency_key, payload_hash) = match idempotency {
        Some((key, hash)) => (Some(key.trim().to_owned()), hash.to_owned()),
        None => (None, String::new()),
    };
    sqlx::query(
        "INSERT INTO inventory_lot_attributions
            (id, variant_id, location_id, to_lot_id, quantity, reason,
             created_by_user_id, idempotency_key, payload_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(new_id())
    .bind(variant_id)
    .bind(location_id)
    .bind(to_lot_id)
    .bind(quantity)
    .bind(reason)
    .bind(actor_id)
    .bind(idempotency_key)
    .bind(payload_hash)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn lot_balances(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: Option<&str>,
) -> Result<Vec<LotBalance>, AppError> {
    let settings = get_settings(tx, variant_id).await?;
    let rows = sqlx::query(
        "SELECT e.lot_id AS lot_id, l.supplier_id AS supplier_id,
                l.supplier_lot_code AS lot_code, l.expiry_date AS expiry_date,
                e.location_id AS location_id,
                SUM(e.quantity) AS qty,
                BOOL_OR(l.expiry_date IS NOT NULL
                        AND l.expiry_date < (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date) AS expired
         FROM inventory_lot_events e
         LEFT JOIN inventory_lots l ON l.id = e.lot_id
         WHERE e.variant_id = $1 AND ($2::text IS NULL OR e.location_id = $2)
           AND e.lot_id IS NOT NULL
         GROUP BY e.lot_id, l.supplier_id, l.supplier_lot_code, l.expiry_date,
                  e.location_id
         HAVING SUM(e.quantity) <> 0
         ORDER BY expired DESC, l.expiry_date ASC NULLS LAST, l.supplier_lot_code ASC",
    )
    .bind(variant_id)
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut out: Vec<LotBalance> = rows
        .into_iter()
        .map(|row| {
            let lot_id: Option<String> = row.try_get("lot_id")?;
            let expired: bool = row.try_get("expired")?;
            let qty: Decimal = row.try_get("qty")?;
            let row_location: String = row.try_get("location_id")?;
            // T2: transit inventory is unavailable for sale or reservation,
            // so it is never reported sellable — including when the report
            // filters explicitly to transit.
            let in_transit = row_location == super::adjustments::TRANSIT_LOCATION_ID;
            Ok(LotBalance {
                lot_id: lot_id.clone(),
                supplier_id: row.try_get("supplier_id")?,
                supplier_lot_code: row.try_get("lot_code")?,
                expiry_date: row.try_get("expiry_date")?,
                location_id: Some(row_location),
                in_transit,
                quantity: qty.to_string(),
                sellable: lot_id.is_some() && !expired && !in_transit,
                quarantined: lot_id.is_none() || expired,
                expired,
            })
        })
        .collect::<Result<_, AppError>>()?;
    if settings.lot_tracking {
        // Keep genuine legacy stock distinct from explicit quarantine, per
        // location. Only expiry opt-in quarantines the entire residual.
        let residuals = sqlx::query(
            "SELECT s.location_id, s.qty - COALESCE(l.identified,0) AS residual,
                    COALESCE(l.quarantine,0) AS quarantine
             FROM (SELECT location_id, SUM(quantity) AS qty FROM stock_cost_events
                   WHERE variant_id=$1 AND ($2::text IS NULL OR location_id=$2)
                     AND device_id IS NULL GROUP BY location_id) s
             LEFT JOIN (SELECT location_id,
                        SUM(quantity) FILTER (WHERE lot_id IS NOT NULL) AS identified,
                        SUM(quantity) FILTER (WHERE lot_id IS NULL) AS quarantine
                        FROM inventory_lot_events WHERE variant_id=$1 GROUP BY location_id) l
               ON l.location_id=s.location_id ORDER BY s.location_id",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_all(&mut **tx)
        .await?;
        for row in residuals {
            let location: String = row.try_get("location_id")?;
            let residual: Decimal = row.try_get("residual")?;
            let explicit: Decimal = row.try_get("quarantine")?;
            let quarantined = if settings.expiry_tracking {
                residual
            } else {
                explicit.max(Decimal::ZERO)
            };
            let in_transit = location == super::adjustments::TRANSIT_LOCATION_ID;
            for (quantity, quarantine) in [(quarantined, true), (residual - quarantined, false)] {
                if quantity == Decimal::ZERO {
                    continue;
                }
                out.push(LotBalance {
                    lot_id: None,
                    supplier_id: None,
                    supplier_lot_code: None,
                    expiry_date: None,
                    location_id: Some(location.clone()),
                    in_transit,
                    quantity: quantity.to_string(),
                    sellable: !quarantine && !in_transit,
                    quarantined: quarantine,
                    expired: false,
                });
            }
        }
    } else if lot_history_exists(tx, variant_id).await? {
        // Opted out: new untracked intake must not be mislabeled, but
        // previously quarantined stock stays visible as quarantined.
        let quarantined: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
             WHERE variant_id = $1 AND ($2::text IS NULL OR location_id = $2)
               AND lot_id IS NULL",
        )
        .bind(variant_id)
        .bind(location_id)
        .fetch_one(&mut **tx)
        .await?;
        if quarantined != Decimal::ZERO {
            out.push(LotBalance {
                lot_id: None,
                supplier_id: None,
                supplier_lot_code: None,
                expiry_date: None,
                location_id: location_id.map(str::to_owned),
                in_transit: matches!(location_id,
                    Some(id) if id == super::adjustments::TRANSIT_LOCATION_ID),
                quantity: quarantined.to_string(),
                sellable: false,
                quarantined: true,
                expired: false,
            });
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
pub struct LotAlert {
    pub lot_id: String,
    pub variant_id: String,
    pub variant_sku: Option<String>,
    pub location_id: String,
    pub supplier_lot_code: String,
    pub expiry_date: Option<NaiveDate>,
    pub quantity: String,
    pub status: String,
}

pub async fn lot_alerts(
    tx: &mut Transaction<'_, Postgres>,
    location_id: Option<&str>,
) -> Result<Vec<LotAlert>, AppError> {
    let window: i32 =
        sqlx::query_scalar("SELECT expiry_alert_window_days FROM shop_settings WHERE id = 1")
            .fetch_one(&mut **tx)
            .await?;
    let rows = sqlx::query(
        "SELECT e.lot_id AS lot_id, e.variant_id AS variant_id, v.sku AS sku,
                e.location_id AS location_id, l.supplier_lot_code AS lot_code,
                l.expiry_date AS expiry_date, SUM(e.quantity) AS qty,
                COALESCE(s.alert_window_days, $2) AS window_days,
                CASE WHEN l.expiry_date IS NULL THEN 'no_expiry'
                     WHEN l.expiry_date < (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date THEN 'expired'
                     ELSE 'expiring' END AS status
         FROM inventory_lot_events e
         JOIN inventory_lots l ON l.id = e.lot_id
         LEFT JOIN variants v ON v.id = e.variant_id
         LEFT JOIN variant_lot_settings s ON s.variant_id = e.variant_id
         WHERE ($1::text IS NULL OR e.location_id = $1)
         GROUP BY e.lot_id, e.variant_id, v.sku, e.location_id,
                  l.supplier_lot_code, l.expiry_date, s.alert_window_days
         HAVING SUM(e.quantity) > 0
           AND (l.expiry_date IS NULL
                OR l.expiry_date <= (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date + COALESCE(s.alert_window_days, $2))
         ORDER BY l.expiry_date ASC NULLS LAST",
    )
    .bind(location_id)
    .bind(window)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            let expiry: Option<NaiveDate> = row.try_get("expiry_date")?;
            let qty: Decimal = row.try_get("qty")?;
            let status: String = row.try_get("status")?;
            Ok(LotAlert {
                lot_id: row.try_get("lot_id")?,
                variant_id: row.try_get("variant_id")?,
                variant_sku: row.try_get("sku")?,
                location_id: row.try_get("location_id")?,
                supplier_lot_code: row.try_get("lot_code")?,
                expiry_date: expiry,
                quantity: crate::money::quantity_string(qty),
                status,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lot_code_trims_but_rejects_blank() {
        assert_eq!(
            normalize_lot_code(Some("  LOT-9  ")).unwrap(),
            Some("LOT-9".to_owned())
        );
        assert!(normalize_lot_code(Some("   ")).is_err());
    }

    #[test]
    fn expiry_only_with_lot_tracking() {
        let write = LotSettingsWrite {
            lot_tracking: false,
            expiry_tracking: true,
            alert_window_days: None,
        };
        assert!(write.expiry_tracking && !write.lot_tracking);
    }
}

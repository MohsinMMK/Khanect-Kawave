use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money, parse_quantity, quantity_string, round_money};

use super::cost::accessory_issue_value;
use super::ledger::{
    LedgerPost, account_by_purpose, credit, debit, hash_payload, insert_document_line_snapshot,
    lock_idempotency, post_ledger, record_idempotency, require_idempotency_key,
};

pub const TRANSIT_LOCATION_ID: &str = "loc_transit";

/// Binding reason codes (S2=A). `other` requires a note.
pub fn normalize_reason(code: &str, note: Option<&str>) -> Result<(String, String), AppError> {
    let code = code.trim().to_string();
    if !matches!(
        code.as_str(),
        "count_correction" | "damage" | "loss" | "found_stock" | "other"
    ) {
        return Err(AppError::validation("Choose a valid reason."));
    }
    let note = note.unwrap_or_default().trim().to_string();
    if note.chars().count() > 500 {
        return Err(AppError::validation(
            "Note must be 500 characters or fewer.",
        ));
    }
    if code == "other" && note.is_empty() {
        return Err(AppError::validation("Add a note when the reason is Other."));
    }
    Ok((code, note))
}

/// Reasons only a stock correction takes (migration 0124): stock that leaves
/// without a sale. Each only takes stock out.
pub const OUTGOING_ONLY_REASONS: [&str; 3] = ["waste", "staff_meal", "comp"];

/// The reasons of a stock correction: the binding codes plus waste, staff
/// meal and comp. Transfers and stocktakes keep [`normalize_reason`].
pub fn normalize_adjustment_reason(
    code: &str,
    note: Option<&str>,
) -> Result<(String, String), AppError> {
    let trimmed = code.trim();
    if !OUTGOING_ONLY_REASONS.contains(&trimmed) {
        return normalize_reason(code, note);
    }
    let note = note.unwrap_or_default().trim().to_string();
    if note.chars().count() > 500 {
        return Err(AppError::validation(
            "Note must be 500 characters or fewer.",
        ));
    }
    Ok((trimmed.to_string(), note))
}

pub fn validate_location_selectable(
    _code: &str,
    is_active: bool,
    location_id: &str,
) -> Result<(), AppError> {
    if location_id == TRANSIT_LOCATION_ID {
        return Err(AppError::validation(
            "Stock on its way between locations cannot be chosen here.",
        ));
    }
    if !is_active {
        return Err(AppError::validation("Location is inactive."));
    }
    Ok(())
}

pub async fn load_selectable_location(
    tx: &mut Transaction<'_, Postgres>,
    location_id: &str,
) -> Result<(String, String), AppError> {
    let row =
        sqlx::query("SELECT id, code FROM inventory_locations WHERE id = $1 AND is_active = TRUE")
            .bind(location_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::validation("Choose an active location."))?;
    let code: String = row.try_get("code")?;
    let id: String = row.try_get("id")?;
    validate_location_selectable(&code, true, &id)?;
    Ok((id, code))
}

/// One posted quantity/device delta with its resolved GL value.
pub struct ResolvedDelta {
    pub variant_id: String,
    pub qty_delta: Decimal,
    pub value_delta: Decimal,
    pub unit_cost: Decimal,
}

/// Resolve a quantity delta against the live pool. Shortages exhaust pool
/// value through the established issue rule. Surpluses use the current
/// average; with no positive pool the caller-supplied documented unit cost
/// is required (S2=A).
pub async fn resolve_quantity_delta(
    tx: &mut Transaction<'_, Postgres>,
    variant_id: &str,
    location_id: &str,
    qty_delta: Decimal,
    surplus_unit_cost: Option<Decimal>,
) -> Result<ResolvedDelta, AppError> {
    if qty_delta == Decimal::ZERO {
        return Err(AppError::validation("Enter a quantity other than zero."));
    }
    let (qty, value, avg) = super::stock::accessory_on_hand(tx, variant_id, location_id).await?;
    if qty_delta < Decimal::ZERO {
        let shortage = -qty_delta;
        if shortage > qty {
            return Err(AppError::conflict(
                "Not enough stock for this stock correction.",
            ));
        }
        // R1=A: negative adjustments respect other orders' holds (ATP).
        // Callers hold the location lock first, then the variant lock, so
        // reading reservation rows here preserves the shared lock order.
        super::reservations::check_quantity_atp(
            tx,
            variant_id,
            location_id,
            shortage,
            Decimal::ZERO,
        )
        .await
        .map_err(|_| {
            AppError::conflict(
                "Not enough free stock for this stock correction. Some stock is reserved for customer orders.",
            )
        })?;
        // Explicit lot consumption checks the actual selected sellable
        // quantities against holds; FEFO-based ATP would incorrectly count
        // unselected expired lots as cover for removal of reserved stock.
        let issued = accessory_issue_value(shortage, qty, value, avg)
            .map_err(|_| AppError::conflict("Not enough stock for this stock correction."))?;
        let unit = if shortage.is_zero() {
            Decimal::ZERO
        } else {
            round_money(issued / shortage)
        };
        Ok(ResolvedDelta {
            variant_id: variant_id.to_string(),
            qty_delta,
            value_delta: -issued,
            unit_cost: unit,
        })
    } else {
        let (unit, total) = match (qty > Decimal::ZERO, surplus_unit_cost) {
            (true, _) => (avg, round_money(qty_delta * avg)),
            (false, Some(cost)) => (round_money(cost), round_money(qty_delta * cost)),
            (false, None) => {
                return Err(AppError::validation(
                    "There is no stock to take a cost from. Enter the cost of each extra unit.",
                ));
            }
        };
        Ok(ResolvedDelta {
            variant_id: variant_id.to_string(),
            qty_delta,
            value_delta: total,
            unit_cost: unit,
        })
    }
}

/// Post resolved deltas as one inventory_adjustment document. Shortages debit
/// the dedicated loss account; surpluses credit the dedicated gain account.
/// Device shortages write off known devices; unknown serialized surplus is
/// rejected (must enter through identifier-validated intake).
pub async fn post_adjustment_document(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    period_id: &str,
    location_id: &str,
    provenance: &str,
    memo: &str,
    qty_deltas: &[ResolvedDelta],
    device_shortages: &[(String, String, Decimal)],
    doc_prefix: &'static str,
) -> Result<super::ledger::PostedLedger, AppError> {
    super::transaction_date::require(tx).await?;
    let loss = account_by_purpose(tx, "inventory_loss").await?;
    let gain = account_by_purpose(tx, "inventory_gain").await?;
    let inv_qty = account_by_purpose(tx, "inventory_accessory").await?;
    let inv_dev = account_by_purpose(tx, "inventory_device").await?;
    let mut lines = Vec::new();
    let mut total_shortage = Decimal::ZERO;
    let mut total_surplus = Decimal::ZERO;
    for delta in qty_deltas {
        if delta.value_delta < Decimal::ZERO {
            total_shortage -= delta.value_delta;
        } else {
            total_surplus += delta.value_delta;
        }
    }
    let mut device_total = Decimal::ZERO;
    for (_, _, cost) in device_shortages {
        device_total += *cost;
    }
    total_shortage += device_total;
    if total_shortage > Decimal::ZERO {
        lines.push(debit(loss.clone(), total_shortage, None, "shortage"));
        // Split inventory credits per pool below; aggregate here is merged by
        // merge_balanced_lines only when memo matches, so use distinct memos.
    }
    if total_surplus > Decimal::ZERO {
        lines.push(credit(gain.clone(), total_surplus, None, "surplus"));
    }
    // Per-pool inventory legs keep distinct memos so value conservation per
    // pool stays auditable instead of merging into one net line.
    for delta in qty_deltas {
        if delta.value_delta < Decimal::ZERO {
            lines.push(credit(
                inv_qty.clone(),
                -delta.value_delta,
                None,
                &format!("shortage:{}", delta.variant_id),
            ));
        } else if delta.value_delta > Decimal::ZERO {
            lines.push(debit(
                inv_qty.clone(),
                delta.value_delta,
                None,
                &format!("surplus:{}", delta.variant_id),
            ));
        }
    }
    if device_total > Decimal::ZERO {
        lines.push(credit(inv_dev, device_total, None, "device_shortage"));
    }
    // Zero-monetary-value deltas (fractional quantities rounding to QAR0.00
    // or documented zero-cost stock) still post atomically: stock events,
    // document lines, and audit move, while the journal stays a shell with
    // no financial lines. No value is invented.
    let ledger_post = LedgerPost {
        document_id: new_id(),
        doc_type: "inventory_adjustment",
        number_prefix: doc_prefix,
        period_id: period_id.to_string(),
        party_id: None,
        originating_document_id: None,
        linked_document_id: None,
        offset_amount: None,
        memo: memo.to_string(),
        lines,
        reversal_of_journal_id: None,
        source: "inventory_adjustment",
    };
    let posted = if ledger_post.lines.is_empty() {
        use super::ledger::post_zero_effect_ledger;
        post_zero_effect_ledger(tx, actor_id, ledger_post).await?
    } else {
        post_ledger(tx, actor_id, ledger_post).await?
    };
    // Stock events + device transitions + document lines.
    let mut line_no = 0;
    for delta in qty_deltas {
        line_no += 1;
        super::stock::insert_stock_event_with_value(
            tx,
            posted.posted_at,
            &delta.variant_id,
            None,
            delta.qty_delta,
            delta.unit_cost,
            delta.value_delta,
            "adjustment",
            &posted.document_id,
            &posted.journal_id,
            actor_id,
            location_id,
            provenance,
        )
        .await?;
        insert_document_line_snapshot(
            tx,
            &posted.document_id,
            line_no,
            "accessory",
            Some(&delta.variant_id),
            None,
            None,
            delta.qty_delta,
            Decimal::ZERO,
            Some(delta.unit_cost),
            delta.value_delta,
            provenance,
            None,
        )
        .await?;
    }
    for (variant_id, device_id, cost) in device_shortages {
        line_no += 1;
        super::stock::insert_stock_event(
            tx,
            posted.posted_at,
            variant_id,
            Some(device_id),
            -Decimal::ONE,
            *cost,
            "adjustment",
            &posted.document_id,
            &posted.journal_id,
            actor_id,
            location_id,
            provenance,
        )
        .await?;
        sqlx::query(
            "UPDATE devices SET status = 'written_off', current_cost = 0,
                    location_id = NULL, location_provenance = NULL, updated_at = now()
             WHERE id = $1",
        )
        .bind(device_id)
        .execute(&mut **tx)
        .await?;
        insert_document_line_snapshot(
            tx,
            &posted.document_id,
            line_no,
            "device",
            Some(variant_id),
            Some(device_id),
            None,
            -Decimal::ONE,
            Decimal::ZERO,
            Some(*cost),
            -*cost,
            provenance,
            None,
        )
        .await?;
    }
    Ok(posted)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ShortageLotInput {
    /// Identified lot to reduce; `None` names legacy unattributed stock.
    #[serde(default)]
    pub lot_id: Option<String>,
    pub quantity: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct AdjustmentLineInput {
    pub variant_id: String,
    pub device_id: Option<String>,
    pub quantity_change: String,
    pub unit_cost: Option<String>,
    #[serde(default)]
    pub supplier_lot_code: Option<String>,
    #[serde(default)]
    pub expiry_date: Option<chrono::NaiveDate>,
    #[serde(default)]
    pub supplier_id: Option<String>,
    /// Explicit shortage allocation for lot-enforcing variants. Required
    /// when this line is a shortage on such a variant; forbidden otherwise.
    #[serde(default)]
    pub shortage_lots: Option<Vec<ShortageLotInput>>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StandaloneAdjustmentRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub location_id: Option<String>,
    pub reason_code: String,
    pub note: Option<String>,
    pub lines: Vec<AdjustmentLineInput>,
}

#[derive(Debug, Serialize)]
pub struct AdjustmentView {
    pub id: String,
    pub location_id: String,
    pub reason_code: String,
    pub note: String,
    pub document_id: String,
    pub journal_id: String,
    pub lines: Vec<AdjustmentLineView>,
}

#[derive(Debug, Serialize)]
pub struct AdjustmentLineView {
    pub variant_id: String,
    pub device_id: Option<String>,
    pub quantity_change: String,
    pub unit_cost: Option<String>,
    pub value_amount: String,
}

pub async fn post_standalone_adjustment(
    pool: &PgPool,
    actor_id: &str,
    request: StandaloneAdjustmentRequest,
) -> Result<AdjustmentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let (reason_code, note) =
        normalize_adjustment_reason(&request.reason_code, request.note.as_deref())?;
    if request.lines.is_empty() || request.lines.len() > 200 {
        return Err(AppError::validation("Add between 1 and 200 lines."));
    }
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((existing, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_adjustment_view(&mut tx, &existing).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    // Lock order: location state, header row intent, variants sorted, devices,
    // period (inside post_ledger).
    super::locations::lock_location_state(&mut tx).await?;
    let location_id = match request.location_id.as_deref() {
        Some(id) => load_selectable_location(&mut tx, id.trim()).await?.0,
        None => super::locations::current_stock_location(&mut tx).await?,
    };
    if location_id == TRANSIT_LOCATION_ID {
        return Err(AppError::validation(
            "Stock on its way between locations cannot be chosen here.",
        ));
    }
    struct Normalized {
        variant_id: String,
        device_id: Option<String>,
        qty: Decimal,
        surplus_cost: Option<Decimal>,
        supplier_lot_code: Option<String>,
        expiry_date: Option<chrono::NaiveDate>,
        supplier_id: Option<String>,
        shortage_lots: Vec<(Option<String>, Decimal)>,
    }
    let mut normalized = Vec::with_capacity(request.lines.len());
    for line in &request.lines {
        let qty = parse_quantity(&line.quantity_change)
            .map_err(|_| AppError::validation("The quantity can have at most 4 decimal places."))?;
        if qty == Decimal::ZERO {
            return Err(AppError::validation("Enter a quantity other than zero."));
        }
        if qty > Decimal::ZERO && OUTGOING_ONLY_REASONS.contains(&reason_code.as_str()) {
            return Err(AppError::validation(
                "Waste, staff meals and comps only take stock out. Enter a negative quantity.",
            ));
        }
        let surplus_cost = match line.unit_cost.as_deref() {
            Some(raw) => Some(
                parse_money(raw)
                    .map_err(|_| AppError::validation("Enter a valid cost per unit."))?,
            ),
            None => None,
        };
        if let Some(cost) = surplus_cost
            && cost < Decimal::ZERO
        {
            return Err(AppError::validation(
                "The cost per unit cannot be below zero.",
            ));
        }
        let mut shortage_lots = Vec::new();
        for allocation in line.shortage_lots.clone().unwrap_or_default() {
            let lot_id = allocation
                .lot_id
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string);
            let alloc_qty = parse_quantity(&allocation.quantity).map_err(|_| {
                AppError::validation("The batch quantity can have at most 4 decimal places.")
            })?;
            shortage_lots.push((lot_id, alloc_qty));
        }
        if !shortage_lots.is_empty() && (qty > Decimal::ZERO || line.device_id.is_some()) {
            return Err(AppError::validation(
                "Batches can only be used when the stock of an accessory is short.",
            ));
        }
        normalized.push(Normalized {
            variant_id: line.variant_id.trim().to_string(),
            device_id: line.device_id.as_deref().map(|v| v.trim().to_string()),
            qty,
            surplus_cost,
            supplier_lot_code: line.supplier_lot_code.clone(),
            expiry_date: line.expiry_date,
            supplier_id: line.supplier_id.clone(),
            shortage_lots,
        });
    }
    normalized.sort_by(|a, b| {
        a.variant_id
            .cmp(&b.variant_id)
            .then(a.device_id.cmp(&b.device_id))
    });
    let mut seen = std::collections::BTreeSet::new();
    for line in &normalized {
        let key = format!(
            "{}~{}",
            line.variant_id,
            line.device_id.as_deref().unwrap_or("")
        );
        if !seen.insert(key) {
            return Err(AppError::validation(
                "The same item or device is listed twice. Combine the lines.",
            ));
        }
    }
    let mut qty_deltas = Vec::new();
    let mut device_shortages: Vec<(String, String, Decimal)> = Vec::new();
    for line in &normalized {
        let row = sqlx::query("SELECT tracking_mode FROM variants WHERE id = $1")
            .bind(&line.variant_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::validation("Item not found."))?;
        let tracking: String = row.try_get("tracking_mode")?;
        match (tracking.as_str(), line.device_id.as_deref()) {
            ("quantity", None) => {
                super::stock::lock_variant(&mut tx, &line.variant_id).await?;
                qty_deltas.push(
                    resolve_quantity_delta(
                        &mut tx,
                        &line.variant_id,
                        &location_id,
                        line.qty,
                        line.surplus_cost,
                    )
                    .await?,
                );
            }
            ("quantity", Some(_)) => {
                return Err(AppError::validation(
                    "Accessories are corrected by quantity, not by device.",
                ));
            }
            ("serialized", Some(device_id)) => {
                if line.qty != Decimal::ONE && line.qty != -Decimal::ONE {
                    return Err(AppError::validation(
                        "A device is corrected by exactly one.",
                    ));
                }
                if line.qty == Decimal::ONE {
                    return Err(AppError::validation(
                        "A device that is not in the system must be received with its IMEI or serial number.",
                    ));
                }
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut *tx)
                    .await?;
                let device = sqlx::query(
                    "SELECT variant_id, status, current_cost, location_id
                     FROM devices WHERE id = $1 FOR UPDATE",
                )
                .bind(device_id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| AppError::validation("Device not found."))?;
                let device_variant: String = device.try_get("variant_id")?;
                if device_variant != line.variant_id {
                    return Err(AppError::validation(
                        "This device is not part of the selected item.",
                    ));
                }
                let status: String = device.try_get("status")?;
                if status != "available" && status != "return_hold" {
                    return Err(AppError::conflict("Device is not in stock."));
                }
                let at_location: Option<String> = device.try_get("location_id")?;
                if at_location.as_deref() != Some(location_id.as_str()) {
                    return Err(AppError::conflict("Device is not at this location."));
                }
                // R1=A: negative adjustments respect other orders' holds.
                super::reservations::check_device_atp(&mut tx, device_id, None).await?;
                let cost: Decimal = device.try_get("current_cost")?;
                device_shortages.push((line.variant_id.clone(), device_id.to_string(), cost));
            }
            ("serialized", None) => {
                return Err(AppError::validation(
                    "Choose the specific device to correct.",
                ));
            }
            _ => {
                return Err(AppError::validation(
                    "This item's tracking setting is not recognised. Check the product.",
                ));
            }
        }
    }
    if qty_deltas.is_empty() && device_shortages.is_empty() {
        return Err(AppError::validation(
            "This stock correction would not change any stock.",
        ));
    }
    // L1/L2: surplus on lot-tracked variants requires real lot facts;
    // shortages reduce explicitly identified lots FEFO.
    let mut surplus_lots: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    for line in &normalized {
        if line.device_id.is_some() || line.qty <= Decimal::ZERO {
            continue;
        }
        let settings = super::lots::get_settings(&mut tx, &line.variant_id).await?;
        if settings.lot_tracking {
            let (code, expiry, supplier) = super::lots::require_intake_lot(
                &mut tx,
                &line.variant_id,
                &super::lots::LotInput {
                    supplier_lot_code: line.supplier_lot_code.clone(),
                    expiry_date: line.expiry_date,
                    supplier_id: line.supplier_id.clone(),
                },
                None,
            )
            .await?;
            let supplier = supplier
                .ok_or_else(|| AppError::validation("Choose a supplier for the new batch."))?;
            let lot_id = super::lots::ensure_lot(
                &mut tx,
                actor_id,
                &line.variant_id,
                &supplier,
                &code,
                expiry,
            )
            .await?;
            surplus_lots.insert(line.variant_id.clone(), lot_id);
        }
    }
    let memo = format!("adjustment {reason_code} {note}")
        .trim()
        .to_string();
    let posted = post_adjustment_document(
        &mut tx,
        actor_id,
        &request.period_id,
        &location_id,
        "standalone_adjustment",
        &memo,
        &qty_deltas,
        &device_shortages,
        "ADJ",
    )
    .await?;
    let adjustment_id = new_id();
    sqlx::query(
        "INSERT INTO inventory_adjustments (
            id, location_id, reason_code, note, period_id,
            document_id, journal_id, idempotency_key, created_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    )
    .bind(&adjustment_id)
    .bind(&location_id)
    .bind(&reason_code)
    .bind(&note)
    .bind(&request.period_id)
    .bind(&posted.document_id)
    .bind(&posted.journal_id)
    .bind(request.idempotency_key.trim())
    .bind(actor_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| {
        AppError::conflict(
            "This stock correction was already saved with different details. Start a new one.",
        )
    })?;
    let mut shortage_allocations: std::collections::BTreeMap<
        String,
        Vec<(Option<String>, Decimal)>,
    > = std::collections::BTreeMap::new();
    for line in &normalized {
        if !line.shortage_lots.is_empty() {
            shortage_allocations.insert(line.variant_id.clone(), line.shortage_lots.clone());
        }
    }
    for delta in &qty_deltas {
        if delta.qty_delta < Decimal::ZERO {
            let shortage = -delta.qty_delta;
            let enforcing = super::lots::lot_enforcing(&mut tx, &delta.variant_id).await?;
            match shortage_allocations.get(&delta.variant_id) {
                Some(allocations) => {
                    if !enforcing {
                        return Err(AppError::validation(
                            "Batches can only be used for items that track batches.",
                        ));
                    }
                    super::lots::consume_shortage_lots(
                        &mut tx,
                        &delta.variant_id,
                        &location_id,
                        allocations,
                        shortage,
                        "adjustment",
                        Some(&posted.document_id),
                        None,
                        actor_id,
                    )
                    .await?;
                }
                None => {
                    if enforcing {
                        return Err(AppError::validation(
                            "Choose which batches the missing stock comes from.",
                        ));
                    }
                    super::lots::consume_identified(
                        &mut tx,
                        &delta.variant_id,
                        &location_id,
                        shortage,
                        "adjustment",
                        Some(&posted.document_id),
                        None,
                        actor_id,
                    )
                    .await?;
                }
            }
        } else if let Some(lot_id) = surplus_lots.get(&delta.variant_id) {
            super::lots::receive_to_lot(
                &mut tx,
                &delta.variant_id,
                &location_id,
                lot_id,
                delta.qty_delta,
                "adjustment",
                Some(&posted.document_id),
                None,
                actor_id,
            )
            .await?;
        }
        sqlx::query(
            "INSERT INTO inventory_adjustment_lines (
                id, adjustment_id, variant_id, quantity_change, unit_cost, value_amount
             ) VALUES ($1,$2,$3,$4,$5,$6)",
        )
        .bind(new_id())
        .bind(&adjustment_id)
        .bind(&delta.variant_id)
        .bind(delta.qty_delta)
        .bind(delta.unit_cost)
        .bind(delta.value_delta)
        .execute(&mut *tx)
        .await?;
    }
    for (variant_id, device_id, cost) in &device_shortages {
        sqlx::query(
            "INSERT INTO inventory_adjustment_lines (
                id, adjustment_id, variant_id, device_id,
                quantity_change, value_amount
             ) VALUES ($1,$2,$3,$4,-1,$5)",
        )
        .bind(new_id())
        .bind(&adjustment_id)
        .bind(variant_id)
        .bind(device_id)
        .bind(-*cost)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'inventory_adjustment.post','inventory_adjustment',$3,
                 jsonb_build_object('reason_code',$4,'document_id',$5))",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(&adjustment_id)
    .bind(&reason_code)
    .bind(&posted.document_id)
    .execute(&mut *tx)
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
    let view = load_adjustment_view(&mut tx, &posted.document_id).await?;
    tx.commit().await?;
    Ok(view)
}

async fn load_adjustment_view(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
) -> Result<AdjustmentView, AppError> {
    let header = sqlx::query(
        "SELECT id, location_id, reason_code, note, document_id, journal_id
         FROM inventory_adjustments WHERE document_id = $1",
    )
    .bind(document_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Stock correction not found."))?;
    let adjustment_id: String = header.try_get("id")?;
    let rows = sqlx::query(
        "SELECT variant_id, device_id, quantity_change, unit_cost, value_amount
         FROM inventory_adjustment_lines WHERE adjustment_id = $1 ORDER BY variant_id",
    )
    .bind(&adjustment_id)
    .fetch_all(&mut **tx)
    .await?;
    Ok(AdjustmentView {
        id: adjustment_id,
        location_id: header.try_get("location_id")?,
        reason_code: header.try_get("reason_code")?,
        note: header.try_get("note")?,
        document_id: header.try_get("document_id")?,
        journal_id: header.try_get("journal_id")?,
        lines: rows
            .into_iter()
            .map(|row| {
                let unit: Option<Decimal> = row.try_get("unit_cost")?;
                Ok(AdjustmentLineView {
                    variant_id: row.try_get("variant_id")?,
                    device_id: row.try_get("device_id")?,
                    quantity_change: quantity_string(row.try_get("quantity_change")?),
                    unit_cost: unit.map(money_string),
                    value_amount: money_string(row.try_get("value_amount")?),
                })
            })
            .collect::<Result<Vec<_>, AppError>>()?,
    })
}

#[derive(Debug, Serialize)]
pub struct AdjustmentSummary {
    pub id: String,
    pub location_id: String,
    pub reason_code: String,
    pub note: String,
    pub document_id: String,
    pub line_count: i64,
    pub value_total: String,
}

pub async fn list_adjustments(pool: &PgPool) -> Result<Vec<AdjustmentSummary>, AppError> {
    let rows = sqlx::query(
        "SELECT a.id, a.location_id, a.reason_code, a.note, a.document_id,
                COUNT(l.id) AS line_count,
                COALESCE(SUM(l.value_amount), 0) AS value_total
         FROM inventory_adjustments a
         LEFT JOIN inventory_adjustment_lines l ON l.adjustment_id = a.id
         GROUP BY a.id
         ORDER BY a.created_at DESC
         LIMIT 100",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(AdjustmentSummary {
                id: row.try_get("id")?,
                location_id: row.try_get("location_id")?,
                reason_code: row.try_get("reason_code")?,
                note: row.try_get("note")?,
                document_id: row
                    .try_get::<Option<String>, _>("document_id")?
                    .unwrap_or_default(),
                line_count: row.try_get("line_count")?,
                value_total: money_string(row.try_get("value_total")?),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reason_other_requires_note() {
        assert!(normalize_reason("loss", None).is_ok());
        assert!(normalize_reason("other", Some("  ")).is_err());
        assert!(normalize_reason("other", Some("found broken unit")).is_ok());
        assert!(normalize_reason("bogus", None).is_err());
        // Waste, staff meal and comp are for stock corrections only.
        assert!(normalize_reason("waste", None).is_err());
        assert_eq!(
            normalize_adjustment_reason(" waste ", None).unwrap(),
            ("waste".to_string(), String::new())
        );
        assert!(normalize_adjustment_reason("staff_meal", Some("lunch")).is_ok());
        assert!(normalize_adjustment_reason("comp", Some("  ")).is_ok());
        assert!(normalize_adjustment_reason("loss", None).is_ok());
        assert!(normalize_adjustment_reason("comp", Some(&"x".repeat(501))).is_err());
    }

    #[test]
    fn transit_location_never_selectable() {
        assert!(validate_location_selectable("TRANSIT", true, "loc_transit").is_err());
        assert!(validate_location_selectable("MAIN", false, "loc_x").is_err());
        assert!(validate_location_selectable("MAIN", true, "loc_x").is_ok());
    }
}

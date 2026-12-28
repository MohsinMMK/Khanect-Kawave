use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_quantity, quantity_string, round_money};

use super::adjustments::{post_adjustment_document, resolve_quantity_delta};
use super::cost::accessory_issue_value;

// Phase 4 slice: non-posting stocktake drafts (S1=A).
// Sessions capture an expected-stock snapshot at the current location.
// Nothing here writes stock_cost_events, devices, journals, or documents.

#[derive(Debug, Clone, Serialize)]
pub struct StocktakeSessionSummary {
    pub id: String,
    pub location_id: String,
    pub location_code: String,
    pub location_name: String,
    pub status: String,
    pub version: i32,
    pub snapshot_at: String,
    pub note: String,
    pub stale: bool,
    pub approval_reason: String,
    pub posted_document_id: Option<String>,
    pub counted_lines: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StocktakeLine {
    pub id: String,
    pub variant_id: String,
    pub sku: String,
    pub variant_name: String,
    pub product_name: String,
    pub tracking_mode: String,
    pub device_id: Option<String>,
    pub device_status: Option<String>,
    /// The device's IMEI and serial values (empty for quantity lines), so a
    /// count row names the phone in hand without a separate device lookup.
    pub device_identifiers: Vec<String>,
    pub expected_quantity: String,
    pub expected_unit_cost: String,
    pub expected_value: String,
    pub counted_quantity: Option<String>,
    pub variance_quantity: Option<String>,
    pub variance_value: Option<String>,
    pub recount_confirmed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct StocktakeSession {
    pub id: String,
    pub location_id: String,
    pub location_code: String,
    pub location_name: String,
    pub status: String,
    pub version: i32,
    pub snapshot_at: String,
    pub note: String,
    pub stale: bool,
    pub recount_required: bool,
    pub approval_reason: String,
    pub posted_document_id: Option<String>,
    pub posted_at: Option<String>,
    pub lines: Vec<StocktakeLine>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateStocktake {
    pub note: Option<String>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct StocktakeCountLine {
    pub variant_id: String,
    pub device_id: Option<String>,
    pub counted_quantity: String,
}

#[derive(Debug, Deserialize)]
pub struct RecordStocktakeCounts {
    pub expected_version: i32,
    pub recount_confirmed: Option<bool>,
    pub lines: Vec<StocktakeCountLine>,
}

#[derive(Debug, Deserialize)]
pub struct RebaseStocktake {
    pub expected_version: i32,
}

pub async fn create_session(
    pool: &PgPool,
    actor_id: &str,
    request: CreateStocktake,
) -> Result<StocktakeSession, AppError> {
    let note = normalize_note(request.note)?;
    let key = normalize_key(request.idempotency_key)?;
    if let Some(key) = key.as_deref()
        && let Some(existing) = find_by_key(pool, key).await?
    {
        if existing.note != note {
            return Err(AppError::idempotency_mismatch());
        }
        return load_session(pool, &existing.id).await;
    }
    let mut tx = pool.begin().await?;
    // Lock order: location state first, then session rows, then variants.
    let location_id = super::locations::current_stock_location(&mut tx).await?;
    // Recheck under the location lock: a concurrent identical create may have
    // committed between the fast-path lookup above and this transaction.
    if let Some(key) = key.as_deref()
        && let Some(existing) = find_by_key_tx(&mut tx, key).await?
    {
        if existing.note != note {
            return Err(AppError::idempotency_mismatch());
        }
        let id = existing.id;
        tx.rollback().await?;
        return load_session(pool, &id).await;
    }
    let id = new_id();
    sqlx::query(
        "INSERT INTO stocktake_sessions (
            id, location_id, note, idempotency_key,
            created_by_user_id, updated_by_user_id
         ) VALUES ($1,$2,$3,$4,$5,$5)",
    )
    .bind(&id)
    .bind(&location_id)
    .bind(&note)
    .bind(key.as_deref())
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    capture_expected(&mut tx, &id, &location_id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "stocktake_session.create",
        &id,
        serde_json::json!({ "location_id": location_id, "note": note }),
    )
    .await?;
    tx.commit().await?;
    load_session(pool, &id).await
}

pub async fn list_sessions(pool: &PgPool) -> Result<Vec<StocktakeSessionSummary>, AppError> {
    let rows = sqlx::query(
        "SELECT s.id, s.location_id, l.code AS location_code, l.name AS location_name,
                s.status, s.version, s.snapshot_at, s.note, s.approval_reason,
                s.posted_document_id,
                (SELECT COUNT(*) FROM stocktake_count_lines c WHERE c.session_id = s.id) AS counted_lines,
                s.created_at, s.updated_at
         FROM stocktake_sessions s
         JOIN inventory_locations l ON l.id = s.location_id
         -- Open counts (not yet posted) come first.
         ORDER BY s.posted_at IS NOT NULL, s.created_at DESC, s.id DESC
         LIMIT 100",
    )
    .fetch_all(pool)
    .await?;
    let mut out = Vec::new();
    for row in rows {
        let id: String = row.try_get("id")?;
        let stale = is_stale(pool, &id).await?;
        out.push(StocktakeSessionSummary {
            id,
            location_id: row.try_get("location_id")?,
            location_code: row.try_get("location_code")?,
            location_name: row.try_get("location_name")?,
            status: row.try_get("status")?,
            version: row.try_get("version")?,
            snapshot_at: row.try_get::<DateTime<Utc>, _>("snapshot_at")?.to_rfc3339(),
            note: row.try_get("note")?,
            stale,
            approval_reason: row.try_get("approval_reason")?,
            posted_document_id: row.try_get("posted_document_id")?,
            counted_lines: row.try_get("counted_lines")?,
            created_at: row.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
            updated_at: row.try_get::<DateTime<Utc>, _>("updated_at")?.to_rfc3339(),
        });
    }
    Ok(out)
}

pub async fn get_session(pool: &PgPool, id: &str) -> Result<StocktakeSession, AppError> {
    load_session(pool, id).await
}

pub async fn record_counts(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: RecordStocktakeCounts,
) -> Result<StocktakeSession, AppError> {
    if request.lines.is_empty() || request.lines.len() > 500 {
        return Err(AppError::validation("Count between 1 and 500 lines."));
    }
    let recount_confirmed = request.recount_confirmed.unwrap_or(false);
    let mut tx = pool.begin().await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = load_header_for_update(&mut tx, id).await?;
    require_version(header.version, request.expected_version)?;
    if header.status != "draft" {
        return Err(AppError::conflict("This stock count is no longer open."));
    }
    require_unposted(&header)?;
    let stale = compute_stale(&mut tx, id, &header.location_id).await?;
    if stale && !recount_confirmed {
        return Err(AppError::conflict(
            "Stock moved since the count started. Refresh the count and confirm the recount.",
        ));
    }
    if header.recount_outstanding && !recount_confirmed {
        return Err(AppError::conflict(
            "Stock moved during this count. Review every line and confirm the recount.",
        ));
    }
    let mut normalized = Vec::with_capacity(request.lines.len());
    for line in &request.lines {
        normalized.push(normalize_count_line(&mut tx, id, &header.location_id, line).await?);
    }
    normalized.sort_by(|a, b| {
        a.variant_id
            .cmp(&b.variant_id)
            .then(a.device_id.cmp(&b.device_id))
    });
    for line in &normalized {
        super::stock::lock_variant_any_status(&mut tx, &line.variant_id).await?;
    }
    for line in &normalized {
        sqlx::query(
            "INSERT INTO stocktake_count_lines (
                id, session_id, variant_id, device_id,
                counted_quantity, recount_confirmed, counted_by_user_id
             ) VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (session_id, variant_id, (COALESCE(device_id, '')))
             DO UPDATE SET counted_quantity = EXCLUDED.counted_quantity,
                           recount_confirmed = EXCLUDED.recount_confirmed,
                           counted_by_user_id = EXCLUDED.counted_by_user_id,
                           counted_at = now(), updated_at = now()",
        )
        .bind(new_id())
        .bind(id)
        .bind(&line.variant_id)
        .bind(line.device_id.as_deref())
        .bind(line.counted_quantity)
        .bind(recount_confirmed)
        .bind(actor_id)
        .execute(&mut *tx)
        .await
        .map_err(|_| AppError::internal())?;
    }
    // Outstanding recount work derives from every retained count row, but
    // only once a rebase created the obligation: confirming one line after
    // a rebase must not clear the flag while other retained counts stay
    // unconfirmed, and ordinary unconfirmed counts must not block anything.
    sqlx::query(
        "UPDATE stocktake_sessions SET version = version + 1, updated_at = now(),
                updated_by_user_id = $2, recount_outstanding = (
                    recount_outstanding AND EXISTS (
                        SELECT 1 FROM stocktake_count_lines
                        WHERE session_id = $1 AND recount_confirmed = FALSE
                    )
                )
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "stocktake_session.count",
        id,
        serde_json::json!({
            "lines": normalized.len(),
            "recount_confirmed": recount_confirmed,
        }),
    )
    .await?;
    tx.commit().await?;
    load_session(pool, id).await
}

pub async fn rebase_session(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: RebaseStocktake,
) -> Result<StocktakeSession, AppError> {
    let mut tx = pool.begin().await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = load_header_for_update(&mut tx, id).await?;
    require_version(header.version, request.expected_version)?;
    if header.status != "draft" {
        return Err(AppError::conflict("This stock count is no longer open."));
    }
    require_unposted(&header)?;
    sqlx::query("DELETE FROM stocktake_expected_lines WHERE session_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    capture_expected(&mut tx, id, &header.location_id).await?;
    sqlx::query(
        "UPDATE stocktake_count_lines SET recount_confirmed = FALSE, updated_at = now()
         WHERE session_id = $1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    // Retained counts predate the new snapshot, so they stay flagged until the
    // recount is explicitly confirmed even though the snapshot is fresh again.
    sqlx::query(
        "UPDATE stocktake_sessions SET recount_outstanding = EXISTS (
            SELECT 1 FROM stocktake_count_lines WHERE session_id = $1
         ) WHERE id = $1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE stocktake_sessions SET version = version + 1, snapshot_at = now(),
                updated_at = now(), updated_by_user_id = $2
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "stocktake_session.rebase",
        id,
        serde_json::json!({}),
    )
    .await?;
    tx.commit().await?;
    load_session(pool, id).await
}

/// Owner-only approval with mandatory reason (S1=A). Approval and posting
/// are atomic in an open accounting period (S2=A). The session must be
/// fresh: intervening stock movement rejects posting until rebase plus an
/// explicitly confirmed recount. No silent undo: posted sessions cannot be
/// approved again and inventory_adjustment documents have no generic
/// reversal path.
#[derive(Debug, Deserialize)]
pub struct SurplusCostInput {
    pub variant_id: String,
    pub unit_cost: String,
    #[serde(default)]
    pub supplier_lot_code: Option<String>,
    #[serde(default)]
    pub expiry_date: Option<chrono::NaiveDate>,
    #[serde(default)]
    pub supplier_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ShortageLotApproval {
    pub variant_id: String,
    #[serde(default)]
    pub lot_id: Option<String>,
    pub quantity: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApproveStocktake {
    pub expected_version: i32,
    pub period_id: String,
    pub reason_code: String,
    pub note: Option<String>,
    pub idempotency_key: String,
    pub surplus_costs: Option<Vec<SurplusCostInput>>,
    /// Explicit shortage allocation for lot-enforcing variants. Required
    /// for every shortage on such a variant; forbidden otherwise.
    #[serde(default)]
    pub shortage_lots: Option<Vec<ShortageLotApproval>>,
}

pub async fn approve_and_post(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: ApproveStocktake,
) -> Result<StocktakeSession, AppError> {
    use super::ledger::{
        hash_payload, lock_idempotency, record_idempotency, require_idempotency_key,
    };
    require_idempotency_key(&request.idempotency_key)?;
    let (reason_code, reason_note) =
        super::adjustments::normalize_reason(&request.reason_code, request.note.as_deref())?;
    let mut surplus_costs = std::collections::BTreeMap::new();
    let mut surplus_lot_inputs: std::collections::BTreeMap<String, super::lots::LotInput> =
        std::collections::BTreeMap::new();
    for input in request.surplus_costs.unwrap_or_default() {
        let cost = crate::money::parse_money(&input.unit_cost)
            .map_err(|_| AppError::validation("Enter a valid cost for the extra stock."))?;
        if cost <= Decimal::ZERO {
            return Err(AppError::validation(
                "Enter a cost above zero for the extra stock.",
            ));
        }
        surplus_costs.insert(input.variant_id.trim().to_string(), cost);
        if input.supplier_lot_code.is_some()
            || input.expiry_date.is_some()
            || input.supplier_id.is_some()
        {
            surplus_lot_inputs.insert(
                input.variant_id.trim().to_string(),
                super::lots::LotInput {
                    supplier_lot_code: super::lots::normalize_lot_code(
                        input.supplier_lot_code.as_deref(),
                    )?,
                    expiry_date: input.expiry_date,
                    supplier_id: input
                        .supplier_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned),
                },
            );
        }
    }
    let hash = hash_payload(&serde_json::json!({
        "session_id": id,
        "expected_version": request.expected_version,
        "period_id": request.period_id,
        "reason_code": reason_code,
        "reason_note": reason_note,
        "surplus_costs": surplus_costs.iter().map(|(k, v)| (k, money_string(*v))).collect::<Vec<_>>(),
        "surplus_lots": surplus_lot_inputs,
        "shortage_lots": request.shortage_lots,
    }));
    let mut tx = pool.begin().await?;
    if let Some((_existing, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        tx.commit().await?;
        return load_session(pool, id).await;
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    // Lock order: location state, session header, variants sorted, devices,
    // open period (inside post_ledger via post_adjustment_document).
    super::locations::lock_location_state(&mut tx).await?;
    let header = load_header_for_update(&mut tx, id).await?;
    require_version(header.version, request.expected_version)?;
    if header.status != "draft" {
        return Err(AppError::conflict("This stock count is no longer open."));
    }
    require_unposted(&header)?;
    if compute_stale(&mut tx, id, &header.location_id).await? {
        return Err(AppError::conflict(
            "Stock moved since the count started. Refresh the count and confirm the recount.",
        ));
    }
    // The flag is maintained from all retained rows on every save, so the
    // header value already reflects partial confirmations.
    if header.recount_outstanding {
        return Err(AppError::conflict(
            "Stock moved during this count. Review every line and confirm the recount.",
        ));
    }
    // Gather counted variances: expected rows plus found-stock extras.
    struct Variance {
        variant_id: String,
        device_id: Option<String>,
        tracking: String,
        counted: Decimal,
        expected: Decimal,
    }
    let mut variances: Vec<Variance> = Vec::new();
    let expected_rows = sqlx::query(
        "SELECT e.variant_id, e.device_id, v.tracking_mode,
                e.expected_quantity, c.counted_quantity
         FROM stocktake_expected_lines e
         JOIN variants v ON v.id = e.variant_id
         LEFT JOIN stocktake_count_lines c
           ON c.session_id = e.session_id AND c.variant_id = e.variant_id
              AND c.device_id IS NOT DISTINCT FROM e.device_id
         WHERE e.session_id = $1",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    for row in expected_rows {
        let counted: Option<Decimal> = row.try_get("counted_quantity")?;
        if let Some(counted) = counted {
            variances.push(Variance {
                variant_id: row.try_get("variant_id")?,
                device_id: row.try_get("device_id")?,
                tracking: row.try_get("tracking_mode")?,
                counted,
                expected: row.try_get("expected_quantity")?,
            });
        }
    }
    let extra_rows = sqlx::query(
        "SELECT c.variant_id, c.device_id, v.tracking_mode, c.counted_quantity
         FROM stocktake_count_lines c
         JOIN variants v ON v.id = c.variant_id
         LEFT JOIN stocktake_expected_lines e
           ON e.session_id = c.session_id AND e.variant_id = c.variant_id
              AND e.device_id IS NOT DISTINCT FROM c.device_id
         WHERE c.session_id = $1 AND e.id IS NULL",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    for row in extra_rows {
        variances.push(Variance {
            variant_id: row.try_get("variant_id")?,
            device_id: row.try_get("device_id")?,
            tracking: row.try_get("tracking_mode")?,
            counted: row.try_get("counted_quantity")?,
            expected: Decimal::ZERO,
        });
    }
    if variances.is_empty() {
        return Err(AppError::validation(
            "Count at least one line before approving.",
        ));
    }
    variances.sort_by(|a, b| {
        a.variant_id
            .cmp(&b.variant_id)
            .then(a.device_id.cmp(&b.device_id))
    });
    for variance in &variances {
        super::stock::lock_variant_any_status(&mut tx, &variance.variant_id).await?;
    }
    let mut qty_inputs: Vec<(String, Decimal, Option<Decimal>)> = Vec::new();
    let mut device_shortages: Vec<(String, String)> = Vec::new();
    for variance in &variances {
        let delta = variance.counted - variance.expected;
        if delta == Decimal::ZERO {
            continue;
        }
        match (variance.tracking.as_str(), variance.device_id.as_deref()) {
            ("quantity", None) => {
                qty_inputs.push((
                    variance.variant_id.clone(),
                    delta,
                    surplus_costs.get(&variance.variant_id).copied(),
                ));
            }
            ("quantity", Some(_)) => {
                return Err(AppError::validation(
                    "Accessories are counted by quantity, not by device.",
                ));
            }
            ("serialized", Some(device_id)) => {
                if delta == Decimal::ONE {
                    // A positive device variance with no expectation is
                    // unknown surplus: it must enter through
                    // identifier-validated intake, never adjustment.
                    return Err(AppError::validation(
                        "A device that is not in the system must be received with its IMEI or serial number.",
                    ));
                }
                if delta != -Decimal::ONE {
                    return Err(AppError::validation(
                        "A device difference must be -1, 0 or 1.",
                    ));
                }
                device_shortages.push((variance.variant_id.clone(), device_id.to_string()));
            }
            ("serialized", None) => {
                if delta > Decimal::ZERO {
                    return Err(AppError::validation(
                        "Extra stock of an item that tracks batches needs batch details. Extra devices must be received with their IMEI or serial number.",
                    ));
                }
                return Err(AppError::validation("Choose the device that differs."));
            }
            _ => {
                return Err(AppError::validation(
                    "This item's tracking setting is not recognised. Check the product.",
                ));
            }
        }
    }
    // Resolve quantity deltas against the live pool (fresh snapshot, so this
    // matches the preview) and validate device shortages still in stock.
    let mut qty_deltas = Vec::new();
    for (variant_id, delta, cost) in &qty_inputs {
        qty_deltas.push(
            resolve_quantity_delta(&mut tx, variant_id, &header.location_id, *delta, *cost).await?,
        );
    }
    let mut devices: Vec<(String, String, Decimal)> = Vec::new();
    for (variant_id, device_id) in &device_shortages {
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
        .ok_or_else(|| {
            AppError::conflict(
                "A counted device has left stock. Refresh the count and count again.",
            )
        })?;
        if device.try_get::<String, _>("variant_id")? != *variant_id {
            return Err(AppError::validation(
                "This device is not part of the selected item.",
            ));
        }
        let status: String = device.try_get("status")?;
        if status != "available" && status != "return_hold" {
            return Err(AppError::conflict(
                "A counted device has left stock. Refresh the count and count again.",
            ));
        }
        if device
            .try_get::<Option<String>, _>("location_id")?
            .as_deref()
            != Some(header.location_id.as_str())
        {
            return Err(AppError::conflict(
                "A counted device has left stock. Refresh the count and count again.",
            ));
        }
        // R1=A: stocktake shortages respect other orders' device holds.
        super::reservations::check_device_atp(&mut tx, device_id, None).await?;
        devices.push((
            variant_id.clone(),
            device_id.clone(),
            device.try_get("current_cost")?,
        ));
    }
    let approval_reason = format!("{reason_code} {reason_note}").trim().to_string();
    if qty_deltas.is_empty() && devices.is_empty() {
        // Zero-variance approval: audited, no stock or ledger effect. The
        // open-period guard still applies: approval is always a posting
        // decision, even when it moves nothing.
        super::period::lock_open_period(&mut tx, &request.period_id).await?;
        sqlx::query(
            "UPDATE stocktake_sessions SET version = version + 1, updated_at = now(),
                    updated_by_user_id = $2, approval_reason = $3, approved_by_user_id = $2,
                    posted_at = now()
             WHERE id = $1",
        )
        .bind(id)
        .bind(actor_id)
        .bind(&approval_reason)
        .execute(&mut *tx)
        .await?;
        write_audit(
            &mut tx,
            actor_id,
            "stocktake_session.approve",
            id,
            serde_json::json!({ "reason_code": reason_code, "zero_variance": true }),
        )
        .await?;
        // Idempotency still recorded so a retried approval replays cleanly.
        // No document exists; the key maps to no document or journal.
        use super::ledger::record_idempotency_optional;
        record_idempotency_optional(
            &mut tx,
            actor_id,
            &request.idempotency_key,
            &hash,
            None,
            None,
        )
        .await?;
        tx.commit().await?;
        return load_session(pool, id).await;
    }
    // L1/L2: surplus on lot-tracked variants requires real lot facts;
    // shortages reduce explicitly identified lots FEFO.
    let mut surplus_lots: std::collections::BTreeMap<String, String> =
        std::collections::BTreeMap::new();
    for delta in &qty_deltas {
        if delta.qty_delta <= Decimal::ZERO {
            continue;
        }
        let settings = super::lots::get_settings(&mut tx, &delta.variant_id).await?;
        if settings.lot_tracking {
            let input = surplus_lot_inputs
                .get(&delta.variant_id)
                .cloned()
                .unwrap_or(super::lots::LotInput {
                    supplier_lot_code: None,
                    expiry_date: None,
                    supplier_id: None,
                });
            let (code, expiry, supplier) =
                super::lots::require_intake_lot(&mut tx, &delta.variant_id, &input, None).await?;
            let supplier = supplier
                .ok_or_else(|| AppError::validation("Choose a supplier for the new batch."))?;
            surplus_lots.insert(
                delta.variant_id.clone(),
                super::lots::ensure_lot(
                    &mut tx,
                    actor_id,
                    &delta.variant_id,
                    &supplier,
                    &code,
                    expiry,
                )
                .await?,
            );
        }
    }
    let memo = format!("stocktake {reason_code} {reason_note}")
        .trim()
        .to_string();
    let posted = post_adjustment_document(
        &mut tx,
        actor_id,
        &request.period_id,
        &header.location_id,
        "stocktake_posting",
        &memo,
        &qty_deltas,
        &devices,
        "STK",
    )
    .await?;
    let mut shortage_allocations: std::collections::BTreeMap<
        String,
        Vec<(Option<String>, Decimal)>,
    > = std::collections::BTreeMap::new();
    for allocation in request.shortage_lots.unwrap_or_default() {
        let variant_id = allocation.variant_id.trim().to_string();
        if variant_id.is_empty() {
            return Err(AppError::validation("Choose the item for the batch."));
        }
        let lot_id = allocation
            .lot_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        let quantity = crate::money::parse_quantity(&allocation.quantity).map_err(|_| {
            AppError::validation("The batch quantity can have at most 4 decimal places.")
        })?;
        shortage_allocations
            .entry(variant_id)
            .or_default()
            .push((lot_id, quantity));
    }
    for variant_id in shortage_allocations.keys() {
        if !qty_deltas
            .iter()
            .any(|delta| &delta.variant_id == variant_id && delta.qty_delta < Decimal::ZERO)
        {
            return Err(AppError::validation(
                "Batches can only be used when the stock of the same accessory is short.",
            ));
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
                        &header.location_id,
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
                        &header.location_id,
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
                &header.location_id,
                lot_id,
                delta.qty_delta,
                "adjustment",
                Some(&posted.document_id),
                None,
                actor_id,
            )
            .await?;
        }
    }
    sqlx::query(
        "UPDATE stocktake_sessions SET version = version + 1, updated_at = now(),
                updated_by_user_id = $2, approval_reason = $3, approved_by_user_id = $2,
                posted_document_id = $4, posted_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .bind(&approval_reason)
    .bind(&posted.document_id)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "stocktake_session.approve",
        id,
        serde_json::json!({
            "reason_code": reason_code,
            "document_id": posted.document_id,
            "journal_id": posted.journal_id,
        }),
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
    tx.commit().await?;
    load_session(pool, id).await
}

struct SessionHeader {
    location_id: String,
    status: String,
    version: i32,
    recount_outstanding: bool,
    posted: bool,
}

/// Posted sessions (including zero-variance approvals) are immutable:
/// approval never flips `status`, so every mutating endpoint must refuse
/// work once `posted_at` is set.
fn require_unposted(header: &SessionHeader) -> Result<(), AppError> {
    if header.posted {
        return Err(AppError::conflict(
            "This stock count is already finished and cannot be changed.",
        ));
    }
    Ok(())
}

struct NormalizedCount {
    variant_id: String,
    device_id: Option<String>,
    counted_quantity: Decimal,
}

fn normalize_note(note: Option<String>) -> Result<String, AppError> {
    let note = note.unwrap_or_default().trim().to_string();
    if note.chars().count() > 500 {
        return Err(AppError::validation(
            "Note must be 500 characters or fewer.",
        ));
    }
    Ok(note)
}

fn normalize_key(key: Option<String>) -> Result<Option<String>, AppError> {
    match key.map(|value| value.trim().to_string()) {
        Some(value) if value.is_empty() => Ok(None),
        Some(value) => {
            if value.len() > 128 {
                return Err(AppError::validation(
                    "Something went wrong with this request. Reload the page and try again.",
                ));
            }
            Ok(Some(value))
        }
        None => Ok(None),
    }
}

/// Non-posting variance preview. Shortages exhaust the expected pool value
/// through the established issue-value calculation, so a full shortage of a
/// quantity pool previews the whole expected value instead of a rounded
/// average product. Surpluses preview at the current average.
fn preview_variance_value(
    counted: Decimal,
    expected_qty: Decimal,
    expected_value: Decimal,
    expected_avg: Decimal,
) -> Decimal {
    if counted >= expected_qty {
        return round_money((counted - expected_qty) * expected_avg);
    }
    match accessory_issue_value(
        expected_qty - counted,
        expected_qty,
        expected_value,
        expected_avg,
    ) {
        Ok(issued) => -issued,
        Err(_) => round_money((counted - expected_qty) * expected_avg),
    }
}

fn require_version(current: i32, expected: i32) -> Result<(), AppError> {
    if current != expected {
        return Err(AppError::conflict(
            "This stock count changed. Reload and try again.",
        ));
    }
    Ok(())
}

async fn find_by_key(
    pool: &PgPool,
    key: &str,
) -> Result<Option<StocktakeSessionSummaryLite>, AppError> {
    let row = sqlx::query("SELECT id, note FROM stocktake_sessions WHERE idempotency_key = $1")
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(map_key_row))
}

async fn find_by_key_tx(
    tx: &mut Transaction<'_, Postgres>,
    key: &str,
) -> Result<Option<StocktakeSessionSummaryLite>, AppError> {
    let row = sqlx::query("SELECT id, note FROM stocktake_sessions WHERE idempotency_key = $1")
        .bind(key)
        .fetch_optional(&mut **tx)
        .await?;
    Ok(row.map(map_key_row))
}

fn map_key_row(row: sqlx::postgres::PgRow) -> StocktakeSessionSummaryLite {
    StocktakeSessionSummaryLite {
        id: row.try_get("id").unwrap_or_default(),
        note: row.try_get("note").unwrap_or_default(),
    }
}

struct StocktakeSessionSummaryLite {
    id: String,
    note: String,
}

async fn load_header_for_update(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<SessionHeader, AppError> {
    let row = sqlx::query(
        "SELECT location_id, status, version, recount_outstanding,
                posted_at IS NOT NULL AS posted
         FROM stocktake_sessions WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Stock count not found."))?;
    Ok(SessionHeader {
        location_id: row.try_get("location_id")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        recount_outstanding: row.try_get("recount_outstanding")?,
        posted: row.try_get("posted")?,
    })
}

async fn normalize_count_line(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
    location_id: &str,
    line: &StocktakeCountLine,
) -> Result<NormalizedCount, AppError> {
    let counted = parse_quantity(&line.counted_quantity).map_err(|_| {
        AppError::validation("A counted quantity can have at most 4 decimal places.")
    })?;
    if counted < Decimal::ZERO {
        return Err(AppError::validation(
            "A counted quantity cannot be below zero.",
        ));
    }
    // Inactive variants stay countable: deactivation is permitted with
    // remaining stock, and a non-posting draft must reflect physical inventory.
    let variant = sqlx::query("SELECT tracking_mode, stock_mode FROM variants WHERE id = $1")
        .bind(line.variant_id.trim())
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::validation("Item not found."))?;
    let tracking_mode: String = variant.try_get("tracking_mode")?;
    // Made to order holds no stock, so there is nothing to count.
    if variant.try_get::<String, _>("stock_mode")? == "made_to_order" {
        return Err(AppError::conflict(crate::error::MADE_TO_ORDER_NO_STOCK));
    }
    match (tracking_mode.as_str(), line.device_id.as_deref()) {
        ("quantity", None) => Ok(NormalizedCount {
            variant_id: line.variant_id.trim().to_string(),
            device_id: None,
            counted_quantity: counted,
        }),
        ("quantity", Some(_)) => Err(AppError::validation(
            "Accessories are counted by quantity, not by device.",
        )),
        ("serialized", Some(device_id)) => {
            if counted != Decimal::ZERO && counted != Decimal::ONE {
                return Err(AppError::validation("A device is counted as 0 or 1."));
            }
            let device =
                sqlx::query("SELECT variant_id, status, location_id FROM devices WHERE id = $1")
                    .bind(device_id.trim())
                    .fetch_optional(&mut **tx)
                    .await?
                    .ok_or_else(|| {
                        AppError::validation(
                            "This device is not in the system. Receive it with its IMEI or serial number first.",
                        )
                    })?;
            let device_variant: String = device.try_get("variant_id")?;
            if device_variant != line.variant_id.trim() {
                return Err(AppError::validation(
                    "This device is not part of the selected item.",
                ));
            }
            let status: String = device.try_get("status")?;
            let in_stock_here = matches!(status.as_str(), "available" | "return_hold")
                && device
                    .try_get::<Option<String>, _>("location_id")?
                    .as_deref()
                    == Some(location_id);
            if !in_stock_here {
                // A device that left stock after joining this session keeps a
                // correctable zero count, but it can never be counted present.
                // Without this, rebase would strand an incorrect surplus with
                // no API path to fix it.
                let belongs_to_session: bool = sqlx::query_scalar(
                    "SELECT EXISTS (
                        SELECT 1 FROM stocktake_expected_lines
                        WHERE session_id = $1 AND variant_id = $2 AND device_id = $3
                     ) OR EXISTS (
                        SELECT 1 FROM stocktake_count_lines
                        WHERE session_id = $1 AND variant_id = $2 AND device_id = $3
                     )",
                )
                .bind(session_id)
                .bind(line.variant_id.trim())
                .bind(device_id.trim())
                .fetch_one(&mut **tx)
                .await?;
                if !belongs_to_session || counted != Decimal::ZERO {
                    return Err(AppError::validation(
                        "Only devices in stock or awaiting inspection can be counted.",
                    ));
                }
            }
            Ok(NormalizedCount {
                variant_id: line.variant_id.trim().to_string(),
                device_id: Some(device_id.trim().to_string()),
                counted_quantity: counted,
            })
        }
        ("serialized", None) => Err(AppError::validation(
            "Count each device by its IMEI or serial number.",
        )),
        _ => Err(AppError::validation(
            "This item's tracking setting is not recognised. Check the product.",
        )),
    }
}

async fn capture_expected(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
    location_id: &str,
) -> Result<(), AppError> {
    let rows = sqlx::query(
        "SELECT v.id AS variant_id,
                COALESCE(SUM(e.quantity), 0) AS qty,
                COALESCE(SUM(e.value_amount), 0) AS value
         FROM variants v
         LEFT JOIN stock_cost_events e
           ON e.variant_id = v.id AND e.device_id IS NULL AND e.location_id = $1
         WHERE v.tracking_mode = 'quantity'
         GROUP BY v.id",
    )
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut lines = ExpectedLines::default();
    for row in rows {
        let qty: Decimal = row.try_get("qty")?;
        let value: Decimal = row.try_get("value")?;
        if qty == Decimal::ZERO && value == Decimal::ZERO {
            continue;
        }
        let avg = if qty > Decimal::ZERO {
            round_money(value / qty)
        } else {
            Decimal::ZERO
        };
        lines.push(row.try_get("variant_id")?, None, qty, avg, value);
    }
    let snapshot_max_seq: Option<i64> =
        sqlx::query_scalar("SELECT MAX(event_seq) FROM stock_cost_events WHERE location_id = $1")
            .bind(location_id)
            .fetch_one(&mut **tx)
            .await?;
    sqlx::query("UPDATE stocktake_sessions SET snapshot_max_seq = $2 WHERE id = $1")
        .bind(session_id)
        .bind(snapshot_max_seq.unwrap_or(0))
        .execute(&mut **tx)
        .await?;
    let devices = sqlx::query(
        "SELECT d.id, d.variant_id, d.current_cost
         FROM devices d
         WHERE d.status IN ('available', 'return_hold') AND d.location_id = $1",
    )
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    for device in devices {
        let cost: Decimal = device.try_get("current_cost")?;
        lines.push(
            device.try_get("variant_id")?,
            Some(device.try_get("id")?),
            Decimal::ONE,
            cost,
            cost,
        );
    }
    lines.save_tx(tx, session_id).await
}

/// What a count expects, a column each, saved in one statement: every sale
/// waits on the location while a count is captured.
#[derive(Default)]
struct ExpectedLines {
    ids: Vec<String>,
    variant_ids: Vec<String>,
    device_ids: Vec<Option<String>>,
    quantities: Vec<Decimal>,
    unit_costs: Vec<Decimal>,
    values: Vec<Decimal>,
}

impl ExpectedLines {
    fn push(
        &mut self,
        variant_id: String,
        device_id: Option<String>,
        quantity: Decimal,
        unit_cost: Decimal,
        value: Decimal,
    ) {
        self.ids.push(new_id());
        self.variant_ids.push(variant_id);
        self.device_ids.push(device_id);
        self.quantities.push(quantity);
        self.unit_costs.push(unit_cost);
        self.values.push(value);
    }

    async fn save_tx(
        self,
        tx: &mut Transaction<'_, Postgres>,
        session_id: &str,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO stocktake_expected_lines (
                id, session_id, variant_id, device_id, expected_quantity,
                expected_unit_cost, expected_value
             )
             SELECT line.id, $1, line.variant_id, line.device_id, line.quantity,
                    line.unit_cost, line.value
             FROM UNNEST($2::text[], $3::text[], $4::text[], $5::numeric[],
                         $6::numeric[], $7::numeric[])
                  AS line(id, variant_id, device_id, quantity, unit_cost, value)",
        )
        .bind(session_id)
        .bind(self.ids)
        .bind(self.variant_ids)
        .bind(self.device_ids)
        .bind(self.quantities)
        .bind(self.unit_costs)
        .bind(self.values)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }
}

async fn compute_stale(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
    location_id: &str,
) -> Result<bool, AppError> {
    let snapshot_max_seq: i64 =
        sqlx::query_scalar("SELECT snapshot_max_seq FROM stocktake_sessions WHERE id = $1")
            .bind(session_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::not_found("Stock count not found."))?;
    // Watermark first: a sale followed by an equivalent replenishment restores
    // aggregate equality but must still read stale.
    let mutated: bool = sqlx::query_scalar(
        "SELECT EXISTS (
            SELECT 1 FROM stock_cost_events
            WHERE location_id = $1 AND event_seq > $2
         )",
    )
    .bind(location_id)
    .bind(snapshot_max_seq)
    .fetch_one(&mut **tx)
    .await?;
    if mutated {
        return Ok(true);
    }
    // Map comparison remains as a second net for value-only drift that arrives
    // without a fresh stock event.
    let stored: Vec<(String, Option<String>, Decimal, Decimal)> = sqlx::query(
        "SELECT variant_id, device_id, expected_quantity, expected_unit_cost
         FROM stocktake_expected_lines WHERE session_id = $1",
    )
    .bind(session_id)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|row| {
        Ok::<_, AppError>((
            row.try_get::<String, _>("variant_id")?,
            row.try_get::<Option<String>, _>("device_id")?,
            row.try_get::<Decimal, _>("expected_quantity")?,
            row.try_get::<Decimal, _>("expected_unit_cost")?,
        ))
    })
    .collect::<Result<_, _>>()?;
    let mut live: std::collections::BTreeMap<(String, Option<String>), (Decimal, Decimal)> =
        std::collections::BTreeMap::new();
    let rows = sqlx::query(
        "SELECT variant_id, COALESCE(SUM(quantity), 0) AS qty,
                COALESCE(SUM(value_amount), 0) AS value
         FROM stock_cost_events
         WHERE location_id = $1 AND device_id IS NULL
         GROUP BY variant_id",
    )
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    for row in rows {
        let qty: Decimal = row.try_get("qty")?;
        let value: Decimal = row.try_get("value")?;
        if qty == Decimal::ZERO && value == Decimal::ZERO {
            continue;
        }
        let avg = if qty > Decimal::ZERO {
            round_money(value / qty)
        } else {
            Decimal::ZERO
        };
        live.insert((row.try_get::<String, _>("variant_id")?, None), (qty, avg));
    }
    let devices = sqlx::query(
        "SELECT variant_id, id, current_cost FROM devices
         WHERE status IN ('available', 'return_hold') AND location_id = $1",
    )
    .bind(location_id)
    .fetch_all(&mut **tx)
    .await?;
    for device in devices {
        live.insert(
            (
                device.try_get::<String, _>("variant_id")?,
                Some(device.try_get::<String, _>("id")?),
            ),
            (Decimal::ONE, device.try_get("current_cost")?),
        );
    }
    let stored_map: std::collections::BTreeMap<(String, Option<String>), (Decimal, Decimal)> =
        stored
            .into_iter()
            .map(|(v, d, q, c)| ((v, d), (q, c)))
            .collect();
    Ok(stored_map != live)
}

async fn is_stale(pool: &PgPool, session_id: &str) -> Result<bool, AppError> {
    let header: Option<(String, String)> =
        sqlx::query_as("SELECT location_id, status FROM stocktake_sessions WHERE id = $1")
            .bind(session_id)
            .fetch_optional(pool)
            .await?;
    let Some((location_id, status)) = header else {
        return Err(AppError::not_found("Stock count not found."));
    };
    // Only a draft can still be applied, so only a draft can go out of date.
    // Skipping applied and cancelled counts keeps the list from rebuilding
    // stock once per finished row.
    if status != "draft" {
        return Ok(false);
    }
    // BE-14: shown "Out of date" is read from one read-only snapshot, without
    // the shop's location lock that every sale and stock posting takes, so
    // opening counts never holds up the till. A posting still in progress is
    // not seen yet; recording counts and applying the count check again under
    // the lock.
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let stale = compute_stale(&mut tx, session_id, &location_id).await;
    drop(tx);
    stale
}

async fn load_session(pool: &PgPool, id: &str) -> Result<StocktakeSession, AppError> {
    let header = sqlx::query(
        "SELECT s.id, s.location_id, l.code AS location_code, l.name AS location_name,
                s.status, s.version, s.snapshot_at, s.note, s.approval_reason,
                s.posted_document_id, s.posted_at, s.created_at, s.updated_at
         FROM stocktake_sessions s
         JOIN inventory_locations l ON l.id = s.location_id
         WHERE s.id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Stock count not found."))?;
    let location_id: String = header.try_get("location_id")?;
    let stale = is_stale(pool, id).await?;
    let rows = sqlx::query(
        "SELECT e.variant_id, v.sku, v.name AS variant_name, p.name AS product_name,
                v.tracking_mode, e.device_id, d.status AS device_status,
                COALESCE((SELECT array_agg(i.value ORDER BY i.identifier_type, i.value)
                          FROM device_identifiers i WHERE i.device_id = e.device_id),
                         '{}') AS device_identifiers,
                e.expected_quantity, e.expected_unit_cost, e.expected_value,
                c.counted_quantity, COALESCE(c.recount_confirmed, FALSE) AS recount_confirmed
         FROM stocktake_expected_lines e
         JOIN variants v ON v.id = e.variant_id
         JOIN products p ON p.id = v.product_id
         LEFT JOIN devices d ON d.id = e.device_id
         LEFT JOIN stocktake_count_lines c
           ON c.session_id = e.session_id AND c.variant_id = e.variant_id
              AND c.device_id IS NOT DISTINCT FROM e.device_id
         WHERE e.session_id = $1
         ORDER BY v.sku, e.device_id NULLS FIRST",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    let mut lines = Vec::new();
    let mut has_unconfirmed_counts = false;
    for row in rows {
        let expected_qty: Decimal = row.try_get("expected_quantity")?;
        let expected_cost: Decimal = row.try_get("expected_unit_cost")?;
        let expected_value: Decimal = row.try_get("expected_value")?;
        let counted: Option<Decimal> = row.try_get("counted_quantity")?;
        let confirmed: bool = row.try_get("recount_confirmed")?;
        let (variance_qty, variance_value) = match counted {
            Some(counted) => {
                let variance = counted - expected_qty;
                let value =
                    preview_variance_value(counted, expected_qty, expected_value, expected_cost);
                (Some(quantity_string(variance)), Some(money_string(value)))
            }
            None => (None, None),
        };
        if counted.is_some() && !confirmed {
            has_unconfirmed_counts = true;
        }
        let line_variant_id: String = row.try_get("variant_id")?;
        let line_device_id: Option<String> = row.try_get("device_id")?;
        lines.push(StocktakeLine {
            id: format!(
                "{}~{}",
                line_variant_id,
                line_device_id.as_deref().unwrap_or("")
            ),
            variant_id: line_variant_id,
            sku: row.try_get("sku")?,
            variant_name: row.try_get("variant_name")?,
            product_name: row.try_get("product_name")?,
            tracking_mode: row.try_get("tracking_mode")?,
            device_id: line_device_id,
            device_status: row.try_get("device_status")?,
            device_identifiers: row.try_get("device_identifiers")?,
            expected_quantity: quantity_string(expected_qty),
            expected_unit_cost: money_string(expected_cost),
            expected_value: money_string(expected_value),
            counted_quantity: counted.map(quantity_string),
            variance_quantity: variance_qty,
            variance_value,
            recount_confirmed: confirmed,
        });
    }
    // Counted lines with no expected row also surface: found quantity stock,
    // plus serialized devices that left stock after they were counted. Device
    // identity is preserved so rows stay distinct and honestly labeled.
    let extra = sqlx::query(
        "SELECT c.variant_id, c.device_id, v.sku, v.name AS variant_name,
                p.name AS product_name, v.tracking_mode, d.status AS device_status,
                COALESCE((SELECT array_agg(i.value ORDER BY i.identifier_type, i.value)
                          FROM device_identifiers i WHERE i.device_id = c.device_id),
                         '{}') AS device_identifiers,
                c.counted_quantity,
                COALESCE(c.recount_confirmed, FALSE) AS recount_confirmed
         FROM stocktake_count_lines c
         JOIN variants v ON v.id = c.variant_id
         JOIN products p ON p.id = v.product_id
         LEFT JOIN devices d ON d.id = c.device_id
         LEFT JOIN stocktake_expected_lines e
           ON e.session_id = c.session_id AND e.variant_id = c.variant_id
              AND e.device_id IS NOT DISTINCT FROM c.device_id
         WHERE c.session_id = $1 AND e.id IS NULL
         ORDER BY v.sku, c.device_id NULLS FIRST",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    for row in extra {
        let counted: Decimal = row.try_get("counted_quantity")?;
        let confirmed: bool = row.try_get("recount_confirmed")?;
        if !confirmed {
            has_unconfirmed_counts = true;
        }
        let extra_variant_id: String = row.try_get("variant_id")?;
        let extra_device_id: Option<String> = row.try_get("device_id")?;
        lines.push(StocktakeLine {
            id: format!(
                "{}~{}",
                extra_variant_id,
                extra_device_id.as_deref().unwrap_or("found")
            ),
            variant_id: extra_variant_id,
            sku: row.try_get("sku")?,
            variant_name: row.try_get("variant_name")?,
            product_name: row.try_get("product_name")?,
            tracking_mode: row.try_get("tracking_mode")?,
            device_id: extra_device_id,
            device_status: row.try_get("device_status")?,
            device_identifiers: row.try_get("device_identifiers")?,
            expected_quantity: quantity_string(Decimal::ZERO),
            expected_unit_cost: money_string(Decimal::ZERO),
            expected_value: money_string(Decimal::ZERO),
            counted_quantity: Some(quantity_string(counted)),
            variance_quantity: Some(quantity_string(counted)),
            variance_value: Some(money_string(Decimal::ZERO)),
            recount_confirmed: confirmed,
        });
    }
    let outstanding: bool =
        sqlx::query_scalar("SELECT recount_outstanding FROM stocktake_sessions WHERE id = $1")
            .bind(id)
            .fetch_one(pool)
            .await?;
    // Outstanding recount work stays visible until explicitly confirmed,
    // independent of whether the snapshot is currently fresh. A stale snapshot
    // with unconfirmed counts likewise demands a recount.
    let recount_required = outstanding || (stale && has_unconfirmed_counts);
    Ok(StocktakeSession {
        id: header.try_get("id")?,
        location_id,
        location_code: header.try_get("location_code")?,
        location_name: header.try_get("location_name")?,
        status: header.try_get("status")?,
        version: header.try_get("version")?,
        snapshot_at: header
            .try_get::<DateTime<Utc>, _>("snapshot_at")?
            .to_rfc3339(),
        note: header.try_get("note")?,
        stale,
        recount_required,
        approval_reason: header.try_get("approval_reason")?,
        posted_document_id: header.try_get("posted_document_id")?,
        posted_at: header
            .try_get::<Option<DateTime<Utc>>, _>("posted_at")?
            .map(|v| v.to_rfc3339()),
        lines,
        created_at: header
            .try_get::<DateTime<Utc>, _>("created_at")?
            .to_rfc3339(),
        updated_at: header
            .try_get::<DateTime<Utc>, _>("updated_at")?
            .to_rfc3339(),
    })
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'stocktake_session',$4,$5)",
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_overlong_notes_and_keys() {
        assert!(normalize_note(Some("x".repeat(501))).is_err());
        assert!(normalize_note(Some("  fine  ".into())).unwrap() == "fine");
        assert!(normalize_key(Some("x".repeat(129))).is_err());
        assert!(normalize_key(Some("  ".into())).unwrap().is_none());
    }

    #[test]
    fn version_mismatch_is_a_conflict() {
        assert!(require_version(3, 2).is_err());
        assert!(require_version(3, 3).is_ok());
    }

    #[test]
    fn full_shortage_exhausts_expected_pool_value() {
        use std::str::FromStr;
        let d = |value: &str| Decimal::from_str(value).unwrap();
        // Quantity 3 with pool value 10.00: rounded average 3.33 would preview
        // -9.99, but the established issue-value rule exhausts the pool.
        assert_eq!(
            money_string(preview_variance_value(
                d("0"),
                d("3"),
                d("10.00"),
                d("3.33")
            )),
            "-10.00"
        );
        assert_eq!(
            money_string(preview_variance_value(
                d("1"),
                d("3"),
                d("10.00"),
                d("3.33")
            )),
            "-6.66"
        );
        assert_eq!(
            money_string(preview_variance_value(
                d("4"),
                d("3"),
                d("10.00"),
                d("3.33")
            )),
            "3.33"
        );
        assert_eq!(
            money_string(preview_variance_value(
                d("3"),
                d("3"),
                d("10.00"),
                d("3.33")
            )),
            "0.00"
        );
    }
}

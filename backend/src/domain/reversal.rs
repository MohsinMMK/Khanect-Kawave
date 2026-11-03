use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;

use super::ledger::{
    DocumentView, LedgerPost, hash_payload, insert_document_line_snapshot, load_document,
    lock_idempotency, post_ledger, record_idempotency, require_idempotency_key,
};
use super::posting::BalancedLine;
use super::subledger::{has_allocations, lock_subledger_party};

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReverseRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub memo: Option<String>,
}

/// A cancelled document stays posted; its posted reversal is what marks it
/// cancelled. Call under the original's row lock so the answer holds.
pub(crate) async fn has_posted_reversal(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    document_id: &str,
) -> Result<bool, AppError> {
    let reversed = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM documents WHERE originating_document_id = $1 AND doc_type = 'reversal' AND status = 'posted')",
    )
    .bind(document_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(reversed)
}

/// Linked reversal. Original posted document stays immutable.
///
/// Allowed only when dependents do not make history impossible:
/// - no allocations on the document's subledger entries
/// - serialized devices from a purchase are still available (not sold)
/// - sale devices are still sold (not already returned)
/// - no existing reversal document
///
/// Sales with receipts, purchases with payments, consumed stock, and
/// documents that already have returns must use the return/credit-note
/// workflows instead of a blind reverse.
pub async fn reverse_document(
    pool: &PgPool,
    actor_id: &str,
    document_id: &str,
    request: ReverseRequest,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let hash = hash_payload(&serde_json::json!({
        "document_id": document_id,
        "period_id": request.period_id,
        "memo": request.memo,
    }));
    let mut tx = pool.begin().await?;
    if let Some((existing, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &existing).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    let header = sqlx::query(
        "SELECT id, doc_type, status, party_id, period_id FROM documents WHERE id = $1 FOR UPDATE",
    )
    .bind(document_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Document not found."))?;
    let doc_type: String = header.try_get("doc_type")?;
    let status: String = header.try_get("status")?;
    if status != "posted" {
        return Err(AppError::conflict("Only saved documents can be cancelled."));
    }
    if doc_type == "reversal" {
        return Err(AppError::validation("A cancellation cannot be cancelled."));
    }
    // Apply documents move a deposit or advance onto a bill. Reversing one would
    // reverse the ledger but leave the allocation, so the books and the customer or
    // supplier balance would drift apart.
    let journal_source: Option<String> =
        sqlx::query_scalar("SELECT source FROM journals WHERE document_id = $1")
            .bind(document_id)
            .fetch_optional(&mut *tx)
            .await?;
    if matches!(
        journal_source.as_deref(),
        Some("deposit_apply" | "advance_apply")
    ) {
        return Err(AppError::conflict(
            "This payment was made from a deposit or advance, so it cannot be cancelled on its own.",
        ));
    }
    // Opening/accountant journals may have no header party but still carry
    // party-linked GL lines. Guard every party copied by the compensation.
    let journal_parties: Vec<String> = sqlx::query_scalar(
        "SELECT party_id FROM documents WHERE id=$1 AND party_id IS NOT NULL
         UNION
         SELECT jl.party_id FROM journal_lines jl JOIN journals j ON j.id=jl.journal_id
         WHERE j.document_id=$1 AND jl.party_id IS NOT NULL ORDER BY 1",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for party in journal_parties {
        lock_subledger_party(&mut tx, &party).await?;
    }
    // Period before `card_clearing` and the till, the order sales, payments and
    // returns use (party, period, card clearing, till). The period is still checked
    // when the reversal posts.
    super::period::lock_period_row(&mut tx, &request.period_id).await?;
    let has_terminal_settlement: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM recorded_settlements
            WHERE document_id=$1 AND method='card_terminal'
         )",
    )
    .bind(document_id)
    .fetch_one(&mut *tx)
    .await?;
    if has_terminal_settlement {
        super::business_lock::lock_business_key(&mut tx, "card_clearing").await?;
        let has_card_allocation: bool = sqlx::query_scalar(
            "SELECT EXISTS(
                SELECT 1 FROM recorded_settlements rs
                JOIN card_settlement_sources css ON css.recorded_settlement_id=rs.id
                WHERE rs.document_id=$1
             )",
        )
        .bind(document_id)
        .fetch_one(&mut *tx)
        .await?;
        if has_card_allocation {
            return Err(AppError::conflict(
                "This cannot be cancelled because its card payments were already paid out. Use a return or refund instead.",
            ));
        }
    }
    let is_order_receipt: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM purchase_order_receipts WHERE purchase_document_id = $1
         )",
    )
    .bind(document_id)
    .fetch_one(&mut *tx)
    .await?;
    if is_order_receipt {
        return Err(AppError::conflict(
            "This purchase came from a purchase order receipt and cannot be cancelled yet. Use a return to supplier instead.",
        ));
    }
    let is_sales_work_fulfillment: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM sales_work_fulfillments WHERE sale_document_id = $1
         )",
    )
    .bind(document_id)
    .fetch_one(&mut *tx)
    .await?;
    if is_sales_work_fulfillment {
        return Err(AppError::conflict(
            "This sale came from an order delivery and cannot be cancelled yet. Use a return instead.",
        ));
    }
    let has_active_operational_fulfillment: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM fulfillment_records
            WHERE sale_document_id=$1 AND status<>'cancelled'
         )",
    )
    .bind(document_id)
    .fetch_one(&mut *tx)
    .await?;
    if has_active_operational_fulfillment {
        return Err(AppError::conflict(
            "This sale has a pending pickup, delivery or service. Cancel that first, or use a return.",
        ));
    }
    if has_posted_reversal(&mut tx, document_id).await? {
        return Err(AppError::conflict("This document is already cancelled."));
    }
    // Allocation acquires this same document lock before balances. Keep the
    // dependency and residual checks under both locks until compensation commits.
    let original_entries = sqlx::query(
        "SELECT id, amount, open_amount FROM subledger_entries
         WHERE document_id=$1 ORDER BY id FOR UPDATE",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for entry in &original_entries {
        if entry.try_get::<Decimal, _>("amount")? != entry.try_get::<Decimal, _>("open_amount")? {
            return Err(AppError::conflict(
                "This document is partly paid, so it cannot be cancelled.",
            ));
        }
    }
    if has_allocations(&mut tx, document_id).await? {
        return Err(AppError::conflict(
            "This document has payments or credits applied to it. Undo those first, or use a return or credit note.",
        ));
    }
    let dependents: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM documents
            WHERE originating_document_id = $1
              AND doc_type IN ('sale_return', 'purchase_return', 'customer_receipt', 'supplier_payment', 'sale_credit_note')
              AND status = 'posted'
         )",
    )
    .bind(document_id)
    .fetch_one(&mut *tx)
    .await?;
    if dependents {
        return Err(AppError::conflict(
            "This document has returns or payments linked to it. Undo those first.",
        ));
    }
    let related_sessions = sqlx::query(
        "SELECT id, status FROM cash_sessions
         WHERE id IN (
            SELECT cash_session_id FROM recorded_settlements
            WHERE document_id = $1 AND method = 'cash' AND cash_session_id IS NOT NULL
            UNION
            SELECT session_id FROM cash_session_movements
            WHERE document_id = $1
         )
         FOR UPDATE",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for session in related_sessions {
        let status: String = session.try_get("status")?;
        if status == "closed" {
            return Err(AppError::conflict(
                "This cannot be cancelled because it was paid in cash and the till is already closed.",
            ));
        }
    }

    match doc_type.as_str() {
        "supplier_purchase" | "customer_purchase" | "opening_balance" => {
            let sold: bool = sqlx::query_scalar(
                "SELECT EXISTS(
                    SELECT 1 FROM document_lines dl
                    JOIN devices d ON d.id = dl.device_id
                    WHERE dl.document_id = $1 AND dl.device_id IS NOT NULL
                      AND d.status <> 'available'
                 )",
            )
            .bind(document_id)
            .fetch_one(&mut *tx)
            .await?;
            if sold {
                return Err(AppError::conflict(
                    "This purchase cannot be cancelled because some of its devices are no longer in stock.",
                ));
            }
            // R1=A: reversing an intake removes the stock backing holds.
            // Exact-device holds block first: held devices still read
            // 'available' above, so only the hold check stops the wipe.
            // Device advisory locks precede the check, matching sale order
            // (location state, then variant/device locks).
            let intake_devices: Vec<String> = sqlx::query_scalar(
                "SELECT dl.device_id FROM document_lines dl
                 WHERE dl.document_id = $1 AND dl.device_id IS NOT NULL ORDER BY 1",
            )
            .bind(document_id)
            .fetch_all(&mut *tx)
            .await?;
            for device_id in &intake_devices {
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut *tx)
                    .await?;
            }
            // A phone the shop had before keeps its device row when it is bought
            // back, and its earlier state is not kept, so cancelling the purchase
            // that took it in again cannot put it back. That purchase stays.
            // Earlier documents that were cancelled, and their cancellations, do
            // not count: re-entering a cancelled purchase can be cancelled again.
            let taken_back: bool = sqlx::query_scalar(
                "SELECT EXISTS(
                    SELECT 1 FROM stock_cost_events inbound
                    JOIN stock_cost_events earlier ON earlier.device_id = inbound.device_id
                    WHERE inbound.document_id = $1 AND inbound.quantity > 0
                      AND earlier.document_id <> inbound.document_id
                      AND earlier.event_seq < inbound.event_seq
                      AND NOT EXISTS (
                          SELECT 1 FROM documents rev
                          WHERE rev.doc_type = 'reversal' AND rev.status = 'posted'
                            AND (rev.originating_document_id = earlier.document_id
                                 OR rev.id = earlier.document_id)
                      )
                )",
            )
            .bind(document_id)
            .fetch_one(&mut *tx)
            .await?;
            if taken_back {
                return Err(AppError::conflict(
                    "This purchase took back a phone the shop had before, so it cannot be cancelled. Return the phone or sell it instead.",
                ));
            }
            // A device can become available again after transfer/return. Intake
            // compensation is safe only while its original stock remains untouched.
            // Only events after this receipt count: earlier ones are a cancelled
            // purchase and its cancellation, allowed through above.
            let moved: bool = sqlx::query_scalar(
                "SELECT EXISTS(
                    SELECT 1 FROM stock_cost_events inbound
                    JOIN devices d ON d.id = inbound.device_id
                    WHERE inbound.document_id = $1 AND inbound.quantity > 0
                      AND (d.location_id IS DISTINCT FROM inbound.location_id
                        OR EXISTS (
                            SELECT 1 FROM stock_cost_events dependent
                            WHERE dependent.device_id = inbound.device_id
                              AND dependent.document_id <> inbound.document_id
                              AND dependent.event_seq > inbound.event_seq
                              AND dependent.quantity < 0
                        ))
                )",
            )
            .bind(document_id)
            .fetch_one(&mut *tx)
            .await?;
            if moved {
                return Err(AppError::conflict(
                    "This cannot be cancelled because its devices were already moved or sold.",
                ));
            }
            for device_id in &intake_devices {
                super::reservations::check_device_atp(&mut tx, device_id, None).await?;
            }
            let qty_rows = sqlx::query(
                "SELECT variant_id, location_id, COALESCE(SUM(quantity), 0) AS qty
                 FROM stock_cost_events
                 WHERE document_id = $1 AND device_id IS NULL
                 GROUP BY variant_id, location_id",
            )
            .bind(document_id)
            .fetch_all(&mut *tx)
            .await?;
            for row in qty_rows {
                let variant_id: String = row.try_get("variant_id")?;
                let location_id: String = row.try_get("location_id")?;
                let inbound: Decimal = row.try_get("qty")?;
                if inbound <= Decimal::ZERO {
                    continue;
                }
                super::stock::lock_variant(&mut tx, &variant_id).await?;
                let later_out: bool = sqlx::query_scalar(
                    "SELECT EXISTS(
                        SELECT 1
                        FROM stock_cost_events inbound
                        JOIN stock_cost_events later
                         ON later.variant_id = inbound.variant_id
                         AND later.location_id = inbound.location_id
                         AND later.device_id IS NULL
                         AND later.quantity < 0
                         AND (later.occurred_at, later.id) > (inbound.occurred_at, inbound.id)
                        WHERE inbound.document_id = $1
                          AND inbound.variant_id = $2
                          AND inbound.location_id = $3
                          AND inbound.device_id IS NULL
                          AND inbound.quantity > 0
                     )",
                )
                .bind(document_id)
                .bind(&variant_id)
                .bind(&location_id)
                .fetch_one(&mut *tx)
                .await?;
                if later_out {
                    return Err(AppError::conflict(
                        "This cannot be cancelled because its accessory stock was already used.",
                    ));
                }
                let (on_hand, _, _) =
                    super::stock::accessory_on_hand(&mut tx, &variant_id, &location_id).await?;
                if inbound > on_hand {
                    return Err(AppError::conflict(
                        "This cannot be cancelled because its accessory stock was already used.",
                    ));
                }
                // Remaining stock must still cover active holds after the
                // intake is removed.
                super::reservations::check_quantity_atp(
                    &mut tx,
                    &variant_id,
                    &location_id,
                    inbound,
                    Decimal::ZERO,
                )
                .await
                .map_err(|_| {
                    AppError::conflict(
                        "This purchase cannot be cancelled while some of its stock is reserved.",
                    )
                })?;
                // The lot mirror below removes exactly the intake's
                // identified lots, so remaining sellable must still cover
                // active holds. Unexpired identified intake is the only
                // portion that reduces sellable; legacy intake needs no
                // sellable guard beyond the physical one above.
                if super::lots::lot_enforcing(&mut tx, &variant_id).await? {
                    let sellable =
                        super::lots::sellable_quantity(&mut tx, &variant_id, &location_id).await?;
                    let reserved = super::reservations::active_reserved_quantity(
                        &mut tx,
                        &variant_id,
                        &location_id,
                    )
                    .await?;
                    let identified: Decimal = sqlx::query_scalar(
                        "SELECT COALESCE(SUM(a.qty), 0) FROM (
                             SELECT lot_id, SUM(quantity) AS qty
                             FROM document_lot_allocations
                             WHERE document_id = $1 AND variant_id = $2
                               AND location_id = $3 AND lot_id IS NOT NULL
                             GROUP BY lot_id
                         ) a JOIN inventory_lots l ON l.id = a.lot_id
                         WHERE l.expiry_date IS NULL
                            OR l.expiry_date >= (clock_timestamp() AT TIME ZONE business_time_zone())::date",
                    )
                    .bind(document_id)
                    .bind(&variant_id)
                    .bind(&location_id)
                    .fetch_one(&mut *tx)
                    .await?;
                    if sellable - identified < reserved {
                        return Err(AppError::conflict(
                            "This purchase cannot be cancelled while some of its stock is reserved.",
                        ));
                    }
                }
            }
        }
        "sale" => {
            let moved: bool = sqlx::query_scalar(
                "SELECT EXISTS(
                    SELECT 1 FROM document_lines dl
                    JOIN devices d ON d.id = dl.device_id
                    WHERE dl.document_id = $1 AND dl.device_id IS NOT NULL
                      AND d.status <> 'sold'
                 )",
            )
            .bind(document_id)
            .fetch_one(&mut *tx)
            .await?;
            if moved {
                return Err(AppError::conflict(
                    "This sale cannot be cancelled because some devices were already returned or changed. Use a return instead.",
                ));
            }
            if super::purchase::device_taken_in_since(&mut tx, document_id, None).await? {
                return Err(AppError::conflict(
                    "This sale cannot be cancelled because the shop bought one of its phones back later.",
                ));
            }
        }
        "card_settlement" => {
            return Err(AppError::conflict("A card payout cannot be undone yet."));
        }
        "accountant_journal"
        | "cash_expense"
        | "cash_movement"
        | "customer_receipt"
        | "supplier_payment"
        | "customer_deposit"
        | "supplier_advance"
        | "customer_deposit_refund"
        | "supplier_advance_refund" => {}
        _ => {
            return Err(AppError::validation(
                "This kind of document cannot be cancelled. Use a return, refund or payment instead.",
            ));
        }
    }

    let journal_id: String = sqlx::query_scalar("SELECT id FROM journals WHERE document_id = $1")
        .bind(document_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::validation("This document has nothing to cancel."))?;
    let lines = sqlx::query(
        "SELECT account_id, party_id, debit_amount, credit_amount, memo
         FROM journal_lines WHERE journal_id = $1 ORDER BY line_no",
    )
    .bind(&journal_id)
    .fetch_all(&mut *tx)
    .await?;
    let mut reversed = Vec::new();
    for line in lines {
        let debit_amount: Decimal = line.try_get("debit_amount")?;
        let credit_amount: Decimal = line.try_get("credit_amount")?;
        reversed.push(BalancedLine {
            account_id: line.try_get("account_id")?,
            debit: credit_amount,
            credit: debit_amount,
            party_id: line.try_get("party_id")?,
            memo: line.try_get("memo")?,
        });
    }
    let party_id: Option<String> = header.try_get("party_id")?;
    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "reversal",
            number_prefix: "RV",
            period_id: request.period_id.clone(),
            party_id: party_id.clone(),
            originating_document_id: Some(document_id.to_string()),
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_else(|| "reversal".into()),
            lines: reversed,
            reversal_of_journal_id: Some(journal_id.clone()),
            source: "reversal",
        },
    )
    .await?;

    // Reverse stock events by inserting opposite events with the exact source value.
    let events = sqlx::query(
        "SELECT variant_id, device_id, quantity, unit_cost, value_amount, event_kind, location_id
         FROM stock_cost_events WHERE document_id = $1",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for event in events {
        let qty: Decimal = event.try_get("quantity")?;
        let device_id: Option<String> = event.try_get("device_id")?;
        let variant_id: String = event.try_get("variant_id")?;
        let unit_cost: Decimal = event.try_get("unit_cost")?;
        let value_amount: Decimal = event.try_get("value_amount")?;
        let location_id: String = event.try_get("location_id")?;
        let kind = if qty > Decimal::ZERO {
            "return_out"
        } else {
            "return_in"
        };
        super::stock::insert_stock_event_with_value(
            &mut tx,
            posted.posted_at,
            &variant_id,
            device_id.as_deref(),
            -qty,
            unit_cost,
            -value_amount,
            kind,
            &posted.document_id,
            &posted.journal_id,
            actor_id,
            &location_id,
            "inherited_original_event",
        )
        .await?;
        if let Some(device_id) = device_id {
            let new_status = match doc_type.as_str() {
                "supplier_purchase" | "customer_purchase" | "opening_balance" => {
                    "returned_to_supplier"
                }
                "sale" => "available",
                _ => continue,
            };
            if new_status == "available" {
                sqlx::query(
                    "UPDATE devices
                     SET status = $2, location_id = $3,
                         location_provenance = 'inherited_original_event', updated_at = now()
                     WHERE id = $1",
                )
                .bind(device_id)
                .bind(new_status)
                .bind(&location_id)
                .execute(&mut *tx)
                .await?;
            } else {
                sqlx::query(
                    "UPDATE devices
                     SET status = $2, location_id = NULL, location_provenance = NULL,
                         updated_at = now()
                     WHERE id = $1",
                )
                .bind(device_id)
                .bind(new_status)
                .execute(&mut *tx)
                .await?;
            }
        }
    }
    // A cancelled sale gives its devices back to stock, so their warranties
    // from this sale end here, as a sale return does; one the sweep already
    // expired is voided too. Claims stay as they are.
    if doc_type == "sale" {
        sqlx::query(
            "UPDATE device_warranties SET status = 'voided'
             WHERE sale_document_id = $1 AND status IN ('active', 'expired')",
        )
        .bind(document_id)
        .execute(&mut *tx)
        .await?;
    }

    // Lot identity compensation (L1/L2): mirror identified allocations so a
    // reversed intake removes its phantom lots and a reversed sale restores
    // lot identity alongside financial stock. Untracked variants and legacy
    // (NULL-lot) portions need no compensation.
    let lot_allocs = sqlx::query(
        "SELECT variant_id, lot_id, location_id, SUM(quantity) AS qty
         FROM document_lot_allocations
         WHERE document_id = $1 AND lot_id IS NOT NULL
         GROUP BY variant_id, lot_id, location_id
         HAVING SUM(quantity) <> 0",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    let mut lot_variants: Vec<String> = lot_allocs
        .iter()
        .map(|row| row.try_get("variant_id").map_err(AppError::from))
        .collect::<Result<_, AppError>>()?;
    lot_variants.sort();
    lot_variants.dedup();
    for variant_id in &lot_variants {
        super::stock::lock_variant_any_status(&mut tx, variant_id).await?;
    }
    // Conservation against subsequently attributed legacy stock: attribution
    // records no document association, so the allocation mirror above cannot
    // see it. After compensation, identified stock must not exceed physical
    // stock at any touched pool; otherwise reject (use a return workflow).
    {
        use std::collections::BTreeMap;
        let mut financial_delta: BTreeMap<(String, String), Decimal> = BTreeMap::new();
        let fin_rows = sqlx::query(
            "SELECT variant_id, location_id, COALESCE(SUM(quantity),0) AS qty
             FROM stock_cost_events
             WHERE document_id = $1 AND device_id IS NULL
             GROUP BY variant_id, location_id",
        )
        .bind(document_id)
        .fetch_all(&mut *tx)
        .await?;
        for row in fin_rows {
            let variant_id: String = row.try_get("variant_id")?;
            let location_id: String = row.try_get("location_id")?;
            let qty: Decimal = row.try_get("qty")?;
            // Reversal inserts the opposite: financial delta is -qty.
            *financial_delta
                .entry((variant_id, location_id))
                .or_insert(Decimal::ZERO) -= qty;
        }
        let mut identity_delta: BTreeMap<(String, String), Decimal> = BTreeMap::new();
        for alloc in &lot_allocs {
            let variant_id: String = alloc.try_get("variant_id")?;
            let location_id: String = alloc.try_get("location_id")?;
            let qty: Decimal = alloc.try_get("qty")?;
            *identity_delta
                .entry((variant_id, location_id))
                .or_insert(Decimal::ZERO) -= qty;
        }
        let mut pools: Vec<(String, String)> = financial_delta.keys().cloned().collect();
        pools.sort();
        for (variant_id, location_id) in pools {
            if !super::lots::lot_enforcing(&mut tx, &variant_id).await? {
                continue;
            }
            let on_hand = super::stock::accessory_on_hand(&mut tx, &variant_id, &location_id)
                .await?
                .0;
            let identified: Decimal = sqlx::query_scalar(
                "SELECT COALESCE(SUM(quantity),0) FROM inventory_lot_events
                 WHERE variant_id = $1 AND location_id = $2 AND lot_id IS NOT NULL",
            )
            .bind(&variant_id)
            .bind(&location_id)
            .fetch_one(&mut *tx)
            .await?;
            // Stock events above already carry the reversal's financial
            // effect; identity compensation is still pending, so add it.
            let pending: Decimal = identity_delta
                .get(&(variant_id.clone(), location_id.clone()))
                .copied()
                .unwrap_or(Decimal::ZERO);
            if identified + pending > on_hand {
                return Err(AppError::conflict(
                    "This cannot be cancelled because older stock was assigned to batches. Use a return instead.",
                ));
            }
        }
    }
    for alloc in lot_allocs {
        let variant_id: String = alloc.try_get("variant_id")?;
        let lot_id: String = alloc.try_get("lot_id")?;
        let location_id: String = alloc.try_get("location_id")?;
        let qty: Decimal = alloc.try_get("qty")?;
        if qty > Decimal::ZERO {
            // Original intake: remove exactly the received lots. Block when
            // lot identity was consumed meanwhile (use a return workflow).
            let balance =
                super::lots::lot_balance_at(&mut tx, &variant_id, &location_id, &lot_id).await?;
            if balance < qty {
                return Err(AppError::conflict(
                    "This cannot be cancelled because its batch stock was already used. Use a return instead.",
                ));
            }
            super::lots::record_lot_event(
                &mut tx,
                &variant_id,
                &location_id,
                Some(&lot_id),
                -qty,
                "reversal",
                Some(&posted.document_id),
                None,
                actor_id,
            )
            .await?;
        } else {
            // Original issue: restore identity to the consumed lots.
            // Expired lots keep their quarantined-by-expiry status.
            super::lots::record_lot_event(
                &mut tx,
                &variant_id,
                &location_id,
                Some(&lot_id),
                -qty,
                "reversal",
                Some(&posted.document_id),
                None,
                actor_id,
            )
            .await?;
        }
    }

    // Reverse unallocated subledger by inserting opposite open entries at zero remaining.
    let entries = sqlx::query(
        "SELECT party_id, entry_kind, amount, open_amount FROM subledger_entries WHERE document_id = $1",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for entry in entries {
        let amount: Decimal = entry.try_get("amount")?;
        let open: Decimal = entry.try_get("open_amount")?;
        if open != amount {
            return Err(AppError::conflict(
                "This document is partly paid, so it cannot be cancelled.",
            ));
        }
        let party_id: String = entry.try_get("party_id")?;
        let kind: String = entry.try_get("entry_kind")?;
        super::subledger::insert_entry(
            &mut tx,
            &party_id,
            &kind,
            &posted.document_id,
            &posted.journal_id,
            -amount,
        )
        .await?;
        sqlx::query("UPDATE subledger_entries SET open_amount = 0 WHERE document_id = $1")
            .bind(document_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE subledger_entries SET open_amount = 0 WHERE document_id = $1")
            .bind(&posted.document_id)
            .execute(&mut *tx)
            .await?;
    }

    let source_lines = sqlx::query(
        "SELECT line_no, line_kind, variant_id, device_id, service_id, quantity,
                unit_price, unit_cost, line_amount, memo, identity_snapshot
         FROM document_lines WHERE document_id = $1 ORDER BY line_no",
    )
    .bind(document_id)
    .fetch_all(&mut *tx)
    .await?;
    for line in source_lines {
        let line_kind: String = line.try_get("line_kind")?;
        let variant_id: Option<String> = line.try_get("variant_id")?;
        let device_id: Option<String> = line.try_get("device_id")?;
        let service_id: Option<String> = line.try_get("service_id")?;
        let quantity: Decimal = line.try_get("quantity")?;
        let unit_price: Decimal = line.try_get("unit_price")?;
        let unit_cost: Option<Decimal> = line.try_get("unit_cost")?;
        let line_amount: Decimal = line.try_get("line_amount")?;
        let memo: String = line.try_get("memo")?;
        insert_document_line_snapshot(
            &mut tx,
            &posted.document_id,
            line.try_get("line_no")?,
            &line_kind,
            variant_id.as_deref(),
            device_id.as_deref(),
            service_id.as_deref(),
            -quantity,
            unit_price,
            unit_cost,
            -line_amount,
            &memo,
            line.try_get("identity_snapshot")?,
        )
        .await?;
    }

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

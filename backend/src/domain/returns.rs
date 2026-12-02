use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::round_money;

use super::catalog_units::{
    allocated_remaining_value, snapshot_has_pack, stock_only_pack_identity,
    validate_historical_return_quantity,
};
use super::commerce::{
    SettlementInput, accessory_qty, parse_settlements, record_settlements, reject_duplicate_values,
    settlement_gl_lines, settlements_total,
};
use super::cost::accessory_issue_value;
use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, credit, debit, hash_payload,
    insert_document_line_snapshot, load_document, lock_idempotency, post_ledger,
    post_zero_effect_ledger, record_idempotency, require_idempotency_key,
};
use super::payments::credits::{issued_credit_for_item, remaining_credit_entitlement};
use super::stock::{
    accessory_on_hand, insert_stock_event, issue_accessory, lock_variant, original_stock_location,
    return_accessory_at_cost, return_accessory_with_value,
};
use super::subledger::{allocate, entry_for_document, insert_entry, lock_subledger_party};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SaleReturnRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub original_sale_id: String,
    pub memo: Option<String>,
    pub devices: Option<Vec<SaleReturnDevice>>,
    pub accessories: Option<Vec<SaleReturnAccessory>>,
    pub services: Option<Vec<SaleReturnService>>,
    pub settlements: Vec<SettlementInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SaleReturnDevice {
    pub device_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SaleReturnAccessory {
    pub variant_id: String,
    pub quantity: String,
    /// The `options_key` of the original line (migration 0119) when the item
    /// sold with options, so each option set returns from its own line.
    /// Omitted when absent so existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options_key: Option<String>,
}

impl SaleReturnAccessory {
    /// The options key this return names; empty for a line without options.
    fn key(&self) -> &str {
        self.options_key.as_deref().unwrap_or("")
    }

    /// One entry per original line: the item and its option set.
    fn line_key(&self) -> String {
        format!("{}|{}", self.variant_id, self.key())
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SaleReturnService {
    pub service_id: String,
    pub quantity: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SaleReturnPreviewRequest {
    pub original_sale_id: String,
    #[serde(default)]
    pub devices: Vec<SaleReturnDevice>,
    #[serde(default)]
    pub accessories: Vec<SaleReturnAccessory>,
    #[serde(default)]
    pub services: Vec<SaleReturnService>,
}

#[derive(Debug, Serialize)]
pub struct SaleReturnPreview {
    pub gross: String,
    pub net: String,
    pub allocation_mode: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PurchaseReturnRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub original_purchase_id: String,
    pub memo: Option<String>,
    pub devices: Option<Vec<SaleReturnDevice>>,
    pub accessories: Option<Vec<SaleReturnAccessory>>,
    pub settlements: Vec<SettlementInput>,
}

// Original documents remain posted after linked reversal. Call under their row lock.
async fn reject_reversed_original(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    document_id: &str,
) -> Result<(), AppError> {
    if super::reversal::has_posted_reversal(tx, document_id).await? {
        return Err(AppError::conflict(
            "This document was already cancelled, so it cannot be returned.",
        ));
    }
    Ok(())
}

pub async fn preview_sale_return(
    pool: &PgPool,
    request: SaleReturnPreviewRequest,
) -> Result<SaleReturnPreview, AppError> {
    let mut tx = pool.begin().await?;
    // A preview never writes, so it reads one consistent snapshot and takes
    // no row lock that could stall a posting in progress.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SELECT id FROM documents WHERE id = $1")
        .bind(&request.original_sale_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Original sale not found."))?;
    reject_reversed_original(&mut tx, &request.original_sale_id).await?;
    let rows=sqlx::query("SELECT line_kind,variant_id,device_id,service_id,quantity,unit_price,line_amount,identity_snapshot,pricing_snapshot FROM document_lines dl JOIN documents d ON d.id=dl.document_id WHERE d.id=$1 AND d.doc_type='sale' AND d.status='posted' ORDER BY line_no").bind(&request.original_sale_id).fetch_all(&mut *tx).await?;
    if rows.is_empty() {
        return Err(AppError::not_found("Original sale not found."));
    }
    let mut gross = Decimal::ZERO;
    let mut net = Decimal::ZERO;
    let mut modern = true;
    for row in rows {
        let kind: String = row.try_get("line_kind")?;
        if kind == "account" {
            continue;
        }
        let item_id: Option<String> = match kind.as_str() {
            "device" => row.try_get("device_id")?,
            "accessory" => row.try_get("variant_id")?,
            "service" => row.try_get("service_id")?,
            _ => None,
        };
        let Some(item_id) = item_id else { continue };
        let identity: Option<serde_json::Value> = row.try_get("identity_snapshot")?;
        let options_key = line_options_key(identity.as_ref());
        let requested = match kind.as_str() {
            "device" => request
                .devices
                .iter()
                .find(|x| x.device_id == item_id)
                .map(|_| Ok(Decimal::ONE)),
            "accessory" => request
                .accessories
                .iter()
                .find(|x| x.variant_id == item_id && x.key() == options_key)
                .map(|x| accessory_qty(&x.quantity)),
            "service" => request
                .services
                .iter()
                .find(|x| x.service_id == item_id)
                .map(|x| accessory_qty(x.quantity.as_deref().unwrap_or("1"))),
            _ => None,
        }
        .transpose()?;
        let Some(requested) = requested else { continue };
        let original_qty: Decimal = row.try_get("quantity")?;
        let prior_qty = prior_return_quantity(
            &mut tx,
            &request.original_sale_id,
            &kind,
            &item_id,
            options_key,
        )
        .await?;
        let remaining_qty = original_qty - prior_qty;
        if requested > remaining_qty {
            return Err(AppError::conflict(
                "You cannot return more than was on the original line.",
            ));
        }
        let line_gross: Decimal = row.try_get("line_amount")?;
        let prior_gross = prior_return_gross(
            &mut tx,
            &request.original_sale_id,
            &kind,
            &item_id,
            options_key,
        )
        .await?;
        let snapshot: Option<serde_json::Value> = row.try_get("pricing_snapshot")?;
        let entitlement = snapshot
            .as_ref()
            .and_then(|v| v.get("net_entitlement"))
            .and_then(serde_json::Value::as_str)
            .map(crate::money::parse_money_uncapped)
            .transpose()
            .map_err(|_| {
                AppError::validation(
                    "The saved amounts on the original document cannot be read. Contact support.",
                )
            })?;
        let allocated = entitlement.is_some()
            || (kind == "accessory" && snapshot_has_pack(identity.as_ref()))
            || identity
                .as_ref()
                .and_then(|v| v.get("allocated_entitlement"))
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
        gross += if kind == "device" {
            line_gross
        } else if allocated {
            allocated_remaining_value(requested, remaining_qty, line_gross - prior_gross)?
        } else {
            round_money(requested * row.try_get::<Decimal, _>("unit_price")?)
        };
        if let Some(entitlement) = entitlement {
            let prior_net = prior_return_net(
                &mut tx,
                &request.original_sale_id,
                &kind,
                &item_id,
                options_key,
            )
            .await?;
            let credits = issued_credit_for_item(
                &mut tx,
                &request.original_sale_id,
                &kind,
                &item_id,
                options_key,
            )
            .await?;
            net += allocated_remaining_value(
                requested,
                remaining_qty,
                remaining_credit_entitlement(entitlement, prior_net, credits)?,
            )?;
        } else {
            modern = false;
        }
    }
    if modern {
        tx.rollback().await?;
        return Ok(SaleReturnPreview {
            gross: crate::money::money_string(gross),
            net: crate::money::money_string(net),
            allocation_mode: "line_entitlement".into(),
        });
    }
    let original:Decimal=sqlx::query_scalar("SELECT COALESCE(SUM(line_amount),0) FROM document_lines WHERE document_id=$1 AND line_kind NOT IN ('account','charge')").bind(&request.original_sale_id).fetch_one(&mut *tx).await?;
    let discount:Decimal=sqlx::query_scalar("SELECT COALESCE(SUM(line_amount),0) FROM document_lines WHERE document_id=$1 AND line_kind='account'").bind(&request.original_sale_id).fetch_one(&mut *tx).await?;
    let prior:Decimal=sqlx::query_scalar("SELECT COALESCE(SUM(dl.line_amount),0) FROM document_lines dl JOIN documents d ON d.id=dl.document_id WHERE d.originating_document_id=$1 AND d.doc_type='sale_return' AND d.status='posted' AND dl.line_kind<>'account'").bind(&request.original_sale_id).fetch_one(&mut *tx).await?;
    tx.rollback().await?;
    Ok(SaleReturnPreview {
        gross: crate::money::money_string(gross),
        net: crate::money::money_string(sale_return_net(
            original,
            original - discount,
            prior,
            gross,
        )?),
        allocation_mode: "legacy_document".into(),
    })
}

pub async fn post_sale_return(
    pool: &PgPool,
    actor_id: &str,
    request: SaleReturnRequest,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;

    let original = sqlx::query(
        "SELECT id, doc_type, status, party_id FROM documents WHERE id = $1 FOR UPDATE",
    )
    .bind(&request.original_sale_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Original sale not found."))?;
    let doc_type: String = original.try_get("doc_type")?;
    let status: String = original.try_get("status")?;
    if doc_type != "sale" || status != "posted" {
        return Err(AppError::validation("The original must be a saved sale."));
    }
    reject_reversed_original(&mut tx, &request.original_sale_id).await?;
    let party_id: Option<String> = original.try_get("party_id")?;
    if let Some(party) = &party_id {
        lock_subledger_party(&mut tx, party).await?;
    }

    let orig_lines = sqlx::query(
        "SELECT line_kind, variant_id, device_id, service_id, quantity, unit_price, unit_cost, line_amount, memo, identity_snapshot, pricing_snapshot
         FROM document_lines WHERE document_id = $1 ORDER BY line_no",
    )
    .bind(&request.original_sale_id)
    .fetch_all(&mut *tx)
    .await?;

    reject_duplicate_values(
        request
            .devices
            .iter()
            .flatten()
            .map(|device| device.device_id.as_str()),
        "device_id",
    )?;
    let accessory_line_keys: Vec<String> = request
        .accessories
        .iter()
        .flatten()
        .map(SaleReturnAccessory::line_key)
        .collect();
    reject_duplicate_values(accessory_line_keys.iter().map(String::as_str), "variant_id")?;
    reject_duplicate_values(
        request
            .services
            .iter()
            .flatten()
            .map(|service| service.service_id.as_str()),
        "service_id",
    )?;

    let mut original_gross = Decimal::ZERO;
    let mut original_discount = Decimal::ZERO;
    for row in &orig_lines {
        let kind: String = row.try_get("line_kind")?;
        let amount: Decimal = row.try_get("line_amount")?;
        // Tips and the service charge (0122) are never returned: a return
        // refunds items only, so they stay out of the items total.
        if kind == "account" {
            original_discount += amount;
        } else if kind != "charge" {
            original_gross += amount;
        }
    }
    let original_net = original_gross - original_discount;
    let prior_returned: Decimal = sqlx::query_scalar(
        "SELECT COALESCE(SUM(dl.line_amount), 0)
         FROM document_lines dl
         JOIN documents d ON d.id = dl.document_id
         WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
           AND d.status = 'posted' AND dl.line_kind <> 'account'",
    )
    .bind(&request.original_sale_id)
    .fetch_one(&mut *tx)
    .await?;

    let settlements = if request.settlements.is_empty() {
        Vec::new()
    } else {
        parse_settlements(&request.settlements)?
    };
    let mut gl = Vec::new();
    let mut returned_gross = Decimal::ZERO;
    let mut returned_line_net = Decimal::ZERO;
    let mut all_returned_lines_have_entitlement = true;
    let mut line_no = 0i32;
    let document_id = new_id();
    let mut stock_ops: Vec<StockOp> = Vec::new();
    let mut doc_lines: Vec<DocLine> = Vec::new();
    let mut accessory_returned_now: std::collections::HashMap<String, Decimal> =
        std::collections::HashMap::new();
    let mut service_returned_now: std::collections::HashMap<String, Decimal> =
        std::collections::HashMap::new();

    for device in request.devices.clone().unwrap_or_default() {
        let orig = orig_lines
            .iter()
            .find(|row| {
                row.try_get::<String, _>("line_kind").ok().as_deref() == Some("device")
                    && row
                        .try_get::<Option<String>, _>("device_id")
                        .ok()
                        .flatten()
                        .as_deref()
                        == Some(device.device_id.as_str())
            })
            .ok_or_else(|| AppError::validation("Device was not on the original sale."))?;
        let already: bool = sqlx::query_scalar(
            "SELECT EXISTS(
                SELECT 1 FROM document_lines dl
                JOIN documents d ON d.id = dl.document_id
                WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
                  AND d.status = 'posted' AND dl.device_id = $2
             )",
        )
        .bind(&request.original_sale_id)
        .bind(&device.device_id)
        .fetch_one(&mut *tx)
        .await?;
        if already {
            return Err(AppError::conflict("Device already returned."));
        }
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(format!("device:{}", device.device_id))
            .execute(&mut *tx)
            .await?;
        let status: String =
            sqlx::query_scalar("SELECT status FROM devices WHERE id = $1 FOR UPDATE")
                .bind(&device.device_id)
                .fetch_one(&mut *tx)
                .await?;
        if status != "sold" {
            return Err(AppError::conflict("This device is not marked as sold."));
        }
        if super::purchase::device_taken_in_since(
            &mut tx,
            &request.original_sale_id,
            Some(&device.device_id),
        )
        .await?
        {
            return Err(AppError::conflict(
                "The shop bought this phone back after this sale, so it cannot be returned on it.",
            ));
        }
        let unit_price: Decimal = orig.try_get("unit_price")?;
        let unit_cost: Decimal = orig
            .try_get::<Option<Decimal>, _>("unit_cost")?
            .unwrap_or(Decimal::ZERO);
        let variant_id: String = orig
            .try_get::<Option<String>, _>("variant_id")?
            .unwrap_or_default();
        let location_id = original_stock_location(
            &mut tx,
            &request.original_sale_id,
            &variant_id,
            Some(&device.device_id),
        )
        .await?;
        returned_gross += unit_price;
        let return_net_entitlement = match net_entitlement_for_row(orig)? {
            Some(net) => Some(remaining_credit_entitlement(
                net,
                Decimal::ZERO,
                issued_credit_for_item(
                    &mut tx,
                    &request.original_sale_id,
                    "device",
                    &device.device_id,
                    "",
                )
                .await?,
            )?),
            None => None,
        };
        if let Some(net) = return_net_entitlement {
            returned_line_net += net;
        } else {
            all_returned_lines_have_entitlement = false;
        }
        let contra = account_by_purpose(&mut tx, "contra_revenue_returns").await?;
        gl.push(debit(contra, unit_price, None, "device return"));
        if unit_cost > Decimal::ZERO {
            let inv = account_by_purpose(&mut tx, "inventory_device").await?;
            let cogs = account_by_purpose(&mut tx, "cogs_device").await?;
            gl.push(debit(inv, unit_cost, None, "return hold cost"));
            gl.push(credit(cogs, unit_cost, None, "return hold cost"));
        }
        stock_ops.push(StockOp::Device {
            device_id: device.device_id.clone(),
            variant_id: variant_id.clone(),
            unit_cost,
            hold: true,
            location_id,
        });
        line_no += 1;
        doc_lines.push(DocLine {
            line_no,
            kind: "device",
            variant_id: Some(variant_id),
            device_id: Some(device.device_id.clone()),
            service_id: None,
            qty: Decimal::ONE,
            unit_price,
            unit_cost: Some(unit_cost),
            amount: unit_price,
            identity_snapshot: orig.try_get("identity_snapshot")?,
            return_net_entitlement,
        });
    }

    for accessory in request.accessories.clone().unwrap_or_default() {
        let qty = accessory_qty(&accessory.quantity)?;
        let orig = orig_lines
            .iter()
            .find(|row| {
                row.try_get::<String, _>("line_kind").ok().as_deref() == Some("accessory")
                    && row
                        .try_get::<Option<String>, _>("variant_id")
                        .ok()
                        .flatten()
                        .as_deref()
                        == Some(accessory.variant_id.as_str())
                    && line_options_key(
                        row.try_get::<Option<serde_json::Value>, _>("identity_snapshot")
                            .ok()
                            .flatten()
                            .as_ref(),
                    ) == accessory.key()
            })
            .ok_or_else(|| AppError::validation("Accessory was not on the original sale."))?;
        let orig_qty: Decimal = orig.try_get("quantity")?;
        let already: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(dl.quantity), 0)
             FROM document_lines dl
             JOIN documents d ON d.id = dl.document_id
             WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
               AND d.status = 'posted' AND dl.variant_id = $2 AND dl.line_kind = 'accessory'
               AND COALESCE(dl.identity_snapshot->>'options_key', '') = $3",
        )
        .bind(&request.original_sale_id)
        .bind(&accessory.variant_id)
        .bind(accessory.key())
        .fetch_one(&mut *tx)
        .await?;
        let already_amount: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(dl.line_amount), 0)
             FROM document_lines dl
             JOIN documents d ON d.id = dl.document_id
             WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
               AND d.status = 'posted' AND dl.variant_id = $2 AND dl.line_kind = 'accessory'
               AND COALESCE(dl.identity_snapshot->>'options_key', '') = $3",
        )
        .bind(&request.original_sale_id)
        .bind(&accessory.variant_id)
        .bind(accessory.key())
        .fetch_one(&mut *tx)
        .await?;
        let in_request = accessory_returned_now
            .get(&accessory.line_key())
            .copied()
            .unwrap_or(Decimal::ZERO);
        if already + in_request + qty > orig_qty {
            return Err(AppError::conflict(
                "You cannot return more than was on the original document.",
            ));
        }
        accessory_returned_now.insert(accessory.line_key(), in_request + qty);
        let orig_identity: Option<serde_json::Value> = orig.try_get("identity_snapshot")?;
        let (tracking, _, _) = lock_variant(&mut tx, &accessory.variant_id).await?;
        if tracking != "quantity" {
            return Err(AppError::validation(
                "This item is not an accessory counted by quantity.",
            ));
        }
        validate_historical_return_quantity(orig_identity.as_ref(), qty)?;
        let unit_price: Decimal = orig.try_get("unit_price")?;
        let unit_cost: Decimal = orig
            .try_get::<Option<Decimal>, _>("unit_cost")?
            .unwrap_or(Decimal::ZERO);
        // A made-to-order line (migration 0118) moved no stock and posted no
        // cost, so its return gives back money only.
        let made_to_order = line_made_to_order(orig_identity.as_ref());
        let location_id = if made_to_order {
            None
        } else {
            Some(
                original_stock_location(
                    &mut tx,
                    &request.original_sale_id,
                    &accessory.variant_id,
                    None,
                )
                .await?,
            )
        };
        let orig_amount: Decimal = orig.try_get("line_amount")?;
        let remaining_qty = orig_qty - already - in_request;
        let remaining_amount = orig_amount - already_amount;
        let has_pack = snapshot_has_pack(orig_identity.as_ref());
        // New pricing snapshots freeze line net entitlement even for unpacked
        // quantity lines. Those lines must consume persisted remaining gross and
        // stock value too; unit multiplication is legacy-only.
        let has_allocated_entitlement = has_pack
            || net_entitlement_for_row(orig)?.is_some()
            || orig_identity
                .as_ref()
                .and_then(|identity| identity.get("allocated_entitlement"))
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
        let amount = if has_allocated_entitlement {
            allocated_remaining_value(qty, remaining_qty, remaining_amount)?
        } else {
            round_money(qty * unit_price)
        };
        let cogs_value = if made_to_order {
            Decimal::ZERO
        } else if has_allocated_entitlement {
            let original_issue_value: Decimal = sqlx::query_scalar(
                "SELECT COALESCE(-SUM(value_amount), 0)
                 FROM stock_cost_events
                 WHERE document_id = $1 AND variant_id = $2 AND device_id IS NULL
                   AND event_kind = 'sale'",
            )
            .bind(&request.original_sale_id)
            .bind(&accessory.variant_id)
            .fetch_one(&mut *tx)
            .await?;
            let already_issue_value: Decimal = sqlx::query_scalar(
                "SELECT COALESCE(SUM(sce.value_amount), 0)
                 FROM stock_cost_events sce
                 JOIN documents d ON d.id = sce.document_id
                 WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
                   AND d.status = 'posted' AND sce.variant_id = $2
                   AND sce.device_id IS NULL AND sce.event_kind = 'return_in'",
            )
            .bind(&request.original_sale_id)
            .bind(&accessory.variant_id)
            .fetch_one(&mut *tx)
            .await?;
            let remaining_issue_value = original_issue_value - already_issue_value;
            if remaining_issue_value < Decimal::ZERO {
                return Err(AppError::conflict(
                    "The return is worth more than the accessory was sold for.",
                ));
            }
            allocated_remaining_value(qty, remaining_qty, remaining_issue_value)?
        } else {
            round_money(qty * unit_cost)
        };
        returned_gross += amount;
        let return_net_entitlement = if let Some(net) = net_entitlement_for_row(orig)? {
            let prior_net = prior_return_net(
                &mut tx,
                &request.original_sale_id,
                "accessory",
                &accessory.variant_id,
                accessory.key(),
            )
            .await?;
            let credits = issued_credit_for_item(
                &mut tx,
                &request.original_sale_id,
                "accessory",
                &accessory.variant_id,
                accessory.key(),
            )
            .await?;
            let value = allocated_remaining_value(
                qty,
                remaining_qty,
                remaining_credit_entitlement(net, prior_net, credits)?,
            )?;
            returned_line_net += value;
            Some(value)
        } else {
            all_returned_lines_have_entitlement = false;
            None
        };
        let contra = account_by_purpose(&mut tx, "contra_revenue_returns").await?;
        gl.push(debit(contra, amount, None, "accessory return"));
        if cogs_value > Decimal::ZERO {
            let inv = account_by_purpose(&mut tx, "inventory_accessory").await?;
            let cogs = account_by_purpose(&mut tx, "cogs_accessory").await?;
            gl.push(debit(inv, cogs_value, None, "accessory return cost"));
            gl.push(credit(cogs, cogs_value, None, "accessory return cost"));
        }
        if let Some(location_id) = location_id {
            stock_ops.push(StockOp::Accessory {
                variant_id: accessory.variant_id.clone(),
                quantity: qty,
                unit_cost,
                issue_value: if has_allocated_entitlement {
                    Some(cogs_value)
                } else {
                    None
                },
                location_id,
            });
        }
        line_no += 1;
        doc_lines.push(DocLine {
            line_no,
            kind: "accessory",
            variant_id: Some(accessory.variant_id.clone()),
            device_id: None,
            service_id: None,
            qty,
            unit_price,
            unit_cost: Some(unit_cost),
            amount,
            identity_snapshot: orig_identity.map(stock_only_pack_identity),
            return_net_entitlement,
        });
    }

    for service in request.services.clone().unwrap_or_default() {
        let orig = orig_lines
            .iter()
            .find(|row| {
                row.try_get::<String, _>("line_kind").ok().as_deref() == Some("service")
                    && row
                        .try_get::<Option<String>, _>("service_id")
                        .ok()
                        .flatten()
                        .as_deref()
                        == Some(service.service_id.as_str())
            })
            .ok_or_else(|| AppError::validation("Service was not on the original sale."))?;
        let orig_qty: Decimal = orig.try_get("quantity")?;
        let qty = if service.quantity.is_some() {
            accessory_qty(service.quantity.as_deref().unwrap_or("1"))?
        } else {
            orig_qty
        };
        let already: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(dl.quantity), 0)
             FROM document_lines dl
             JOIN documents d ON d.id = dl.document_id
             WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
               AND d.status = 'posted' AND dl.service_id = $2",
        )
        .bind(&request.original_sale_id)
        .bind(&service.service_id)
        .fetch_one(&mut *tx)
        .await?;
        let already_amount: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(dl.line_amount), 0)
             FROM document_lines dl
             JOIN documents d ON d.id = dl.document_id
             WHERE d.originating_document_id = $1 AND d.doc_type = 'sale_return'
               AND d.status = 'posted' AND dl.service_id = $2",
        )
        .bind(&request.original_sale_id)
        .bind(&service.service_id)
        .fetch_one(&mut *tx)
        .await?;
        let in_request = service_returned_now
            .get(&service.service_id)
            .copied()
            .unwrap_or(Decimal::ZERO);
        if already + in_request + qty > orig_qty {
            return Err(AppError::conflict("You cannot return more than was sold."));
        }
        service_returned_now.insert(service.service_id.clone(), in_request + qty);
        let unit_price: Decimal = orig.try_get("unit_price")?;
        let orig_amount: Decimal = orig.try_get("line_amount")?;
        let identity: Option<serde_json::Value> = orig.try_get("identity_snapshot")?;
        let allocated_entitlement = net_entitlement_for_row(orig)?.is_some()
            || identity
                .as_ref()
                .and_then(|identity| identity.get("allocated_entitlement"))
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
        let amount = if allocated_entitlement {
            allocated_remaining_value(
                qty,
                orig_qty - already - in_request,
                orig_amount - already_amount,
            )?
        } else {
            round_money(qty * unit_price)
        };
        returned_gross += amount;
        let return_net_entitlement = if let Some(net) = net_entitlement_for_row(orig)? {
            let prior_net = prior_return_net(
                &mut tx,
                &request.original_sale_id,
                "service",
                &service.service_id,
                "",
            )
            .await?;
            let credits = issued_credit_for_item(
                &mut tx,
                &request.original_sale_id,
                "service",
                &service.service_id,
                "",
            )
            .await?;
            let value = allocated_remaining_value(
                qty,
                orig_qty - already - in_request,
                remaining_credit_entitlement(net, prior_net, credits)?,
            )?;
            returned_line_net += value;
            Some(value)
        } else {
            all_returned_lines_have_entitlement = false;
            None
        };
        let contra = account_by_purpose(&mut tx, "contra_revenue_returns").await?;
        gl.push(debit(contra, amount, None, "service return"));
        line_no += 1;
        doc_lines.push(DocLine {
            line_no,
            kind: "service",
            variant_id: None,
            device_id: None,
            service_id: Some(service.service_id.clone()),
            qty,
            unit_price,
            unit_cost: None,
            amount,
            identity_snapshot: identity,
            return_net_entitlement,
        });
    }

    if doc_lines.is_empty() {
        return Err(AppError::validation("Choose at least one item to return."));
    }
    super::ledger::document_snapshot::ensure_document_line_count(doc_lines.len())?;
    if prior_returned + returned_gross > original_gross {
        return Err(AppError::conflict(
            "The return is more than the original invoice.",
        ));
    }
    let returned_net = if all_returned_lines_have_entitlement {
        returned_line_net
    } else {
        sale_return_net(original_gross, original_net, prior_returned, returned_gross)?
    };
    let discount_back = returned_gross - returned_net;
    if discount_back > Decimal::ZERO {
        let disc = account_by_purpose(&mut tx, "contra_revenue_discounts").await?;
        gl.push(credit(disc, discount_back, None, "discount clawback"));
    }
    if settlements_total(&settlements) != returned_net {
        return Err(AppError::validation(
            "The refund payments must add up to the return total.",
        ));
    }
    let (pay_lines, on_account) =
        settlement_gl_lines(&mut tx, &settlements, party_id.as_deref(), false, "ar").await?;
    gl.extend(pay_lines);
    let sale_entry = if on_account > Decimal::ZERO {
        let party = party_id.as_deref().ok_or_else(|| {
            AppError::validation("A credit needs the original customer. Choose the customer first.")
        })?;
        let (entry, open) =
            entry_for_document(&mut tx, &request.original_sale_id, "receivable", party).await?;
        if on_account > open.max(Decimal::ZERO) {
            return Err(AppError::conflict(
                "The return is more than the customer still owes. Refund the rest.",
            ));
        }
        Some(entry)
    } else {
        None
    };

    let zero_financial_effect = gl
        .iter()
        .all(|line| line.debit == Decimal::ZERO && line.credit == Decimal::ZERO);
    let ledger_post = LedgerPost {
        document_id: document_id.clone(),
        doc_type: "sale_return",
        number_prefix: "SR",
        period_id: request.period_id.clone(),
        party_id: party_id.clone(),
        originating_document_id: Some(request.original_sale_id.clone()),
        linked_document_id: None,
        offset_amount: None,
        memo: request.memo.clone().unwrap_or_default(),
        lines: gl,
        reversal_of_journal_id: None,
        source: "sale_return",
    };
    let posted = if zero_financial_effect {
        post_zero_effect_ledger(&mut tx, actor_id, ledger_post).await?
    } else {
        post_ledger(&mut tx, actor_id, ledger_post).await?
    };

    for op in stock_ops {
        match op {
            StockOp::Device {
                device_id,
                variant_id,
                unit_cost,
                hold,
                location_id,
            } => {
                let status = if hold { "return_hold" } else { "available" };
                sqlx::query(
                    "UPDATE devices
                     SET status = $2, location_id = $3,
                         location_provenance = 'inherited_original_event', updated_at = now()
                     WHERE id = $1",
                )
                .bind(&device_id)
                .bind(status)
                .bind(&location_id)
                .execute(&mut *tx)
                .await?;
                sqlx::query(
                    "UPDATE device_warranties SET status = 'voided'
                     WHERE device_id = $1 AND sale_document_id = $2
                       AND status IN ('active', 'expired')",
                )
                .bind(&device_id)
                .bind(&request.original_sale_id)
                .execute(&mut *tx)
                .await?;
                insert_stock_event(
                    &mut tx,
                    posted.posted_at,
                    &variant_id,
                    Some(&device_id),
                    Decimal::ONE,
                    unit_cost,
                    "return_in",
                    &posted.document_id,
                    &posted.journal_id,
                    actor_id,
                    &location_id,
                    "inherited_original_event",
                )
                .await?;
            }
            StockOp::Accessory {
                variant_id,
                quantity,
                unit_cost,
                issue_value,
                location_id,
            } => {
                // Return identity survives opt-out while history exists so
                // historical sales keep their quarantine handling.
                if super::lots::lot_enforcing(&mut tx, &variant_id).await? {
                    // L2: ambiguous physical returns enter quarantine pending
                    // identification — never silently FEFO-inherited. Automatic
                    // inheritance applies only to units that must be identified:
                    // a full return of everything outstanding restores each
                    // lot, and a partial return restores a lot only when a
                    // single identified lot exists and the quantity exceeds
                    // what legacy/unidentified stock could cover. Multi-lot
                    // partial returns are quarantined in full. Expired lots
                    // re-enter their actual lot (quarantined by expiry,
                    // identity preserved, no automatic write-off).
                    let remaining_lots = super::lots::original_remaining_lots(
                        &mut tx,
                        &request.original_sale_id,
                        &variant_id,
                    )
                    .await?;
                    let mut identified: Vec<(String, Decimal)> = Vec::new();
                    let mut legacy = Decimal::ZERO;
                    for (lot_id, available) in remaining_lots {
                        match lot_id {
                            Some(lot_id) => identified.push((lot_id, available)),
                            None => legacy += available,
                        }
                    }
                    let identified_total: Decimal = identified.iter().map(|(_, qty)| *qty).sum();
                    let outstanding = identified_total + legacy;
                    // Units that must be identified: the return exceeds every
                    // quantity unidentified stock could explain.
                    let must_be_identified =
                        (quantity - (outstanding - identified_total)).max(Decimal::ZERO);
                    let mut restorable = if identified.len() == 1 {
                        // Single identified lot: the unavoidable portion is its.
                        quantity
                            .min(identified[0].1)
                            .min((quantity - legacy.min(quantity)).max(Decimal::ZERO))
                    } else if quantity >= outstanding && outstanding > Decimal::ZERO {
                        // Full return of everything outstanding: each lot's
                        // remainder is unambiguously its own.
                        identified_total
                    } else {
                        Decimal::ZERO
                    };
                    // must_be_identified can only be nonzero in the single-lot
                    // case; clamp restorable from below so those units inherit.
                    if identified.len() == 1 {
                        restorable = restorable.max(must_be_identified.min(identified[0].1));
                    }
                    let mut restored = Decimal::ZERO;
                    if restorable > Decimal::ZERO {
                        if identified.len() == 1 {
                            super::lots::receive_to_lot(
                                &mut tx,
                                &variant_id,
                                &location_id,
                                &identified[0].0,
                                restorable,
                                "return_in",
                                Some(&posted.document_id),
                                None,
                                actor_id,
                            )
                            .await?;
                            restored = restorable;
                        } else {
                            for (lot_id, available) in &identified {
                                super::lots::receive_to_lot(
                                    &mut tx,
                                    &variant_id,
                                    &location_id,
                                    lot_id,
                                    *available,
                                    "return_in",
                                    Some(&posted.document_id),
                                    None,
                                    actor_id,
                                )
                                .await?;
                                restored += *available;
                            }
                        }
                    }
                    let quarantined = quantity - restored;
                    // Only proven-legacy quarantine consumes legacy
                    // entitlement. Ambiguous quarantine (identified lots still
                    // outstanding) records the physical event without an
                    // allocation, so uncertainty survives until identification
                    // instead of fabricating the next return's identity.
                    // A single-lot partial return exceeding legacy entitlement
                    // still leaves an ambiguous remainder: the quarantined
                    // unit could itself be identified, so it must not consume
                    // legacy entitlement (which would auto-restore the lot on
                    // the next return). Only a full return or pure-legacy
                    // issue proves the quarantined remainder is legacy.
                    let proven = if quarantined <= Decimal::ZERO {
                        Decimal::ZERO
                    } else if identified.is_empty() {
                        quarantined
                    } else if quantity >= outstanding && outstanding > Decimal::ZERO {
                        quarantined.min(legacy)
                    } else {
                        Decimal::ZERO
                    };
                    if proven > Decimal::ZERO {
                        super::lots::receive_quarantine(
                            &mut tx,
                            &variant_id,
                            &location_id,
                            proven,
                            "return_in",
                            Some(&posted.document_id),
                            actor_id,
                            "legacy return pending identification",
                            true,
                        )
                        .await?;
                    }
                    let ambiguous = quarantined - proven;
                    if ambiguous > Decimal::ZERO {
                        let note = if legacy > Decimal::ZERO {
                            "ambiguous return pending identification"
                        } else if identified.len() > 1 {
                            "ambiguous multi-lot return pending identification"
                        } else {
                            "unidentified return pending identification"
                        };
                        super::lots::receive_quarantine(
                            &mut tx,
                            &variant_id,
                            &location_id,
                            ambiguous,
                            "return_in",
                            Some(&posted.document_id),
                            actor_id,
                            note,
                            false,
                        )
                        .await?;
                    }
                }
                if let Some(value) = issue_value {
                    return_accessory_with_value(
                        &mut tx,
                        posted.posted_at,
                        &variant_id,
                        quantity,
                        unit_cost,
                        value,
                        "return_in",
                        &posted.document_id,
                        &posted.journal_id,
                        actor_id,
                        &location_id,
                        "inherited_original_event",
                    )
                    .await?;
                } else {
                    return_accessory_at_cost(
                        &mut tx,
                        posted.posted_at,
                        &variant_id,
                        quantity,
                        unit_cost,
                        "return_in",
                        &posted.document_id,
                        &posted.journal_id,
                        actor_id,
                        &location_id,
                        "inherited_original_event",
                    )
                    .await?;
                }
            }
        }
    }
    for line in doc_lines {
        insert_document_line_snapshot(
            &mut tx,
            &posted.document_id,
            line.line_no,
            line.kind,
            line.variant_id.as_deref(),
            line.device_id.as_deref(),
            line.service_id.as_deref(),
            line.qty,
            line.unit_price,
            line.unit_cost,
            line.amount,
            "",
            line.identity_snapshot,
        )
        .await?;
        if let Some(net) = line.return_net_entitlement {
            sqlx::query(
                "UPDATE document_lines SET pricing_snapshot=$3 WHERE document_id=$1 AND line_no=$2",
            )
            .bind(&posted.document_id)
            .bind(line.line_no)
            .bind(return_pricing_snapshot(line.unit_price, net))
            .execute(&mut *tx)
            .await?;
        }
    }
    record_settlements(&mut tx, &posted.document_id, actor_id, &settlements).await?;
    if on_account > Decimal::ZERO {
        let party = party_id.as_ref().ok_or_else(|| {
            AppError::validation("A credit needs the original customer. Choose the customer first.")
        })?;
        let return_entry = insert_entry(
            &mut tx,
            party,
            "receivable",
            &posted.document_id,
            &posted.journal_id,
            -on_account,
        )
        .await?;
        allocate(
            &mut tx,
            &return_entry,
            sale_entry.as_deref().ok_or_else(AppError::internal)?,
            on_account,
            &posted.document_id,
            actor_id,
            "receivable",
            "receivable",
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

pub async fn post_purchase_return(
    pool: &PgPool,
    actor_id: &str,
    request: PurchaseReturnRequest,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    super::locations::lock_location_state(&mut tx).await?;
    let original = sqlx::query(
        "SELECT id, doc_type, status, party_id FROM documents WHERE id = $1 FOR UPDATE",
    )
    .bind(&request.original_purchase_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Original purchase not found."))?;
    let doc_type: String = original.try_get("doc_type")?;
    let status: String = original.try_get("status")?;
    if !matches!(doc_type.as_str(), "supplier_purchase" | "customer_purchase") || status != "posted"
    {
        return Err(AppError::validation(
            "The original must be a saved purchase.",
        ));
    }
    reject_reversed_original(&mut tx, &request.original_purchase_id).await?;
    let party_id: Option<String> = original.try_get("party_id")?;
    if let Some(party) = &party_id {
        lock_subledger_party(&mut tx, party).await?;
    }
    let orig_lines = sqlx::query(
        "SELECT line_kind, variant_id, device_id, quantity, unit_cost, line_amount, identity_snapshot
         FROM document_lines WHERE document_id = $1",
    )
    .bind(&request.original_purchase_id)
    .fetch_all(&mut *tx)
    .await?;
    // A final quantity return may have no remaining refund cents.
    let settlements = if request.settlements.is_empty() {
        Vec::new()
    } else {
        parse_settlements(&request.settlements)?
    };
    reject_duplicate_values(
        request
            .devices
            .iter()
            .flatten()
            .map(|device| device.device_id.as_str()),
        "device_id",
    )?;
    reject_duplicate_values(
        request
            .accessories
            .iter()
            .flatten()
            .map(|accessory| accessory.variant_id.as_str()),
        "variant_id",
    )?;
    if request
        .accessories
        .iter()
        .flatten()
        .any(|accessory| accessory.options_key.is_some())
    {
        return Err(AppError::validation("Purchases have no item options."));
    }
    // Stock lock order: variants sorted, then devices sorted, before the
    // per-line checks below re-enter them in request order.
    let returned_device_ids: Vec<&str> = request
        .devices
        .iter()
        .flatten()
        .map(|device| device.device_id.as_str())
        .collect();
    let mut return_variant_ids: Vec<String> = orig_lines
        .iter()
        .filter(|row| {
            row.try_get::<Option<String>, _>("device_id")
                .ok()
                .flatten()
                .is_some_and(|id| returned_device_ids.contains(&id.as_str()))
        })
        .filter_map(|row| {
            row.try_get::<Option<String>, _>("variant_id")
                .ok()
                .flatten()
        })
        .chain(
            request
                .accessories
                .iter()
                .flatten()
                .map(|accessory| accessory.variant_id.clone()),
        )
        .collect();
    return_variant_ids.sort_unstable();
    return_variant_ids.dedup();
    for variant_id in &return_variant_ids {
        super::stock::lock_variant_any_status(&mut tx, variant_id).await?;
    }
    if !returned_device_ids.is_empty() {
        sqlx::query("SELECT id FROM devices WHERE id = ANY($1) ORDER BY id FOR UPDATE")
            .bind(&returned_device_ids)
            .fetch_all(&mut *tx)
            .await?;
    }
    let mut gl = Vec::new();
    let mut total = Decimal::ZERO;
    let mut stock_ops = Vec::new();
    let mut doc_lines = Vec::new();
    let mut line_no = 0i32;
    let document_id = new_id();
    let mut accessory_on_hand_left: std::collections::HashMap<String, (Decimal, Decimal, Decimal)> =
        std::collections::HashMap::new();
    let mut accessory_returned_now: std::collections::HashMap<String, Decimal> =
        std::collections::HashMap::new();

    for device in request.devices.clone().unwrap_or_default() {
        let orig = orig_lines
            .iter()
            .find(|row| {
                row.try_get::<Option<String>, _>("device_id")
                    .ok()
                    .flatten()
                    .as_deref()
                    == Some(device.device_id.as_str())
            })
            .ok_or_else(|| AppError::validation("Device was not on the original purchase."))?;
        let already: bool = sqlx::query_scalar(
            "SELECT EXISTS(
                SELECT 1 FROM document_lines dl
                JOIN documents d ON d.id = dl.document_id
                WHERE d.originating_document_id = $1 AND d.doc_type = 'purchase_return'
                  AND d.status = 'posted' AND dl.device_id = $2
             )",
        )
        .bind(&request.original_purchase_id)
        .bind(&device.device_id)
        .fetch_one(&mut *tx)
        .await?;
        if already {
            return Err(AppError::conflict("Device already returned to supplier."));
        }
        let (status, current_location_id): (String, Option<String>) =
            sqlx::query_as("SELECT status, location_id FROM devices WHERE id = $1 FOR UPDATE")
                .bind(&device.device_id)
                .fetch_one(&mut *tx)
                .await?;
        if status != "available" {
            return Err(AppError::conflict(
                "The device must be in stock to return it to the supplier.",
            ));
        }
        if super::purchase::device_taken_in_since(
            &mut tx,
            &request.original_purchase_id,
            Some(&device.device_id),
        )
        .await?
        {
            return Err(AppError::conflict(
                "This phone was bought again on a later purchase. Return it on that purchase.",
            ));
        }
        // R1=A: supplier returns respect other orders' device holds.
        super::reservations::check_device_atp(&mut tx, &device.device_id, None).await?;
        let unit_cost: Decimal = orig
            .try_get::<Option<Decimal>, _>("unit_cost")?
            .unwrap_or(Decimal::ZERO);
        let variant_id: String = orig
            .try_get::<Option<String>, _>("variant_id")?
            .unwrap_or_default();
        let location_id = original_stock_location(
            &mut tx,
            &request.original_purchase_id,
            &variant_id,
            Some(&device.device_id),
        )
        .await?;
        if current_location_id.as_deref() != Some(location_id.as_str()) {
            return Err(AppError::conflict(
                "The device must be at the location it was bought into to return it to the supplier.",
            ));
        }
        total += unit_cost;
        let inv = account_by_purpose(&mut tx, "inventory_device").await?;
        gl.push(credit(inv, unit_cost, None, "purchase return"));
        stock_ops.push(StockOp::Device {
            device_id: device.device_id.clone(),
            variant_id: variant_id.clone(),
            unit_cost,
            hold: false,
            location_id,
        });
        line_no += 1;
        doc_lines.push(DocLine {
            line_no,
            kind: "device",
            variant_id: Some(variant_id),
            device_id: Some(device.device_id.clone()),
            service_id: None,
            qty: Decimal::ONE,
            unit_price: unit_cost,
            unit_cost: Some(unit_cost),
            amount: unit_cost,
            identity_snapshot: orig.try_get("identity_snapshot")?,
            return_net_entitlement: None,
        });
    }

    for accessory in request.accessories.clone().unwrap_or_default() {
        let qty = accessory_qty(&accessory.quantity)?;
        let orig = orig_lines
            .iter()
            .find(|row| {
                row.try_get::<String, _>("line_kind").ok().as_deref() == Some("accessory")
                    && row
                        .try_get::<Option<String>, _>("variant_id")
                        .ok()
                        .flatten()
                        .as_deref()
                        == Some(accessory.variant_id.as_str())
            })
            .ok_or_else(|| AppError::validation("Accessory was not on the original purchase."))?;
        let orig_qty: Decimal = orig.try_get("quantity")?;
        let already: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(dl.quantity), 0)
             FROM document_lines dl
             JOIN documents d ON d.id = dl.document_id
             WHERE d.originating_document_id = $1 AND d.doc_type = 'purchase_return'
               AND d.status = 'posted' AND dl.variant_id = $2",
        )
        .bind(&request.original_purchase_id)
        .bind(&accessory.variant_id)
        .fetch_one(&mut *tx)
        .await?;
        let already_amount: Decimal = sqlx::query_scalar(
            "SELECT COALESCE(SUM(dl.line_amount), 0)
             FROM document_lines dl
             JOIN documents d ON d.id = dl.document_id
             WHERE d.originating_document_id = $1 AND d.doc_type = 'purchase_return'
               AND d.status = 'posted' AND dl.variant_id = $2",
        )
        .bind(&request.original_purchase_id)
        .bind(&accessory.variant_id)
        .fetch_one(&mut *tx)
        .await?;
        let in_request = accessory_returned_now
            .get(&accessory.variant_id)
            .copied()
            .unwrap_or(Decimal::ZERO);
        if already + in_request + qty > orig_qty {
            return Err(AppError::conflict(
                "You cannot return more than was on the original document.",
            ));
        }
        accessory_returned_now.insert(accessory.variant_id.clone(), in_request + qty);
        let orig_identity: Option<serde_json::Value> = orig.try_get("identity_snapshot")?;
        let (tracking, _, _) = lock_variant(&mut tx, &accessory.variant_id).await?;
        if tracking != "quantity" {
            return Err(AppError::validation(
                "This item is not an accessory counted by quantity.",
            ));
        }
        validate_historical_return_quantity(orig_identity.as_ref(), qty)?;
        let location_id = original_stock_location(
            &mut tx,
            &request.original_purchase_id,
            &accessory.variant_id,
            None,
        )
        .await?;
        let (on_hand, on_hand_value, avg) =
            if let Some(left) = accessory_on_hand_left.get(&accessory.variant_id) {
                *left
            } else {
                accessory_on_hand(&mut tx, &accessory.variant_id, &location_id).await?
            };
        if qty > on_hand {
            return Err(AppError::conflict(
                "Not enough stock to return to the supplier.",
            ));
        }
        // R1=A: supplier returns respect other orders' quantity holds.
        // `accessory_returned_now` already includes this line's qty, so
        // back it out to avoid double-counting same-document takes.
        super::reservations::check_quantity_atp(
            &mut tx,
            &accessory.variant_id,
            &location_id,
            qty,
            accessory_returned_now
                .get(&accessory.variant_id)
                .copied()
                .unwrap_or(Decimal::ZERO)
                - qty,
        )
        .await
        .map_err(|_| {
            AppError::conflict(
                "Not enough free stock to return to the supplier. Some is reserved for orders.",
            )
        })?;
        // Takes consume identified lots FEFO including expired stock, so
        // quarantined-inflated physical quantity must not mask removal of
        // sellable units backing holds. Unreserved expired removal stays
        // allowed via the expired allowance inside the sellable check.
        super::reservations::check_sellable_atp_excluding(
            &mut tx,
            &accessory.variant_id,
            &location_id,
            qty,
            accessory_returned_now
                .get(&accessory.variant_id)
                .copied()
                .unwrap_or(Decimal::ZERO)
                - qty,
            None,
        )
        .await
        .map_err(|_| {
            AppError::conflict(
                "Not enough free stock to return to the supplier. Some is reserved for orders.",
            )
        })?;
        let book_value = accessory_issue_value(qty, on_hand, on_hand_value, avg)
            .map_err(|_| AppError::conflict("Not enough stock to return to the supplier."))?;
        accessory_on_hand_left.insert(
            accessory.variant_id.clone(),
            (on_hand - qty, on_hand_value - book_value, avg),
        );
        let unit_cost: Decimal = orig
            .try_get::<Option<Decimal>, _>("unit_cost")?
            .unwrap_or(Decimal::ZERO);
        let orig_amount: Decimal = orig.try_get("line_amount")?;
        let remaining_qty = orig_qty - already - in_request;
        let remaining_amount = orig_amount - already_amount;
        // Refund only persisted purchase entitlement; final quantity exhausts cents.
        let amount = allocated_remaining_value(qty, remaining_qty, remaining_amount)?;
        total += amount;
        let inv = account_by_purpose(&mut tx, "inventory_accessory").await?;
        if book_value > Decimal::ZERO {
            gl.push(credit(inv, book_value, None, "purchase return"));
        }
        if book_value > amount {
            let cogs = account_by_purpose(&mut tx, "cogs_accessory").await?;
            gl.push(debit(
                cogs,
                book_value - amount,
                None,
                "purchase return valuation",
            ));
        } else if amount > book_value {
            let cogs = account_by_purpose(&mut tx, "cogs_accessory").await?;
            gl.push(credit(
                cogs,
                amount - book_value,
                None,
                "purchase return valuation",
            ));
        }
        stock_ops.push(StockOp::Accessory {
            variant_id: accessory.variant_id.clone(),
            quantity: qty,
            unit_cost: avg,
            issue_value: Some(book_value),
            location_id,
        });
        line_no += 1;
        doc_lines.push(DocLine {
            line_no,
            kind: "accessory",
            variant_id: Some(accessory.variant_id.clone()),
            device_id: None,
            service_id: None,
            qty,
            unit_price: unit_cost,
            unit_cost: Some(unit_cost),
            amount,
            identity_snapshot: orig_identity.map(stock_only_pack_identity),
            return_net_entitlement: None,
        });
    }

    if doc_lines.is_empty() {
        return Err(AppError::validation("Choose at least one item to return."));
    }
    super::ledger::document_snapshot::ensure_document_line_count(doc_lines.len())?;
    if settlements_total(&settlements) != total {
        return Err(AppError::validation(
            "The refund payments must add up to the return total.",
        ));
    }
    let (pay_lines, on_account) =
        settlement_gl_lines(&mut tx, &settlements, party_id.as_deref(), true, "ap").await?;
    gl.extend(pay_lines);
    let bill_entry = if on_account > Decimal::ZERO {
        let party = party_id.as_deref().ok_or_else(AppError::internal)?;
        let (entry, open) =
            entry_for_document(&mut tx, &request.original_purchase_id, "payable", party).await?;
        if on_account > open.max(Decimal::ZERO) {
            return Err(AppError::conflict(
                "The return is more than you still owe the supplier on this purchase. Take the rest as a refund.",
            ));
        }
        Some(entry)
    } else {
        None
    };

    let zero_financial_effect = gl
        .iter()
        .all(|line| line.debit == Decimal::ZERO && line.credit == Decimal::ZERO);
    let ledger_post = LedgerPost {
        document_id: document_id.clone(),
        doc_type: "purchase_return",
        number_prefix: "PR",
        period_id: request.period_id.clone(),
        party_id: party_id.clone(),
        originating_document_id: Some(request.original_purchase_id.clone()),
        linked_document_id: None,
        offset_amount: None,
        memo: request.memo.clone().unwrap_or_default(),
        lines: gl,
        reversal_of_journal_id: None,
        source: "purchase_return",
    };
    let posted = if zero_financial_effect {
        post_zero_effect_ledger(&mut tx, actor_id, ledger_post).await?
    } else {
        post_ledger(&mut tx, actor_id, ledger_post).await?
    };

    for op in stock_ops {
        match op {
            StockOp::Device {
                device_id,
                variant_id,
                unit_cost,
                location_id,
                ..
            } => {
                sqlx::query(
                    "UPDATE devices
                     SET status = 'returned_to_supplier', location_id = NULL,
                         location_provenance = NULL, updated_at = now()
                     WHERE id = $1",
                )
                .bind(&device_id)
                .execute(&mut *tx)
                .await?;
                insert_stock_event(
                    &mut tx,
                    posted.posted_at,
                    &variant_id,
                    Some(&device_id),
                    -Decimal::ONE,
                    unit_cost,
                    "return_out",
                    &posted.document_id,
                    &posted.journal_id,
                    actor_id,
                    &location_id,
                    "inherited_original_event",
                )
                .await?;
            }
            StockOp::Accessory {
                variant_id,
                quantity,
                unit_cost,
                issue_value,
                location_id,
            } => {
                let value = issue_value.ok_or_else(AppError::internal)?;
                issue_accessory(
                    &mut tx,
                    posted.posted_at,
                    &variant_id,
                    quantity,
                    unit_cost,
                    value,
                    "return_out",
                    &posted.document_id,
                    &posted.journal_id,
                    actor_id,
                    &location_id,
                    "inherited_original_event",
                )
                .await?;
                super::lots::consume_identified(
                    &mut tx,
                    &variant_id,
                    &location_id,
                    quantity,
                    "return_out",
                    Some(&posted.document_id),
                    None,
                    actor_id,
                )
                .await?;
            }
        }
    }
    for line in doc_lines {
        insert_document_line_snapshot(
            &mut tx,
            &posted.document_id,
            line.line_no,
            line.kind,
            line.variant_id.as_deref(),
            line.device_id.as_deref(),
            line.service_id.as_deref(),
            line.qty,
            line.unit_price,
            line.unit_cost,
            line.amount,
            "",
            line.identity_snapshot,
        )
        .await?;
    }
    record_settlements(&mut tx, &posted.document_id, actor_id, &settlements).await?;
    if on_account > Decimal::ZERO {
        let party = party_id.as_ref().ok_or_else(AppError::internal)?;
        let ret = insert_entry(
            &mut tx,
            party,
            "payable",
            &posted.document_id,
            &posted.journal_id,
            -on_account,
        )
        .await?;
        allocate(
            &mut tx,
            &ret,
            bill_entry.as_deref().ok_or_else(AppError::internal)?,
            on_account,
            &posted.document_id,
            actor_id,
            "payable",
            "payable",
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

enum StockOp {
    Device {
        device_id: String,
        variant_id: String,
        unit_cost: Decimal,
        hold: bool,
        location_id: String,
    },
    Accessory {
        variant_id: String,
        quantity: Decimal,
        unit_cost: Decimal,
        issue_value: Option<Decimal>,
        location_id: String,
    },
}

/// Whether a posted sale line was made to order (frozen at posting, 0118).
pub(crate) fn line_made_to_order(identity: Option<&serde_json::Value>) -> bool {
    identity
        .and_then(|identity| identity.get("made_to_order"))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
}

/// The options key frozen on a posted line (0119); empty without options.
/// Return lines copy the original's identity, so they carry it too.
pub(crate) fn line_options_key(identity: Option<&serde_json::Value>) -> &str {
    identity
        .and_then(|identity| identity.get("options_key"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
}

/// Compatible return-line pricing snapshot. `PricingSnapshot` requires
/// source/price fields, so return entitlement is stored under both the
/// canonical `net_entitlement` key (readable by `load_document`) and the
/// legacy `return_net_entitlement` key (read by return aggregation).
fn return_pricing_snapshot(unit_price: Decimal, net: Decimal) -> serde_json::Value {
    let amount = crate::money::money_string(net);
    serde_json::json!({
        "source_type": "return",
        "source_label": "Sale return",
        "price_group_id": null,
        "configured_price": null,
        "final_unit_price": crate::money::money_string(unit_price),
        "overridden": false,
        "net_entitlement": amount,
        "return_net_entitlement": amount,
    })
}

struct DocLine {
    line_no: i32,
    kind: &'static str,
    variant_id: Option<String>,
    device_id: Option<String>,
    service_id: Option<String>,
    qty: Decimal,
    unit_price: Decimal,
    unit_cost: Option<Decimal>,
    amount: Decimal,
    identity_snapshot: Option<serde_json::Value>,
    return_net_entitlement: Option<Decimal>,
}

async fn prior_return_quantity(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    original: &str,
    kind: &str,
    item: &str,
    options_key: &str,
) -> Result<Decimal, AppError> {
    let amount: Option<Decimal> = sqlx::query_scalar("SELECT SUM(dl.quantity) FROM document_lines dl JOIN documents d ON d.id=dl.document_id WHERE d.originating_document_id=$1 AND d.doc_type='sale_return' AND d.status='posted' AND dl.line_kind=$2 AND (dl.variant_id=$3 OR dl.service_id=$3 OR dl.device_id=$3) AND COALESCE(dl.identity_snapshot->>'options_key','')=$4").bind(original).bind(kind).bind(item).bind(options_key).fetch_one(&mut **tx).await?;
    Ok(amount.unwrap_or(Decimal::ZERO))
}

async fn prior_return_gross(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    original: &str,
    kind: &str,
    item: &str,
    options_key: &str,
) -> Result<Decimal, AppError> {
    let amount: Option<Decimal> = sqlx::query_scalar("SELECT SUM(dl.line_amount) FROM document_lines dl JOIN documents d ON d.id=dl.document_id WHERE d.originating_document_id=$1 AND d.doc_type='sale_return' AND d.status='posted' AND dl.line_kind=$2 AND (dl.variant_id=$3 OR dl.service_id=$3 OR dl.device_id=$3) AND COALESCE(dl.identity_snapshot->>'options_key','')=$4").bind(original).bind(kind).bind(item).bind(options_key).fetch_one(&mut **tx).await?;
    Ok(amount.unwrap_or(Decimal::ZERO))
}

async fn prior_return_net(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    original_sale_id: &str,
    kind: &str,
    item_id: &str,
    options_key: &str,
) -> Result<Decimal, AppError> {
    let amount: Option<Decimal> = sqlx::query_scalar(
        "SELECT SUM(COALESCE(dl.pricing_snapshot->>'return_net_entitlement', dl.pricing_snapshot->>'net_entitlement')::numeric)
         FROM document_lines dl JOIN documents d ON d.id=dl.document_id
         WHERE d.originating_document_id=$1 AND d.doc_type='sale_return' AND d.status='posted'
           AND dl.line_kind=$2 AND (dl.variant_id=$3 OR dl.service_id=$3 OR dl.device_id=$3)
           AND COALESCE(dl.identity_snapshot->>'options_key','')=$4",
    )
    .bind(original_sale_id)
    .bind(kind)
    .bind(item_id)
    .bind(options_key)
    .fetch_one(&mut **tx)
    .await?;
    Ok(amount.unwrap_or(Decimal::ZERO))
}

fn net_entitlement_for_row(row: &sqlx::postgres::PgRow) -> Result<Option<Decimal>, AppError> {
    let snapshot: Option<serde_json::Value> = row.try_get("pricing_snapshot")?;
    snapshot
        .and_then(|value| {
            value
                .get("net_entitlement")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
        .map(|value| {
            crate::money::parse_money_uncapped(&value).map_err(|_| {
                AppError::validation(
                    "The saved amounts on the original document cannot be read. Contact support.",
                )
            })
        })
        .transpose()
}

fn sale_return_net(
    original_gross: Decimal,
    original_net: Decimal,
    prior_returned: Decimal,
    returned_gross: Decimal,
) -> Result<Decimal, AppError> {
    if original_gross <= Decimal::ZERO {
        return Ok(Decimal::ZERO);
    }
    let entitlement = |returned: Decimal| {
        returned
            .checked_mul(original_net)
            .and_then(|value| value.checked_div(original_gross))
            .map(round_money)
    };
    prior_returned
        .checked_add(returned_gross)
        .and_then(entitlement)
        .zip(entitlement(prior_returned))
        .and_then(|(new_entitlement, prior_entitlement)| {
            new_entitlement.checked_sub(prior_entitlement)
        })
        .ok_or_else(|| {
            AppError::validation("This return is too large to work out. Return fewer items.")
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    fn d(value: &str) -> Decimal {
        Decimal::from_str(value).unwrap()
    }

    #[test]
    fn allocated_entitlement_returns_exhaust_remaining_cents_for_service_and_accessory() {
        let first = allocated_remaining_value(d("0.1"), d("1"), d("0.01")).unwrap();
        let second = allocated_remaining_value(d("0.1"), d("0.9"), d("0.01") - first).unwrap();
        assert_eq!(first, Decimal::ZERO);
        assert_eq!(second, Decimal::ZERO);
        let final_amount = allocated_remaining_value(d("0.8"), d("0.8"), d("0.01")).unwrap();
        assert_eq!(
            crate::money::money_string(first + second + final_amount),
            "0.01"
        );
    }

    #[test]
    fn preview_remaining_entitlement_handles_zero_and_final_cent() {
        let first = allocated_remaining_value(d("0.1"), d("1"), d("0.01")).unwrap();
        let second = allocated_remaining_value(d("0.1"), d("0.9"), d("0.01") - first).unwrap();
        let final_value =
            allocated_remaining_value(d("0.8"), d("0.8"), d("0.01") - first - second).unwrap();
        assert_eq!(first, Decimal::ZERO);
        assert_eq!(second, Decimal::ZERO);
        assert_eq!(final_value, d("0.01"));
    }

    #[test]
    fn sequential_line_refunds_use_remaining_net_and_final_residual() {
        let first = allocated_remaining_value(d("0.25"), d("1.00"), d("0.01")).unwrap();
        let second = allocated_remaining_value(d("0.25"), d("0.75"), d("0.01") - first).unwrap();
        let final_value =
            allocated_remaining_value(d("0.50"), d("0.50"), d("0.01") - first - second).unwrap();
        assert_eq!(first + second + final_value, d("0.01"));
        assert_eq!(final_value, d("0.01"));
    }

    #[test]
    fn fractional_modern_returns_allocate_remaining_gross_net_and_value() {
        // Same helper drives unpacked/packed gross, line net, and stock value.
        let first_gross = allocated_remaining_value(d("1.5"), d("3"), d("0.03")).unwrap();
        let second_gross =
            allocated_remaining_value(d("1.5"), d("1.5"), d("0.03") - first_gross).unwrap();
        let first_net = allocated_remaining_value(d("1.5"), d("3"), d("0.02")).unwrap();
        let second_net =
            allocated_remaining_value(d("1.5"), d("1.5"), d("0.02") - first_net).unwrap();
        let first_value = allocated_remaining_value(d("1.5"), d("3"), d("0.03")).unwrap();
        let second_value =
            allocated_remaining_value(d("1.5"), d("1.5"), d("0.03") - first_value).unwrap();
        assert_eq!((first_gross, second_gross), (d("0.02"), d("0.01")));
        assert_eq!(first_gross + second_gross, d("0.03"));
        assert_eq!(first_net + second_net, d("0.02"));
        assert_eq!(first_value + second_value, d("0.03"));
    }

    #[test]
    fn mixed_line_entitlements_keep_discounted_and_undiscounted_values_separate() {
        let discounted = allocated_remaining_value(d("1"), d("2"), d("1.00")).unwrap();
        let undiscounted = allocated_remaining_value(d("1"), d("1"), d("100.00")).unwrap();
        assert_eq!(discounted, d("0.50"));
        assert_eq!(undiscounted, d("100.00"));
    }

    #[test]
    fn new_line_entitlement_keeps_undiscounted_line_whole() {
        assert_eq!(
            allocated_remaining_value(d("1"), d("1"), d("100.00")).unwrap(),
            d("100.00")
        );
    }

    #[test]
    fn return_pricing_snapshot_deserializes_as_pricing_snapshot() {
        for (unit_price, net) in [("2.33", "2.00"), ("0.01", "0.00"), ("0.01", "0.01")] {
            let snapshot = return_pricing_snapshot(d(unit_price), d(net));
            let parsed: crate::domain::pricing::PricingSnapshot =
                serde_json::from_value(snapshot).expect("return snapshot must parse");
            assert_eq!(parsed.net_entitlement.as_deref(), Some(net));
            assert_eq!(
                parsed.final_unit_price,
                crate::money::money_string(d(unit_price))
            );
        }
    }

    #[test]
    fn return_pricing_snapshot_covers_zero_net_entitlement() {
        let snapshot = return_pricing_snapshot(d("5.00"), Decimal::ZERO);
        let parsed: crate::domain::pricing::PricingSnapshot =
            serde_json::from_value(snapshot).expect("zero-net return snapshot must parse");
        assert_eq!(parsed.net_entitlement.as_deref(), Some("0.00"));
    }

    #[test]
    fn partial_discounted_returns_do_not_exceed_original_net() {
        let gross = d("3.00");
        let net = d("2.00");
        let first = sale_return_net(gross, net, d("0.00"), d("1.00")).unwrap();
        let second = sale_return_net(gross, net, d("1.00"), d("1.00")).unwrap();
        let third = sale_return_net(gross, net, d("2.00"), d("1.00")).unwrap();
        assert_eq!(first + second + third, net);
        assert_eq!(crate::money::money_string(first + second + third), "2.00");
    }

    #[test]
    fn sale_return_net_overflow_is_a_plain_validation_error() {
        let error = sale_return_net(d("0.01"), Decimal::MAX, Decimal::MAX, d("1.00")).unwrap_err();
        assert_eq!(error.code, "validation_failed");
        assert_eq!(
            error.message,
            "This return is too large to work out. Return fewer items."
        );
        assert_eq!(
            sale_return_net(Decimal::ZERO, d("1.00"), d("1.00"), d("1.00")).unwrap(),
            Decimal::ZERO
        );
    }
}

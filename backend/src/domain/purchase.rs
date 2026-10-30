use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};

use super::catalog_units::{
    PackPostingSnapshot, merge_pack_identity, resolve_quantity_intake, validate_stock_quantity,
};
use super::commerce::{
    AccessoryIntake, DeviceIntake, IdentifierInput, SettlementInput, load_party_flags,
    money_positive, parse_condition, parse_identifiers, parse_settlements, record_settlements,
    reject_duplicate_values, settlement_gl_lines, settlements_total,
};
use super::cost::device_specific_cost;
use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, debit, hash_payload, load_document,
    lock_idempotency, post_ledger, record_idempotency, require_idempotency_key,
};
use super::stock::{
    insert_stock_event, lock_variant, receive_accessory, receive_accessory_with_value,
};
use super::subledger::insert_entry;
use crate::error::AppError;
use crate::ids::new_id;

type AccessoryRow = (
    String,
    Decimal,
    Decimal,
    Decimal,
    Option<PackPostingSnapshot>,
    Option<(String, Option<chrono::NaiveDate>, String)>,
);

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PurchaseRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub party_id: String,
    pub source: String,
    pub memo: Option<String>,
    pub devices: Option<Vec<DeviceIntake>>,
    pub accessories: Option<Vec<AccessoryIntake>>,
    pub settlements: Vec<SettlementInput>,
}

/// Omitted-date compatibility entry point retained for existing domain tests/callers.
#[cfg(test)]
pub async fn post_purchase(
    pool: &PgPool,
    actor_id: &str,
    request: PurchaseRequest,
) -> Result<DocumentView, AppError> {
    post_purchase_dated(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
    )
    .await
}

pub async fn post_purchase_dated(
    pool: &PgPool,
    actor_id: &str,
    request: PurchaseRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let hash = hash_payload(&super::transaction_date::dated_payload(
        serde_json::to_value(&request).map_err(|_| AppError::internal())?,
        &date_input,
    )?);
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    let date_context = super::transaction_date::admit(
        &mut tx,
        actor_id,
        &date_input,
        request.source == "supplier",
    )
    .await?;
    if date_context.is_historical {
        super::transaction_date::historical_tenders(&request.settlements, true)?;
    }
    let view = post_purchase_tx(&mut tx, actor_id, request, None, None, Some(hash), true).await?;
    tx.commit().await?;
    Ok(view)
}

/// Internal-only PO receipt contract. Legacy confirmed lines deliberately retain
/// their null precision semantics even when catalog configuration changes later.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReceiptQuantitySemantics {
    ConfirmedPrecision,
    LegacyUnconfigured,
}

#[derive(Debug, Clone)]
pub(crate) struct AccessoryReceiptValueOverride {
    pub variant_id: String,
    pub stock_quantity: Decimal,
    pub line_amount: Decimal,
    pub pack: Option<PackPostingSnapshot>,
    pub quantity_semantics: ReceiptQuantitySemantics,
}

pub async fn post_purchase_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    request: PurchaseRequest,
    preset_document_id: Option<String>,
    linked_document_id: Option<String>,
    payload_hash: Option<String>,
    write_idempotency: bool,
) -> Result<DocumentView, AppError> {
    post_purchase_tx_with_accessory_value_overrides(
        tx,
        actor_id,
        request,
        preset_document_id,
        linked_document_id,
        payload_hash,
        write_idempotency,
        &[],
    )
    .await
}

pub(crate) async fn post_purchase_tx_with_accessory_value_overrides(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    request: PurchaseRequest,
    preset_document_id: Option<String>,
    linked_document_id: Option<String>,
    payload_hash: Option<String>,
    write_idempotency: bool,
    value_overrides: &[AccessoryReceiptValueOverride],
) -> Result<DocumentView, AppError> {
    super::transaction_date::require(tx).await?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    let location_id = super::locations::current_stock_location(tx).await?;
    let (is_customer, is_supplier, _) = load_party_flags(tx, &request.party_id).await?;
    let (doc_type, prefix) = match request.source.as_str() {
        "supplier" => {
            if !is_supplier {
                return Err(AppError::validation("Choose a supplier."));
            }
            ("supplier_purchase", "PO")
        }
        "individual" => {
            if !is_supplier && !is_customer {
                return Err(AppError::validation("Choose a customer or supplier."));
            }
            ("customer_purchase", "BP")
        }
        _ => {
            return Err(AppError::validation(
                "Choose whether this is from a supplier or a customer.",
            ));
        }
    };

    let settlements = parse_settlements(&request.settlements)?;
    let document_id = preset_document_id.unwrap_or_else(new_id);
    let devices = request.devices.clone().unwrap_or_default();
    let accessories = request.accessories.clone().unwrap_or_default();
    if devices.is_empty() && accessories.is_empty() {
        return Err(AppError::validation(
            "Add at least one device or accessory.",
        ));
    }
    super::ledger::document_snapshot::ensure_document_line_count(
        devices.len() + accessories.len(),
    )?;
    reject_duplicate_values(
        accessories
            .iter()
            .map(|accessory| accessory.variant_id.as_str()),
        "variant_id",
    )?;
    // Lock order: location state, then every variant once in sorted order,
    // like transfers and stock counts, so two purchases naming the same items
    // in a different order cannot deadlock. The per-line `lock_variant` below
    // re-enters the held lock and still checks the item is active.
    let mut variant_ids: Vec<&str> = devices
        .iter()
        .map(|device| device.variant_id.as_str())
        .chain(
            accessories
                .iter()
                .map(|accessory| accessory.variant_id.as_str()),
        )
        .collect();
    variant_ids.sort_unstable();
    variant_ids.dedup();
    for variant_id in variant_ids {
        super::stock::lock_variant_any_status(tx, variant_id).await?;
    }

    let mut gl = Vec::new();
    let mut total = Decimal::ZERO;
    let mut created_devices: Vec<(String, String, Decimal, Vec<IdentifierInput>, String)> =
        Vec::new();
    let mut accessory_rows: Vec<AccessoryRow> = Vec::new();
    let mut line_no = 0;

    for device in devices {
        let (tracking, required_kind, _) = lock_variant(tx, &device.variant_id).await?;
        super::transaction_date::reject_historical_lot(tx, &device.variant_id).await?;
        if tracking != "serialized" {
            return Err(AppError::validation("Choose a device."));
        }
        let condition = parse_condition(&device.condition)?.to_string();
        let cost = device_specific_cost(money_positive(&device.unit_cost, "unit_cost")?);
        let identifiers = parse_identifiers(&required_kind, &device.identifiers)?;
        let device_id = new_id();
        created_devices.push((
            device_id,
            device.variant_id.clone(),
            cost,
            identifiers,
            condition,
        ));
        total += cost;
        let inv = account_by_purpose(tx, "inventory_device").await?;
        gl.push(debit(inv, cost, None, "device"));
    }

    for accessory in accessories {
        let (tracking, _, _) = lock_variant(tx, &accessory.variant_id).await?;
        super::transaction_date::reject_historical_lot(tx, &accessory.variant_id).await?;
        if super::transaction_date::require(tx).await?.is_historical
            && (accessory.supplier_lot_code.is_some()
                || accessory.expiry_date.is_some()
                || accessory.supplier_id.is_some())
        {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_unsupported",
                "Batch details cannot be entered for back-dated stock.",
            ));
        }

        if tracking != "quantity" {
            return Err(AppError::validation("Choose an accessory."));
        }
        let resolved = if let Some(override_value) = value_overrides
            .iter()
            .find(|value| value.variant_id == accessory.variant_id)
        {
            if accessory.pack_version_id.as_deref()
                != override_value
                    .pack
                    .as_ref()
                    .map(|pack| pack.pack_version_id.as_str())
                || override_value.stock_quantity <= Decimal::ZERO
                || override_value.line_amount <= Decimal::ZERO
                || crate::money::round_money(override_value.line_amount)
                    != override_value.line_amount
                || (override_value.quantity_semantics
                    == ReceiptQuantitySemantics::LegacyUnconfigured
                    && override_value.pack.is_some())
            {
                return Err(AppError::internal());
            }
            if override_value.quantity_semantics == ReceiptQuantitySemantics::ConfirmedPrecision {
                validate_stock_quantity(tx, &accessory.variant_id, override_value.stock_quantity)
                    .await?;
            }
            super::catalog_units::QuantityIntakeResolution {
                stock_quantity: override_value.stock_quantity,
                document_unit_cost: crate::money::round_money(
                    override_value.line_amount / override_value.stock_quantity,
                ),
                line_amount: override_value.line_amount,
                pack: override_value.pack.clone(),
            }
        } else {
            resolve_quantity_intake(
                tx,
                &accessory.variant_id,
                &accessory.quantity,
                &accessory.unit_cost,
                accessory.pack_version_id.as_deref(),
            )
            .await?
        };
        let lot_facts = {
            let settings = super::lots::get_settings(tx, &accessory.variant_id).await?;
            if settings.lot_tracking {
                let (code, expiry, supplier) = super::lots::require_intake_lot(
                    tx,
                    &accessory.variant_id,
                    &super::lots::LotInput {
                        supplier_lot_code: accessory.supplier_lot_code.clone(),
                        expiry_date: accessory.expiry_date,
                        supplier_id: accessory.supplier_id.clone(),
                    },
                    Some(&request.party_id),
                )
                .await?;
                Some((
                    code,
                    expiry,
                    supplier.unwrap_or_else(|| request.party_id.clone()),
                ))
            } else {
                None
            }
        };
        accessory_rows.push((
            accessory.variant_id.clone(),
            resolved.stock_quantity,
            resolved.document_unit_cost,
            resolved.line_amount,
            resolved.pack,
            lot_facts,
        ));
        total += resolved.line_amount;
        let inv = account_by_purpose(tx, "inventory_accessory").await?;
        gl.push(debit(inv, resolved.line_amount, None, "accessory"));
    }

    if settlements_total(&settlements) != total {
        return Err(AppError::validation(
            "The payments must add up to the purchase total.",
        ));
    }
    let (pay_lines, on_account) =
        settlement_gl_lines(tx, &settlements, Some(&request.party_id), false, "ap").await?;
    if on_account > Decimal::ZERO && !is_supplier && request.source != "individual" {
        return Err(AppError::validation("Choose a supplier to buy on account."));
    }
    if on_account > Decimal::ZERO && request.source == "individual" && !is_supplier {
        return Err(AppError::validation("Choose a supplier to buy on account."));
    }
    gl.extend(pay_lines);

    let posted = post_ledger(
        tx,
        actor_id,
        LedgerPost {
            document_id: document_id.clone(),
            doc_type,
            number_prefix: prefix,
            period_id: request.period_id.clone(),
            party_id: Some(request.party_id.clone()),
            originating_document_id: None,
            linked_document_id,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_default(),
            lines: gl,
            reversal_of_journal_id: None,
            source: doc_type,
        },
    )
    .await?;

    for (device_id, variant_id, cost, identifiers, condition) in &created_devices {
        sqlx::query(
            "INSERT INTO devices (
                id, variant_id, condition_at_acquisition, status, acquisition_cost,
                current_cost, notes, location_id, location_provenance
             ) VALUES ($1,$2,$3,'available',$4,$4,$5,$6,'captured_current_shop')",
        )
        .bind(device_id)
        .bind(variant_id)
        .bind(condition)
        .bind(cost)
        .bind("")
        .bind(&location_id)
        .execute(&mut **tx)
        .await?;
        for ident in identifiers {
            sqlx::query(
                "INSERT INTO device_identifiers (
                    id, device_id, identifier_type, value, manufacturer_scope
                 ) VALUES ($1,$2,$3,$4,$5)",
            )
            .bind(new_id())
            .bind(device_id)
            .bind(&ident.identifier_type)
            .bind(&ident.value)
            .bind(&ident.manufacturer_scope)
            .execute(&mut **tx)
            .await?;
        }
        insert_stock_event(
            tx,
            posted.posted_at,
            variant_id,
            Some(device_id),
            Decimal::ONE,
            *cost,
            "receipt",
            &posted.document_id,
            &posted.journal_id,
            actor_id,
            &location_id,
            "captured_current_shop",
        )
        .await?;
        line_no += 1;
        super::ledger::insert_document_line(
            tx,
            &posted.document_id,
            line_no,
            "device",
            Some(variant_id),
            Some(device_id),
            None,
            Decimal::ONE,
            *cost,
            Some(*cost),
            *cost,
            "",
        )
        .await?;
    }

    for (variant_id, qty, unit_cost, line_amount, pack, lot_facts) in accessory_rows {
        if pack.is_some() {
            receive_accessory_with_value(
                tx,
                posted.posted_at,
                &variant_id,
                qty,
                unit_cost,
                line_amount,
                "receipt",
                &posted.document_id,
                &posted.journal_id,
                actor_id,
                &location_id,
                "captured_current_shop",
            )
            .await?;
        } else {
            receive_accessory(
                tx,
                posted.posted_at,
                &variant_id,
                qty,
                unit_cost,
                "receipt",
                &posted.document_id,
                &posted.journal_id,
                actor_id,
                &location_id,
                "captured_current_shop",
            )
            .await?;
        }
        if let Some((code, expiry, supplier)) = lot_facts {
            let lot_id =
                super::lots::ensure_lot(tx, actor_id, &variant_id, &supplier, &code, expiry)
                    .await?;
            super::lots::receive_to_lot(
                tx,
                &variant_id,
                &location_id,
                &lot_id,
                qty,
                "receipt",
                Some(&posted.document_id),
                None,
                actor_id,
            )
            .await?;
        }
        line_no += 1;
        let mut identity =
            super::ledger::capture_line_identity(tx, Some(&variant_id), None, None).await?;
        if let Some(pack) = pack.as_ref() {
            identity = merge_pack_identity(identity, pack);
        }
        super::ledger::insert_document_line_snapshot(
            tx,
            &posted.document_id,
            line_no,
            "accessory",
            Some(&variant_id),
            None,
            None,
            qty,
            unit_cost,
            Some(unit_cost),
            line_amount,
            "",
            Some(identity),
        )
        .await?;
    }

    record_settlements(tx, &posted.document_id, actor_id, &settlements).await?;
    if on_account > Decimal::ZERO {
        insert_entry(
            tx,
            &request.party_id,
            "payable",
            &posted.document_id,
            &posted.journal_id,
            on_account,
        )
        .await?;
    }

    if write_idempotency {
        let hash = payload_hash.ok_or_else(AppError::internal)?;
        record_idempotency(
            tx,
            actor_id,
            &request.idempotency_key,
            &hash,
            &posted.document_id,
            Some(&posted.journal_id),
        )
        .await?;
    }
    load_document(tx, &posted.document_id).await
}

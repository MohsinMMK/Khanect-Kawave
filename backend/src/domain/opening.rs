use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::error::AppError;
use crate::ids::new_id;

use super::catalog_units::{PackPostingSnapshot, merge_pack_identity, resolve_quantity_intake};
use super::commerce::{
    AccessoryIntake, DeviceIntake, load_party_flags, money_positive, parse_condition,
    parse_identifiers,
};
use super::cost::device_specific_cost;
use super::ledger::{
    DocumentView, LedgerPost, account_by_purpose, debit, hash_payload, insert_document_line,
    load_document, lock_idempotency, parse_opening_lines, post_ledger, record_idempotency,
    require_idempotency_key,
};
use super::posting::JournalLineInput;
use super::stock::{
    insert_stock_event, lock_variant, receive_accessory, receive_accessory_with_value,
};
use super::subledger::insert_entry;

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
pub struct OpeningRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub memo: Option<String>,
    pub devices: Option<Vec<DeviceIntake>>,
    pub accessories: Option<Vec<AccessoryIntake>>,
    pub lines: Vec<JournalLineInput>,
}

/// Omitted-date compatibility entry point retained for existing domain tests/callers.
#[cfg(test)]
pub async fn post_opening(
    pool: &PgPool,
    actor_id: &str,
    request: OpeningRequest,
) -> Result<DocumentView, AppError> {
    post_opening_dated(
        pool,
        actor_id,
        request,
        super::transaction_date::DateInput::default(),
    )
    .await
}

pub async fn post_opening_dated(
    pool: &PgPool,
    actor_id: &str,
    request: OpeningRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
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
    let date_context = super::transaction_date::admit(&mut tx, actor_id, &date_input, true).await?;
    let location_id = super::locations::current_stock_location(&mut tx).await?;
    let mut gl = parse_opening_lines(&request.lines)?;
    for line in &gl {
        let purpose: Option<String> =
            sqlx::query_scalar("SELECT account_purpose FROM accounts WHERE id = $1")
                .bind(&line.account_id)
                .fetch_optional(&mut *tx)
                .await?;
        let purpose = purpose.ok_or_else(|| AppError::validation("Account not found."))?;
        // An opening card balance has no card payment behind it, so it could never be
        // settled and would block later settlements.
        if purpose == "card_clearing" {
            return Err(AppError::validation(
                "Card payments waiting for the bank cannot have an opening balance. Enter it as a bank opening balance instead.",
            ));
        }
        if date_context.is_historical && purpose == "cash" {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_unsupported",
                "A cash opening balance can't use an earlier date. Enter it with today's date.",
            ));
        }
        if matches!(purpose.as_str(), "inventory_device" | "inventory_accessory") {
            return Err(AppError::validation(
                "Opening stock comes from the devices and accessories you add, not from extra lines.",
            ));
        }
        if matches!(
            purpose.as_str(),
            "ar" | "ap" | "customer_deposit" | "supplier_advance"
        ) {
            let party_id = line
                .party_id
                .as_deref()
                .filter(|value| !value.is_empty())
                .ok_or_else(|| {
                    AppError::validation(
                        "Choose the customer or supplier for this opening balance.",
                    )
                })?;
            let (is_customer, is_supplier, _) = load_party_flags(&mut tx, party_id).await?;
            match purpose.as_str() {
                "ar" | "customer_deposit" if !is_customer => {
                    return Err(AppError::validation(
                        "Choose a customer for amounts owed by customers and customer deposits.",
                    ));
                }
                "ap" | "supplier_advance" if !is_supplier => {
                    return Err(AppError::validation(
                        "Choose a supplier for amounts owed to suppliers and supplier advances.",
                    ));
                }
                _ => {}
            }
        }
    }
    // Lock order: location state, parties sorted, variants sorted, then the
    // period inside `post_ledger`. Without this the parties were only locked
    // by the journal line foreign key after the period, the reverse of the
    // money lock order every other posting uses.
    let party_ids: Vec<&str> = gl
        .iter()
        .filter_map(|line| line.party_id.as_deref())
        .collect();
    super::subledger::lock_parties_sorted(&mut tx, &party_ids).await?;
    let opening_devices = request.devices.clone().unwrap_or_default();
    if !opening_devices.is_empty() {
        super::capabilities::require(&mut tx, super::capabilities::Capability::DeviceIdentity)
            .await?;
    }
    let opening_accessories = request.accessories.clone().unwrap_or_default();
    let mut variant_ids: Vec<&str> = opening_devices
        .iter()
        .map(|device| device.variant_id.as_str())
        .chain(
            opening_accessories
                .iter()
                .map(|accessory| accessory.variant_id.as_str()),
        )
        .collect();
    variant_ids.sort_unstable();
    variant_ids.dedup();
    for variant_id in variant_ids {
        super::stock::lock_variant_any_status(&mut tx, variant_id).await?;
    }

    let mut line_no = 0i32;
    let mut device_rows = Vec::new();
    let mut accessory_rows: Vec<AccessoryRow> = Vec::new();
    let mut device_total = Decimal::ZERO;
    let mut accessory_total = Decimal::ZERO;

    for device in opening_devices {
        let (tracking, required_kind, _) = lock_variant(&mut tx, &device.variant_id).await?;
        super::transaction_date::reject_historical_lot(&mut tx, &device.variant_id).await?;
        if tracking != "serialized" {
            return Err(AppError::validation("Choose a device."));
        }
        let condition = parse_condition(&device.condition)?.to_string();
        let cost = device_specific_cost(money_positive(&device.unit_cost, "unit_cost")?);
        let identifiers = parse_identifiers(&required_kind, &device.identifiers)?;
        device_total += cost;
        device_rows.push((new_id(), device.variant_id, cost, identifiers, condition));
    }
    for accessory in opening_accessories {
        let (tracking, _, _) = lock_variant(&mut tx, &accessory.variant_id).await?;
        super::transaction_date::reject_historical_lot(&mut tx, &accessory.variant_id).await?;
        if super::transaction_date::require(&mut tx)
            .await?
            .is_historical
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
        let resolved = resolve_quantity_intake(
            &mut tx,
            &accessory.variant_id,
            &accessory.quantity,
            &accessory.unit_cost,
            accessory.pack_version_id.as_deref(),
        )
        .await?;
        accessory_total += resolved.line_amount;
        let lot_facts = {
            let settings = super::lots::get_settings(&mut tx, &accessory.variant_id).await?;
            if settings.lot_tracking {
                // Opening intake on a lot-tracked variant needs real lot facts.
                // Variants enabled later keep existing stock legacy-unattributed.
                let (code, expiry, supplier) = super::lots::require_intake_lot(
                    &mut tx,
                    &accessory.variant_id,
                    &super::lots::LotInput {
                        supplier_lot_code: accessory.supplier_lot_code.clone(),
                        expiry_date: accessory.expiry_date,
                        supplier_id: accessory.supplier_id.clone(),
                    },
                    None,
                )
                .await?;
                let supplier = supplier
                    .ok_or_else(|| AppError::validation("Choose a supplier for the new batch."))?;
                Some((code, expiry, supplier))
            } else {
                None
            }
        };
        accessory_rows.push((
            accessory.variant_id,
            resolved.stock_quantity,
            resolved.document_unit_cost,
            resolved.line_amount,
            resolved.pack,
            lot_facts,
        ));
    }
    if device_total > Decimal::ZERO {
        let inv = account_by_purpose(&mut tx, "inventory_device").await?;
        gl.push(debit(inv, device_total, None, "opening devices"));
    }
    if accessory_total > Decimal::ZERO {
        let inv = account_by_purpose(&mut tx, "inventory_accessory").await?;
        gl.push(debit(inv, accessory_total, None, "opening accessories"));
    }

    let posted = post_ledger(
        &mut tx,
        actor_id,
        LedgerPost {
            document_id: new_id(),
            doc_type: "opening_balance",
            number_prefix: "OB",
            period_id: request.period_id.clone(),
            party_id: None,
            originating_document_id: None,
            linked_document_id: None,
            offset_amount: None,
            memo: request.memo.clone().unwrap_or_default(),
            lines: gl.clone(),
            reversal_of_journal_id: None,
            source: "opening_balance",
        },
    )
    .await?;

    for (device_id, variant_id, cost, identifiers, condition) in device_rows {
        sqlx::query(
            "INSERT INTO devices (
                id, variant_id, condition_at_acquisition, status, acquisition_cost, current_cost,
                notes, location_id, location_provenance
             ) VALUES ($1,$2,$3,'available',$4,$4,'',$5,'captured_current_shop')",
        )
        .bind(&device_id)
        .bind(&variant_id)
        .bind(&condition)
        .bind(cost)
        .bind(&location_id)
        .execute(&mut *tx)
        .await?;
        for ident in identifiers {
            sqlx::query(
                "INSERT INTO device_identifiers (id, device_id, identifier_type, value, manufacturer_scope)
                 VALUES ($1,$2,$3,$4,$5)",
            )
            .bind(new_id())
            .bind(&device_id)
            .bind(&ident.identifier_type)
            .bind(&ident.value)
            .bind(&ident.manufacturer_scope)
            .execute(&mut *tx)
            .await?;
        }
        insert_stock_event(
            &mut tx,
            posted.posted_at,
            &variant_id,
            Some(&device_id),
            Decimal::ONE,
            cost,
            "opening",
            &posted.document_id,
            &posted.journal_id,
            actor_id,
            &location_id,
            "captured_current_shop",
        )
        .await?;
        line_no += 1;
        insert_document_line(
            &mut tx,
            &posted.document_id,
            line_no,
            "device",
            Some(&variant_id),
            Some(&device_id),
            None,
            Decimal::ONE,
            cost,
            Some(cost),
            cost,
            "",
        )
        .await?;
    }
    for (variant_id, qty, unit_cost, amount, pack, lot_facts) in accessory_rows {
        if pack.is_some() {
            receive_accessory_with_value(
                &mut tx,
                posted.posted_at,
                &variant_id,
                qty,
                unit_cost,
                amount,
                "opening",
                &posted.document_id,
                &posted.journal_id,
                actor_id,
                &location_id,
                "captured_current_shop",
            )
            .await?;
        } else {
            receive_accessory(
                &mut tx,
                posted.posted_at,
                &variant_id,
                qty,
                unit_cost,
                "opening",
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
                super::lots::ensure_lot(&mut tx, actor_id, &variant_id, &supplier, &code, expiry)
                    .await?;
            super::lots::receive_to_lot(
                &mut tx,
                &variant_id,
                &location_id,
                &lot_id,
                qty,
                "opening",
                Some(&posted.document_id),
                None,
                actor_id,
            )
            .await?;
        }
        line_no += 1;
        let mut identity =
            super::ledger::capture_line_identity(&mut tx, Some(&variant_id), None, None).await?;
        if let Some(pack) = pack.as_ref() {
            identity = merge_pack_identity(identity, pack);
        }
        super::ledger::insert_document_line_snapshot(
            &mut tx,
            &posted.document_id,
            line_no,
            "accessory",
            Some(&variant_id),
            None,
            None,
            qty,
            unit_cost,
            Some(unit_cost),
            amount,
            "",
            Some(identity),
        )
        .await?;
    }

    let mut subledger: std::collections::BTreeMap<(String, String), Decimal> =
        std::collections::BTreeMap::new();
    for line in &request.lines {
        let purpose: String =
            sqlx::query_scalar("SELECT account_purpose FROM accounts WHERE id = $1")
                .bind(&line.account_id)
                .fetch_one(&mut *tx)
                .await?;
        let Some(party_id) = line.party_id.as_deref().filter(|value| !value.is_empty()) else {
            continue;
        };
        let debit = super::ledger::parse_money_field(&line.debit, "debit")?;
        let credit = super::ledger::parse_money_field(&line.credit, "credit")?;
        let (kind, amount) = match purpose.as_str() {
            "ar" => ("receivable", debit - credit),
            "ap" => ("payable", credit - debit),
            "customer_deposit" => ("customer_deposit", credit - debit),
            "supplier_advance" => ("supplier_advance", debit - credit),
            _ => continue,
        };
        if amount == Decimal::ZERO {
            continue;
        }
        *subledger
            .entry((party_id.to_string(), kind.to_string()))
            .or_insert(Decimal::ZERO) += amount;
    }
    for ((party_id, kind), amount) in subledger {
        insert_entry(
            &mut tx,
            &party_id,
            &kind,
            &posted.document_id,
            &posted.journal_id,
            amount,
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

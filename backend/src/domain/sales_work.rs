// Owned quote extension; S1 may promote this export into domain/mod.rs at integration.
#[path = "quote_approval.rs"]
pub mod quote_approval;

use std::collections::{HashMap, HashSet};
use std::str::FromStr;

use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, parse_money, quantity_string, round_money};

use super::catalog_units::{
    allocated_remaining_value, merge_pack_identity, resolve_quantity_intake,
};
use super::commerce::SettlementInput;
use super::ledger::{
    DocumentView, hash_payload, load_document, load_document_pool, lock_idempotency,
    record_idempotency, require_idempotency_key,
};
use super::pricing::{
    PricingSnapshot, lock_pricing_truth, price_groups, resolve_price_in, snapshot_for_price,
};
use super::promotions::{DiscountLine, apply_automatic_promotions};
use super::sale::{SaleLineInput, SaleRequest, post_sale_tx_with_reservation_owner};
use super::stock::accessory_on_hand;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SalesWorkLineWrite {
    pub id: Option<String>,
    pub kind: String,
    pub device_id: Option<String>,
    pub variant_id: Option<String>,
    pub service_id: Option<String>,
    pub quantity: Option<String>,
    pub unit_price: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack_version_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SalesWorkCreate {
    pub idempotency_key: String,
    pub kind: String,
    pub party_id: Option<String>,
    pub memo: Option<String>,
    pub warranty_policy_id: Option<String>,
    /// Quote offer kept on the draft (0090): last shop business day as `YYYY-MM-DD`.
    /// Skipped when absent so earlier request hashes stay the same.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub valid_until: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terms: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customer_reference: Option<String>,
    /// Quote title and look (0136), frozen when the quote is sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance: Option<super::document_appearance::DocumentAppearance>,
    pub lines: Vec<SalesWorkLineWrite>,
}

/// Full draft replace, except the quote offer fields: a missing offer field
/// keeps its saved value and `null` clears it.
#[derive(Debug, Deserialize)]
pub struct SalesWorkUpdate {
    pub expected_version: i32,
    pub kind: String,
    pub party_id: Option<String>,
    pub memo: Option<String>,
    pub warranty_policy_id: Option<String>,
    #[serde(
        default,
        deserialize_with = "super::catalog::deserialize_optional_nullable"
    )]
    pub valid_until: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "super::catalog::deserialize_optional_nullable"
    )]
    pub terms: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "super::catalog::deserialize_optional_nullable"
    )]
    pub customer_reference: Option<Option<String>>,
    #[serde(
        default,
        deserialize_with = "super::catalog::deserialize_optional_nullable"
    )]
    pub title: Option<Option<String>>,
    #[serde(default, deserialize_with = "super::document_settings::present")]
    pub appearance: Option<Option<super::document_appearance::DocumentAppearance>>,
    pub lines: Vec<SalesWorkLineWrite>,
}

#[derive(Debug, Deserialize)]
pub struct SalesWorkTransition {
    pub expected_version: i32,
}

#[derive(Debug, Deserialize)]
pub struct SalesWorkAccept {
    pub expected_version: i32,
    pub revalidation_token: String,
    pub price_action: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SalesWorkFulfillmentLine {
    pub work_line_id: String,
    pub quantity: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SalesWorkFulfillmentRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub period_id: String,
    pub memo: Option<String>,
    pub credit_override_reason: Option<String>,
    pub lines: Vec<SalesWorkFulfillmentLine>,
    pub settlements: Vec<SettlementInput>,
}

#[derive(Debug, Serialize)]
pub struct SalesWorkLineView {
    pub id: String,
    pub line_no: i32,
    pub kind: String,
    pub device_id: Option<String>,
    pub variant_id: Option<String>,
    pub service_id: Option<String>,
    pub product_name: Option<String>,
    pub item_name: String,
    pub sku: Option<String>,
    pub base_unit_symbol: Option<String>,
    pub pack_version_id: Option<String>,
    pub pack_name: Option<String>,
    pub pack_symbol: Option<String>,
    pub transaction_quantity: Option<String>,
    pub quantity: String,
    pub unit_price: String,
    pub line_amount: String,
    pub fulfilled_quantity: String,
    pub remaining_quantity: String,
    pub fulfilled_amount: String,
    pub remaining_amount: String,
    pub net_entitlement: Option<String>,
    pub fulfilled_net_entitlement: Option<String>,
    pub remaining_net_entitlement: Option<String>,
    /// `legacy_per_movement` preserves pre-entitlement independently rounded posts.
    pub fulfillment_value_mode: String,
    pub current_unit_price: Option<String>,
    pub price_changed: bool,
    pub available: bool,
    pub availability_reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SalesWorkFulfillmentSummary {
    pub id: String,
    pub document_id: String,
    pub document_number: String,
    pub total: String,
    pub posted_at: String,
}

#[derive(Debug, Serialize)]
pub struct SalesWorkCommercialPreview {
    pub gross: String,
    pub discount: String,
    pub net: String,
}

#[derive(Debug, Serialize)]
pub struct SalesWorkView {
    pub id: String,
    pub work_number: String,
    pub kind: String,
    pub status: String,
    pub version: i32,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    pub memo: String,
    pub warranty_policy_id: Option<String>,
    /// Quote offer saved on the draft (0090); `null` when not set.
    pub valid_until: Option<String>,
    pub terms: Option<String>,
    pub customer_reference: Option<String>,
    /// Title and look kept on the draft (0136); `null` when not set. A sent
    /// quote shows what it froze in its revision's render document.
    pub title: Option<String>,
    pub appearance: Option<super::document_appearance::DocumentAppearance>,
    pub total: String,
    /// Persisted captured total. Action-specific promotion-adjusted amounts
    /// being accepted live in the previews below; `total` never substitutes
    /// for them at acceptance and accepted history stays immutable.
    pub keep_preview: Option<SalesWorkCommercialPreview>,
    pub refresh_preview: Option<SalesWorkCommercialPreview>,
    pub non_reserving: bool,
    pub has_price_changes: bool,
    pub has_availability_changes: bool,
    pub revalidation_token: String,
    pub refresh_revalidation_token: String,
    pub lines: Vec<SalesWorkLineView>,
    pub fulfillments: Vec<SalesWorkFulfillmentSummary>,
    pub created_at: String,
    pub updated_at: String,
    pub issued_at: Option<String>,
    pub accepted_at: Option<String>,
    pub cancelled_at: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SalesWorkFulfillmentResult {
    pub fulfillment_id: String,
    pub document: DocumentView,
    pub work_item: SalesWorkView,
}

#[derive(Clone)]
struct PreparedLine {
    id: String,
    kind: String,
    device_id: Option<String>,
    variant_id: Option<String>,
    service_id: Option<String>,
    quantity: Decimal,
    unit_price: Decimal,
    line_amount: Decimal,
    product_name: Option<String>,
    item_name: String,
    sku: Option<String>,
    tracking_mode: Option<String>,
    required_identifier_kind: Option<String>,
    base_unit_id: Option<String>,
    base_unit_symbol: Option<String>,
    identity_snapshot: Value,
    pricing_snapshot: PricingSnapshot,
}

fn validate_kind(kind: &str) -> Result<&str, AppError> {
    match kind.trim() {
        "held_cart" | "quotation" | "sales_order" => Ok(kind.trim()),
        _ => Err(AppError::validation(
            "Choose a held sale, a quote or a sales order.",
        )),
    }
}

fn validate_memo(value: Option<&str>) -> Result<&str, AppError> {
    let value = value.unwrap_or("").trim();
    if value.chars().count() > 500 {
        return Err(AppError::validation("The note is too long."));
    }
    Ok(value)
}

/// The quote offer a draft keeps until it is sent. Issue applies the same
/// caps again to the trimmed text it freezes.
#[derive(Debug, Default, Clone, PartialEq)]
struct DraftOffer {
    valid_until: Option<chrono::NaiveDate>,
    terms: Option<String>,
    customer_reference: Option<String>,
}

fn parse_valid_until(value: Option<&str>) -> Result<Option<chrono::NaiveDate>, AppError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    // Only the exact YYYY-MM-DD form, so a retry hashes the same as the day saved.
    chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .ok()
        .filter(|date| date.format("%Y-%m-%d").to_string() == value)
        .map(Some)
        .ok_or_else(|| AppError::validation("Enter the Valid until day as a date."))
}

fn validate_draft_terms(value: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = value else {
        return Ok(None);
    };
    if value.chars().count() > 4000 {
        return Err(AppError::validation("The quote terms are too long."));
    }
    if value
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err(AppError::validation(DRAFT_TERMS_HIDDEN_CHARACTERS));
    }
    Ok(Some(value.to_string()))
}

/// Control characters get their own message: a pasted tab is not "too long".
pub(crate) const DRAFT_TERMS_HIDDEN_CHARACTERS: &str =
    "The quote terms cannot contain hidden characters.";
pub(crate) const DRAFT_REFERENCE_HIDDEN_CHARACTERS: &str =
    "The customer reference must be one line without tabs or hidden characters.";

fn validate_draft_reference(value: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = value else {
        return Ok(None);
    };
    if value.chars().count() > 200 {
        return Err(AppError::validation("The customer reference is too long."));
    }
    if value.chars().any(char::is_control) {
        return Err(AppError::validation(DRAFT_REFERENCE_HIDDEN_CHARACTERS));
    }
    Ok(Some(value.to_string()))
}

fn parse_quantity(value: Option<&str>, kind: &str) -> Result<Decimal, AppError> {
    let value = if kind == "device" {
        value.unwrap_or("1")
    } else {
        value.unwrap_or("")
    };
    let quantity = Decimal::from_str(value.trim())
        .map_err(|_| AppError::validation("Enter a quantity above zero."))?;
    if quantity <= Decimal::ZERO || quantity.scale() > 4 {
        return Err(AppError::validation(
            "Enter a quantity above zero with at most 4 decimal places.",
        ));
    }
    if kind == "device" && quantity != Decimal::ONE {
        return Err(AppError::validation("A device is reserved one at a time."));
    }
    Ok(quantity)
}

fn parse_price(value: &str) -> Result<Decimal, AppError> {
    let price = Decimal::from_str(value.trim())
        .map_err(|_| AppError::validation("Enter a price above zero."))?;
    if price <= Decimal::ZERO || price.scale() > crate::money::money_scale() {
        return Err(AppError::validation(format!(
            "Enter a price above zero with {}.",
            crate::money::decimal_places_rule()
        )));
    }
    Ok(price)
}

async fn validate_party(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
) -> Result<(), AppError> {
    let Some(party_id) = party_id else {
        return Ok(());
    };
    let valid: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM parties WHERE id = $1 AND is_active AND is_customer)",
    )
    .bind(party_id)
    .fetch_one(&mut **tx)
    .await?;
    if !valid {
        return Err(AppError::validation("Choose an active customer."));
    }
    Ok(())
}

async fn prepare_lines(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    lines: &[SalesWorkLineWrite],
    can_override_price: bool,
) -> Result<Vec<PreparedLine>, AppError> {
    if lines.is_empty() {
        return Err(AppError::validation(
            "Add at least one line to the saved sale.",
        ));
    }
    let mut unique = HashSet::new();
    let mut prepared = Vec::with_capacity(lines.len());
    // PERF-3: the customer's and the default price group are read once.
    let price_groups = price_groups(tx, party_id).await?;
    for input in lines {
        let kind = input.kind.trim();
        let mut quantity = parse_quantity(input.quantity.as_deref(), kind)?;
        let unit_price = parse_price(&input.unit_price)?;
        let id = input.id.clone().unwrap_or_else(new_id);
        let (
            device_id,
            variant_id,
            service_id,
            product_name,
            item_name,
            sku,
            tracking_mode,
            required_identifier_kind,
            base_unit_id,
            base_unit_symbol,
            identity_snapshot,
            item_kind,
            item_id,
        ) = match kind {
            "device" => {
                let device_id = input
                    .device_id
                    .as_deref()
                    .ok_or_else(|| AppError::validation("Choose a device."))?;
                if !unique.insert(format!("device:{device_id}")) {
                    return Err(AppError::validation("The same device is listed twice."));
                }
                let row = sqlx::query(
                    "SELECT d.id, d.variant_id, d.status, p.name AS product_name, v.name AS item_name,
                            v.sku, v.tracking_mode, v.required_identifier_kind, v.base_unit_id,
                            u.symbol AS base_unit_symbol,
                            jsonb_build_object(
                                'recorded_at_posting', true, 'product_name', p.name,
                                'variant_name', v.name, 'sku', v.sku,
                                'brand', COALESCE(b.name, NULLIF(p.brand, '')), 'trim_name', t.name, 'attributes', p.attributes,
                                'base_unit_name', u.name, 'base_unit_symbol', u.symbol,
                                'imeis', COALESCE((SELECT jsonb_agg(di.value ORDER BY di.value)
                                    FROM device_identifiers di WHERE di.device_id=d.id AND di.identifier_type='imei'),'[]'::jsonb),
                                'serial', (SELECT di.value FROM device_identifiers di WHERE di.device_id=d.id AND di.identifier_type='serial' ORDER BY di.id LIMIT 1),
                                'serial_manufacturer_scope', (SELECT di.manufacturer_scope FROM device_identifiers di WHERE di.device_id=d.id AND di.identifier_type='serial' ORDER BY di.id LIMIT 1),
                                'service_name', NULL) AS identity_snapshot
                     FROM devices d JOIN variants v ON v.id=d.variant_id
                     JOIN products p ON p.id=v.product_id
                     LEFT JOIN catalog_base_units u ON u.id=v.base_unit_id
                     LEFT JOIN brands b ON b.id=p.brand_id
                     LEFT JOIN product_trims t ON t.id=v.trim_id
                     WHERE d.id=$1 AND v.is_active AND p.is_active FOR SHARE OF d,v,p",
                ).bind(device_id).fetch_optional(&mut **tx).await?
                    .ok_or_else(|| AppError::validation("The device and its item must both be active."))?;
                (
                    Some(device_id.to_string()),
                    Some(row.try_get("variant_id")?),
                    None,
                    Some(row.try_get("product_name")?),
                    row.try_get("item_name")?,
                    Some(row.try_get("sku")?),
                    Some(row.try_get("tracking_mode")?),
                    row.try_get("required_identifier_kind")?,
                    row.try_get("base_unit_id")?,
                    row.try_get("base_unit_symbol")?,
                    row.try_get("identity_snapshot")?,
                    "variant",
                    row.try_get::<String, _>("variant_id")?,
                )
            }
            "accessory" => {
                let variant_id = input
                    .variant_id
                    .as_deref()
                    .ok_or_else(|| AppError::validation("Choose an item."))?;
                if !unique.insert(format!("variant:{variant_id}")) {
                    return Err(AppError::validation("The same accessory is listed twice."));
                }
                let row = sqlx::query(
                    "SELECT p.name AS product_name, v.name AS item_name, v.sku, v.tracking_mode,
                            v.required_identifier_kind, v.base_unit_id, u.name AS base_unit_name,
                            u.symbol AS base_unit_symbol,
                            jsonb_build_object('recorded_at_posting', true, 'product_name', p.name,
                                'variant_name', v.name, 'sku', v.sku,
                                'brand', COALESCE(b.name, NULLIF(p.brand, '')), 'trim_name', t.name, 'attributes', p.attributes, 'base_unit_name', u.name,
                                'base_unit_symbol', u.symbol, 'imeis', '[]'::jsonb, 'serial', NULL::text,
                                'serial_manufacturer_scope', NULL::text, 'service_name', NULL::text) AS identity_snapshot
                     FROM variants v JOIN products p ON p.id=v.product_id
                     LEFT JOIN catalog_base_units u ON u.id=v.base_unit_id
                     LEFT JOIN brands b ON b.id=p.brand_id
                     LEFT JOIN product_trims t ON t.id=v.trim_id
                     WHERE v.id=$1 AND v.is_active AND p.is_active AND v.tracking_mode='quantity'
                     FOR SHARE OF v,p",
                ).bind(variant_id).fetch_optional(&mut **tx).await?
                    // Same rule as a sale: an active item counted by quantity.
                    // A unit is optional; a unit an item uses cannot be turned off.
                    .ok_or_else(|| AppError::validation("This item is no longer for sale. Choose another item."))?;
                (
                    None,
                    Some(variant_id.to_string()),
                    None,
                    Some(row.try_get("product_name")?),
                    row.try_get("item_name")?,
                    Some(row.try_get("sku")?),
                    Some(row.try_get("tracking_mode")?),
                    row.try_get("required_identifier_kind")?,
                    row.try_get("base_unit_id")?,
                    row.try_get("base_unit_symbol")?,
                    row.try_get("identity_snapshot")?,
                    "variant",
                    variant_id.to_string(),
                )
            }
            "service" => {
                let service_id = input
                    .service_id
                    .as_deref()
                    .ok_or_else(|| AppError::validation("Choose a service."))?;
                if !unique.insert(format!("service:{service_id}")) {
                    return Err(AppError::validation("The same service is listed twice."));
                }
                let row = sqlx::query(
                    "SELECT name, jsonb_build_object('recorded_at_posting', true,
                        'product_name', NULL::text, 'variant_name', NULL::text, 'sku', NULL::text,
                        'base_unit_name', NULL::text, 'base_unit_symbol', NULL::text, 'imeis', '[]'::jsonb,
                        'serial', NULL::text, 'serial_manufacturer_scope', NULL::text, 'service_name', name) AS identity_snapshot
                     FROM services WHERE id=$1 AND is_active FOR SHARE",
                ).bind(service_id).fetch_optional(&mut **tx).await?
                    .ok_or_else(|| AppError::validation("Choose an active service."))?;
                (
                    None,
                    None,
                    Some(service_id.to_string()),
                    None,
                    row.try_get("name")?,
                    None,
                    None,
                    None,
                    None,
                    None,
                    row.try_get("identity_snapshot")?,
                    "service",
                    service_id.to_string(),
                )
            }
            _ => {
                return Err(AppError::validation(
                    "Each line must be a device, an accessory or a service.",
                ));
            }
        };
        let mut identity_snapshot = identity_snapshot;
        let (line_amount, pricing_snapshot) =
            if kind == "accessory" && input.pack_version_id.is_some() {
                let variant_id = variant_id.as_deref().ok_or_else(AppError::internal)?;
                let intake = resolve_quantity_intake(
                    tx,
                    variant_id,
                    input.quantity.as_deref().unwrap_or(""),
                    &input.unit_price,
                    input.pack_version_id.as_deref(),
                )
                .await?;
                let pack = intake.pack.ok_or_else(AppError::internal)?;
                quantity = intake.stock_quantity;
                identity_snapshot = merge_pack_identity(identity_snapshot, &pack);
                if let Some(identity) = identity_snapshot.as_object_mut() {
                    identity.remove("transaction_unit_cost");
                    identity.insert(
                        "transaction_unit_price".into(),
                        json!(pack.transaction_unit_cost),
                    );
                }
                if !can_override_price {
                    return Err(AppError::forbidden());
                }
                (
                    intake.line_amount,
                    PricingSnapshot {
                        source_type: "transaction_unit_manual".into(),
                        source_label: "Authorized transaction-unit override".into(),
                        price_group_id: None,
                        configured_price: None,
                        final_unit_price: money_string(unit_price),
                        overridden: true,
                        promotion: None,
                        discount_entitlement: None,
                        net_entitlement: None,
                        manual_discount_replacement_reason: None,
                        line_discount_amount: None,
                        line_discount_percent: None,
                    },
                )
            } else {
                let resolved = resolve_price_in(tx, &price_groups, item_kind, &item_id).await?;
                let pricing_snapshot = snapshot_for_price(&resolved, unit_price);
                if pricing_snapshot.overridden && !can_override_price {
                    return Err(AppError::forbidden());
                }
                (round_money(quantity * unit_price), pricing_snapshot)
            };
        prepared.push(PreparedLine {
            id,
            kind: kind.into(),
            device_id,
            variant_id,
            service_id,
            quantity,
            unit_price,
            line_amount,
            product_name,
            item_name,
            sku,
            tracking_mode,
            required_identifier_kind,
            base_unit_id,
            base_unit_symbol,
            identity_snapshot,
            pricing_snapshot,
        });
    }
    Ok(prepared)
}

fn prepared_discount_lines(lines: &[PreparedLine]) -> Vec<DiscountLine> {
    lines
        .iter()
        .map(|line| DiscountLine {
            item_kind: if line.kind == "service" {
                "service".into()
            } else {
                "variant".into()
            },
            item_id: if line.kind == "service" {
                line.service_id.clone().unwrap_or_default()
            } else {
                line.variant_id.clone().unwrap_or_default()
            },
            gross: line.line_amount,
        })
        .collect()
}

async fn replace_lines(
    tx: &mut Transaction<'_, Postgres>,
    work_id: &str,
    lines: &[PreparedLine],
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM sales_work_lines WHERE work_item_id=$1")
        .bind(work_id)
        .execute(&mut **tx)
        .await?;
    for (index, line) in lines.iter().enumerate() {
        sqlx::query(
            "INSERT INTO sales_work_lines (
                id, work_item_id, line_no, kind, device_id, variant_id, service_id, quantity,
                unit_price, line_amount, product_name_snapshot, item_name_snapshot, sku_snapshot,
                tracking_mode_snapshot, required_identifier_kind_snapshot, base_unit_id_snapshot,
                base_unit_symbol_snapshot, identity_snapshot, pricing_snapshot, net_entitlement
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)",
        )
        .bind(&line.id)
        .bind(work_id)
        .bind((index + 1) as i32)
        .bind(&line.kind)
        .bind(&line.device_id)
        .bind(&line.variant_id)
        .bind(&line.service_id)
        .bind(line.quantity)
        .bind(line.unit_price)
        .bind(line.line_amount)
        .bind(&line.product_name)
        .bind(&line.item_name)
        .bind(&line.sku)
        .bind(&line.tracking_mode)
        .bind(&line.required_identifier_kind)
        .bind(&line.base_unit_id)
        .bind(&line.base_unit_symbol)
        .bind(&line.identity_snapshot)
        .bind(serde_json::to_value(&line.pricing_snapshot).map_err(|_| AppError::internal())?)
        .bind(
            line.pricing_snapshot
                .net_entitlement
                .as_deref()
                .map(parse_money)
                .transpose()
                .map_err(|_| AppError::internal())?,
        )
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn prepare_acceptance_truth(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    lines: &[SalesWorkLineWrite],
    location_id: &str,
) -> Result<(Vec<PreparedLine>, Vec<bool>), AppError> {
    let mut device_ids: Vec<String> = lines
        .iter()
        .filter_map(|line| line.device_id.clone())
        .collect();
    device_ids.sort();
    device_ids.dedup();
    for device_id in &device_ids {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(format!("device:{device_id}"))
            .execute(&mut **tx)
            .await?;
    }

    let mut variant_ids: Vec<String> = lines
        .iter()
        .filter(|line| line.kind == "accessory")
        .filter_map(|line| line.variant_id.clone())
        .collect();
    variant_ids.sort();
    variant_ids.dedup();
    for variant_id in &variant_ids {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
            .bind(format!("variant:{variant_id}"))
            .execute(&mut **tx)
            .await?;
    }

    let prepared = prepare_lines(tx, party_id, lines, true).await?;
    let mut availability = Vec::with_capacity(prepared.len());
    for line in &prepared {
        let available = match line.kind.as_str() {
            "device" => {
                let device_id = line.device_id.as_deref().ok_or_else(AppError::internal)?;
                sqlx::query_scalar::<_, bool>(
                    "SELECT status='available' FROM devices WHERE id=$1 FOR SHARE",
                )
                .bind(device_id)
                .fetch_one(&mut **tx)
                .await?
            }
            "accessory" => {
                let variant_id = line.variant_id.as_deref().ok_or_else(AppError::internal)?;
                super::stock::made_to_order(&mut **tx, variant_id).await? || {
                    let (on_hand, _, _) = accessory_on_hand(tx, variant_id, location_id).await?;
                    on_hand >= line.quantity
                }
            }
            "service" => true,
            _ => return Err(AppError::internal()),
        };
        availability.push(available);
    }
    Ok((prepared, availability))
}

fn persisted_acceptance_writes(
    rows: &[sqlx::postgres::PgRow],
) -> Result<Vec<SalesWorkLineWrite>, sqlx::Error> {
    rows.iter()
        .map(|r| {
            Ok(SalesWorkLineWrite {
                id: Some(r.try_get("id")?),
                kind: r.try_get("kind")?,
                device_id: r.try_get("device_id")?,
                variant_id: r.try_get("variant_id")?,
                service_id: r.try_get("service_id")?,
                quantity: Some(
                    r.try_get::<Value, _>("identity_snapshot")?
                        .get("transaction_quantity")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                        .unwrap_or(quantity_string(r.try_get("quantity")?)),
                ),
                unit_price: money_string(r.try_get("unit_price")?),
                pack_version_id: r
                    .try_get::<Value, _>("identity_snapshot")?
                    .get("pack_version_id")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            })
        })
        .collect()
}

async fn apply_promotions_to_variant(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    variant: &mut [PreparedLine],
) -> Result<(), AppError> {
    let discount_lines = prepared_discount_lines(variant);
    let mut promotion_pricing = variant
        .iter()
        .map(|line| line.pricing_snapshot.clone())
        .collect::<Vec<_>>();
    apply_automatic_promotions(tx, party_id, &discount_lines, &mut promotion_pricing).await?;
    for (line, pricing) in variant.iter_mut().zip(promotion_pricing) {
        line.pricing_snapshot = pricing;
    }
    Ok(())
}

/// Builds the keep and refresh commercial variants with the exact calculation
/// used at acceptance: fresh catalog truth, price-action-specific gross, then
/// current automatic promotions. Availability comes from the same truth.
async fn preview_acceptance_variants(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    writes: &[SalesWorkLineWrite],
    location_id: &str,
) -> Result<(Vec<PreparedLine>, Vec<PreparedLine>, Vec<bool>), AppError> {
    let (mut keep, availability) =
        prepare_acceptance_truth(tx, party_id, writes, location_id).await?;
    let mut refreshed = keep.clone();
    for line in &mut refreshed {
        if let Some(configured) = line.pricing_snapshot.configured_price.as_deref() {
            line.unit_price = parse_price(configured)?;
            line.line_amount = round_money(line.quantity * line.unit_price);
            line.pricing_snapshot.final_unit_price = configured.to_string();
            line.pricing_snapshot.overridden = false;
        }
    }
    apply_promotions_to_variant(tx, party_id, &mut keep).await?;
    apply_promotions_to_variant(tx, party_id, &mut refreshed).await?;
    Ok((keep, refreshed, availability))
}

fn acceptance_token_lines(
    prepared: &[PreparedLine],
    availability: &[bool],
    fulfilled: &[String],
) -> Vec<Value> {
    prepared
        .iter()
        .zip(availability)
        .zip(fulfilled)
        .map(|((line, available), fulfilled)| {
            json!({
                "id": line.id,
                "price": line.pricing_snapshot.configured_price,
                "promotion": line.pricing_snapshot.promotion,
                "discount_entitlement": line.pricing_snapshot.discount_entitlement,
                "net_entitlement": line.pricing_snapshot.net_entitlement,
                "available": available,
                "fulfilled": fulfilled,
            })
        })
        .collect()
}

fn acceptance_token(
    id: &str,
    version: i32,
    price_action: &str,
    prepared: &[PreparedLine],
    availability: &[bool],
    fulfilled: &[String],
) -> String {
    hash_payload(&json!({
        "id": id,
        "version": version,
        "price_action": price_action,
        "lines": acceptance_token_lines(prepared, availability, fulfilled),
    }))
}

/// Promotion-adjusted commercial totals for one acceptance variant. Gross is
/// the price-action-specific line amounts; discount/net come from the same
/// promotion entitlements acceptance freezes. Lines without a promotion carry
/// zero discount and net equal to gross, preserving legacy drafts.
fn commercial_preview(prepared: &[PreparedLine]) -> Result<SalesWorkCommercialPreview, AppError> {
    let mut gross = Decimal::ZERO;
    let mut discount = Decimal::ZERO;
    let mut net = Decimal::ZERO;
    for line in prepared {
        gross += line.line_amount;
        let line_discount = line
            .pricing_snapshot
            .discount_entitlement
            .as_deref()
            .map(parse_money)
            .transpose()
            .map_err(|_| AppError::internal())?
            .unwrap_or(Decimal::ZERO);
        let line_net = line
            .pricing_snapshot
            .net_entitlement
            .as_deref()
            .map(parse_money)
            .transpose()
            .map_err(|_| AppError::internal())?
            .unwrap_or(line.line_amount);
        discount += line_discount;
        net += line_net;
    }
    Ok(SalesWorkCommercialPreview {
        gross: money_string(gross),
        discount: money_string(discount),
        net: money_string(net),
    })
}

async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    id: &str,
    payload: Value,
) -> Result<(), AppError> {
    sqlx::query("INSERT INTO audit_events (id,actor_user_id,action,entity_type,entity_id,payload) VALUES ($1,$2,$3,'sales_work_item',$4,$5)")
        .bind(new_id()).bind(actor_id).bind(action).bind(id).bind(payload)
        .execute(&mut **tx).await?;
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct SalesWorkSummary {
    pub id: String,
    pub work_number: String,
    pub kind: String,
    pub status: String,
    pub version: i32,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    pub total: String,
    pub line_count: i64,
    pub created_at: String,
    pub updated_at: String,
    /// State of the current frozen quotation revision (`pending`, `accepted`,
    /// `declined`, ...); `None` when no revision is current.
    pub quote_state: Option<String>,
    /// Validity end of the current frozen quotation revision; `None` when no
    /// revision is current.
    pub expires_at: Option<String>,
    /// True when the current revision's validity has ended by the server
    /// clock (`expires_at <= now()`), so the Expired badge never trusts the
    /// browser clock. False when no revision is current.
    pub expired: bool,
    /// Number of the current quote version; omitted without one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision_number: Option<i32>,
    /// When the first quote version was sent (issued).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sent_at: Option<String>,
    /// Who started the record.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_name: Option<String>,
    /// Customer link openings over every version (0136); left out when the
    /// quote has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view_count: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct SalesWorkPage {
    pub items: Vec<SalesWorkSummary>,
    /// Set only for the default newest-change order paged by cursor.
    pub next_cursor: Option<String>,
    pub has_more: bool,
}

/// Columns a sales-work page can be ordered by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SalesWorkSortKey {
    /// Last change (`updated_at`), the default order.
    Date,
    /// Validity end of the current quote revision; rows without one last.
    Expires,
    Total,
    /// Customer name, `Walk-in customer` when there is none.
    Customer,
    Number,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SalesWorkSort {
    pub key: SalesWorkSortKey,
    pub ascending: bool,
}

impl SalesWorkSort {
    /// Parses `<key>_<asc|desc>`, for example `expires_asc` or `total_desc`.
    pub fn parse(value: &str) -> Result<Self, AppError> {
        let invalid = || AppError::validation("Choose a valid sort order.");
        let (key, direction) = value.rsplit_once('_').ok_or_else(invalid)?;
        let key = match key {
            "date" => SalesWorkSortKey::Date,
            "expires" => SalesWorkSortKey::Expires,
            "total" => SalesWorkSortKey::Total,
            "customer" => SalesWorkSortKey::Customer,
            "number" => SalesWorkSortKey::Number,
            _ => return Err(invalid()),
        };
        let ascending = match direction {
            "asc" => true,
            "desc" => false,
            _ => return Err(invalid()),
        };
        Ok(Self { key, ascending })
    }
    fn sql_key(self) -> &'static str {
        match self.key {
            SalesWorkSortKey::Date => "date",
            SalesWorkSortKey::Expires => "expires",
            SalesWorkSortKey::Total => "total",
            SalesWorkSortKey::Customer => "customer",
            SalesWorkSortKey::Number => "number",
        }
    }
}

/// Filters shared by sales-work pages and totals.
#[derive(Debug, Clone, Copy, Default)]
pub struct SalesWorkFilter<'a> {
    pub search: Option<&'a str>,
    pub kind: Option<&'a str>,
    /// `draft`, `issued`, `accepted`, `partially_fulfilled`, `fulfilled`,
    /// `cancelled`, `closed` (fulfilled or cancelled), or one of the sent
    /// quote follow-ups: `declined`, `expired`, `expiring` (the
    /// `expiring_soon` total) and `waiting` (still pending, not expired).
    pub stage: Option<&'a str>,
    /// One customer's work only (the customer sheet). Sorted pages only.
    pub party_id: Option<&'a str>,
}

impl<'a> SalesWorkFilter<'a> {
    fn validated(self) -> Result<Self, AppError> {
        if self.kind.is_some_and(|value| {
            !matches!(value, "held_cart" | "quotation" | "sales_order" | "quote")
        }) {
            return Err(AppError::validation(
                "This kind of sale or order is not recognised.",
            ));
        }
        if self.stage.is_some_and(|value| {
            !matches!(
                value,
                "draft"
                    | "issued"
                    | "accepted"
                    | "partially_fulfilled"
                    | "fulfilled"
                    | "cancelled"
                    | "closed"
                    | "declined"
                    | "expired"
                    | "expiring"
                    | "waiting"
                    | "approved"
            )
        }) {
            return Err(AppError::validation("This stage is not recognised."));
        }
        let search = self.search.map(str::trim).filter(|value| !value.is_empty());
        if search.is_some_and(|value| value.chars().count() > 200) {
            return Err(AppError::validation("The search is too long."));
        }
        Ok(Self { search, ..self })
    }
}

/// One row per work item with its total, as a SQL literal for `concat!`;
/// binds `$1` kind, `$2` stage and `$3` search.
macro_rules! sales_work_rows_sql {
    () => {
        concat!("
    SELECT swi.id, swi.work_number, swi.kind, swi.status, swi.version,
           swi.party_id, p.display_name AS party_name, swi.created_at, swi.updated_at,
           qr.state AS quote_state,
           -- A version expires at its validity end or when staff mark it (0136).
           LEAST(qr.expires_at, qx.marked_at) AS expires_at,
           COALESCE(LEAST(qr.expires_at, qx.marked_at) <= now(), false) AS expired,
           (SELECT SUM(v.view_count) FROM quote_grant_views v
            JOIN quote_resource_grants g ON g.id = v.grant_id
            WHERE g.work_item_id = swi.id)::bigint AS view_count,
           qr.revision_number,
           (SELECT MIN(first_rev.issued_at) FROM quote_revisions first_rev
            WHERE first_rev.work_item_id = swi.id) AS sent_at,
           (SELECT ",
        crate::staff_name_sql!("owner."),
        " FROM users owner WHERE owner.id = swi.created_by_user_id) AS owner_name,
           COUNT(swl.id) AS line_count,
           COALESCE(SUM(COALESCE(swl.net_entitlement, swl.line_amount, ROUND(swl.quantity * swl.unit_price, business_money_scale()))), 0) AS total
    FROM sales_work_items swi
    LEFT JOIN parties p ON p.id = swi.party_id
    LEFT JOIN sales_work_lines swl ON swl.work_item_id = swi.id
    LEFT JOIN quote_revisions qr ON qr.id = swi.quote_revision_id
    LEFT JOIN quote_revision_expiries qx ON qx.revision_id = qr.id
    WHERE ($1::text IS NULL OR swi.kind = $1
           -- The Quotes register: quotes, and orders a quote became.
           OR ($1 = 'quote' AND (swi.kind = 'quotation' OR swi.quote_revision_id IS NOT NULL)))
      AND ($2::text IS NULL OR
           CASE $2
               WHEN 'closed' THEN swi.status IN ('fulfilled', 'cancelled')
               -- The customer or staff approved the current version.
               WHEN 'approved' THEN qr.state = 'accepted'
               WHEN 'declined' THEN swi.status = 'issued' AND qr.state = 'declined'
               WHEN 'expired' THEN swi.status = 'issued' AND qr.state = 'pending'
                                   AND LEAST(qr.expires_at, qx.marked_at) <= now()
               -- Same predicate as the `expiring_soon` total.
               WHEN 'expiring' THEN swi.status = 'issued' AND qr.state = 'pending'
                                    AND LEAST(qr.expires_at, qx.marked_at) > now()
                                    AND qr.expires_at <= now() + interval '7 days'
               -- Sent and pending, not `expired`; excludes declined quotes.
               WHEN 'waiting' THEN swi.status = 'issued' AND qr.state = 'pending'
                                   AND (qr.expires_at IS NULL OR LEAST(qr.expires_at, qx.marked_at) > now())
               ELSE swi.status = $2 END)
      AND ($3::text IS NULL OR
           strpos(lower(swi.work_number || ' ' || COALESCE(p.display_name, 'Walk-in customer')),
                  lower($3)) > 0)")
    };
}

/// Closes `sales_work_rows_sql!` (after any extra `AND` conditions).
macro_rules! sales_work_group_sql {
    () => {
        " GROUP BY swi.id, p.display_name, qr.state, qr.expires_at, qr.revision_number, qx.marked_at"
    };
}

fn sales_work_summary_row(row: sqlx::postgres::PgRow) -> Result<SalesWorkSummary, AppError> {
    Ok(SalesWorkSummary {
        id: row.try_get("id")?,
        work_number: row.try_get("work_number")?,
        kind: row.try_get("kind")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        party_id: row.try_get("party_id")?,
        party_name: row.try_get("party_name")?,
        total: money_string(row.try_get("total")?),
        line_count: row.try_get("line_count")?,
        created_at: row.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
        updated_at: row.try_get::<DateTime<Utc>, _>("updated_at")?.to_rfc3339(),
        quote_state: row.try_get("quote_state")?,
        expires_at: row
            .try_get::<Option<DateTime<Utc>>, _>("expires_at")?
            .map(|value| value.to_rfc3339()),
        expired: row.try_get("expired")?,
        revision_number: row.try_get("revision_number")?,
        sent_at: row
            .try_get::<Option<DateTime<Utc>>, _>("sent_at")?
            .map(|value| value.to_rfc3339()),
        owner_name: row.try_get("owner_name")?,
        view_count: row.try_get("view_count")?,
    })
}

fn validate_page_limit(limit: i64) -> Result<(), AppError> {
    if !(1..=200).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 200 rows per page.",
        ));
    }
    Ok(())
}

/// Newest change first, paged by an opaque `(updated_at, id)` cursor.
pub async fn list_sales_work_page(
    pool: &PgPool,
    search: Option<&str>,
    kind: Option<&str>,
    stage: Option<&str>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<SalesWorkPage, AppError> {
    validate_page_limit(limit)?;
    let filter = SalesWorkFilter {
        search,
        kind,
        stage,
        party_id: None,
    }
    .validated()?;
    let parsed_cursor = cursor.map(parse_sales_work_cursor).transpose()?;
    let cursor_time = parsed_cursor.as_ref().map(|value| value.0);
    let cursor_id = parsed_cursor.as_ref().map(|value| value.1.as_str());
    let rows = sqlx::query(concat!(
        sales_work_rows_sql!(),
        " AND ($4::timestamptz IS NULL OR (swi.updated_at, swi.id) < ($4, $5))",
        sales_work_group_sql!(),
        " ORDER BY swi.updated_at DESC, swi.id DESC LIMIT $6"
    ))
    .bind(filter.kind)
    .bind(filter.stage)
    .bind(filter.search)
    .bind(cursor_time)
    .bind(cursor_id)
    .bind(limit + 1)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let items: Vec<SalesWorkSummary> = rows
        .into_iter()
        .take(limit as usize)
        .map(sales_work_summary_row)
        .collect::<Result<_, AppError>>()?;
    let next_cursor = if has_more {
        items
            .last()
            .map(|item| format!("{}~{}", item.updated_at, item.id))
    } else {
        None
    };
    Ok(SalesWorkPage {
        items,
        next_cursor,
        has_more,
    })
}

/// A chosen order paged by offset. Ties break by newest change, then id, so
/// pages never overlap.
pub async fn list_sales_work_sorted_page(
    pool: &PgPool,
    filter: SalesWorkFilter<'_>,
    sort: SalesWorkSort,
    offset: i64,
    limit: i64,
    custom: &super::custom_properties::CustomRecordQuery,
) -> Result<SalesWorkPage, AppError> {
    validate_page_limit(limit)?;
    // Same ceiling as the customer register, so a huge offset cannot force
    // repeated full sorts.
    if !(0..=100_000).contains(&offset) {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    let filter = filter.validated()?;
    let query = sqlx::query(concat!(
        "SELECT * FROM (",
        sales_work_rows_sql!(),
        " AND ($8::text IS NULL OR swi.party_id = $8)",
        sales_work_group_sql!(),
        ") work",
        // The shop's quote properties: filters, then their sort first.
        crate::custom_property_sort_join_sql!("work.id", "$12"),
        " WHERE ",
        crate::custom_property_filter_sql!("work.id", "$9", "$10", "$11"),
        "
         ORDER BY ",
        crate::custom_property_sort_sql!("$13", "$14", "$15"),
        "
           CASE WHEN $4::text = 'expires' AND $5::boolean THEN expires_at END ASC NULLS LAST,
           CASE WHEN $4 = 'expires' AND NOT $5 THEN expires_at END DESC NULLS LAST,
           CASE WHEN $4 = 'total' AND $5 THEN total END ASC,
           CASE WHEN $4 = 'total' AND NOT $5 THEN total END DESC,
           CASE WHEN $4 = 'customer' AND $5 THEN lower(COALESCE(party_name, 'Walk-in customer')) END ASC,
           CASE WHEN $4 = 'customer' AND NOT $5 THEN lower(COALESCE(party_name, 'Walk-in customer')) END DESC,
           -- Length first so QT-9 sorts before QT-10.
           CASE WHEN $4 = 'number' AND $5 THEN length(work_number) END ASC,
           CASE WHEN $4 = 'number' AND $5 THEN work_number END ASC,
           CASE WHEN $4 = 'number' AND NOT $5 THEN length(work_number) END DESC,
           CASE WHEN $4 = 'number' AND NOT $5 THEN work_number END DESC,
           CASE WHEN $4 = 'date' AND $5 THEN updated_at END ASC,
           CASE WHEN $4 = 'date' AND $5 THEN id END ASC,
           updated_at DESC, id DESC
         OFFSET $6 LIMIT $7"
    ))
        .bind(filter.kind)
        .bind(filter.stage)
        .bind(filter.search)
        .bind(sort.sql_key())
        .bind(sort.ascending)
        .bind(offset)
        .bind(limit + 1)
        .bind(filter.party_id);
    let rows = custom.bind_filters_and_sort(query).fetch_all(pool).await?;
    let has_more = rows.len() as i64 > limit;
    let items = rows
        .into_iter()
        .take(limit as usize)
        .map(sales_work_summary_row)
        .collect::<Result<_, AppError>>()?;
    Ok(SalesWorkPage {
        items,
        next_cursor: None,
        has_more,
    })
}

#[derive(Debug, Serialize)]
pub struct SalesWorkBucket {
    pub count: i64,
    pub total: String,
}

/// Counts and totals per stage for the Quotes register, with the sent quotes
/// that need a follow-up. Declined, expiring and expired quotes are also
/// counted in `issued`.
#[derive(Debug, Serialize)]
pub struct SalesWorkTotals {
    pub draft: SalesWorkBucket,
    pub issued: SalesWorkBucket,
    pub accepted: SalesWorkBucket,
    pub partially_fulfilled: SalesWorkBucket,
    pub fulfilled: SalesWorkBucket,
    pub cancelled: SalesWorkBucket,
    /// Sent quotes whose customer declined the current version.
    pub declined: SalesWorkBucket,
    /// Sent quotes still waiting whose validity ends within seven days.
    pub expiring_soon: SalesWorkBucket,
    /// Sent quotes still waiting whose validity has ended.
    pub expired: SalesWorkBucket,
}

pub async fn sales_work_totals(
    pool: &PgPool,
    search: Option<&str>,
    kind: Option<&str>,
) -> Result<SalesWorkTotals, AppError> {
    let filter = SalesWorkFilter {
        search,
        kind,
        stage: None,
        party_id: None,
    }
    .validated()?;
    // Declined, expiring and expired are also counted in `issued`.
    let row = sqlx::query(concat!(
        "SELECT ",
            "COUNT(*) FILTER (WHERE status = 'draft') AS draft_count, COALESCE(SUM(total) FILTER (WHERE status = 'draft'), 0) AS draft_total, ",
            "COUNT(*) FILTER (WHERE status = 'issued') AS issued_count, COALESCE(SUM(total) FILTER (WHERE status = 'issued'), 0) AS issued_total, ",
            "COUNT(*) FILTER (WHERE status = 'accepted') AS accepted_count, COALESCE(SUM(total) FILTER (WHERE status = 'accepted'), 0) AS accepted_total, ",
            "COUNT(*) FILTER (WHERE status = 'partially_fulfilled') AS partially_fulfilled_count, COALESCE(SUM(total) FILTER (WHERE status = 'partially_fulfilled'), 0) AS partially_fulfilled_total, ",
            "COUNT(*) FILTER (WHERE status = 'fulfilled') AS fulfilled_count, COALESCE(SUM(total) FILTER (WHERE status = 'fulfilled'), 0) AS fulfilled_total, ",
            "COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_count, COALESCE(SUM(total) FILTER (WHERE status = 'cancelled'), 0) AS cancelled_total, ",
            "COUNT(*) FILTER (WHERE status = 'issued' AND quote_state = 'declined') AS declined_count, COALESCE(SUM(total) FILTER (WHERE status = 'issued' AND quote_state = 'declined'), 0) AS declined_total, ",
            "COUNT(*) FILTER (WHERE status = 'issued' AND quote_state = 'pending' AND expires_at > now() AND expires_at <= now() + interval '7 days') AS expiring_soon_count, COALESCE(SUM(total) FILTER (WHERE status = 'issued' AND quote_state = 'pending' AND expires_at > now() AND expires_at <= now() + interval '7 days'), 0) AS expiring_soon_total, ",
            "COUNT(*) FILTER (WHERE status = 'issued' AND quote_state = 'pending' AND expires_at <= now()) AS expired_count, COALESCE(SUM(total) FILTER (WHERE status = 'issued' AND quote_state = 'pending' AND expires_at <= now()), 0) AS expired_total ",
        "FROM (",
        sales_work_rows_sql!(),
        sales_work_group_sql!(),
        ") work"
    ))
    .bind(filter.kind)
    .bind(filter.stage)
    .bind(filter.search)
    .fetch_one(pool)
    .await?;
    let bucket = |name: &str| -> Result<SalesWorkBucket, AppError> {
        Ok(SalesWorkBucket {
            count: row.try_get(format!("{name}_count").as_str())?,
            total: money_string(row.try_get(format!("{name}_total").as_str())?),
        })
    };
    Ok(SalesWorkTotals {
        draft: bucket("draft")?,
        issued: bucket("issued")?,
        accepted: bucket("accepted")?,
        partially_fulfilled: bucket("partially_fulfilled")?,
        fulfilled: bucket("fulfilled")?,
        cancelled: bucket("cancelled")?,
        declined: bucket("declined")?,
        expiring_soon: bucket("expiring_soon")?,
        expired: bucket("expired")?,
    })
}

/// Row counts for the Quotes register tabs. Each bucket is exactly the rows
/// of the page with the same `kind`, `search` and that `stage`: `drafts` is
/// `draft`, `sent` is `waiting`, `approved`, `declined` and `expired`.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct SalesWorkStageCounts {
    pub all: i64,
    pub drafts: i64,
    pub sent: i64,
    pub approved: i64,
    pub declined: i64,
    pub expired: i64,
}

pub async fn sales_work_stage_counts(
    pool: &PgPool,
    search: Option<&str>,
    kind: Option<&str>,
) -> Result<SalesWorkStageCounts, AppError> {
    let filter = SalesWorkFilter {
        search,
        kind,
        stage: None,
        party_id: None,
    }
    .validated()?;
    let mut counts = SalesWorkStageCounts {
        all: 0,
        drafts: 0,
        sent: 0,
        approved: 0,
        declined: 0,
        expired: 0,
    };
    // One count per stage through the page's own predicate, so a tab's
    // count is always the length of its list.
    for stage in [
        None,
        Some("draft"),
        Some("waiting"),
        Some("approved"),
        Some("declined"),
        Some("expired"),
    ] {
        let count: i64 = sqlx::query_scalar(concat!(
            "SELECT COUNT(*) FROM (",
            sales_work_rows_sql!(),
            sales_work_group_sql!(),
            ") work"
        ))
        .bind(filter.kind)
        .bind(stage)
        .bind(filter.search)
        .fetch_one(pool)
        .await?;
        match stage {
            None => counts.all = count,
            Some("draft") => counts.drafts = count,
            Some("waiting") => counts.sent = count,
            Some("approved") => counts.approved = count,
            Some("declined") => counts.declined = count,
            _ => counts.expired = count,
        }
    }
    Ok(counts)
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct QuoteKpiPoint {
    pub period_end: chrono::NaiveDate,
    pub amount: String,
    pub count: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct QuoteKpiBucket {
    pub count: i64,
    pub total: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct QuoteApprovedBucket {
    pub count: i64,
    pub total: String,
    /// Eight weekly points ending today, oldest first.
    pub series: Vec<QuoteKpiPoint>,
}

/// Quote figures over the last `days` shop days. Sent is the first version's
/// issue time; approved and declined are the customer's or staff's decision
/// on a version, by the shop date it was made.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct QuoteKpis {
    /// Sent quotes still waiting on the customer now (not expired).
    pub open: QuoteKpiBucket,
    /// Versions approved in the period, at their frozen totals.
    pub approved: QuoteApprovedBucket,
    /// Approved out of decided (approved plus declined) in the period, as a
    /// percent with one decimal; `None` when nothing was decided.
    pub approval_rate: Option<String>,
    /// The same for the period just before, of the same length.
    pub approval_rate_prev: Option<String>,
    /// Median hours from first sent to approved, one decimal.
    pub median_hours_to_approve: Option<String>,
    pub period_from: chrono::NaiveDate,
    pub period_to: chrono::NaiveDate,
}

fn approval_rate(approved: i64, declined: i64) -> Option<String> {
    let decided = approved + declined;
    (decided > 0).then(|| {
        let rate =
            (Decimal::from(approved) / Decimal::from(decided) * Decimal::from(100)).round_dp(1);
        format!("{rate:.1}")
    })
}

pub async fn quote_kpis(pool: &PgPool, days: i64) -> Result<QuoteKpis, AppError> {
    if !(1..=366).contains(&days) {
        return Err(AppError::validation("Choose between 1 and 366 days."));
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let today: chrono::NaiveDate =
        sqlx::query_scalar("SELECT (clock_timestamp() AT TIME ZONE business_time_zone())::date")
            .fetch_one(&mut *tx)
            .await?;
    let period_from = today - chrono::Duration::days(days - 1);
    let prev_to = period_from - chrono::Duration::days(1);
    let prev_from = prev_to - chrono::Duration::days(days - 1);
    let open = sqlx::query(concat!(
        "SELECT COUNT(*) AS open_count, COALESCE(SUM(total), 0) AS open_total FROM (",
        sales_work_rows_sql!(),
        sales_work_group_sql!(),
        ") work"
    ))
    .bind(Some("quote"))
    .bind(Some("waiting"))
    .bind(None::<String>)
    .fetch_one(&mut *tx)
    .await?;
    let decided = sqlx::query(
        "WITH approvals AS (
            SELECT (ar.accepted_at AT TIME ZONE business_time_zone())::date AS decided_on,
                   ar.accepted_at, (qr.public_snapshot->>'net')::numeric AS total,
                   (SELECT MIN(first_rev.issued_at) FROM quote_revisions first_rev
                    WHERE first_rev.work_item_id = ar.work_item_id) AS sent_at
            FROM quote_approval_receipts ar JOIN quote_revisions qr ON qr.id = ar.revision_id
         ), declines AS (
            SELECT (dr.declined_at AT TIME ZONE business_time_zone())::date AS decided_on
            FROM quote_decline_receipts dr
         )
         SELECT
            (SELECT COUNT(*) FROM approvals WHERE decided_on BETWEEN $1 AND $2) AS approved_count,
            (SELECT COALESCE(SUM(total), 0) FROM approvals WHERE decided_on BETWEEN $1 AND $2) AS approved_total,
            (SELECT COUNT(*) FROM declines WHERE decided_on BETWEEN $1 AND $2) AS declined_count,
            (SELECT COUNT(*) FROM approvals WHERE decided_on BETWEEN $3 AND $4) AS prev_approved_count,
            (SELECT COUNT(*) FROM declines WHERE decided_on BETWEEN $3 AND $4) AS prev_declined_count,
            (SELECT percentile_cont(0.5) WITHIN GROUP (
                        ORDER BY EXTRACT(EPOCH FROM (accepted_at - sent_at))::numeric / 3600)
             FROM approvals WHERE decided_on BETWEEN $1 AND $2 AND sent_at IS NOT NULL
            )::numeric AS median_hours",
    )
    .bind(period_from)
    .bind(today)
    .bind(prev_from)
    .bind(prev_to)
    .fetch_one(&mut *tx)
    .await?;
    let ends = super::sales_figures::week_ends(today);
    let series = sqlx::query(
        "WITH approvals AS (
            SELECT (ar.accepted_at AT TIME ZONE business_time_zone())::date AS decided_on,
                   (qr.public_snapshot->>'net')::numeric AS total
            FROM quote_approval_receipts ar JOIN quote_revisions qr ON qr.id = ar.revision_id
         ), points AS (SELECT unnest($1::date[]) AS period_end)
         SELECT p.period_end, COUNT(a.total) AS approved_count, COALESCE(SUM(a.total), 0) AS approved_total
         FROM points p
         LEFT JOIN approvals a ON a.decided_on > p.period_end - 7 AND a.decided_on <= p.period_end
         GROUP BY p.period_end ORDER BY p.period_end",
    )
    .bind(&ends)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let median: Option<Decimal> = decided.try_get("median_hours")?;
    Ok(QuoteKpis {
        open: QuoteKpiBucket {
            count: open.try_get("open_count")?,
            total: money_string(open.try_get("open_total")?),
        },
        approved: QuoteApprovedBucket {
            count: decided.try_get("approved_count")?,
            total: money_string(decided.try_get("approved_total")?),
            series: series
                .iter()
                .map(|row| {
                    Ok(QuoteKpiPoint {
                        period_end: row.try_get("period_end")?,
                        amount: money_string(row.try_get("approved_total")?),
                        count: row.try_get("approved_count")?,
                    })
                })
                .collect::<Result<_, AppError>>()?,
        },
        approval_rate: approval_rate(
            decided.try_get("approved_count")?,
            decided.try_get("declined_count")?,
        ),
        approval_rate_prev: approval_rate(
            decided.try_get("prev_approved_count")?,
            decided.try_get("prev_declined_count")?,
        ),
        median_hours_to_approve: median.map(|hours| format!("{:.1}", hours.round_dp(1))),
        period_from,
        period_to: today,
    })
}

fn parse_sales_work_cursor(value: &str) -> Result<(DateTime<Utc>, String), AppError> {
    let (timestamp, id) = value
        .rsplit_once('~')
        .filter(|(_, id)| !id.is_empty() && id.len() <= 128)
        .ok_or_else(|| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?;
    let timestamp = DateTime::parse_from_rfc3339(timestamp)
        .map_err(|_| {
            AppError::validation("The list could not be loaded further. Reload and try again.")
        })?
        .with_timezone(&Utc);
    Ok((timestamp, id.to_string()))
}

pub async fn get_sales_work(pool: &PgPool, id: &str) -> Result<SalesWorkView, AppError> {
    load_sales_work(pool, id).await
}

pub async fn create_sales_work(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    request: SalesWorkCreate,
) -> Result<SalesWorkView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let kind = validate_kind(&request.kind)?.to_string();
    let memo = validate_memo(request.memo.as_deref())?.to_string();
    let offer = DraftOffer {
        valid_until: parse_valid_until(request.valid_until.as_deref())?,
        terms: validate_draft_terms(request.terms.as_deref())?,
        customer_reference: validate_draft_reference(request.customer_reference.as_deref())?,
    };
    let title = super::document_appearance::normalized_title(request.title.as_deref())?;
    let appearance = super::document_appearance::normalized_appearance(request.appearance.clone())?;
    let payload_hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    // Serialize same-key retries so the second one replays instead of
    // hitting the unique key and reporting a false conflict.
    super::business_lock::lock_business_key(
        &mut tx,
        &format!(
            "sales-work-key:{actor_id}:{}",
            request.idempotency_key.trim()
        ),
    )
    .await?;
    if let Some(row) = sqlx::query("SELECT id,payload_hash FROM sales_work_items WHERE created_by_user_id=$1 AND idempotency_key=$2")
        .bind(actor_id).bind(request.idempotency_key.trim()).fetch_optional(&mut *tx).await? {
        let existing_hash: String = row.try_get("payload_hash")?;
        if existing_hash != payload_hash { return Err(AppError::idempotency_mismatch()); }
        let id: String = row.try_get("id")?; tx.commit().await?; return load_sales_work(pool,&id).await;
    }
    validate_party(&mut tx, request.party_id.as_deref()).await?;
    let lines = prepare_lines(
        &mut tx,
        request.party_id.as_deref(),
        &request.lines,
        can_override_price,
    )
    .await?;
    let id = new_id();
    let prefix = match kind.as_str() {
        "held_cart" => "HC",
        "quotation" => "QT",
        _ => "SO",
    };
    // New quotations may use the configured "Invoices & quotes" prefix (0078).
    // Held carts and sales orders keep HC-/SO-. One sequence serves every kind
    // and format, so the digits after the last hyphen never repeat; existing
    // work numbers never change (a later kind change keeps the number).
    let custom_prefix: Option<String> = if kind == "quotation" {
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT quote_number_prefix FROM shop_settings WHERE id=1",
        )
        .fetch_optional(&mut *tx)
        .await?
        .flatten()
    } else {
        None
    };
    let work_number = loop {
        let number: i64 = sqlx::query_scalar("SELECT nextval('sales_work_number_seq')")
            .fetch_one(&mut *tx)
            .await?;
        let candidate = format!("{}-{number:06}", custom_prefix.as_deref().unwrap_or(prefix));
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sales_work_items WHERE work_number=$1)",
        )
        .bind(&candidate)
        .fetch_one(&mut *tx)
        .await?;
        if !exists {
            break candidate;
        }
    };
    sqlx::query("INSERT INTO sales_work_items (id,work_number,kind,status,party_id,memo,warranty_policy_id,created_by_user_id,idempotency_key,payload_hash,valid_until,terms,customer_reference,title,appearance) VALUES ($1,$2,$3,'draft',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)")
        .bind(&id).bind(&work_number).bind(&kind).bind(&request.party_id).bind(&memo)
        .bind(&request.warranty_policy_id).bind(actor_id).bind(request.idempotency_key.trim()).bind(&payload_hash)
        .bind(offer.valid_until).bind(&offer.terms).bind(&offer.customer_reference)
        .bind(&title).bind(appearance.as_ref().map(sqlx::types::Json))
        .execute(&mut *tx).await?;
    replace_lines(&mut tx, &id, &lines).await?;
    audit(
        &mut tx,
        actor_id,
        "sales_work.create",
        &id,
        json!({"version":1,"kind":kind}),
    )
    .await?;
    tx.commit().await?;
    load_sales_work(pool, &id).await
}

pub async fn update_sales_work(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    id: &str,
    request: SalesWorkUpdate,
) -> Result<SalesWorkView, AppError> {
    let kind = validate_kind(&request.kind)?.to_string();
    let memo = validate_memo(request.memo.as_deref())?.to_string();
    let valid_until = request
        .valid_until
        .as_ref()
        .map(|value| parse_valid_until(value.as_deref()))
        .transpose()?;
    let terms = request
        .terms
        .as_ref()
        .map(|value| validate_draft_terms(value.as_deref()))
        .transpose()?;
    let customer_reference = request
        .customer_reference
        .as_ref()
        .map(|value| validate_draft_reference(value.as_deref()))
        .transpose()?;
    let title = request
        .title
        .as_ref()
        .map(|value| super::document_appearance::normalized_title(value.as_deref()))
        .transpose()?;
    let appearance = request
        .appearance
        .clone()
        .map(super::document_appearance::normalized_appearance)
        .transpose()?;
    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT status,version FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Saved sale not found."))?;
    let status: String = row.try_get("status")?;
    let version: i32 = row.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This saved sale changed. Reload it and try again.",
        ));
    }
    if status != "draft" {
        return Err(AppError::conflict("Only a draft saved sale can be edited."));
    }
    validate_party(&mut tx, request.party_id.as_deref()).await?;
    let lines = prepare_lines(
        &mut tx,
        request.party_id.as_deref(),
        &request.lines,
        can_override_price,
    )
    .await?;
    replace_lines(&mut tx, id, &lines).await?;
    // A missing offer field keeps its value: $6/$8/$10 say whether it was sent.
    sqlx::query(
        "UPDATE sales_work_items SET kind=$2,party_id=$3,memo=$4,warranty_policy_id=$5,
            valid_until=CASE WHEN $6 THEN $7 ELSE valid_until END,
            terms=CASE WHEN $8 THEN $9 ELSE terms END,
            customer_reference=CASE WHEN $10 THEN $11 ELSE customer_reference END,
            title=CASE WHEN $12 THEN $13 ELSE title END,
            appearance=CASE WHEN $14 THEN $15 ELSE appearance END,
            version=version+1,updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(&kind)
    .bind(&request.party_id)
    .bind(&memo)
    .bind(&request.warranty_policy_id)
    .bind(valid_until.is_some())
    .bind(valid_until.flatten())
    .bind(terms.is_some())
    .bind(terms.clone().flatten())
    .bind(customer_reference.is_some())
    .bind(customer_reference.clone().flatten())
    .bind(title.is_some())
    .bind(title.clone().flatten())
    .bind(appearance.is_some())
    .bind(appearance.clone().flatten().map(sqlx::types::Json))
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor_id,
        "sales_work.update",
        id,
        json!({"version":version+1,"kind":kind}),
    )
    .await?;
    tx.commit().await?;
    load_sales_work(pool, id).await
}

pub async fn issue_quotation(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: SalesWorkTransition,
) -> Result<SalesWorkView, AppError> {
    let mut tx = pool.begin().await?;
    let row =
        sqlx::query("SELECT kind,status,version FROM sales_work_items WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("Saved sale not found."))?;
    let version: i32 = row.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This saved sale changed. Reload it and try again.",
        ));
    }
    if row.try_get::<String, _>("kind")? != "quotation"
        || row.try_get::<String, _>("status")? != "draft"
    {
        return Err(AppError::conflict("Only a draft quote can be sent."));
    }
    sqlx::query("UPDATE sales_work_items SET status='issued',issued_by_user_id=$2,issued_at=now(),version=version+1,updated_at=now() WHERE id=$1").bind(id).bind(actor_id).execute(&mut *tx).await?;
    audit(
        &mut tx,
        actor_id,
        "sales_work.issue",
        id,
        json!({"version":version+1}),
    )
    .await?;
    tx.commit().await?;
    load_sales_work(pool, id).await
}

/// Called with the work row locked. Freeze exactly the reviewed commercial
/// variant before publishing a customer revision; no posting or reservation.
pub(crate) async fn freeze_quote_lines_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    id: &str,
    version: i32,
    price_action: &str,
    revalidation_token: &str,
) -> Result<
    (
        Vec<quote_approval::QuotePublicLine>,
        SalesWorkCommercialPreview,
    ),
    AppError,
> {
    if !matches!(price_action, "keep" | "refresh") {
        return Err(AppError::validation(
            "Choose to update the prices or keep them.",
        ));
    }
    let party_id: Option<String> =
        sqlx::query_scalar("SELECT party_id FROM sales_work_items WHERE id=$1")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let location_id = super::locations::current_stock_location(tx).await?;
    lock_pricing_truth(tx).await?;
    super::promotions::lock_promotion_truth(tx).await?;
    validate_party(tx, party_id.as_deref()).await?;
    let rows = sqlx::query("SELECT id,kind,device_id,variant_id,service_id,quantity,unit_price,identity_snapshot FROM sales_work_lines WHERE work_item_id=$1 ORDER BY line_no")
        .bind(id).fetch_all(&mut **tx).await?;
    let writes = persisted_acceptance_writes(&rows)?;
    let (keep, refreshed, availability) =
        preview_acceptance_variants(tx, party_id.as_deref(), &writes, &location_id).await?;
    let prepared = if price_action == "refresh" {
        refreshed
    } else {
        keep
    };
    let no_fulfillment = vec![quantity_string(Decimal::ZERO); prepared.len()];
    if acceptance_token(
        id,
        version,
        price_action,
        &prepared,
        &availability,
        &no_fulfillment,
    ) != revalidation_token
    {
        return Err(AppError::conflict(
            "Prices or stock changed. Review the quote again.",
        ));
    }
    let totals = commercial_preview(&prepared)?;
    let public_lines = prepared
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let discount = line
                .pricing_snapshot
                .discount_entitlement
                .as_deref()
                .map(parse_money)
                .transpose()
                .map_err(|_| AppError::internal())?
                .unwrap_or(Decimal::ZERO);
            let net = line
                .pricing_snapshot
                .net_entitlement
                .as_deref()
                .map(parse_money)
                .transpose()
                .map_err(|_| AppError::internal())?
                .unwrap_or(line.line_amount);
            let packed_quantity = line
                .identity_snapshot
                .get("transaction_quantity")
                .and_then(Value::as_str);
            let packed_symbol = line
                .identity_snapshot
                .get("pack_symbol")
                .and_then(Value::as_str);
            Ok(quote_approval::QuotePublicLine {
                line_no: (index + 1) as i32,
                description: line
                    .product_name
                    .as_ref()
                    .map(|product| format!("{product} {}", line.item_name))
                    .unwrap_or_else(|| line.item_name.clone()),
                sku: line.sku.clone(),
                quantity: packed_quantity
                    .map(str::to_string)
                    .unwrap_or_else(|| quantity_string(line.quantity)),
                unit_symbol: packed_symbol
                    .map(str::to_string)
                    .or_else(|| line.base_unit_symbol.clone()),
                unit_price: line
                    .identity_snapshot
                    .get("transaction_unit_price")
                    .and_then(Value::as_str)
                    .map(parse_money)
                    .transpose()
                    .map_err(|_| AppError::internal())?
                    .map(money_string)
                    .unwrap_or_else(|| money_string(line.unit_price)),
                gross: money_string(line.line_amount),
                discount: money_string(discount),
                net: money_string(net),
                render_line: super::ledger::document_snapshot::RenderDocumentLine {
                    line_no: (index + 1) as i32,
                    line_kind: line.kind.clone(),
                    quantity: quantity_string(line.quantity),
                    unit_price: money_string(line.unit_price),
                    gross_amount: money_string(line.line_amount),
                    net_amount: Some(money_string(net)),
                    identity: quote_approval::quote_render_line_identity(&line.identity_snapshot)?,
                    line_discount_amount: None,
                    line_discount_percent: None,
                    options: None,
                },
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    // Existing snapshot trigger only allows replacement in draft. The work row
    // stays locked; no other transaction observes this intermediate status.
    sqlx::query("UPDATE sales_work_items SET status='draft' WHERE id=$1")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    replace_lines(tx, id, &prepared).await?;
    sqlx::query("UPDATE sales_work_items SET status='issued',issued_by_user_id=$2,issued_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() WHERE id=$1")
        .bind(id).bind(actor_id).execute(&mut **tx).await?;
    Ok((public_lines, totals))
}

/// Revalidate eligibility and availability while keeping the sent commercial
/// and identity snapshots. Current price/promotion values are never persisted.
pub(crate) async fn accept_frozen_quote_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: Option<&str>,
    id: &str,
    revision_id: &str,
    expected_version: i32,
) -> Result<i32, AppError> {
    let party_id: Option<String> =
        sqlx::query_scalar("SELECT party_id FROM sales_work_items WHERE id=$1")
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
    let location_id = super::locations::current_stock_location(tx).await?;
    lock_pricing_truth(tx).await?;
    validate_party(tx, party_id.as_deref()).await?;
    let rows = sqlx::query("SELECT id,kind,device_id,variant_id,service_id,quantity,unit_price,identity_snapshot FROM sales_work_lines WHERE work_item_id=$1 ORDER BY line_no")
        .bind(id).fetch_all(&mut **tx).await?;
    let writes = persisted_acceptance_writes(&rows)?;
    let (_, availability) =
        prepare_acceptance_truth(tx, party_id.as_deref(), &writes, &location_id).await?;
    if availability.iter().any(|available| !*available) {
        return Err(AppError::conflict(
            "Some items are no longer available. Approving does not reserve stock.",
        ));
    }
    let changed = sqlx::query("UPDATE sales_work_items SET kind='sales_order',status='accepted',accepted_by_user_id=$2,accepted_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND version=$3 AND kind='quotation' AND status='issued' AND quote_revision_id=$4 AND EXISTS(SELECT 1 FROM quote_revisions qr WHERE qr.id=$4 AND qr.state='pending' AND qr.expires_at>clock_timestamp()) AND NOT EXISTS(SELECT 1 FROM quote_revision_expiries x WHERE x.revision_id=$4)")
        .bind(id).bind(actor_id).bind(expected_version).bind(revision_id).execute(&mut **tx).await?.rows_affected();
    if changed != 1 {
        return Err(AppError::conflict(
            "This quote changed or expired, so the approval was not saved.",
        ));
    }
    Ok(expected_version + 1)
}

pub async fn accept_sales_work(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: SalesWorkAccept,
) -> Result<SalesWorkView, AppError> {
    if request.price_action != "refresh" && request.price_action != "keep" {
        return Err(AppError::validation(
            "Choose to update the prices or keep them.",
        ));
    }
    let mut tx = pool.begin().await?;
    let row = sqlx::query(
        "SELECT kind,status,version,party_id,quote_revision_id FROM sales_work_items WHERE id=$1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Saved sale not found."))?;
    if row
        .try_get::<Option<String>, _>("quote_revision_id")?
        .is_some()
    {
        return Err(AppError::conflict(
            "A quote that was sent can only be accepted as shown. To change it, edit it and send it again.",
        ));
    }
    let version: i32 = row.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This saved sale changed. Reload it and try again.",
        ));
    }
    let kind: String = row.try_get("kind")?;
    let status: String = row.try_get("status")?;
    if !((kind == "quotation" && status == "issued")
        || (kind == "sales_order" && status == "draft"))
    {
        return Err(AppError::conflict(
            "Only a sent quote or a draft sales order can be accepted.",
        ));
    }
    let party_id: Option<String> = row.try_get("party_id")?;
    // Match sale and purchase posting: location state is always the outermost
    // inventory lock, before pricing truth, party/catalog rows, or item locks.
    let location_id = super::locations::current_stock_location(&mut tx).await?;
    lock_pricing_truth(&mut tx).await?;
    super::promotions::lock_promotion_truth(&mut tx).await?;
    validate_party(&mut tx, party_id.as_deref()).await?;
    let rows=sqlx::query("SELECT id,kind,device_id,variant_id,service_id,quantity,unit_price,identity_snapshot FROM sales_work_lines WHERE work_item_id=$1 ORDER BY line_no").bind(id).fetch_all(&mut *tx).await?;
    let writes = persisted_acceptance_writes(&rows)?;
    let (keep, refreshed, availability) =
        preview_acceptance_variants(&mut tx, party_id.as_deref(), &writes, &location_id).await?;
    let no_fulfillment = vec![quantity_string(Decimal::ZERO); keep.len()];
    let (prepared, current_token) = if request.price_action == "refresh" {
        let token = acceptance_token(
            id,
            version,
            "refresh",
            &refreshed,
            &availability,
            &no_fulfillment,
        );
        (refreshed, token)
    } else {
        let token = acceptance_token(id, version, "keep", &keep, &availability, &no_fulfillment);
        (keep, token)
    };
    if current_token != request.revalidation_token {
        return Err(AppError::conflict(
            "Prices or stock changed. Review the saved sale again.",
        ));
    }
    if availability.iter().any(|available| !available) {
        return Err(AppError::conflict(
            "Some items are no longer available. Keep your saved work and reload before accepting.",
        ));
    }
    if status == "issued" {
        // The quote remains immutable to other transactions. Temporarily returning
        // this locked row to draft permits the atomic refresh/freeze below; no
        // concurrent writer can observe or use this intermediate state.
        sqlx::query("UPDATE sales_work_items SET status='draft' WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("DELETE FROM sales_work_lines WHERE work_item_id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    replace_lines(&mut tx, id, &prepared).await?;
    sqlx::query("UPDATE sales_work_items SET kind='sales_order',status='accepted',accepted_by_user_id=$2,accepted_at=now(),version=version+1,updated_at=now() WHERE id=$1").bind(id).bind(actor_id).execute(&mut *tx).await?;
    audit(
        &mut tx,
        actor_id,
        "sales_work.accept",
        id,
        json!({"version":version+1,"price_action":request.price_action,"non_reserving":true}),
    )
    .await?;
    tx.commit().await?;
    load_sales_work(pool, id).await
}

pub async fn cancel_sales_work(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: SalesWorkTransition,
) -> Result<SalesWorkView, AppError> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT status,version FROM sales_work_items WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Saved sale not found."))?;
    let version: i32 = row.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This saved sale changed. Reload it and try again.",
        ));
    }
    let status: String = row.try_get("status")?;
    if matches!(
        status.as_str(),
        "partially_fulfilled" | "fulfilled" | "cancelled"
    ) {
        return Err(AppError::conflict(
            "A fulfilled or cancelled sale or order cannot be cancelled.",
        ));
    }
    sqlx::query("UPDATE sales_work_items SET status='cancelled',cancelled_by_user_id=$2,cancelled_at=now(),version=version+1,updated_at=now() WHERE id=$1").bind(id).bind(actor_id).execute(&mut *tx).await?;
    quote_approval::cancel_pending_revision_tx(&mut tx, id).await?;
    // Cancelling an eligible order atomically releases only that order's
    // holds. This preserves existing cashier cancellation authority without
    // granting general reservation-release power.
    super::reservations::release_order_holds(&mut tx, actor_id, id, "order cancelled").await?;
    audit(
        &mut tx,
        actor_id,
        "sales_work.cancel",
        id,
        json!({"version":version+1}),
    )
    .await?;
    tx.commit().await?;
    load_sales_work(pool, id).await
}

#[cfg(test)]
pub async fn fulfill_sales_work(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: SalesWorkFulfillmentRequest,
) -> Result<SalesWorkFulfillmentResult, AppError> {
    fulfill_sales_work_authorized(pool, actor_id, false, id, request).await
}

pub async fn fulfill_sales_work_authorized(
    pool: &PgPool,
    actor_id: &str,
    can_override_credit: bool,
    id: &str,
    request: SalesWorkFulfillmentRequest,
) -> Result<SalesWorkFulfillmentResult, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let payload_hash = hash_payload(&json!({"sales_work_item_id":id,"request":&request}));
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &payload_hash).await?
    {
        let fulfillment_id: String = sqlx::query_scalar(
            "SELECT id FROM sales_work_fulfillments WHERE work_item_id=$1 AND sale_document_id=$2",
        )
        .bind(id)
        .bind(&document_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            AppError::conflict(
                "We couldn't confirm this was saved. Check the order before trying again.",
            )
        })?;
        tx.commit().await?;
        return Ok(SalesWorkFulfillmentResult {
            fulfillment_id,
            document: load_document_pool(pool, &document_id).await?,
            work_item: load_sales_work(pool, id).await?,
        });
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;
    let work=sqlx::query("SELECT status,version,party_id,memo,warranty_policy_id FROM sales_work_items WHERE id=$1 FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::not_found("Sales order not found."))?;
    let status: String = work.try_get("status")?;
    let version: i32 = work.try_get("version")?;
    if !matches!(status.as_str(), "accepted" | "partially_fulfilled") {
        return Err(AppError::conflict(
            "Only an accepted sales order can be delivered.",
        ));
    }
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This sales order changed. Reload it and try again.",
        ));
    }
    if request.lines.is_empty() {
        return Err(AppError::validation("Choose at least one line."));
    }
    let requested: HashMap<&str, &SalesWorkFulfillmentLine> = request
        .lines
        .iter()
        .map(|l| (l.work_line_id.as_str(), l))
        .collect();
    if requested.len() != request.lines.len() {
        return Err(AppError::validation("The same order line is listed twice."));
    }
    let rows=sqlx::query("SELECT swl.*,COALESCE(SUM(swfl.quantity),0) AS fulfilled_quantity,COALESCE(SUM(swfl.line_amount),0) AS fulfilled_amount,COALESCE(SUM(swfl.net_entitlement),0) AS fulfilled_net_entitlement FROM sales_work_lines swl LEFT JOIN sales_work_fulfillment_lines swfl ON swfl.work_line_id=swl.id WHERE swl.work_item_id=$1 GROUP BY swl.id ORDER BY swl.line_no").bind(id).fetch_all(&mut *tx).await?;
    let known: HashSet<String> = rows
        .iter()
        .map(|r| r.try_get::<String, _>("id"))
        .collect::<Result<_, _>>()?;
    if requested.keys().any(|line_id| !known.contains(*line_id)) {
        return Err(AppError::validation("That line is not on this order."));
    }
    let mut selected = Vec::new();
    for row in &rows {
        let line_id: String = row.try_get("id")?;
        let Some(input) = requested.get(line_id.as_str()) else {
            continue;
        };
        let quantity = parse_quantity(
            Some(&input.quantity),
            row.try_get::<String, _>("kind")?.as_str(),
        )?;
        let ordered: Decimal = row.try_get("quantity")?;
        let fulfilled: Decimal = row.try_get("fulfilled_quantity")?;
        if fulfilled + quantity > ordered {
            return Err(AppError::conflict(
                "That is more than is left to deliver on this order.",
            ));
        }
        selected.push((row, quantity));
    }
    let mut sale_lines = Vec::with_capacity(selected.len());
    let mut fulfillment_amounts = Vec::with_capacity(selected.len());
    let mut fulfillment_net_entitlements = Vec::with_capacity(selected.len());
    for (row, quantity) in &selected {
        let ordered: Decimal = row.try_get("quantity")?;
        let fulfilled: Decimal = row.try_get("fulfilled_quantity")?;
        let unit_price: Decimal = row.try_get("unit_price")?;
        let accepted_line_amount: Option<Decimal> = row.try_get("line_amount")?;
        // NULL is an explicit pre-entitlement legacy mode. Its historic
        // fulfillments rounded each movement independently; never infer a
        // whole-order total from it after migration.
        let amount = if let Some(line_amount) = accepted_line_amount {
            let fulfilled_amount: Decimal = row.try_get("fulfilled_amount")?;
            allocated_remaining_value(
                *quantity,
                ordered - fulfilled,
                line_amount - fulfilled_amount,
            )?
        } else {
            round_money(*quantity * unit_price)
        };
        let net_entitlement: Option<Decimal> = row.try_get("net_entitlement")?;
        let fulfilled_net_entitlement: Decimal = row.try_get("fulfilled_net_entitlement")?;
        let net_amount = if let Some(net_entitlement) = net_entitlement {
            allocated_remaining_value(
                *quantity,
                ordered - fulfilled,
                net_entitlement - fulfilled_net_entitlement,
            )?
        } else {
            amount
        };
        let identity: Value = row.try_get("identity_snapshot")?;
        let pack_version_id = identity.get("pack_version_id").and_then(Value::as_str);
        let mut post_with_pack = pack_version_id.is_some();
        let sale_quantity = if pack_version_id.is_some() {
            let numerator = Decimal::from_str(
                identity
                    .get("stock_numerator")
                    .and_then(Value::as_str)
                    .ok_or_else(|| {
                        AppError::conflict(
                            "The pack details on this order are incomplete. Contact support.",
                        )
                    })?,
            )
            .map_err(|_| {
                AppError::conflict("The pack details on this order are not valid. Contact support.")
            })?;
            let denominator = Decimal::from_str(
                identity
                    .get("stock_denominator")
                    .and_then(Value::as_str)
                    .ok_or_else(|| {
                        AppError::conflict(
                            "The pack details on this order are incomplete. Contact support.",
                        )
                    })?,
            )
            .map_err(|_| {
                AppError::conflict("The pack details on this order are not valid. Contact support.")
            })?;
            let transaction_quantity = *quantity * denominator / numerator;
            if transaction_quantity <= Decimal::ZERO {
                return Err(AppError::validation("Enter a quantity above zero."));
            }
            if transaction_quantity.scale() > 4 {
                // Request quantities are authoritative stock quantities. A repeating
                // inverse pack ratio is not rounded into a fake transaction amount.
                post_with_pack = false;
                quantity_string(*quantity)
            } else {
                quantity_string(transaction_quantity)
            }
        } else {
            quantity_string(*quantity)
        };
        sale_lines.push(SaleLineInput {
            kind: row.try_get("kind")?,
            device_id: row.try_get("device_id")?,
            variant_id: row.try_get("variant_id")?,
            service_id: row.try_get("service_id")?,
            quantity: Some(sale_quantity),
            unit_price: money_string(unit_price),
            pack_version_id: post_with_pack
                .then(|| pack_version_id.map(str::to_owned))
                .flatten(),
            line_amount_override: Some(money_string(amount)),
            discount_amount: None,
            discount_percent: None,
            options: None,
            note: None,
        });
        fulfillment_amounts.push(amount);
        fulfillment_net_entitlements.push(net_amount);
    }
    let document_id = new_id();
    // Own holds never block own fulfillment: the posting path excludes
    // this order's holds, then they are consumed atomically below.
    // Unreserved lines still face full ATP (other orders' holds apply).
    let posted = post_sale_tx_with_reservation_owner(
        &mut tx,
        actor_id,
        true,
        can_override_credit,
        SaleRequest {
            charges: None,
            service: None,
            customer_reference: None,
            customer_notes: None,
            idempotency_key: request.idempotency_key.clone(),
            period_id: request.period_id.clone(),
            party_id: work.try_get("party_id")?,
            memo: request.memo.clone().or(work.try_get("memo")?),
            discount_amount: Some(money_string(
                fulfillment_amounts.iter().sum::<Decimal>()
                    - fulfillment_net_entitlements.iter().sum::<Decimal>(),
            )),
            warranty_policy_id: work.try_get("warranty_policy_id")?,
            credit_override_reason: request.credit_override_reason.clone(),
            manual_discount_reason: None,
            promotion_preview_token: None,
            lines: sale_lines,
            settlements: request.settlements.clone(),
            due_on: None,
            payment_terms_days: None,
        },
        Some(document_id.clone()),
        None,
        None,
        false,
        true,
        false,
        Some(id),
    )
    .await?;
    // Title and look (0136): what the accepted quote froze, else the order's
    // own, else the shop default; captured before the sale's snapshot seals.
    sqlx::query(
        "INSERT INTO document_issue_appearances (document_id, title, appearance)
         SELECT $1, look.title, look.appearance
         FROM (SELECT COALESCE(qr.public_snapshot->>'title', swi.title) AS title,
                      COALESCE(qr.public_snapshot->'appearance', swi.appearance,
                               s.document_appearance_default) AS appearance
               FROM sales_work_items swi CROSS JOIN shop_settings s
               LEFT JOIN quote_revisions qr
                 ON qr.id = swi.quote_revision_id AND qr.state = 'accepted'
               WHERE swi.id = $2 AND s.id = 1) look
         WHERE look.title IS NOT NULL OR look.appearance IS NOT NULL",
    )
    .bind(&document_id)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let fulfillment_id = new_id();
    // The fulfillment link commits atomically with the posted sale; insert
    // it before consuming holds so the consume FK always resolves.
    sqlx::query("INSERT INTO sales_work_fulfillments (id,work_item_id,sale_document_id,created_by_user_id,idempotency_key,payload_hash) VALUES ($1,$2,$3,$4,$5,$6)").bind(&fulfillment_id).bind(id).bind(&document_id).bind(actor_id).bind(request.idempotency_key.trim()).bind(&payload_hash).execute(&mut *tx).await?;
    // The sale posted at the current location; only holds at that same
    // location back the issued stock, so only they may be consumed.
    // (Re-taking the lock is harmless: advisory xact locks are reentrant.)
    let issue_location = super::locations::current_stock_location(&mut tx).await?;
    // Atomically consume this order's holds for the fulfilled lines.
    // Partial fulfillment leaves only the unconsumed remainder held.
    {
        let takes: Vec<(String, Option<String>, Decimal)> = selected
            .iter()
            .map(|(row, quantity)| {
                let work_line_id: String = row.try_get("id").map_err(|_| AppError::internal())?;
                let device_id: Option<String> =
                    row.try_get("device_id").map_err(|_| AppError::internal())?;
                Ok::<_, AppError>((work_line_id, device_id, *quantity))
            })
            .collect::<Result<_, _>>()?;
        super::reservations::consume_for_fulfillment(
            &mut tx,
            actor_id,
            id,
            &fulfillment_id,
            &issue_location,
            &takes,
        )
        .await?;
    }
    let document_lines = sqlx::query(
        "SELECT id FROM document_lines
         WHERE document_id=$1 AND line_kind IN ('device','accessory','service') ORDER BY line_no",
    )
    .bind(&document_id)
    .fetch_all(&mut *tx)
    .await?;
    if document_lines.len() != selected.len() {
        return Err(AppError::internal());
    }
    for (index, document_line) in document_lines.iter().enumerate() {
        let (row, _) = selected.get(index).ok_or_else(AppError::internal)?;
        let accepted_identity: Value = row.try_get("identity_snapshot")?;
        let posted_identity: Value =
            sqlx::query_scalar("SELECT identity_snapshot FROM document_lines WHERE id=$1")
                .bind(document_line.try_get::<String, _>("id")?)
                .fetch_one(&mut *tx)
                .await?;
        let mut pricing: PricingSnapshot =
            serde_json::from_value(row.try_get::<Value, _>("pricing_snapshot")?)
                .map_err(|_| AppError::internal())?;
        let gross = fulfillment_amounts[index];
        let net = fulfillment_net_entitlements[index];
        pricing.discount_entitlement = Some(money_string(gross - net));
        pricing.net_entitlement = Some(money_string(net));
        sqlx::query(
            "UPDATE document_lines SET identity_snapshot=$2,pricing_snapshot=$3 WHERE id=$1",
        )
        .bind(document_line.try_get::<String, _>("id")?)
        .bind(fulfillment_identity(accepted_identity, posted_identity))
        .bind(serde_json::to_value(pricing).map_err(|_| AppError::internal())?)
        .execute(&mut *tx)
        .await?;
    }
    for (((row, quantity), amount), net_entitlement) in selected
        .iter()
        .zip(&fulfillment_amounts)
        .zip(&fulfillment_net_entitlements)
    {
        sqlx::query("INSERT INTO sales_work_fulfillment_lines (id,fulfillment_id,work_line_id,quantity,line_amount,net_entitlement) VALUES ($1,$2,$3,$4,$5,$6)")
            .bind(new_id())
            .bind(&fulfillment_id)
            .bind(row.try_get::<String, _>("id")?)
            .bind(*quantity)
            .bind(*amount)
            .bind(*net_entitlement)
            .execute(&mut *tx)
            .await?;
    }
    // Remote holds can exceed what the order still needs (local-only
    // consumption). Reconcile after the fulfillment lines land so the
    // remaining-demand math sees this fulfillment; no phantom hold then
    // outlives demand.
    {
        let fulfilled_line_ids: Vec<String> = selected
            .iter()
            .map(|(row, _)| {
                row.try_get::<String, _>("id")
                    .map_err(|_| AppError::internal())
            })
            .collect::<Result<_, _>>()?;
        super::reservations::reconcile_surplus_holds(
            &mut tx,
            actor_id,
            id,
            &fulfillment_id,
            &issue_location,
            &fulfilled_line_ids,
        )
        .await?;
    }
    let all_fulfilled:bool=sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM sales_work_lines swl WHERE swl.work_item_id=$1 AND COALESCE((SELECT SUM(swfl.quantity) FROM sales_work_fulfillment_lines swfl WHERE swfl.work_line_id=swl.id),0)<swl.quantity)").bind(id).fetch_one(&mut *tx).await?;
    let next_status = if all_fulfilled {
        "fulfilled"
    } else {
        "partially_fulfilled"
    };
    sqlx::query(
        "UPDATE sales_work_items SET status=$2,version=version+1,updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(next_status)
    .execute(&mut *tx)
    .await?;
    audit(&mut tx,actor_id,"sales_work.fulfill",id,json!({"version":version+1,"fulfillment_id":fulfillment_id,"document_id":document_id,"status":next_status})).await?;
    let journal_id = posted
        .journal_id
        .as_deref()
        .ok_or_else(AppError::internal)?;
    record_idempotency(
        &mut tx,
        actor_id,
        &request.idempotency_key,
        &payload_hash,
        &document_id,
        Some(journal_id),
    )
    .await?;
    let document = load_document(&mut tx, &document_id).await?;
    tx.commit().await?;
    Ok(SalesWorkFulfillmentResult {
        fulfillment_id,
        document,
        work_item: load_sales_work(pool, id).await?,
    })
}

fn fulfillment_identity(mut accepted: Value, posted: Value) -> Value {
    let Some(accepted_object) = accepted.as_object_mut() else {
        return posted;
    };
    accepted_object.insert("allocated_entitlement".into(), Value::Bool(true));
    let accepted_pack = accepted_object
        .get("pack_version_id")
        .and_then(Value::as_str)
        .is_some();
    let posted_pack = posted
        .get("pack_version_id")
        .and_then(Value::as_str)
        .is_some();
    if accepted_pack && !posted_pack {
        accepted_object.insert("partial_pack_fulfillment".into(), Value::Bool(true));
    }
    for key in [
        "transaction_quantity",
        "transaction_unit_cost",
        "transaction_unit_price",
    ] {
        if let Some(value) = posted.get(key) {
            accepted_object.insert(key.into(), value.clone());
        } else {
            accepted_object.remove(key);
        }
    }
    accepted
}

async fn load_sales_work(pool: &PgPool, id: &str) -> Result<SalesWorkView, AppError> {
    let header=sqlx::query("SELECT swi.*,p.display_name AS party_name FROM sales_work_items swi LEFT JOIN parties p ON p.id=swi.party_id WHERE swi.id=$1").bind(id).fetch_optional(pool).await?.ok_or_else(||AppError::not_found("Saved sale not found."))?;
    let location_id: String =
        sqlx::query_scalar("SELECT current_location_id FROM shop_settings WHERE id = 1")
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::conflict("The main stock location is not available."))?;
    let party_id: Option<String> = header.try_get("party_id")?;
    let rows=sqlx::query("SELECT swl.*,COALESCE(SUM(swfl.quantity),0) AS fulfilled_quantity,COALESCE(SUM(swfl.line_amount),0) AS fulfilled_amount,COALESCE(SUM(swfl.net_entitlement),0) AS fulfilled_net_entitlement FROM sales_work_lines swl LEFT JOIN sales_work_fulfillment_lines swfl ON swfl.work_line_id=swl.id WHERE swl.work_item_id=$1 GROUP BY swl.id ORDER BY swl.line_no").bind(id).fetch_all(pool).await?;
    let mut lines = Vec::with_capacity(rows.len());
    let mut fallback_token_lines = Vec::new();
    let mut fulfilled_strings = Vec::with_capacity(rows.len());
    let mut total = Decimal::ZERO;
    let mut has_price_changes = false;
    let mut has_availability_changes = false;
    let acceptance_writes = persisted_acceptance_writes(&rows).map_err(|_| AppError::internal())?;
    for row in &rows {
        let kind: String = row.try_get("kind")?;
        let quantity: Decimal = row.try_get("quantity")?;
        let fulfilled: Decimal = row.try_get("fulfilled_quantity")?;
        let unit_price: Decimal = row.try_get("unit_price")?;
        let identity: Value = row.try_get("identity_snapshot")?;
        let pricing_snapshot: PricingSnapshot =
            serde_json::from_value(row.try_get("pricing_snapshot")?)
                .map_err(|_| AppError::internal())?;
        let uses_transaction_pack = kind == "accessory"
            && identity
                .get("pack_version_id")
                .and_then(Value::as_str)
                .is_some();
        let (current_unit_price, available, reason) = if kind == "service" {
            let service_id: String = row.try_get("service_id")?;
            let current = super::pricing::resolve_price_pool(
                pool,
                party_id.as_deref(),
                "service",
                &service_id,
            )
            .await?
            .price;
            let active: bool = sqlx::query_scalar(
                "SELECT COALESCE((SELECT is_active FROM services WHERE id=$1),false)",
            )
            .bind(&service_id)
            .fetch_one(pool)
            .await?;
            (
                current,
                active,
                if active {
                    None
                } else {
                    Some("Service is inactive".into())
                },
            )
        } else {
            let variant_id: String = row.try_get("variant_id")?;
            let current = if uses_transaction_pack {
                None
            } else {
                super::pricing::resolve_price_pool(
                    pool,
                    party_id.as_deref(),
                    "variant",
                    &variant_id,
                )
                .await?
                .price
            };
            if kind == "device" {
                let device_id: String = row.try_get("device_id")?;
                let available: bool = sqlx::query_scalar(
                    "SELECT COALESCE((SELECT status='available' FROM devices WHERE id=$1),false)",
                )
                .bind(&device_id)
                .fetch_one(pool)
                .await?;
                (
                    current,
                    available,
                    if available {
                        None
                    } else {
                        Some("Device is no longer available".into())
                    },
                )
            } else if super::stock::made_to_order(pool, &variant_id).await? {
                (current, true, None)
            } else {
                let (on_hand, _, _) =
                    accessory_on_hand_pool(pool, &variant_id, &location_id).await?;
                let enough = on_hand >= quantity - fulfilled;
                (
                    current,
                    enough,
                    if enough {
                        None
                    } else {
                        Some(format!("Only {} available", quantity_string(on_hand)))
                    },
                )
            }
        };
        let changed = !uses_transaction_pack
            && current_unit_price.as_deref() != Some(money_string(unit_price).as_str());
        has_price_changes |= changed;
        has_availability_changes |= !available;
        fulfilled_strings.push(quantity_string(fulfilled));
        fallback_token_lines.push(json!({
            "id":row.try_get::<String,_>("id")?,
            "price":current_unit_price,
            "promotion":pricing_snapshot.promotion,
            "discount_entitlement":pricing_snapshot.discount_entitlement,
            "net_entitlement":pricing_snapshot.net_entitlement,
            "available":available,
            "fulfilled":quantity_string(fulfilled)
        }));
        let accepted_line_amount: Option<Decimal> = row.try_get("line_amount")?;
        let fulfillment_value_mode = if accepted_line_amount.is_some() {
            "allocated_entitlement"
        } else {
            "legacy_per_movement"
        };
        let line_amount =
            accepted_line_amount.unwrap_or_else(|| round_money(quantity * unit_price));
        let fulfilled_amount: Decimal = row.try_get("fulfilled_amount")?;
        let net_entitlement: Option<Decimal> = row.try_get("net_entitlement")?;
        let fulfilled_net_entitlement: Decimal = row.try_get("fulfilled_net_entitlement")?;
        total += net_entitlement.unwrap_or(line_amount);
        lines.push(SalesWorkLineView {
            id: row.try_get("id")?,
            line_no: row.try_get("line_no")?,
            kind,
            device_id: row.try_get("device_id")?,
            variant_id: row.try_get("variant_id")?,
            service_id: row.try_get("service_id")?,
            product_name: row.try_get("product_name_snapshot")?,
            item_name: row.try_get("item_name_snapshot")?,
            sku: row.try_get("sku_snapshot")?,
            base_unit_symbol: row.try_get("base_unit_symbol_snapshot")?,
            pack_version_id: identity
                .get("pack_version_id")
                .and_then(Value::as_str)
                .map(str::to_owned),
            pack_name: identity
                .get("pack_name")
                .and_then(Value::as_str)
                .map(str::to_owned),
            pack_symbol: identity
                .get("pack_symbol")
                .and_then(Value::as_str)
                .map(str::to_owned),
            transaction_quantity: identity
                .get("transaction_quantity")
                .and_then(Value::as_str)
                .map(str::to_owned),
            quantity: quantity_string(quantity),
            unit_price: money_string(unit_price),
            line_amount: money_string(line_amount),
            fulfilled_quantity: quantity_string(fulfilled),
            remaining_quantity: quantity_string(quantity - fulfilled),
            fulfilled_amount: money_string(fulfilled_amount),
            remaining_amount: money_string(if fulfillment_value_mode == "legacy_per_movement" {
                round_money((quantity - fulfilled) * unit_price)
            } else {
                line_amount - fulfilled_amount
            }),
            net_entitlement: net_entitlement.map(money_string),
            fulfilled_net_entitlement: net_entitlement
                .map(|_| money_string(fulfilled_net_entitlement)),
            remaining_net_entitlement: net_entitlement
                .map(|net| money_string(net - fulfilled_net_entitlement)),
            fulfillment_value_mode: fulfillment_value_mode.into(),
            current_unit_price,
            price_changed: changed,
            available,
            availability_reason: reason,
        });
    }
    let fulfill_rows=sqlx::query("SELECT swf.id,d.id AS document_id,d.doc_number,d.posted_at,COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl WHERE dl.document_id=d.id AND dl.line_kind<>'account'),0)-COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl WHERE dl.document_id=d.id AND dl.line_kind='account' AND dl.memo='discount'),0) AS total FROM sales_work_fulfillments swf JOIN documents d ON d.id=swf.sale_document_id WHERE swf.work_item_id=$1 ORDER BY swf.created_at").bind(id).fetch_all(pool).await?;
    let fulfillments = fulfill_rows
        .into_iter()
        .map(|r| {
            Ok(SalesWorkFulfillmentSummary {
                id: r.try_get("id")?,
                document_id: r.try_get("document_id")?,
                document_number: r.try_get("doc_number")?,
                total: money_string(r.try_get("total")?),
                posted_at: r
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
                    .to_rfc3339(),
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let version: i32 = header.try_get("version")?;
    // Review tokens mirror the acceptance calculation (fresh catalog truth,
    // price-action-specific gross, current promotions) inside a rolled-back
    // read transaction, so reloading a draft always yields a token that
    // acceptance recomputes. Frozen history is never mutated here. When the
    // current truth cannot be rebuilt (e.g. a line's catalog row is gone),
    // both tokens fall back to a hash that can never equal a live token, so
    // the view still loads while acceptance keeps failing closed.
    let review_tokens = async {
        let mut tx = pool.begin().await?;
        // Same outermost-first lock order as acceptance: location state,
        // pricing truth, promotion truth, then item locks inside preparation.
        let location_id = super::locations::current_stock_location(&mut tx).await?;
        lock_pricing_truth(&mut tx).await?;
        super::promotions::lock_promotion_truth(&mut tx).await?;
        let (keep, refreshed, availability) = preview_acceptance_variants(
            &mut tx,
            party_id.as_deref(),
            &acceptance_writes,
            &location_id,
        )
        .await?;
        let keep_token = acceptance_token(
            id,
            version,
            "keep",
            &keep,
            &availability,
            &fulfilled_strings,
        );
        let refresh_token = acceptance_token(
            id,
            version,
            "refresh",
            &refreshed,
            &availability,
            &fulfilled_strings,
        );
        let keep_preview = commercial_preview(&keep)?;
        let refresh_preview = commercial_preview(&refreshed)?;
        tx.rollback().await?;
        Ok::<_, AppError>((keep_token, refresh_token, keep_preview, refresh_preview))
    }
    .await;
    let (revalidation_token, refresh_revalidation_token, keep_preview, refresh_preview) =
        match review_tokens {
            Ok((keep_token, refresh_token, keep_preview, refresh_preview)) => (
                keep_token,
                refresh_token,
                Some(keep_preview),
                Some(refresh_preview),
            ),
            Err(_) => {
                let fallback =
                    hash_payload(&json!({"id":id,"version":version,"lines":fallback_token_lines}));
                (fallback.clone(), fallback, None, None)
            }
        };
    Ok(SalesWorkView {
        id: id.into(),
        work_number: header.try_get("work_number")?,
        kind: header.try_get("kind")?,
        status: header.try_get("status")?,
        version,
        party_id,
        party_name: header.try_get("party_name")?,
        memo: header.try_get("memo")?,
        warranty_policy_id: header.try_get("warranty_policy_id")?,
        valid_until: header
            .try_get::<Option<chrono::NaiveDate>, _>("valid_until")?
            .map(|day| day.format("%Y-%m-%d").to_string()),
        terms: header.try_get("terms")?,
        customer_reference: header.try_get("customer_reference")?,
        title: header.try_get("title")?,
        appearance: header
            .try_get::<Option<serde_json::Value>, _>("appearance")?
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| AppError::internal())?,
        total: money_string(total),
        keep_preview,
        refresh_preview,
        non_reserving: true,
        has_price_changes,
        has_availability_changes,
        revalidation_token,
        refresh_revalidation_token,
        lines,
        fulfillments,
        created_at: header
            .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
            .to_rfc3339(),
        updated_at: header
            .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
            .to_rfc3339(),
        issued_at: header
            .try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("issued_at")?
            .map(|v| v.to_rfc3339()),
        accepted_at: header
            .try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("accepted_at")?
            .map(|v| v.to_rfc3339()),
        cancelled_at: header
            .try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("cancelled_at")?
            .map(|v| v.to_rfc3339()),
    })
}

async fn accessory_on_hand_pool(
    pool: &PgPool,
    variant_id: &str,
    location_id: &str,
) -> Result<(Decimal, Decimal, Decimal), AppError> {
    let mut tx = pool.begin().await?;
    let value = accessory_on_hand(&mut tx, variant_id, location_id).await?;
    tx.rollback().await?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::{
        DRAFT_REFERENCE_HIDDEN_CHARACTERS, DRAFT_TERMS_HIDDEN_CHARACTERS, SalesWorkUpdate,
        fulfillment_identity, parse_valid_until, validate_draft_reference, validate_draft_terms,
    };
    use crate::domain::catalog_units::allocated_remaining_value;
    use rust_decimal::Decimal;
    use serde_json::json;
    use std::str::FromStr;

    #[test]
    fn frozen_net_entitlement_exhausts_on_final_partial_fulfillment() {
        let net = Decimal::from_str("1.00").unwrap();
        let first = allocated_remaining_value(Decimal::ONE, Decimal::from(3), net).unwrap();
        let second =
            allocated_remaining_value(Decimal::ONE, Decimal::from(2), net - first).unwrap();
        let final_value =
            allocated_remaining_value(Decimal::ONE, Decimal::ONE, net - first - second).unwrap();
        assert_eq!(first + second + final_value, net);
    }

    #[test]
    fn draft_offer_caps_count_characters_not_bytes() {
        // "é" is two bytes and "😀" four, so these sit at the character cap
        // while far exceeding it in bytes.
        let terms = "é".repeat(4000);
        assert_eq!(validate_draft_terms(Some(&terms)).unwrap(), Some(terms));
        let over = format!("{}😀", "é".repeat(4000));
        assert_eq!(
            validate_draft_terms(Some(&over)).unwrap_err().message,
            "The quote terms are too long."
        );
        let reference = "😀".repeat(200);
        assert_eq!(
            validate_draft_reference(Some(&reference)).unwrap(),
            Some(reference)
        );
        let over = "😀".repeat(201);
        assert_eq!(
            validate_draft_reference(Some(&over)).unwrap_err().message,
            "The customer reference is too long."
        );
    }

    #[test]
    fn draft_offer_control_characters_have_their_own_message() {
        assert_eq!(
            validate_draft_reference(Some("PO\t42"))
                .unwrap_err()
                .message,
            DRAFT_REFERENCE_HIDDEN_CHARACTERS
        );
        assert_eq!(
            validate_draft_terms(Some("Net 30\u{0007}"))
                .unwrap_err()
                .message,
            DRAFT_TERMS_HIDDEN_CHARACTERS
        );
        // Terms keep line breaks and tabs.
        assert!(validate_draft_terms(Some("Line one\r\n\tLine two")).is_ok());
    }

    #[test]
    fn draft_update_valid_until_blank_or_null_clears_and_missing_keeps() {
        let update = |valid_until: serde_json::Value| -> SalesWorkUpdate {
            let mut body = json!({"expected_version":1,"kind":"quotation","party_id":null,
                "memo":null,"warranty_policy_id":null,"lines":[]});
            body["valid_until"] = valid_until;
            serde_json::from_value(body).unwrap()
        };
        let parsed = |request: SalesWorkUpdate| {
            request
                .valid_until
                .as_ref()
                .map(|value| parse_valid_until(value.as_deref()))
                .transpose()
                .unwrap()
        };
        // Sent as "" or null: the field is sent and clears the saved day.
        assert_eq!(parsed(update(json!(""))), Some(None));
        assert_eq!(parsed(update(json!("  "))), Some(None));
        assert_eq!(parsed(update(json!(null))), Some(None));
        // Missing: the saved day is kept.
        let missing: SalesWorkUpdate = serde_json::from_value(json!({"expected_version":1,
            "kind":"quotation","party_id":null,"memo":null,"warranty_policy_id":null,"lines":[]}))
        .unwrap();
        assert_eq!(parsed(missing), None);
        assert_eq!(
            parsed(update(json!("2026-10-31"))),
            Some(Some(chrono::NaiveDate::from_ymd_opt(2026, 10, 31).unwrap()))
        );
    }

    #[test]
    fn valid_until_accepts_only_the_exact_day_form() {
        for loose in [
            "2026-1-5",
            "2026-01-5",
            "26-01-05",
            "2026/01/05",
            "2026-02-30",
        ] {
            assert!(parse_valid_until(Some(loose)).is_err(), "{loose}");
        }
        assert_eq!(
            parse_valid_until(Some(" 2026-01-05 ")).unwrap(),
            chrono::NaiveDate::from_ymd_opt(2026, 1, 5)
        );
    }

    #[test]
    fn fulfillment_identity_uses_posted_partial_transaction_quantity() {
        let identity = fulfillment_identity(
            json!({"pack_name":"Box","transaction_quantity":"2.0000","transaction_unit_price":"1.01"}),
            json!({"transaction_quantity":"1.0000","transaction_unit_price":"1.01"}),
        );
        assert_eq!(identity["pack_name"], "Box");
        assert_eq!(identity["transaction_quantity"], "1.0000");
        assert_eq!(identity["transaction_unit_price"], "1.01");
    }
}

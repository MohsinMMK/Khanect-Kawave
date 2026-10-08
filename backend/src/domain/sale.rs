use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{parse_money, round_money};

use super::catalog_units::{PackPostingSnapshot, merge_pack_identity, resolve_quantity_intake};
use super::commerce::{
    SettlementInput, accessory_qty, load_party_flags, money_positive, parse_settlements,
    record_settlements, reject_duplicate_values, require_service, settlement_gl_lines_from_chart,
    settlements_total,
};
use super::cost::accessory_issue_value;
use super::credit::{
    CreditDecision, decide as decide_credit, record_override as record_credit_override,
};
use super::invoice_drafts::{
    DraftPostingLink, InvoiceDraftLink, consume_draft_tx, lock_draft_for_posting_tx,
};
use super::ledger::{
    DocumentView, LedgerPost, chart_account, credit, debit, hash_payload, insert_document_line,
    insert_document_line_with_pricing, load_document, load_purpose_chart, lock_idempotency,
    post_ledger_with_issue_identity, post_zero_effect_ledger_with_issue_identity,
    record_idempotency, require_idempotency_key,
};
use super::pricing::{PricingSnapshot, lock_pricing_truth, resolve_price, snapshot_for_price};
use super::promotions::{
    DiscountLine, apply_automatic_promotions, apply_manual_discount, commercial_token,
    record_manual_replacement,
};
use super::stock::{accessory_on_hand, insert_stock_event, issue_accessory, lock_variant};
use super::subledger::insert_entry;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SaleLineInput {
    pub kind: String,
    pub device_id: Option<String>,
    pub variant_id: Option<String>,
    pub service_id: Option<String>,
    pub quantity: Option<String>,
    pub unit_price: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack_version_id: Option<String>,
    /// Internal immutable-order allocation. Direct-sale callers must omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_amount_override: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SaleRequest {
    pub idempotency_key: String,
    pub period_id: String,
    pub party_id: Option<String>,
    pub memo: Option<String>,
    pub discount_amount: Option<String>,
    pub warranty_policy_id: Option<String>,
    /// Owner-only escape hatch, accepted only for a real credit-limit breach.
    pub credit_override_reason: Option<String>,
    /// Required only when owner/accountant replaces automatic promotions.
    pub manual_discount_reason: Option<String>,
    /// Server-issued automatic-promotion commercial-truth token.
    pub promotion_preview_token: Option<String>,
    pub lines: Vec<SaleLineInput>,
    pub settlements: Vec<SettlementInput>,
    /// Customer-visible reference (PO), frozen into the issued invoice. Omitted
    /// from serialization when absent so existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customer_reference: Option<String>,
    /// Customer-visible notes, frozen into the issued invoice. `memo` stays internal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customer_notes: Option<String>,
}

/// Trimmed customer-visible presentation; blank values mean none.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SalePresentation {
    pub customer_reference: Option<String>,
    pub customer_notes: Option<String>,
}

pub fn sale_presentation(request: &SaleRequest) -> Result<Option<SalePresentation>, AppError> {
    fn clean(
        value: Option<&str>,
        field: &str,
        max_chars: usize,
        multiline: bool,
    ) -> Result<Option<String>, AppError> {
        let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
            return Ok(None);
        };
        if value.chars().count() > max_chars
            || value
                .chars()
                .any(|c| c.is_control() && !(multiline && matches!(c, '\n' | '\r' | '\t')))
        {
            return Err(AppError::validation(format!(
                "{field} must be at most {max_chars} characters without control characters"
            )));
        }
        Ok(Some(value.to_string()))
    }
    let customer_reference = clean(
        request.customer_reference.as_deref(),
        "customer_reference",
        super::invoice_drafts::MAX_CUSTOMER_REFERENCE_CHARS,
        false,
    )?;
    let customer_notes = clean(
        request.customer_notes.as_deref(),
        "customer_notes",
        super::invoice_drafts::MAX_CUSTOMER_NOTES_CHARS,
        true,
    )?;
    Ok(
        (customer_reference.is_some() || customer_notes.is_some()).then_some(SalePresentation {
            customer_reference,
            customer_notes,
        }),
    )
}

enum PreparedSaleLine {
    Device {
        device_id: String,
        variant_id: String,
        location_id: String,
        unit_price: Decimal,
        unit_cost: Decimal,
        pricing: PricingSnapshot,
    },
    Accessory {
        variant_id: String,
        quantity: Decimal,
        unit_price: Decimal,
        line_amount: Decimal,
        unit_cost: Decimal,
        cogs_value: Decimal,
        pack: Option<PackPostingSnapshot>,
        pricing: PricingSnapshot,
    },
    Service {
        service_id: String,
        quantity: Decimal,
        unit_price: Decimal,
        line_amount: Decimal,
        pricing: PricingSnapshot,
    },
}

#[cfg_attr(not(test), allow(dead_code))]
pub async fn post_sale(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    request: SaleRequest,
) -> Result<DocumentView, AppError> {
    post_sale_authorized(pool, actor_id, can_override_price, false, request).await
}

pub async fn post_sale_authorized(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
) -> Result<DocumentView, AppError> {
    post_sale_authorized_dated(
        pool,
        actor_id,
        can_override_price,
        can_override_credit,
        request,
        super::transaction_date::DateInput::default(),
    )
    .await
}

pub async fn post_sale_authorized_dated(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
    date_input: super::transaction_date::DateInput,
) -> Result<DocumentView, AppError> {
    post_sale_authorized_dated_with_draft(
        pool,
        actor_id,
        can_override_price,
        can_override_credit,
        request,
        date_input,
        None,
    )
    .await
}

/// Idempotency hash for a direct sale. Date keys and the draft link are added
/// only when present, so an unlinked, undated request keeps its old hash.
pub fn sale_payload_hash(
    request: &SaleRequest,
    date_input: &super::transaction_date::DateInput,
    draft: Option<&InvoiceDraftLink>,
) -> Result<String, AppError> {
    let mut payload = super::transaction_date::dated_payload(
        serde_json::to_value(request).map_err(|_| AppError::internal())?,
        date_input,
    )?;
    if let Some(link) = draft {
        let object = payload.as_object_mut().ok_or_else(AppError::internal)?;
        object.insert("draft_id".into(), serde_json::json!(link.draft_id));
        object.insert(
            "draft_version".into(),
            serde_json::json!(link.draft_version),
        );
    }
    Ok(hash_payload(&payload))
}

/// Direct sale, optionally posting an invoice draft. Order: idempotency lock
/// (an exact replay returns the same document before any draft check), then
/// the draft row lock with visibility/open/version checks, then date admission
/// and the full sale revalidation, then the draft consume CAS, all in one
/// transaction. Any failure rolls back and leaves the draft open.
pub async fn post_sale_authorized_dated_with_draft(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
    date_input: super::transaction_date::DateInput,
    draft: Option<DraftPostingLink>,
) -> Result<DocumentView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    if request
        .lines
        .iter()
        .any(|line| line.line_amount_override.is_some())
    {
        return Err(AppError::forbidden());
    }
    let hash = sale_payload_hash(
        &request,
        &date_input,
        draft.as_ref().map(|posting| &posting.link),
    )?;
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &hash).await?
    {
        let view = load_document(&mut tx, &document_id).await?;
        tx.commit().await?;
        return Ok(view);
    }
    if let Some(posting) = draft.as_ref() {
        lock_draft_for_posting_tx(&mut tx, actor_id, posting).await?;
    }
    let date_context = super::transaction_date::admit(&mut tx, actor_id, &date_input, true).await?;
    if date_context.is_historical {
        super::transaction_date::historical_tenders(&request.settlements, true)?;
    }
    let view = post_sale_tx(
        &mut tx,
        actor_id,
        can_override_price,
        can_override_credit,
        request,
        None,
        None,
        Some(hash),
        true,
        false,
        true,
    )
    .await?;
    if let Some(posting) = draft.as_ref() {
        consume_draft_tx(&mut tx, actor_id, &posting.link, &view.id).await?;
    }
    tx.commit().await?;
    Ok(view)
}

pub async fn post_sale_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
    preset_document_id: Option<String>,
    linked_document_id: Option<String>,
    payload_hash: Option<String>,
    write_idempotency: bool,
    _allow_empty_settlements: bool,
    apply_promotions: bool,
) -> Result<DocumentView, AppError> {
    post_sale_tx_with_reservation_owner(
        tx,
        actor_id,
        can_override_price,
        can_override_credit,
        request,
        preset_document_id,
        linked_document_id,
        payload_hash,
        write_idempotency,
        _allow_empty_settlements,
        apply_promotions,
        None,
    )
    .await
}

/// Sale posting with an optional reservation-owning sales order. Direct
/// sales pass `None` and respect every active hold. Order fulfillment
/// passes its own order id so its holds (consumed atomically in the same
/// transaction) never block itself, while other orders' holds still apply.
#[allow(clippy::too_many_arguments)]
pub async fn post_sale_tx_with_reservation_owner(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
    preset_document_id: Option<String>,
    linked_document_id: Option<String>,
    payload_hash: Option<String>,
    write_idempotency: bool,
    _allow_empty_settlements: bool,
    apply_promotions: bool,
    reservation_owner: Option<&str>,
) -> Result<DocumentView, AppError> {
    super::transaction_date::require(tx).await?;
    // Accepted-order fulfillment carries the accepted offer's own reference;
    // presentation is only for direct sales.
    if reservation_owner.is_some()
        && (request.customer_reference.is_some() || request.customer_notes.is_some())
    {
        return Err(AppError::validation(
            "customer_reference and customer_notes are only for direct sales",
        ));
    }
    let presentation = sale_presentation(&request)?;
    // The sales-work caller already holds its work row. Resolve the accepted
    // offer before location -> credit -> pricing -> party -> stock locks. This
    // is an internal fulfillment-only path; SaleRequest has no identity/terms
    // override and direct/legacy orders keep current posting behavior.
    let accepted_quote = if let Some(work_id) = reservation_owner {
        super::sales_work::quote_approval::load_accepted_quote_commercial_facts_tx(tx, work_id)
            .await?
    } else {
        None
    };
    let issue_identity = accepted_quote
        .as_ref()
        .map(|facts| {
            accepted_quote_issue_identity(facts, reservation_owner, request.party_id.as_deref())
        })
        .transpose()?;
    let location_id = super::locations::current_stock_location(tx).await?;
    // ATP already excludes expired holds. Marking them stays on the sweep,
    // transfer dispatch, and reservation paths.
    // Global ordering for sale posting is location -> credit policy -> pricing
    // policy -> party -> stock/device. Acquire both policy locks before any
    // catalog row so policy writes (and item-price variant locks) cannot cycle.
    super::credit::lock_credit_truth(tx).await?;
    lock_pricing_truth(tx).await?;
    let date_context = super::transaction_date::require(tx).await?;
    if date_context.is_historical {
        let configured: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM promotions)")
            .fetch_one(&mut **tx)
            .await?;
        if configured || reservation_owner.is_some() {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_unsupported",
                "historical configured promotions and accepted-order fulfillment are unsupported",
            ));
        }
        if request.lines.iter().any(|line| line.kind == "device") {
            let (coverage,duration): (String,Option<i32>) = sqlx::query_as("SELECT warranty_terms_text,warranty_duration_days FROM shop_settings WHERE id=1 FOR SHARE")
                .fetch_one(&mut **tx).await?;
            if request.warranty_policy_id.is_some() || !coverage.is_empty() || duration.is_some() {
                return Err(AppError::new(
                    axum::http::StatusCode::BAD_REQUEST,
                    "transaction_date_unsupported",
                    "historical warranty coverage is unsupported, including shop defaults",
                ));
            }
        }
    }

    if request.lines.is_empty() {
        return Err(AppError::validation("sale requires lines"));
    }
    reject_duplicate_values(
        request.lines.iter().filter_map(|line| {
            if line.kind == "device" {
                line.device_id.as_deref()
            } else {
                None
            }
        }),
        "device_id",
    )?;
    reject_duplicate_values(
        request.lines.iter().filter_map(|line| {
            if line.kind == "accessory" {
                line.variant_id.as_deref()
            } else {
                None
            }
        }),
        "variant_id",
    )?;
    reject_duplicate_values(
        request.lines.iter().filter_map(|line| {
            if line.kind == "service" {
                line.service_id.as_deref()
            } else {
                None
            }
        }),
        "service_id",
    )?;
    // Empty tender is legal only after promotions reduce this document to zero.
    // Nonempty rows are always parsed, so zero/negative rows remain invalid.
    let settlements = if request.settlements.is_empty() {
        Vec::new()
    } else {
        parse_settlements(&request.settlements)?
    };
    let requested_discount = request
        .discount_amount
        .as_deref()
        .map(|value| money_positive(value, "discount_amount"))
        .transpose()?
        .unwrap_or(Decimal::ZERO);

    let party_id = request.party_id.clone();
    let mut is_customer = false;
    if let Some(id) = party_id.as_deref() {
        let (customer, _, _) = load_party_flags(tx, id).await?;
        is_customer = customer;
    }

    let document_id = preset_document_id.unwrap_or_else(new_id);
    let mut gl = Vec::new();
    let mut gross = Decimal::ZERO;
    let mut prepared: Vec<PreparedSaleLine> = Vec::new();
    let mut accessory_remaining: std::collections::HashMap<String, (Decimal, Decimal, Decimal)> =
        std::collections::HashMap::new();
    let chart = load_purpose_chart(tx).await?;

    for line in &request.lines {
        let unit_price = money_positive(&line.unit_price, "unit_price")?;
        match line.kind.as_str() {
            "device" => {
                let device_id = line
                    .device_id
                    .as_deref()
                    .ok_or_else(|| AppError::validation("device_id required"))?;
                sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                    .bind(format!("device:{device_id}"))
                    .execute(&mut **tx)
                    .await?;
                let row = sqlx::query(
                    "SELECT id, variant_id, status, current_cost, location_id
                     FROM devices WHERE id = $1 FOR UPDATE",
                )
                .bind(device_id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| AppError::not_found("device not found"))?;
                let status: String = row.try_get("status")?;
                if status != "available" {
                    return Err(AppError::conflict("device is not available for sale"));
                }
                // R1=A: direct sales respect other orders' device holds;
                // fulfillment excludes only its own order (consumed below).
                super::reservations::check_device_atp(tx, device_id, reservation_owner).await?;
                let variant_id: String = row.try_get("variant_id")?;
                super::transaction_date::reject_historical_lot(tx, &variant_id).await?;
                let cost: Decimal = row.try_get("current_cost")?;
                let device_location_id: String = row.try_get("location_id")?;
                if device_location_id != location_id {
                    return Err(AppError::conflict("device is not at the current shop"));
                }
                let pricing = pricing_snapshot(
                    tx,
                    party_id.as_deref(),
                    "variant",
                    &variant_id,
                    unit_price,
                    can_override_price,
                )
                .await?;
                gross += unit_price;
                prepared.push(PreparedSaleLine::Device {
                    device_id: device_id.to_string(),
                    variant_id,
                    location_id: device_location_id,
                    unit_price,
                    unit_cost: cost,
                    pricing,
                });
            }
            "accessory" => {
                let variant_id = line
                    .variant_id
                    .as_deref()
                    .ok_or_else(|| AppError::validation("variant_id required"))?;
                let (tracking, _, _) = lock_variant(tx, variant_id).await?;
                super::transaction_date::reject_historical_lot(tx, variant_id).await?;
                if tracking != "quantity" {
                    return Err(AppError::validation(
                        "accessory line needs quantity tracking",
                    ));
                }
                let resolved = resolve_quantity_intake(
                    tx,
                    variant_id,
                    line.quantity.as_deref().unwrap_or(""),
                    &line.unit_price,
                    line.pack_version_id.as_deref(),
                )
                .await?;
                let qty = resolved.stock_quantity;
                let pricing = if resolved.pack.is_some() {
                    if !can_override_price {
                        return Err(AppError::forbidden());
                    }
                    transaction_unit_pricing_snapshot(unit_price)
                } else {
                    pricing_snapshot(
                        tx,
                        party_id.as_deref(),
                        "variant",
                        variant_id,
                        unit_price,
                        can_override_price,
                    )
                    .await?
                };
                let (on_hand, on_hand_value, avg) =
                    if let Some(remaining) = accessory_remaining.get(variant_id) {
                        *remaining
                    } else {
                        accessory_on_hand(tx, variant_id, &location_id).await?
                    };
                if qty > on_hand {
                    return Err(AppError::conflict("insufficient accessory quantity"));
                }
                // R1=A: quantity takes respect other orders' holds (ATP).
                // Fulfillment excludes its own order; its holds are
                // consumed atomically with this posting.
                {
                    let already: Decimal = prepared
                        .iter()
                        .filter_map(|line| match line {
                            PreparedSaleLine::Accessory {
                                variant_id: other,
                                quantity,
                                ..
                            } if other == variant_id => Some(*quantity),
                            _ => None,
                        })
                        .sum();
                    super::reservations::check_quantity_atp_excluding(
                        tx,
                        variant_id,
                        &location_id,
                        qty,
                        already,
                        reservation_owner,
                    )
                    .await?;
                }
                // L2=A: quarantined (legacy on expiry-tracked variants) and
                // expired lots are not sellable; FEFO consumes earliest expiry.
                // Enforcement survives opt-out while history exists so
                // quarantined stock can never become sellable by disabling.
                {
                    if super::lots::lot_enforcing(tx, variant_id).await? {
                        let sellable =
                            super::lots::sellable_quantity(tx, variant_id, &location_id).await?;
                        let already: Decimal = prepared
                            .iter()
                            .filter_map(|line| match line {
                                PreparedSaleLine::Accessory {
                                    variant_id: other,
                                    quantity,
                                    ..
                                } if other == variant_id => Some(*quantity),
                                _ => None,
                            })
                            .sum();
                        let reserved = super::reservations::active_reserved_quantity_excluding(
                            tx,
                            variant_id,
                            &location_id,
                            reservation_owner,
                        )
                        .await?;
                        if qty + already > sellable - reserved {
                            return Err(AppError::conflict(
                                "insufficient sellable lot quantity (quarantined or expired stock is not sellable)",
                            ));
                        }
                    }
                }
                let amount = allocated_line_amount(line.line_amount_override.as_deref())?
                    .unwrap_or(resolved.line_amount);
                let cogs = accessory_issue_value(qty, on_hand, on_hand_value, avg)
                    .map_err(|_| AppError::conflict("insufficient accessory quantity"))?;
                let new_qty = on_hand - qty;
                let new_value = on_hand_value - cogs;
                let new_avg = if new_qty > Decimal::ZERO {
                    round_money(new_value / new_qty)
                } else {
                    Decimal::ZERO
                };
                accessory_remaining.insert(variant_id.to_string(), (new_qty, new_value, new_avg));
                gross += amount;
                prepared.push(PreparedSaleLine::Accessory {
                    variant_id: variant_id.to_string(),
                    quantity: qty,
                    unit_price: round_money(amount / qty),
                    line_amount: amount,
                    unit_cost: avg,
                    cogs_value: cogs,
                    pack: resolved.pack,
                    pricing,
                });
                if cogs > Decimal::ZERO {
                    let cogs_acct = chart_account(&chart, "cogs_accessory")?;
                    let inv = chart_account(&chart, "inventory_accessory")?;
                    gl.push(debit(cogs_acct, cogs, None, "accessory cogs"));
                    gl.push(credit(inv, cogs, None, "accessory cogs"));
                }
            }
            "service" => {
                let service_id = line
                    .service_id
                    .as_deref()
                    .ok_or_else(|| AppError::validation("service_id required"))?;
                require_service(tx, service_id).await?;
                let qty = if line.quantity.is_some() {
                    accessory_qty(line.quantity.as_deref().unwrap_or("1"))?
                } else {
                    Decimal::ONE
                };
                let pricing = pricing_snapshot(
                    tx,
                    party_id.as_deref(),
                    "service",
                    service_id,
                    unit_price,
                    can_override_price,
                )
                .await?;
                let amount = allocated_line_amount(line.line_amount_override.as_deref())?
                    .unwrap_or_else(|| round_money(qty * unit_price));
                gross += amount;
                prepared.push(PreparedSaleLine::Service {
                    service_id: service_id.to_string(),
                    quantity: qty,
                    unit_price,
                    line_amount: amount,
                    pricing,
                });
            }
            _ => {
                return Err(AppError::validation(
                    "line kind must be device, accessory, or service",
                ));
            }
        }
    }

    let discount_lines = prepared_discount_lines(&prepared)?;
    let mut line_pricing = prepared_pricing(&prepared);
    let automatic_discount = if apply_promotions {
        apply_automatic_promotions(tx, party_id.as_deref(), &discount_lines, &mut line_pricing)
            .await?
    } else {
        Decimal::ZERO
    };
    if apply_promotions {
        let expected = commercial_token(party_id.as_deref(), &discount_lines, &line_pricing);
        match request.promotion_preview_token.as_deref() {
            Some(supplied) => {
                if supplied != expected {
                    return Err(AppError::conflict(
                        "promotion preview changed; refresh promotion review and retry",
                    ));
                }
            }
            None => {
                if automatic_discount > Decimal::ZERO {
                    return Err(AppError::conflict(
                        "promotion preview is required; refresh promotion review and retry",
                    ));
                }
            }
        }
    }
    let replacement_reason = manual_discount_reason(request.manual_discount_reason.as_deref())?;
    let discount = if automatic_discount > Decimal::ZERO {
        if requested_discount > Decimal::ZERO {
            if !can_override_price {
                return Err(AppError::forbidden());
            }
            let reason = replacement_reason.as_deref().ok_or_else(|| {
                AppError::validation("manual_discount_reason is required to replace promotions")
            })?;
            apply_manual_discount(
                &discount_lines,
                &mut line_pricing,
                requested_discount,
                Some(reason),
            )?;
            requested_discount
        } else {
            if replacement_reason.is_some() {
                return Err(AppError::validation(
                    "manual_discount_reason requires a manual discount",
                ));
            }
            automatic_discount
        }
    } else {
        if replacement_reason.is_some() {
            return Err(AppError::validation(
                "manual_discount_reason is only for promotion replacement",
            ));
        }
        apply_manual_discount(&discount_lines, &mut line_pricing, requested_discount, None)?;
        requested_discount
    };
    if discount > gross {
        return Err(AppError::validation("discount cannot exceed sale total"));
    }
    if date_context.is_historical {
        for pricing in &mut line_pricing {
            pricing.source_type = "historical_explicit".into();
            pricing.source_label = "Entered historical price; current policy checked".into();
        }
    }
    apply_pricing(&mut prepared, line_pricing)?;
    let net = gross - discount;
    if settlements_total(&settlements) != net {
        return Err(AppError::validation(
            "settlements must equal sale total after discount",
        ));
    }
    let (pay_lines, on_account) =
        settlement_gl_lines_from_chart(&chart, &settlements, party_id.as_deref(), true, "ar")?;
    if on_account > Decimal::ZERO && (party_id.is_none() || !is_customer) {
        return Err(AppError::validation(
            "on-account sale requires a customer party",
        ));
    }
    // Policy and party were locked before stock preparation; decide_credit now
    // reads authoritative AR while retaining that same transaction scope.
    let credit_decision: Option<CreditDecision> = if on_account > Decimal::ZERO {
        Some(
            decide_credit(
                tx,
                party_id.as_deref().ok_or_else(AppError::internal)?,
                on_account,
                request.credit_override_reason.as_deref(),
                can_override_credit,
            )
            .await?,
        )
    } else {
        if request.credit_override_reason.is_some() {
            return Err(AppError::validation(
                "credit override requires an on-account amount",
            ));
        }
        None
    };
    gl.extend(pay_lines);

    for line in &prepared {
        match line {
            PreparedSaleLine::Device {
                unit_price,
                unit_cost,
                ..
            } => {
                let rev = chart_account(&chart, "revenue_device")?;
                gl.push(credit(rev, *unit_price, None, "device"));
                if *unit_cost > Decimal::ZERO {
                    let cogs = chart_account(&chart, "cogs_device")?;
                    let inv = chart_account(&chart, "inventory_device")?;
                    gl.push(debit(cogs, *unit_cost, None, "device cogs"));
                    gl.push(credit(inv, *unit_cost, None, "device cogs"));
                }
            }
            PreparedSaleLine::Accessory { line_amount, .. } => {
                let rev = chart_account(&chart, "revenue_accessory")?;
                gl.push(credit(rev, *line_amount, None, "accessory"));
            }
            PreparedSaleLine::Service { line_amount, .. } => {
                let rev = chart_account(&chart, "revenue_service")?;
                gl.push(credit(rev, *line_amount, None, "service"));
            }
        }
    }
    if discount > Decimal::ZERO {
        let disc = chart_account(&chart, "contra_revenue_discounts")?;
        gl.push(debit(disc, discount, None, "discount"));
    }

    let zero_financial_effect = gl
        .iter()
        .all(|line| line.debit == Decimal::ZERO && line.credit == Decimal::ZERO);
    let ledger_post = LedgerPost {
        document_id: document_id.clone(),
        doc_type: "sale",
        number_prefix: "SI",
        period_id: request.period_id.clone(),
        party_id: party_id.clone(),
        originating_document_id: None,
        linked_document_id,
        offset_amount: None,
        memo: request.memo.clone().unwrap_or_default(),
        lines: gl,
        reversal_of_journal_id: None,
        source: "sale",
    };
    let posted = if zero_financial_effect {
        post_zero_effect_ledger_with_issue_identity(
            tx,
            actor_id,
            ledger_post,
            issue_identity.as_ref(),
        )
        .await?
    } else {
        post_ledger_with_issue_identity(tx, actor_id, ledger_post, issue_identity.as_ref()).await?
    };

    if let Some(identity) = issue_identity.as_ref() {
        sqlx::query(
            "INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload)
             VALUES($1,$2,'sale.accepted_quote_fulfillment','document',$3,$4)",
        )
        .bind(new_id())
        .bind(actor_id)
        .bind(&posted.document_id)
        .bind(serde_json::to_value(&identity.accepted_offer).map_err(|_| AppError::internal())?)
        .execute(&mut **tx)
        .await?;
    }

    let mut line_no = 0;
    for line in &prepared {
        line_no += 1;
        match line {
            PreparedSaleLine::Device {
                device_id,
                variant_id,
                location_id: device_location_id,
                unit_price,
                unit_cost,
                pricing,
            } => {
                sqlx::query(
                    "UPDATE devices
                     SET status = 'sold', location_id = NULL, location_provenance = NULL,
                         updated_at = now()
                     WHERE id = $1",
                )
                .bind(device_id)
                .execute(&mut **tx)
                .await?;
                insert_stock_event(
                    tx,
                    posted.posted_at,
                    variant_id,
                    Some(device_id),
                    -Decimal::ONE,
                    *unit_cost,
                    "sale",
                    &posted.document_id,
                    &posted.journal_id,
                    actor_id,
                    device_location_id,
                    "inherited_device_state",
                )
                .await?;
                insert_document_line_with_pricing(
                    tx,
                    &posted.document_id,
                    line_no,
                    "device",
                    Some(variant_id),
                    Some(device_id),
                    None,
                    Decimal::ONE,
                    *unit_price,
                    Some(*unit_cost),
                    *unit_price,
                    "",
                    pricing.clone(),
                )
                .await?;
                snapshot_warranty(
                    tx,
                    device_id,
                    &posted.document_id,
                    request.warranty_policy_id.as_deref(),
                    date_context.transaction_date,
                    actor_id,
                )
                .await?;
            }
            PreparedSaleLine::Accessory {
                variant_id,
                quantity,
                unit_price,
                line_amount,
                unit_cost,
                cogs_value,
                pack,
                pricing,
            } => {
                issue_accessory(
                    tx,
                    posted.posted_at,
                    variant_id,
                    *quantity,
                    *unit_cost,
                    *cogs_value,
                    "sale",
                    &posted.document_id,
                    &posted.journal_id,
                    actor_id,
                    &location_id,
                    "captured_current_shop",
                )
                .await?;
                super::lots::consume_fefo(
                    tx,
                    variant_id,
                    &location_id,
                    *quantity,
                    "sale",
                    Some(&posted.document_id),
                    None,
                    actor_id,
                )
                .await?;
                insert_document_line_with_pricing(
                    tx,
                    &posted.document_id,
                    line_no,
                    "accessory",
                    Some(variant_id),
                    None,
                    None,
                    *quantity,
                    *unit_price,
                    Some(*unit_cost),
                    *line_amount,
                    "",
                    pricing.clone(),
                )
                .await?;
                if let Some(pack) = pack {
                    let identity = sale_pack_identity(
                        super::ledger::capture_line_identity(tx, Some(variant_id), None, None)
                            .await?,
                        pack,
                    );
                    sqlx::query(
                        "UPDATE document_lines SET identity_snapshot = $3
                         WHERE document_id = $1 AND line_no = $2",
                    )
                    .bind(&posted.document_id)
                    .bind(line_no)
                    .bind(identity)
                    .execute(&mut **tx)
                    .await?;
                }
            }
            PreparedSaleLine::Service {
                service_id,
                quantity,
                unit_price,
                line_amount,
                pricing,
            } => {
                insert_document_line_with_pricing(
                    tx,
                    &posted.document_id,
                    line_no,
                    "service",
                    None,
                    None,
                    Some(service_id),
                    *quantity,
                    *unit_price,
                    None,
                    *line_amount,
                    "",
                    pricing.clone(),
                )
                .await?;
            }
        }
    }
    if discount > Decimal::ZERO {
        line_no += 1;
        insert_document_line(
            tx,
            &posted.document_id,
            line_no,
            "account",
            None,
            None,
            None,
            Decimal::ONE,
            discount,
            None,
            discount,
            "discount",
        )
        .await?;
    }

    if automatic_discount > Decimal::ZERO && requested_discount > Decimal::ZERO {
        record_manual_replacement(
            tx,
            actor_id,
            &posted.document_id,
            replacement_reason
                .as_deref()
                .ok_or_else(AppError::internal)?,
        )
        .await?;
    }
    record_settlements(tx, &posted.document_id, actor_id, &settlements).await?;
    if on_account > Decimal::ZERO {
        let party = party_id.as_ref().ok_or_else(AppError::internal)?;
        if let Some(identity) = issue_identity.as_ref() {
            let terms = super::subledger::AcceptedQuoteTerms::new(
                identity.accepted_offer.payment_terms_days,
            )?;
            // S4 inserts original/open amounts once, with due date based on this
            // invoice's UTC date, never quote date or mutable party policy.
            super::subledger::insert_entry_with_accepted_terms(
                tx,
                party,
                "receivable",
                &posted.document_id,
                &posted.journal_id,
                on_account,
                terms,
            )
            .await?;
        } else {
            insert_entry(
                tx,
                party,
                "receivable",
                &posted.document_id,
                &posted.journal_id,
                on_account,
            )
            .await?;
        }
        if let Some(decision) = credit_decision.as_ref() {
            record_credit_override(tx, &posted.document_id, party, actor_id, decision).await?;
        }
    }

    // Captured before commit; the deferred render seal then freezes it.
    if let Some(presentation) = presentation.as_ref() {
        sqlx::query(
            "INSERT INTO document_issue_presentations
                (document_id, customer_reference, customer_notes)
             VALUES ($1,$2,$3)",
        )
        .bind(&posted.document_id)
        .bind(&presentation.customer_reference)
        .bind(&presentation.customer_notes)
        .execute(&mut **tx)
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

/// Only server-loaded S3 accepted facts may enter this internal posting boundary.
/// Keep the invoice's number, posting date, amounts and stock effects; copy only
/// accepted commercial identity, terms and the immutable offer reference.
fn accepted_quote_issue_identity(
    facts: &super::sales_work::quote_approval::AcceptedQuoteCommercialFacts,
    reservation_owner: Option<&str>,
    party_id: Option<&str>,
) -> Result<super::ledger::document_snapshot::IssueIdentityOverride, AppError> {
    use super::ledger::document_snapshot::{
        IdentityProvenance, IssueIdentityOverride, RenderAcceptedOffer,
    };
    let document = &facts.render_document;
    if reservation_owner != Some(facts.quote_id.as_str())
        || document.document_id != facts.quote_id
        || document.document_type != "quotation"
        || document.party_id.as_deref() != party_id
        || document.currency != "QAR"
        || document.tax_applied
        || document.identity_provenance != IdentityProvenance::RecordedAtIssue
        || document
            .terms
            .payment_terms_days
            .is_some_and(|days| !(0..=3650).contains(&days))
    {
        return Err(AppError::conflict(
            "accepted quotation does not match fulfillment",
        ));
    }
    Ok(IssueIdentityOverride {
        issuer: document.issuer.clone(),
        customer: document.customer.clone(),
        party_id: document.party_id.clone(),
        tax_status: document.tax_status.clone(),
        accepted_offer: RenderAcceptedOffer {
            business_id: facts.business_id.clone(),
            quote_id: facts.quote_id.clone(),
            revision_id: facts.revision_id.clone(),
            snapshot_hash: facts.snapshot_hash.clone(),
            offered_terms: facts.offered_terms.clone(),
            customer_reference: facts.customer_reference.clone(),
            payment_terms_days: document.terms.payment_terms_days,
        },
    })
}

fn prepared_discount_lines(lines: &[PreparedSaleLine]) -> Result<Vec<DiscountLine>, AppError> {
    lines
        .iter()
        .map(|line| match line {
            PreparedSaleLine::Device {
                variant_id,
                unit_price,
                ..
            } => Ok(DiscountLine {
                item_kind: "variant".into(),
                item_id: variant_id.clone(),
                gross: *unit_price,
            }),
            PreparedSaleLine::Accessory {
                variant_id,
                line_amount,
                ..
            } => Ok(DiscountLine {
                item_kind: "variant".into(),
                item_id: variant_id.clone(),
                gross: *line_amount,
            }),
            PreparedSaleLine::Service {
                service_id,
                line_amount,
                ..
            } => Ok(DiscountLine {
                item_kind: "service".into(),
                item_id: service_id.clone(),
                gross: *line_amount,
            }),
        })
        .collect()
}

fn prepared_pricing(lines: &[PreparedSaleLine]) -> Vec<PricingSnapshot> {
    lines
        .iter()
        .map(|line| match line {
            PreparedSaleLine::Device { pricing, .. }
            | PreparedSaleLine::Accessory { pricing, .. }
            | PreparedSaleLine::Service { pricing, .. } => pricing.clone(),
        })
        .collect()
}

fn apply_pricing(
    lines: &mut [PreparedSaleLine],
    pricing: Vec<PricingSnapshot>,
) -> Result<(), AppError> {
    if lines.len() != pricing.len() {
        return Err(AppError::internal());
    }
    for (line, snapshot) in lines.iter_mut().zip(pricing) {
        match line {
            PreparedSaleLine::Device { pricing, .. }
            | PreparedSaleLine::Accessory { pricing, .. }
            | PreparedSaleLine::Service { pricing, .. } => *pricing = snapshot,
        }
    }
    Ok(())
}

fn manual_discount_reason(value: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = value else { return Ok(None) };
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 500 {
        return Err(AppError::validation(
            "manual_discount_reason must be 1 to 500 characters",
        ));
    }
    Ok(Some(value.to_owned()))
}

fn allocated_line_amount(value: Option<&str>) -> Result<Option<Decimal>, AppError> {
    value
        .map(|value| {
            let amount = parse_money(value)
                .map_err(|_| AppError::validation("line_amount_override must be money"))?;
            if amount < Decimal::ZERO {
                return Err(AppError::validation(
                    "line_amount_override cannot be negative",
                ));
            }
            Ok(round_money(amount))
        })
        .transpose()
}

fn transaction_unit_pricing_snapshot(final_price: Decimal) -> PricingSnapshot {
    PricingSnapshot {
        source_type: "transaction_unit_manual".into(),
        source_label: "Authorized transaction-unit override".into(),
        price_group_id: None,
        configured_price: None,
        final_unit_price: crate::money::money_string(final_price),
        overridden: true,
        promotion: None,
        discount_entitlement: None,
        net_entitlement: None,
        manual_discount_replacement_reason: None,
    }
}

fn sale_pack_identity(
    identity: serde_json::Value,
    pack: &PackPostingSnapshot,
) -> serde_json::Value {
    let mut identity = merge_pack_identity(identity, pack);
    if let Some(object) = identity.as_object_mut() {
        object.remove("transaction_unit_cost");
        object.insert(
            "transaction_unit_price".into(),
            serde_json::json!(pack.transaction_unit_cost),
        );
    }
    identity
}

async fn pricing_snapshot(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    item_kind: &str,
    item_id: &str,
    final_price: Decimal,
    can_override_price: bool,
) -> Result<PricingSnapshot, AppError> {
    let resolved = resolve_price(tx, party_id, item_kind, item_id).await?;
    let snapshot = snapshot_for_price(&resolved, final_price);
    if snapshot.overridden && !can_override_price {
        return Err(AppError::forbidden());
    }
    Ok(snapshot)
}

async fn snapshot_warranty(
    tx: &mut Transaction<'_, Postgres>,
    device_id: &str,
    sale_document_id: &str,
    policy_id: Option<&str>,
    starts_on: chrono::NaiveDate,
    _actor_id: &str,
) -> Result<(), AppError> {
    let settings = sqlx::query(
        "SELECT warranty_terms_text, warranty_duration_days FROM shop_settings WHERE id = 1",
    )
    .fetch_one(&mut **tx)
    .await?;
    let mut coverage: String = settings.try_get("warranty_terms_text")?;
    let mut duration: Option<i32> = settings.try_get("warranty_duration_days")?;
    let mut used_policy = None;
    if let Some(policy_id) = policy_id {
        let policy = sqlx::query(
            "SELECT id, coverage_text, duration_days, is_active FROM warranty_policies WHERE id = $1",
        )
        .bind(policy_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::validation("warranty policy not found"))?;
        let active: bool = policy.try_get("is_active")?;
        if !active {
            return Err(AppError::validation("warranty policy is inactive"));
        }
        coverage = policy.try_get("coverage_text")?;
        duration = policy.try_get("duration_days")?;
        used_policy = Some(policy.try_get::<String, _>("id")?);
    }
    let (status, ends_on) = if duration.is_some() || !coverage.is_empty() {
        let ends = duration.map(|days| starts_on + chrono::Duration::days(days as i64));
        ("active", ends)
    } else {
        ("none", None)
    };
    sqlx::query(
        "INSERT INTO device_warranties (
            id, device_id, policy_id, sale_document_id, starts_on, ends_on,
            coverage_text, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(new_id())
    .bind(device_id)
    .bind(used_policy)
    .bind(sale_document_id)
    .bind(starts_on)
    .bind(ends_on)
    .bind(coverage)
    .bind(status)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepted_offer_identity_requires_exact_internal_work_and_party() {
        let mut document: super::super::ledger::RenderDocument =
            serde_json::from_str(include_str!("fixtures/render_document_v1.json")).unwrap();
        document.document_id = "accepted-work".into();
        document.document_type = "quotation".into();
        document.party_id = Some("accepted-party".into());
        document.terms.payment_terms_days = Some(30);
        let mut facts = super::super::sales_work::quote_approval::AcceptedQuoteCommercialFacts {
            business_id: "authorized-business".into(),
            quote_id: "accepted-work".into(),
            revision_id: "accepted-revision".into(),
            snapshot_hash: "a".repeat(64),
            render_document: document,
            offered_terms: Some("Delivery after customer confirmation.".into()),
            customer_reference: Some("PO-100".into()),
        };
        let identity =
            accepted_quote_issue_identity(&facts, Some("accepted-work"), Some("accepted-party"))
                .unwrap();
        assert_eq!(identity.issuer, facts.render_document.issuer);
        assert_eq!(identity.customer, facts.render_document.customer);
        assert_eq!(identity.accepted_offer.payment_terms_days, Some(30));
        assert_eq!(identity.accepted_offer.offered_terms, facts.offered_terms);
        assert_eq!(
            identity.accepted_offer.customer_reference,
            facts.customer_reference
        );
        assert!(accepted_quote_issue_identity(&facts, None, Some("accepted-party")).is_err());
        assert!(
            accepted_quote_issue_identity(&facts, Some("another-work"), Some("accepted-party"))
                .is_err()
        );
        assert!(
            accepted_quote_issue_identity(&facts, Some("accepted-work"), Some("another-party"))
                .is_err()
        );
        facts.render_document.tax_applied = true;
        assert!(
            accepted_quote_issue_identity(&facts, Some("accepted-work"), Some("accepted-party"))
                .is_err()
        );
        facts.render_document.tax_applied = false;
        facts.render_document.terms.payment_terms_days = Some(3651);
        assert!(
            accepted_quote_issue_identity(&facts, Some("accepted-work"), Some("accepted-party"))
                .is_err()
        );
    }

    #[test]
    fn internal_allocations_allow_zero_but_not_negative_money() {
        assert_eq!(
            allocated_line_amount(Some("0.00")).unwrap(),
            Some(Decimal::ZERO)
        );
        assert!(allocated_line_amount(Some("-0.01")).is_err());
    }

    #[test]
    fn packed_sale_identity_records_transaction_price_not_cost() {
        let pack = PackPostingSnapshot {
            pack_version_id: "pack-v1".into(),
            pack_key: "pack".into(),
            version: 1,
            name: "Box".into(),
            symbol: "box".into(),
            stock_numerator: "12".into(),
            stock_denominator: "1".into(),
            transaction_quantity: "2.0000".into(),
            transaction_unit_cost: "100.00".into(),
        };
        let identity = sale_pack_identity(serde_json::json!({ "sku": "CABLE" }), &pack);
        assert_eq!(identity["transaction_quantity"], "2.0000");
        assert_eq!(identity["transaction_unit_price"], "100.00");
        assert!(identity.get("transaction_unit_cost").is_none());
    }

    #[test]
    fn sale_presentation_is_trimmed_bounded_and_optional() {
        let mut request: SaleRequest = serde_json::from_value(golden_sale_body()).unwrap();
        assert_eq!(sale_presentation(&request).unwrap(), None);
        request.customer_reference = Some("   ".into());
        request.customer_notes = Some("".into());
        assert_eq!(sale_presentation(&request).unwrap(), None);
        request.customer_reference = Some(" PO-77 ".into());
        request.customer_notes = Some("Line one\nLine two".into());
        assert_eq!(
            sale_presentation(&request).unwrap(),
            Some(SalePresentation {
                customer_reference: Some("PO-77".into()),
                customer_notes: Some("Line one\nLine two".into()),
            })
        );
        for (reference, notes) in [
            ("R".repeat(201), String::new()),
            ("PO\n1".into(), String::new()),
            (String::new(), "N".repeat(2001)),
            (String::new(), "bell\u{7}".into()),
        ] {
            request.customer_reference = Some(reference);
            request.customer_notes = Some(notes);
            assert!(sale_presentation(&request).is_err());
        }
        request.customer_reference = Some("ر".repeat(200));
        request.customer_notes = Some("ن".repeat(2000));
        assert!(sale_presentation(&request).unwrap().is_some());
    }

    #[test]
    fn transaction_unit_price_is_an_authorized_override() {
        let snapshot = transaction_unit_pricing_snapshot(Decimal::new(10000, 2));
        assert_eq!(snapshot.source_type, "transaction_unit_manual");
        assert!(snapshot.overridden);
        assert_eq!(snapshot.final_unit_price, "100.00");
    }

    fn golden_sale_body() -> serde_json::Value {
        serde_json::json!({
            "idempotency_key": "golden-sale", "period_id": "period-1", "party_id": "party-1",
            "memo": "Counter", "discount_amount": "5.00", "warranty_policy_id": null,
            "lines": [
                {"kind": "device", "device_id": "device-1", "unit_price": "300.00"},
                {"kind": "accessory", "variant_id": "variant-1", "quantity": "2", "unit_price": "10.00"},
                {"kind": "service", "service_id": "service-1", "unit_price": "25.00"}
            ],
            "settlements": [
                {"method": "cash", "amount": "100.00"},
                {"method": "on_account", "amount": "240.00"}
            ],
        })
    }

    #[test]
    fn golden_sale_idempotency_hash_is_unchanged() {
        let dated = super::super::transaction_date::DatedRequest::<SaleRequest>::from_value(
            golden_sale_body(),
        )
        .unwrap();
        let legacy = hash_payload(
            &super::super::transaction_date::dated_payload(
                serde_json::to_value(&dated.command).unwrap(),
                &dated.date,
            )
            .unwrap(),
        );
        // Computed from the pre-draft-link formula; must never change.
        const GOLDEN: &str = "7ff0efa7b59fa3f26e49c9e31a242c5ea66dd74f3cbb6f0b317e2c306f95ff23";
        assert_eq!(legacy, GOLDEN);
        assert_eq!(
            sale_payload_hash(&dated.command, &dated.date, None).unwrap(),
            GOLDEN
        );
        let linked =
            super::super::invoice_drafts::DraftLinkedSale::from_value(golden_sale_body()).unwrap();
        assert!(linked.draft.is_none());
        assert_eq!(
            sale_payload_hash(&linked.sale.command, &linked.sale.date, None).unwrap(),
            GOLDEN
        );
        let link = InvoiceDraftLink {
            draft_id: "draft-1".into(),
            draft_version: 3,
        };
        // Absent presentation fields serialize exactly as before.
        let reserialized = serde_json::to_value(&dated.command).unwrap();
        assert!(reserialized.get("customer_reference").is_none());
        assert!(reserialized.get("customer_notes").is_none());
        let mut presented = golden_sale_body();
        presented["customer_reference"] = serde_json::json!("PO-1");
        let presented =
            super::super::transaction_date::DatedRequest::<SaleRequest>::from_value(presented)
                .unwrap();
        assert_ne!(
            sale_payload_hash(&presented.command, &presented.date, None).unwrap(),
            GOLDEN
        );
        let with_link = sale_payload_hash(&dated.command, &dated.date, Some(&link)).unwrap();
        assert_ne!(with_link, GOLDEN);
        let next_version = InvoiceDraftLink {
            draft_version: 4,
            ..link
        };
        assert_ne!(
            sale_payload_hash(&dated.command, &dated.date, Some(&next_version)).unwrap(),
            with_link
        );
    }
}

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
use super::pos_held_carts::{
    HeldCartLink, HeldCartPostingLink, consume_held_cart_tx, lock_held_cart_for_posting_tx,
    validate_link_exclusion,
};
use super::pricing::{PricingSnapshot, lock_pricing_truth, resolve_price, snapshot_for_price};
use super::promotions::{
    DiscountLine, LineDiscount, apply_automatic_promotions, apply_line_discounts,
    apply_manual_discount, commercial_token, record_manual_replacement,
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
    /// Staff per-line discount (QAR money, > 0 and <= line gross) on a direct
    /// invoice line. Omitted when absent so existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_amount: Option<String>,
    /// Alternative to `discount_amount`: a percent (0 < p <= 100, at most two
    /// decimals) the server converts to money with half-away rounding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_percent: Option<String>,
    /// Chosen option ids (migration 0119) on a made-to-order item. The server
    /// prices them; `unit_price` includes them. When present, every required
    /// group of the item must be answered. Omitted when absent so existing
    /// idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    /// A kitchen note on a table-service item, printed on the ticket the
    /// sale posts. Not stored on the sale. Omitted when absent so existing
    /// idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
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
    /// Staff override of the customer's effective payment terms for this
    /// invoice only (0..=3650 days from the invoice business date). Mutually
    /// exclusive with `due_on`; omitted when absent so hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payment_terms_days: Option<i32>,
    /// Staff override as an explicit due date `YYYY-MM-DD` (from the invoice
    /// business date up to 3650 days later).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_on: Option<String>,
    /// Table service (0120): dine in, takeaway or delivery, with the table and
    /// guests. The server adds the order number. Omitted when absent so
    /// existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service: Option<super::sale_service::SaleServiceInput>,
    /// Tips and service charge (0122, owner decision D4). Omitted when absent
    /// so existing idempotency hashes hold.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub charges: Option<super::sale_charges::SaleChargesInput>,
}

/// Trimmed customer-visible presentation; blank values mean none.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SalePresentation {
    pub customer_reference: Option<String>,
    pub customer_notes: Option<String>,
}

/// Trimmed customer-visible text; blank means none. Shared with owner
/// invoice corrections so both write the same bounds.
pub(crate) fn clean_presentation_text(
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
            "The {field} must be at most {max_chars} characters.",
            field = crate::error::field_label(field)
        )));
    }
    Ok(Some(value.to_string()))
}

pub fn sale_presentation(request: &SaleRequest) -> Result<Option<SalePresentation>, AppError> {
    let customer_reference = clean_presentation_text(
        request.customer_reference.as_deref(),
        "customer_reference",
        super::invoice_drafts::MAX_CUSTOMER_REFERENCE_CHARS,
        false,
    )?;
    let customer_notes = clean_presentation_text(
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

/// Staff override of the customer's effective payment terms on one direct
/// invoice, resolved against the invoice business date. `due_on` is always the
/// effective date and `payment_terms_days` the days from the business date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PaymentTermsOverride {
    pub kind: &'static str,
    pub payment_terms_days: i32,
    pub due_on: chrono::NaiveDate,
}

pub const MAX_PAYMENT_TERMS_DAYS: i32 = 3650;

pub fn payment_terms_override(
    request: &SaleRequest,
    business_date: chrono::NaiveDate,
) -> Result<Option<PaymentTermsOverride>, AppError> {
    match (request.payment_terms_days, request.due_on.as_deref()) {
        (None, None) => Ok(None),
        (Some(_), Some(_)) => Err(AppError::validation(
            "Give payment terms or a due date, not both.",
        )),
        (Some(days), None) => {
            if !(0..=MAX_PAYMENT_TERMS_DAYS).contains(&days) {
                return Err(AppError::validation(
                    "Payment terms must be 0 to 3650 days.",
                ));
            }
            Ok(Some(PaymentTermsOverride {
                kind: "payment_terms_days",
                payment_terms_days: days,
                due_on: business_date + chrono::Duration::days(i64::from(days)),
            }))
        }
        (None, Some(text)) => {
            let due_on = chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
                .ok()
                .filter(|date| text.len() == 10 && date.format("%Y-%m-%d").to_string() == text)
                .ok_or_else(|| AppError::validation("Enter the due date as year-month-day."))?;
            let days = (due_on - business_date).num_days();
            if days < 0 {
                return Err(AppError::validation(
                    "The due date cannot be before the invoice date.",
                ));
            }
            if days > i64::from(MAX_PAYMENT_TERMS_DAYS) {
                return Err(AppError::validation(
                    "The due date must be within 3650 days of the invoice date.",
                ));
            }
            Ok(Some(PaymentTermsOverride {
                kind: "due_on",
                payment_terms_days: i32::try_from(days).map_err(|_| AppError::internal())?,
                due_on,
            }))
        }
    }
}

fn has_line_discount_input(line: &SaleLineInput) -> bool {
    line.discount_amount.is_some() || line.discount_percent.is_some()
}

/// Resolves one line's staff discount against its gross amount. A percent is
/// converted deterministically with half-away money rounding at the shop currency scale.
pub fn line_discount(
    line: &SaleLineInput,
    gross: Decimal,
) -> Result<Option<LineDiscount>, AppError> {
    let discount = match (
        line.discount_amount.as_deref(),
        line.discount_percent.as_deref(),
    ) {
        (None, None) => return Ok(None),
        (Some(_), Some(_)) => {
            return Err(AppError::validation(
                "Give a line discount as an amount or a percentage, not both.",
            ));
        }
        (Some(amount), None) => {
            let amount = parse_money(amount).map_err(|_| {
                AppError::validation(format!(
                    "A line discount can have {}.",
                    crate::money::decimal_places_rule()
                ))
            })?;
            if amount <= Decimal::ZERO {
                return Err(AppError::validation(
                    "A line discount must be above zero. Leave it empty for no discount.",
                ));
            }
            LineDiscount {
                amount,
                percent: None,
            }
        }
        (None, Some(percent)) => {
            let percent = crate::money::parse_percent(percent).map_err(|_| {
                AppError::validation(
                    "A line discount percentage can have at most 2 decimal places.",
                )
            })?;
            if percent <= Decimal::ZERO || percent > Decimal::ONE_HUNDRED {
                return Err(AppError::validation(
                    "A line discount percentage must be above 0 and at most 100.",
                ));
            }
            let amount = crate::money::checked_percent_amount(gross, percent)
                .ok_or_else(|| AppError::validation("A line amount is too large."))?;
            if amount <= Decimal::ZERO {
                return Err(AppError::validation(
                    "That discount is too small to change this line.",
                ));
            }
            LineDiscount {
                amount,
                percent: Some(percent),
            }
        }
    };
    if discount.amount > gross {
        return Err(AppError::validation(
            "Line discount cannot exceed the line amount.",
        ));
    }
    Ok(Some(discount))
}

#[expect(
    clippy::large_enum_variant,
    reason = "a short-lived list of a few lines per sale; boxing would add an allocation per line for no gain"
)]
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
        /// Made to order (migration 0118): no stock moves and no cost posts.
        made_to_order: bool,
        /// Chosen options frozen on the line (migration 0119).
        options: Option<super::item_options::ResolvedOptions>,
        /// What a made-to-order line's recipe and options use (0124), in
        /// ingredient order; `None` when it has neither.
        recipe: Option<Vec<super::recipes::RecipeUse>>,
    },
    Service {
        service_id: String,
        quantity: Decimal,
        unit_price: Decimal,
        line_amount: Decimal,
        pricing: PricingSnapshot,
    },
}

/// What the lines planned so far take of one variant's stock: counted lines
/// of it and what recipes use of it. Made-to-order lines hold no stock.
fn planned_stock_take(prepared: &[PreparedSaleLine], variant_id: &str) -> Decimal {
    prepared
        .iter()
        .map(|line| match line {
            PreparedSaleLine::Accessory {
                variant_id: other,
                quantity,
                made_to_order: false,
                ..
            } if other == variant_id => *quantity,
            PreparedSaleLine::Accessory {
                recipe: Some(uses), ..
            } => uses
                .iter()
                .filter(|use_| use_.variant_id == variant_id)
                .map(|use_| use_.used)
                .sum(),
            _ => Decimal::ZERO,
        })
        .sum()
}

#[cfg(test)]
pub async fn post_sale(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    request: SaleRequest,
) -> Result<DocumentView, AppError> {
    post_sale_authorized(pool, actor_id, can_override_price, false, request).await
}

#[cfg(test)]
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

#[cfg(test)]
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
    sale_payload_hash_with_links(request, date_input, draft, None)
}

pub fn sale_payload_hash_with_links(
    request: &SaleRequest,
    date_input: &super::transaction_date::DateInput,
    draft: Option<&InvoiceDraftLink>,
    held_cart: Option<&HeldCartLink>,
) -> Result<String, AppError> {
    validate_link_exclusion(held_cart, draft)?;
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
    if let Some(link) = held_cart {
        let object = payload.as_object_mut().ok_or_else(AppError::internal)?;
        object.insert("held_cart_id".into(), serde_json::json!(link.held_cart_id));
        object.insert(
            "held_cart_version".into(),
            serde_json::json!(link.held_cart_version),
        );
    }
    Ok(hash_payload(&payload))
}

/// Direct sale, optionally posting an invoice draft. Order: idempotency lock
/// (an exact replay returns the same document before any draft check), then
/// the draft row lock with visibility/open/version checks, then date admission
/// and the full sale revalidation, then the draft consume CAS, all in one
/// transaction. Any failure rolls back and leaves the draft open.
#[cfg(test)]
pub async fn post_sale_authorized_dated_with_draft(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
    date_input: super::transaction_date::DateInput,
    draft: Option<DraftPostingLink>,
) -> Result<DocumentView, AppError> {
    post_sale_authorized_command(
        pool,
        actor_id,
        can_override_price,
        can_override_credit,
        SaleCommand {
            request,
            date_input,
            draft,
            held_cart: None,
        },
    )
    .await
}

/// Links carry only identity/version and trusted actor scope. Submitted sale
/// facts go through the existing complete posting validation unchanged.
pub struct SaleCommand {
    pub request: SaleRequest,
    pub date_input: super::transaction_date::DateInput,
    pub draft: Option<DraftPostingLink>,
    pub held_cart: Option<HeldCartPostingLink>,
}

pub async fn post_sale_authorized_command(
    pool: &PgPool,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    command: SaleCommand,
) -> Result<DocumentView, AppError> {
    let SaleCommand {
        request,
        date_input,
        draft,
        held_cart,
    } = command;
    validate_link_exclusion(
        held_cart.as_ref().map(|posting| &posting.link),
        draft.as_ref().map(|posting| &posting.link),
    )?;
    require_idempotency_key(&request.idempotency_key)?;
    if request
        .lines
        .iter()
        .any(|line| line.line_amount_override.is_some())
    {
        return Err(AppError::forbidden());
    }
    let hash = match held_cart.as_ref() {
        Some(posting) => {
            sale_payload_hash_with_links(&request, &date_input, None, Some(&posting.link))?
        }
        None => sale_payload_hash(
            &request,
            &date_input,
            draft.as_ref().map(|posting| &posting.link),
        )?,
    };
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
    let mut held_order = None;
    if let Some(posting) = held_cart.as_ref() {
        lock_held_cart_for_posting_tx(&mut tx, actor_id, posting).await?;
        held_order =
            Some(super::kitchen::held_order_tx(&mut tx, &posting.link.held_cart_id).await?);
    }
    let date_context = super::transaction_date::admit(&mut tx, actor_id, &date_input, true).await?;
    if date_context.is_historical {
        super::transaction_date::historical_tenders(&request.settlements, true)?;
    }
    let view = post_sale_tx_inner(
        &mut tx,
        actor_id,
        can_override_price,
        can_override_credit,
        request,
        None,
        None,
        Some(hash),
        true,
        true,
        None,
        held_order.as_ref(),
    )
    .await?;
    // A draft may freeze a title and look (0136); the reply then shows the
    // render document as it will seal.
    let view = match draft.as_ref() {
        Some(posting) => {
            consume_draft_tx(&mut tx, actor_id, &posting.link, &view.id).await?;
            super::ledger::load_document(&mut tx, &view.id).await?
        }
        None => view,
    };
    if let Some(posting) = held_cart.as_ref() {
        consume_held_cart_tx(&mut tx, actor_id, &posting.link, &view.id).await?;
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
    post_sale_tx_inner(
        tx,
        actor_id,
        can_override_price,
        can_override_credit,
        request,
        preset_document_id,
        linked_document_id,
        payload_hash,
        write_idempotency,
        apply_promotions,
        reservation_owner,
        None,
    )
    .await
}

/// The posting itself. `held_order` is the held order being completed, whose
/// order number (taken at its first kitchen send) the sale keeps and whose
/// kitchen tickets decide what the kitchen still needs.
#[allow(clippy::too_many_arguments)]
async fn post_sale_tx_inner(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    can_override_price: bool,
    can_override_credit: bool,
    request: SaleRequest,
    preset_document_id: Option<String>,
    linked_document_id: Option<String>,
    payload_hash: Option<String>,
    write_idempotency: bool,
    apply_promotions: bool,
    reservation_owner: Option<&str>,
    held_order: Option<&super::kitchen::HeldOrder>,
) -> Result<DocumentView, AppError> {
    super::transaction_date::require(tx).await?;
    super::ledger::check_posting_memo(request.memo.as_deref())?;
    // Accepted-order fulfillment carries the accepted offer's own reference;
    // presentation is only for direct sales.
    if reservation_owner.is_some()
        && (request.customer_reference.is_some() || request.customer_notes.is_some())
    {
        return Err(AppError::validation(
            "A customer reference and notes can only be added to a direct sale.",
        ));
    }
    let presentation = sale_presentation(&request)?;
    // Café order facts belong to a direct table-service sale.
    let mut service = request
        .service
        .as_ref()
        .map(super::sale_service::clean_sale_service)
        .transpose()?;
    // A held order already sent to the kitchen keeps its number and facts,
    // even when tables were turned off before it was paid.
    let kitchen_order = service.is_none() && held_order.is_some_and(|held| held.service.is_some());
    if kitchen_order {
        service = held_order.and_then(|held| held.service.clone());
    }
    super::kitchen::check_sale_line_notes(&request.lines, service.is_some())?;
    let kitchen_items = if service.is_some() {
        super::kitchen::sale_kitchen_items(&request.lines)
    } else {
        Vec::new()
    };
    if service.is_some() {
        if reservation_owner.is_some() {
            return Err(AppError::validation(
                "Order facts can only be added to a direct sale.",
            ));
        }
        if !kitchen_order {
            super::sale_service::require_table_service_tx(tx).await?;
        }
    }
    // A delivery channel (0125) must be on, and an app that pays as a
    // customer takes the sale as that customer.
    let channel = match service.as_ref().and_then(|s| s.channel_id.as_deref()) {
        Some(channel_id) => {
            let channel = super::sales_channels::sale_channel_tx(tx, channel_id).await?;
            if let Some(customer_id) = channel.customer_id.as_deref()
                && request.party_id.as_deref() != Some(customer_id)
            {
                return Err(AppError::validation(format!(
                    "A {} order is sold to its customer. Choose that customer, or another channel.",
                    channel.name
                )));
            }
            Some(channel)
        }
        None => None,
    };
    // Accepted offers carry their own terms and frozen prices/discounts, and
    // internal allocations are never discounted again.
    if reservation_owner.is_some()
        && (request.payment_terms_days.is_some() || request.due_on.is_some())
    {
        return Err(AppError::validation(
            "Payment terms and due dates can only be set on an invoice.",
        ));
    }
    if request.lines.iter().any(|line| {
        has_line_discount_input(line)
            && (reservation_owner.is_some() || line.line_amount_override.is_some())
    }) {
        return Err(AppError::validation(
            "Line discounts can only be used on invoice lines.",
        ));
    }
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
    let terms_override = payment_terms_override(&request, date_context.transaction_date)?;
    if date_context.is_historical {
        let configured: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM promotions)")
            .fetch_one(&mut **tx)
            .await?;
        if configured || reservation_owner.is_some() {
            return Err(AppError::new(
                axum::http::StatusCode::BAD_REQUEST,
                "transaction_date_unsupported",
                "Promotions and accepted orders cannot be used on a back-dated sale.",
            ));
        }
        if request.lines.iter().any(|line| line.kind == "device") {
            let (offered,coverage,duration): (bool,String,Option<i32>) = sqlx::query_as("SELECT capability_warranties,warranty_terms_text,warranty_duration_days FROM shop_settings WHERE id=1 FOR SHARE")
                .fetch_one(&mut **tx).await?;
            if offered
                && (request.warranty_policy_id.is_some()
                    || !coverage.is_empty()
                    || duration.is_some())
            {
                return Err(AppError::new(
                    axum::http::StatusCode::BAD_REQUEST,
                    "transaction_date_unsupported",
                    "Warranty cannot be added to a back-dated sale.",
                ));
            }
        }
    }

    if request.lines.is_empty() {
        return Err(AppError::validation("Add at least one item to the sale."));
    }
    super::ledger::document_snapshot::ensure_document_line_count(request.lines.len())?;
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
    // The same item may sit on two lines only with different options.
    let accessory_keys: Vec<String> = request
        .lines
        .iter()
        .filter(|line| line.kind == "accessory")
        .filter_map(|line| {
            let variant_id = line.variant_id.as_deref()?;
            let options = line.options.as_deref().unwrap_or_default();
            Some(if options.is_empty() {
                variant_id.to_string()
            } else {
                format!("{variant_id}|{}", super::item_options::options_key(options))
            })
        })
        .collect();
    reject_duplicate_values(accessory_keys.iter().map(String::as_str), "variant_id")?;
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
    if terms_override.is_some() && !is_customer {
        return Err(AppError::validation(
            "Choose a customer to change the payment terms.",
        ));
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
                    .ok_or_else(|| AppError::validation("Choose a device."))?;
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
                .ok_or_else(|| AppError::not_found("Device not found."))?;
                let status: String = row.try_get("status")?;
                if status != "available" {
                    return Err(AppError::conflict("Device is not available for sale."));
                }
                // R1=A: direct sales respect other orders' device holds;
                // fulfillment excludes only its own order (consumed below).
                super::reservations::check_device_atp(tx, device_id, reservation_owner).await?;
                let variant_id: String = row.try_get("variant_id")?;
                super::transaction_date::reject_historical_lot(tx, &variant_id).await?;
                let cost: Decimal = row.try_get("current_cost")?;
                let device_location_id: String = row.try_get("location_id")?;
                if device_location_id != location_id {
                    return Err(AppError::conflict("This device is not at this location."));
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
                    .ok_or_else(|| AppError::validation("Choose an item."))?;
                let (tracking, _, _) = lock_variant(tx, variant_id).await?;
                super::transaction_date::reject_historical_lot(tx, variant_id).await?;
                if tracking != "quantity" {
                    return Err(AppError::validation(
                        "This item is not an accessory counted by quantity.",
                    ));
                }
                // Staff mark a menu product sold out for the rest of the day.
                let menu = sqlx::query(
                    "SELECT p.sold_out, v.stock_mode = 'made_to_order' AS made_to_order,
                            COALESCE(v.reference_cost, 0) AS standard_cost
                     FROM variants v JOIN products p ON p.id = v.product_id
                     WHERE v.id = $1",
                )
                .bind(variant_id)
                .fetch_one(&mut **tx)
                .await?;
                if menu.try_get::<bool, _>("sold_out")? {
                    return Err(AppError::validation("This item is sold out."));
                }
                let made_to_order: bool = menu.try_get("made_to_order")?;
                let chosen = line.options.as_deref().unwrap_or_default();
                if line.options.is_some()
                    && (!made_to_order
                        || line.pack_version_id.is_some()
                        || line.line_amount_override.is_some())
                {
                    return Err(AppError::validation(
                        "Options are for made-to-order items sold one by one.",
                    ));
                }
                let options = if line.options.is_some() {
                    super::item_options::resolve_line_options(tx, variant_id, chosen).await?
                } else {
                    None
                };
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
                    pricing_snapshot_with_options(
                        tx,
                        party_id.as_deref(),
                        "variant",
                        variant_id,
                        unit_price,
                        can_override_price,
                        options.as_ref().map(|chosen| chosen.unit_total),
                    )
                    .await?
                };
                let amount = allocated_line_amount(line.line_amount_override.as_deref())?
                    .unwrap_or(resolved.line_amount);
                if made_to_order {
                    // D1: made when sold, so the item itself holds no stock.
                    // Without a recipe the standard cost is kept on the line
                    // for margin reports and never posted. With a recipe or
                    // option ingredients (0124) each ingredient is issued at
                    // its moving average and the line's cost is what posted.
                    let mut per_unit = super::recipes::per_unit_ingredients(tx, variant_id).await?;
                    if let Some(chosen) = &options {
                        for (ingredient, quantity) in &chosen.ingredients {
                            *per_unit.entry(ingredient.clone()).or_insert(Decimal::ZERO) +=
                                *quantity;
                        }
                    }
                    let (unit_cost, cogs, recipe) = if per_unit.is_empty() {
                        (menu.try_get("standard_cost")?, Decimal::ZERO, None)
                    } else {
                        let uses = super::recipes::plan_recipe_use(
                            tx,
                            &location_id,
                            &per_unit,
                            qty,
                            reservation_owner,
                            &mut accessory_remaining,
                            |ingredient| planned_stock_take(&prepared, ingredient),
                        )
                        .await?;
                        let cogs: Decimal = uses.iter().map(|use_| use_.value).sum();
                        (round_money(cogs / qty), cogs, Some(uses))
                    };
                    if cogs > Decimal::ZERO {
                        let cogs_acct = chart_account(&chart, "cogs_accessory")?;
                        let inv = chart_account(&chart, "inventory_accessory")?;
                        gl.push(debit(cogs_acct, cogs, None, "recipe cogs"));
                        gl.push(credit(inv, cogs, None, "recipe cogs"));
                    }
                    gross += amount;
                    prepared.push(PreparedSaleLine::Accessory {
                        variant_id: variant_id.to_string(),
                        quantity: qty,
                        unit_price: round_money(amount / qty),
                        line_amount: amount,
                        unit_cost,
                        cogs_value: cogs,
                        pack: resolved.pack,
                        pricing,
                        made_to_order: true,
                        options,
                        recipe,
                    });
                    continue;
                }
                let (on_hand, on_hand_value, avg) =
                    if let Some(remaining) = accessory_remaining.get(variant_id) {
                        *remaining
                    } else {
                        accessory_on_hand(tx, variant_id, &location_id).await?
                    };
                if qty > on_hand {
                    return Err(AppError::conflict("Not enough stock of this accessory."));
                }
                // R1=A: quantity takes respect other orders' holds (ATP).
                // Fulfillment excludes its own order; its holds are
                // consumed atomically with this posting.
                {
                    let already = planned_stock_take(&prepared, variant_id);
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
                        let already = planned_stock_take(&prepared, variant_id);
                        let reserved = super::reservations::active_reserved_quantity_excluding(
                            tx,
                            variant_id,
                            &location_id,
                            reservation_owner,
                        )
                        .await?;
                        if qty + already > sellable - reserved {
                            return Err(AppError::conflict(
                                "Not enough sellable stock in batches. Expired stock and stock on hold cannot be sold.",
                            ));
                        }
                    }
                }
                let cogs = accessory_issue_value(qty, on_hand, on_hand_value, avg)
                    .map_err(|_| AppError::conflict("Not enough stock of this accessory."))?;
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
                    made_to_order: false,
                    options: None,
                    recipe: None,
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
                    .ok_or_else(|| AppError::validation("Choose a service."))?;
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
                let amount = match allocated_line_amount(line.line_amount_override.as_deref())? {
                    Some(amount) => amount,
                    None => crate::money::checked_line_amount(qty, unit_price)
                        .ok_or_else(|| AppError::validation("A line amount is too large."))?,
                };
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
                    "Each line must be a device, an accessory or a service.",
                ));
            }
        }
    }

    let discount_lines = prepared_discount_lines(&prepared)?;
    let line_discounts = request
        .lines
        .iter()
        .zip(&discount_lines)
        .map(|(line, prepared)| line_discount(line, prepared.gross))
        .collect::<Result<Vec<_>, AppError>>()?;
    let has_line_discounts = line_discounts.iter().any(Option::is_some);
    let mut line_pricing = prepared_pricing(&prepared);
    // Any staff line discount replaces automatic promotions for the whole
    // invoice (owner decision, round 2): promotions are not evaluated and no
    // promotion preview token is required or checked.
    let evaluate_promotions = apply_promotions && !has_line_discounts;
    let automatic_discount = if evaluate_promotions {
        apply_automatic_promotions(tx, party_id.as_deref(), &discount_lines, &mut line_pricing)
            .await?
    } else {
        Decimal::ZERO
    };
    if evaluate_promotions {
        let expected = commercial_token(party_id.as_deref(), &discount_lines, &line_pricing);
        match request.promotion_preview_token.as_deref() {
            Some(supplied) => {
                if supplied != expected {
                    return Err(AppError::conflict(
                        "The discounts changed. Review them and try again.",
                    ));
                }
            }
            None => {
                if automatic_discount > Decimal::ZERO {
                    return Err(AppError::conflict(
                        "Review the discounts again and try again.",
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
                AppError::validation(
                    "Give a reason for replacing the promotion with a manual discount.",
                )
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
                    "A discount reason needs a manual discount.",
                ));
            }
            automatic_discount
        }
    } else {
        if replacement_reason.is_some() {
            return Err(AppError::validation(
                "A discount reason is only needed when replacing a promotion.",
            ));
        }
        if has_line_discounts {
            apply_line_discounts(
                &discount_lines,
                &mut line_pricing,
                &line_discounts,
                requested_discount,
            )?
        } else {
            apply_manual_discount(&discount_lines, &mut line_pricing, requested_discount, None)?;
            requested_discount
        }
    };
    if discount > gross {
        return Err(AppError::validation("Discount cannot exceed sale total."));
    }
    if date_context.is_historical {
        for pricing in &mut line_pricing {
            pricing.source_type = "historical_explicit".into();
            pricing.source_label = "Entered historical price; current policy checked".into();
        }
    }
    apply_pricing(&mut prepared, line_pricing)?;
    let net = gross - discount;
    let charges = super::sale_charges::price_sale_charges_tx(
        tx,
        request.charges.as_ref(),
        service.as_ref(),
        net,
        reservation_owner.is_none(),
    )
    .await?;
    if settlements_total(&settlements) != net + charges.total() {
        return Err(AppError::validation(
            "The payments must add up to the sale total.",
        ));
    }
    let (pay_lines, on_account) =
        settlement_gl_lines_from_chart(&chart, &settlements, party_id.as_deref(), true, "ar")?;
    if on_account > Decimal::ZERO && (party_id.is_none() || !is_customer) {
        return Err(AppError::validation(
            "Choose a customer to put this sale on account.",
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
                "A credit limit reason is only needed when part of the sale is on account.",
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
    if let Some((amount, _)) = charges.service_charge {
        let income = chart_account(&chart, "revenue_service_charge")?;
        gl.push(credit(income, amount, None, "service_charge"));
    }
    if let Some(tip) = charges.tip {
        let owed = chart_account(&chart, "tips_payable")?;
        gl.push(credit(owed, tip, None, "tip"));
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
                made_to_order,
                options,
                recipe,
            } => {
                if !*made_to_order {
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
                }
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
                if *made_to_order {
                    // Frozen on the line: a later return of it restocks
                    // nothing, whatever the item's mode is by then.
                    sqlx::query(
                        "UPDATE document_lines
                         SET identity_snapshot = identity_snapshot || '{\"made_to_order\": true}'::jsonb
                         WHERE document_id = $1 AND line_no = $2",
                    )
                    .bind(&posted.document_id)
                    .bind(line_no)
                    .execute(&mut **tx)
                    .await?;
                }
                if let Some(uses) = recipe {
                    // Issued in the order they were planned, so each take
                    // matches the running average its value came from.
                    for use_ in uses.iter().filter(|use_| use_.used > Decimal::ZERO) {
                        issue_accessory(
                            tx,
                            posted.posted_at,
                            &use_.variant_id,
                            use_.used,
                            use_.unit_cost,
                            use_.value,
                            "recipe_use",
                            &posted.document_id,
                            &posted.journal_id,
                            actor_id,
                            &location_id,
                            "captured_current_shop",
                        )
                        .await?;
                        super::lots::consume_fefo(
                            tx,
                            &use_.variant_id,
                            &location_id,
                            use_.used,
                            "recipe_use",
                            Some(&posted.document_id),
                            None,
                            actor_id,
                        )
                        .await?;
                    }
                    // Frozen: later recipe changes never alter this sale.
                    let frozen: Vec<serde_json::Value> =
                        uses.iter().map(super::recipes::RecipeUse::frozen).collect();
                    sqlx::query(
                        "UPDATE document_lines
                         SET identity_snapshot = COALESCE(identity_snapshot, '{}'::jsonb)
                             || jsonb_build_object('recipe', $3::jsonb)
                         WHERE document_id = $1 AND line_no = $2",
                    )
                    .bind(&posted.document_id)
                    .bind(line_no)
                    .bind(serde_json::Value::Array(frozen))
                    .execute(&mut **tx)
                    .await?;
                }
                if let Some(options) = options {
                    // D3: the choices, their names and prices as sold, and
                    // the key a return of this line names.
                    sqlx::query(
                        "UPDATE document_lines
                         SET identity_snapshot = COALESCE(identity_snapshot, '{}'::jsonb)
                             || jsonb_build_object('options', $3::jsonb, 'options_key', $4::text)
                         WHERE document_id = $1 AND line_no = $2",
                    )
                    .bind(&posted.document_id)
                    .bind(line_no)
                    .bind(&options.frozen)
                    .bind(&options.key)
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
    super::sale_charges::insert_charge_lines_tx(tx, &posted.document_id, line_no, &charges).await?;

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
        } else if let Some(terms) = terms_override.as_ref() {
            super::subledger::insert_entry_with_invoice_override(
                tx,
                party,
                &posted.document_id,
                &posted.journal_id,
                on_account,
                terms.payment_terms_days,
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

    if let Some(terms) = terms_override.as_ref() {
        record_payment_terms_override(
            tx,
            actor_id,
            &posted.document_id,
            party_id.as_deref().ok_or_else(AppError::internal)?,
            terms,
            on_account,
        )
        .await?;
    }
    if has_line_discounts {
        record_line_discounts(tx, actor_id, &posted.document_id, &line_discounts).await?;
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
    if let Some(service) = service.as_ref() {
        let order_number = super::sale_service::capture_sale_service_tx(
            tx,
            &posted.document_id,
            date_context.transaction_date,
            service,
            held_order.and_then(|held| held.number),
        )
        .await?;
        super::kitchen::sale_tickets_tx(
            tx,
            actor_id,
            &posted.document_id,
            held_order.map(|held| held.held_cart_id.as_str()),
            order_number,
            service,
            party_id.as_deref(),
            &kitchen_items,
        )
        .await?;
    }
    if let Some(channel) = channel.as_ref() {
        super::sales_channels::capture_sale_channel_tx(tx, &posted.document_id, channel).await?;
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

/// Captures the immutable override (read by the render builder, so even a
/// fully paid invoice shows the agreed due date) and audits it with the
/// customer's effective terms it replaced. Runs before the deferred seal.
async fn record_payment_terms_override(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    document_id: &str,
    party_id: &str,
    terms: &PaymentTermsOverride,
    on_account: Decimal,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO document_payment_terms_overrides
            (document_id, override_kind, payment_terms_days, due_on, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(document_id)
    .bind(terms.kind)
    .bind(terms.payment_terms_days)
    .bind(terms.due_on)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    let effective: Option<i32> = sqlx::query_scalar(
        "SELECT COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
         FROM parties p LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id
         WHERE p.id = $1",
    )
    .bind(party_id)
    .fetch_optional(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES($1,$2,'sale.payment_terms_override','document',$3,$4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(document_id)
    .bind(serde_json::json!({
        "override_kind": terms.kind,
        "payment_terms_days": terms.payment_terms_days,
        "due_on": terms.due_on.to_string(),
        "customer_effective_terms_days": effective,
        "on_account_amount": crate::money::money_string(on_account),
    }))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Staff line discounts need no reason (owner decision); the actor and every
/// discounted line are audited, together with the fact that automatic
/// promotions were not evaluated for this invoice.
async fn record_line_discounts(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    document_id: &str,
    line_discounts: &[Option<LineDiscount>],
) -> Result<(), AppError> {
    let lines: Vec<serde_json::Value> = line_discounts
        .iter()
        .enumerate()
        .filter_map(|(index, discount)| {
            discount.as_ref().map(|discount| {
                serde_json::json!({
                    "line_no": index + 1,
                    "discount_amount": crate::money::money_string(discount.amount),
                    "discount_percent": discount.percent.map(crate::money::percent_string),
                })
            })
        })
        .collect();
    let total: Decimal = line_discounts
        .iter()
        .flatten()
        .map(|discount| discount.amount)
        .sum();
    sqlx::query(
        "INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload)
         VALUES($1,$2,'sale.line_discounts','document',$3,$4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(document_id)
    .bind(serde_json::json!({
        "lines": lines,
        "total_line_discount": crate::money::money_string(total),
        "automatic_promotions_evaluated": false,
    }))
    .execute(&mut **tx)
    .await?;
    Ok(())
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
        || document.currency != crate::money::book_currency()
        || document.tax_applied
        || document.identity_provenance != IdentityProvenance::RecordedAtIssue
        || document
            .terms
            .payment_terms_days
            .is_some_and(|days| !(0..=3650).contains(&days))
    {
        return Err(AppError::conflict(
            "The accepted quote does not match this pickup or delivery.",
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
            "The discount reason must be 1 to 500 characters.",
        ));
    }
    Ok(Some(value.to_owned()))
}

fn allocated_line_amount(value: Option<&str>) -> Result<Option<Decimal>, AppError> {
    value
        .map(|value| {
            let amount = parse_money(value)
                .map_err(|_| AppError::validation("Enter a valid line price."))?;
            if amount < Decimal::ZERO {
                return Err(AppError::validation("A line price cannot be below zero."));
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
        line_discount_amount: None,
        line_discount_percent: None,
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
    pricing_snapshot_with_options(
        tx,
        party_id,
        item_kind,
        item_id,
        final_price,
        can_override_price,
        None,
    )
    .await
}

/// As [`pricing_snapshot`], with the chosen options' total added to the
/// configured price: a cashier who charges the item and its options as the
/// menu prices them overrides nothing.
async fn pricing_snapshot_with_options(
    tx: &mut Transaction<'_, Postgres>,
    party_id: Option<&str>,
    item_kind: &str,
    item_id: &str,
    final_price: Decimal,
    can_override_price: bool,
    options_total: Option<Decimal>,
) -> Result<PricingSnapshot, AppError> {
    let mut resolved = resolve_price(tx, party_id, item_kind, item_id).await?;
    if let Some(extra) = options_total
        && let Some(configured) = resolved.price.as_deref()
    {
        let configured = crate::money::parse_money(configured)
            .map_err(|_| AppError::validation("This item's price cannot be read."))?;
        resolved.price = Some(crate::money::money_string(configured + extra));
    }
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
        "SELECT capability_warranties, warranty_terms_text, warranty_duration_days
         FROM shop_settings WHERE id = 1",
    )
    .fetch_one(&mut **tx)
    .await?;
    // With warranties turned off the device is sold without one, whatever an
    // older cart or draft asked for. No start date either, so the invoice's
    // date is not held by a warranty it does not have.
    let offered: bool = settings.try_get("capability_warranties")?;
    let mut coverage = String::new();
    let mut duration: Option<i32> = None;
    if offered {
        coverage = settings.try_get("warranty_terms_text")?;
        duration = settings.try_get("warranty_duration_days")?;
    }
    let mut used_policy = None;
    if let Some(policy_id) = policy_id.filter(|_| offered) {
        let policy = sqlx::query(
            "SELECT id, coverage_text, duration_days, is_active FROM warranty_policies WHERE id = $1",
        )
        .bind(policy_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::validation("Warranty not found."))?;
        let active: bool = policy.try_get("is_active")?;
        if !active {
            return Err(AppError::validation("This warranty is not active."));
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
    .bind(offered.then_some(starts_on))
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

    fn date(text: &str) -> chrono::NaiveDate {
        chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn payment_terms_override_resolves_days_or_due_date_from_the_invoice_date() {
        let mut request: SaleRequest = serde_json::from_value(golden_sale_body()).unwrap();
        let today = date("2026-10-08");
        assert_eq!(payment_terms_override(&request, today).unwrap(), None);
        request.payment_terms_days = Some(45);
        assert_eq!(
            payment_terms_override(&request, today).unwrap(),
            Some(PaymentTermsOverride {
                kind: "payment_terms_days",
                payment_terms_days: 45,
                due_on: date("2026-11-22"),
            })
        );
        request.payment_terms_days = Some(0);
        assert_eq!(
            payment_terms_override(&request, today)
                .unwrap()
                .unwrap()
                .due_on,
            today
        );
        for days in [-1, 3651] {
            request.payment_terms_days = Some(days);
            assert!(payment_terms_override(&request, today).is_err(), "{days}");
        }
        request.payment_terms_days = Some(3650);
        assert!(payment_terms_override(&request, today).is_ok());
        request.payment_terms_days = None;
        request.due_on = Some("2026-12-31".into());
        assert_eq!(
            payment_terms_override(&request, today).unwrap(),
            Some(PaymentTermsOverride {
                kind: "due_on",
                payment_terms_days: 84,
                due_on: date("2026-12-31"),
            })
        );
        request.due_on = Some("2026-10-08".into());
        assert_eq!(
            payment_terms_override(&request, today)
                .unwrap()
                .unwrap()
                .payment_terms_days,
            0
        );
        // A backdated invoice measures from its own business date.
        request.due_on = Some("2026-10-01".into());
        assert!(payment_terms_override(&request, today).is_err());
        assert_eq!(
            payment_terms_override(&request, date("2026-09-01"))
                .unwrap()
                .unwrap()
                .payment_terms_days,
            30
        );
        for bad in ["2026-10-7", "2026-02-30", "08/10/2026", "2036-10-06", ""] {
            request.due_on = Some(bad.into());
            assert!(payment_terms_override(&request, today).is_err(), "{bad}");
        }
        request.due_on = Some("2036-10-05".into());
        assert_eq!(
            payment_terms_override(&request, today)
                .unwrap()
                .unwrap()
                .payment_terms_days,
            3650
        );
        request.payment_terms_days = Some(30);
        assert!(payment_terms_override(&request, today).is_err());
    }

    fn discount_line(amount: Option<&str>, percent: Option<&str>) -> SaleLineInput {
        SaleLineInput {
            kind: "service".into(),
            device_id: None,
            variant_id: None,
            service_id: Some("service-1".into()),
            quantity: None,
            unit_price: "10.00".into(),
            pack_version_id: None,
            line_amount_override: None,
            discount_amount: amount.map(str::to_owned),
            discount_percent: percent.map(str::to_owned),
            options: None,
            note: None,
        }
    }

    #[test]
    fn line_discount_converts_percent_with_half_away_rounding_and_caps_at_gross() {
        let gross = Decimal::new(3333, 2); // 33.33
        assert_eq!(
            line_discount(&discount_line(None, None), gross).unwrap(),
            None
        );
        assert_eq!(
            line_discount(&discount_line(Some("5.00"), None), gross).unwrap(),
            Some(LineDiscount {
                amount: Decimal::new(500, 2),
                percent: None
            })
        );
        // 33.33 x 15% = 4.9995 -> 5.00 (half away from zero at scale 2).
        assert_eq!(
            line_discount(&discount_line(None, Some("15")), gross).unwrap(),
            Some(LineDiscount {
                amount: Decimal::new(500, 2),
                percent: Some(Decimal::new(15, 0))
            })
        );
        // 0.05 x 10% = 0.005 -> 0.01; 0.04 x 10% = 0.004 -> 0.00 is rejected.
        assert_eq!(
            line_discount(&discount_line(None, Some("10")), Decimal::new(5, 2))
                .unwrap()
                .unwrap()
                .amount,
            Decimal::new(1, 2)
        );
        assert!(line_discount(&discount_line(None, Some("10")), Decimal::new(4, 2)).is_err());
        assert_eq!(
            line_discount(&discount_line(None, Some("100")), gross)
                .unwrap()
                .unwrap()
                .amount,
            gross
        );
        assert_eq!(
            line_discount(&discount_line(Some("33.33"), None), gross)
                .unwrap()
                .unwrap()
                .amount,
            gross
        );
        for (amount, percent) in [
            (Some("33.34"), None),
            (Some("0.00"), None),
            (Some("-1.00"), None),
            (Some("1.005"), None),
            (Some("abc"), None),
            (None, Some("0")),
            (None, Some("100.01")),
            (None, Some("12.345")),
            (Some("1.00"), Some("10")),
        ] {
            assert!(
                line_discount(&discount_line(amount, percent), gross).is_err(),
                "{amount:?} {percent:?}"
            );
        }
    }

    #[test]
    fn new_sale_fields_keep_the_golden_hash_when_absent() {
        let dated = super::super::transaction_date::DatedRequest::<SaleRequest>::from_value(
            golden_sale_body(),
        )
        .unwrap();
        let value = serde_json::to_value(&dated.command).unwrap();
        assert!(value.get("payment_terms_days").is_none());
        assert!(value.get("due_on").is_none());
        for line in value["lines"].as_array().unwrap() {
            assert!(line.get("discount_amount").is_none());
            assert!(line.get("discount_percent").is_none());
        }
        let golden = sale_payload_hash(&dated.command, &dated.date, None).unwrap();
        let mut termed = golden_sale_body();
        termed["payment_terms_days"] = serde_json::json!(30);
        let termed =
            super::super::transaction_date::DatedRequest::<SaleRequest>::from_value(termed)
                .unwrap();
        assert_ne!(
            sale_payload_hash(&termed.command, &termed.date, None).unwrap(),
            golden
        );
        let mut discounted = golden_sale_body();
        discounted["lines"][2]["discount_percent"] = serde_json::json!("10");
        let discounted =
            super::super::transaction_date::DatedRequest::<SaleRequest>::from_value(discounted)
                .unwrap();
        assert_ne!(
            sale_payload_hash(&discounted.command, &discounted.date, None).unwrap(),
            golden
        );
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
    #[test]
    fn sale_hash_preserves_unlinked_golden() {
        let linked =
            super::super::pos_held_carts::HeldLinkedSale::from_value(golden_sale_body()).unwrap();
        const GOLDEN: &str = "7ff0efa7b59fa3f26e49c9e31a242c5ea66dd74f3cbb6f0b317e2c306f95ff23";
        assert_eq!(
            sale_payload_hash_with_links(&linked.sale.command, &linked.sale.date, None, None)
                .unwrap(),
            GOLDEN
        );
        let held = HeldCartLink {
            held_cart_id: "held-1".into(),
            held_cart_version: 1,
        };
        let hash = sale_payload_hash_with_links(
            &linked.sale.command,
            &linked.sale.date,
            None,
            Some(&held),
        )
        .unwrap();
        assert_ne!(hash, GOLDEN);
        let next = HeldCartLink {
            held_cart_version: 2,
            ..held.clone()
        };
        assert_ne!(
            sale_payload_hash_with_links(
                &linked.sale.command,
                &linked.sale.date,
                None,
                Some(&next)
            )
            .unwrap(),
            hash
        );
        let other = HeldCartLink {
            held_cart_id: "held-2".into(),
            ..held
        };
        assert_ne!(
            sale_payload_hash_with_links(
                &linked.sale.command,
                &linked.sale.date,
                None,
                Some(&other)
            )
            .unwrap(),
            hash
        );
    }
}

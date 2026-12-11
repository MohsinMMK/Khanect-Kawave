//! Server-saved POS held carts. A held cart is non-posting working state:
//! it has no stock, ledger, receivable, price or catalog effect and carries no
//! authority. Content is syntax-validated only (no catalog, party or price
//! lookups and no business locks), so autosave can accept incomplete lines.
//! Posting goes through the existing atomic sale path, which fully revalidates
//! the submitted sale and consumes the linked held cart in the same transaction.
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::money_string;

use super::kitchen::{self, KitchenItem, KitchenTicketView, TicketHeading, TicketSource};
use super::ledger::{hash_payload, require_idempotency_key};
use super::working_state::{
    MAX_CLIENT_LINE_ID_CHARS, MAX_ID_CHARS, MAX_REASON_CHARS, MAX_SEARCH_CHARS, add_line_estimate,
    audit_tx, bounded_text, optional_id, optional_line_ids, optional_money, optional_quantity,
    parse_cursor, timestamp, validate_line_discount,
};

pub const MAX_HELD_CART_LINES: usize = 200;
pub const MAX_HELD_CART_CONTENT_BYTES: usize = 262_144;
pub const MAX_MEMO_CHARS: usize = 500;
pub const MAX_TABLE_LABEL_CHARS: usize = 40;
pub const MAX_LINE_NOTE_CHARS: usize = 140;
pub const ORDER_TYPES: [&str; 3] = ["dine_in", "takeaway", "delivery"];

/// Versioned POS working content. Deliberately excludes period, settlements,
/// transaction dates/backdate reasons, promotion tokens and credit override
/// reasons: those are decided at review/post time, never stored as a held cart.
#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PosHeldCartContent {
    #[serde(default)]
    pub party_id: Option<String>,
    #[serde(default)]
    pub memo: Option<String>,
    #[serde(default)]
    pub discount_amount: Option<String>,
    #[serde(default)]
    pub manual_discount_reason: Option<String>,
    #[serde(default)]
    pub warranty_policy_id: Option<String>,
    pub schema_version: u32,
    pub lines: Vec<PosHeldCartLine>,
    #[serde(default)]
    pub tender_intent: Option<Vec<TenderIntent>>,
    /// Table service (0115): how the order is served and at which table.
    /// Omitted when absent so earlier content hashes are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_label: Option<String>,
    /// Guests at a dine-in table (0120), 1 to 99; omitted when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guests: Option<i32>,
    /// The delivery channel (0125) of a delivery order; omitted when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
    /// The shop's service charge (0122) taken off this order; omitted when
    /// it applies.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub service_charge_off: bool,
    /// A tip (0122) typed before the order was held; omitted when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tip: Option<String>,
}

/// A saved line retains its client identity and price; unavailable IDs stay editable.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PosHeldCartLine {
    pub client_line_id: String,
    pub kind: String,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub variant_id: Option<String>,
    #[serde(default)]
    pub service_id: Option<String>,
    #[serde(default)]
    pub quantity: Option<String>,
    pub unit_price: String,
    #[serde(default)]
    pub pack_version_id: Option<String>,
    /// Staff line discount (0081) as money or as a percent, never both.
    /// Omitted when absent so earlier content hashes are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_amount: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discount_percent: Option<String>,
    /// Kitchen note for this line (0115), such as "no onions". Printed on the
    /// kitchen ticket only; the posted sale does not keep it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Option choice ids (0119) for a made-to-order accessory line; the line's
    /// `unit_price` already includes their prices. Checked against the menu
    /// only when the cart is posted. Omitted when absent so earlier content
    /// hashes are unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
}

/// Planned tender only, never payment evidence or posting authorization.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct TenderIntent {
    pub method: String,
    #[serde(default)]
    pub amount: Option<String>,
    #[serde(default)]
    pub terminal_reference: Option<String>,
    #[serde(default)]
    pub cash_session_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PosHeldCartCreate {
    pub idempotency_key: String,
    pub content: PosHeldCartContent,
    /// Send what the kitchen does not have yet (0121). Not part of the
    /// content or its request hash: a retry with the same key and content
    /// returns the tickets the first request made.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub send_to_kitchen: bool,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PosHeldCartUpdate {
    pub expected_version: i32,
    pub content: PosHeldCartContent,
    /// Save, then send what the kitchen does not have yet (0121).
    #[serde(default)]
    pub send_to_kitchen: bool,
}

#[derive(Debug, Serialize)]
pub struct PosHeldCartView {
    pub id: String,
    pub status: String,
    pub version: i32,
    pub party_id: Option<String>,
    /// Current party display name; held carts are live working state, not frozen.
    pub party_name: Option<String>,
    pub content: PosHeldCartContent,
    pub line_count: i32,
    /// Sum of complete lines before discount; `None` while any line is incomplete.
    pub estimated_gross: Option<String>,
    pub created_by_user_id: String,
    pub created_by_name: String,
    pub updated_by_user_id: String,
    pub created_at: String,
    pub updated_at: String,
    pub consumed_document_id: Option<String>,
    pub consumed_document_number: Option<String>,
    pub consumed_at: Option<String>,
    pub discarded_at: Option<String>,
    /// Order number and its business date, from the first kitchen send (0121).
    pub order_number: Option<i32>,
    pub order_business_date: Option<String>,
    pub kitchen_sent_at: Option<String>,
    /// `sent`, `ready` or `served` once anything went to the kitchen.
    pub kitchen_status: Option<String>,
    /// The tickets this request made, to print; empty on reads.
    pub kitchen_tickets: Vec<KitchenTicketView>,
}

#[derive(Debug, Serialize)]
pub struct PosHeldCartSummary {
    pub id: String,
    pub status: String,
    pub version: i32,
    pub party_id: Option<String>,
    pub party_name: Option<String>,
    pub line_count: i32,
    pub estimated_gross: Option<String>,
    pub order_type: Option<String>,
    pub table_label: Option<String>,
    pub guests: Option<i32>,
    pub order_number: Option<i32>,
    pub kitchen_status: Option<String>,
    pub created_by_user_id: String,
    pub created_by_name: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
pub struct PosHeldCartPage {
    pub items: Vec<PosHeldCartSummary>,
    pub next_cursor: Option<String>,
}

/// Who is asking. `sees_all` (owner, accountant, and every seller in a shop
/// with tables) covers every held cart; otherwise only their own. Out-of-scope held carts are not found.
#[derive(Debug, Clone, Copy)]
pub struct HeldCartActor<'a> {
    pub user_id: &'a str,
    pub sees_all: bool,
}

impl HeldCartActor<'_> {
    fn scope_filter(&self) -> Option<&str> {
        (!self.sees_all).then_some(self.user_id)
    }
}

pub fn held_cart_not_found() -> AppError {
    AppError::not_found("Held sale not found.")
}

pub fn held_cart_changed() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "pos_held_cart_changed",
        "This held sale changed. Reload it and try again.",
    )
}

pub fn held_cart_closed() -> AppError {
    AppError::new(
        axum::http::StatusCode::CONFLICT,
        "pos_held_cart_closed",
        "This held sale was already completed or discarded.",
    )
}

/// Detect a card-number-length digit run, allowing spaces and dashes within it.
pub(crate) fn reject_card_number(value: Option<&str>) -> Result<(), AppError> {
    let mut digits = 0;
    for character in value
        .unwrap_or_default()
        .chars()
        .chain(std::iter::once('\0'))
    {
        if character.is_ascii_digit() {
            digits += 1;
        } else if character != ' ' && character != '-' {
            if (13..=19).contains(&digits) {
                return Err(AppError::validation(
                    "Do not enter card numbers in held sale notes, discount reasons or terminal references.",
                ));
            }
            digits = 0;
        }
    }
    Ok(())
}

fn validate_tender_intent(intent: &[TenderIntent]) -> Result<(), AppError> {
    let mut methods = std::collections::HashSet::new();
    for tender in intent {
        if !matches!(
            tender.method.as_str(),
            "cash" | "card_terminal" | "bank_transfer" | "on_account"
        ) || !methods.insert(tender.method.as_str())
        {
            return Err(AppError::validation(
                "Each payment method can only be used once.",
            ));
        }
        optional_money(tender.amount.as_deref(), "tender amount")?;
        optional_id(
            tender.cash_session_id.as_deref(),
            "cash_session_id",
            MAX_ID_CHARS,
        )?;
        if tender.cash_session_id.is_some() && tender.method != "cash" {
            return Err(AppError::validation(
                "A till can only be chosen when paying by cash.",
            ));
        }
        if let Some(reference) = tender.terminal_reference.as_deref()
            && (tender.method != "card_terminal"
                || reference.len() > 80
                || reference.chars().any(char::is_control))
        {
            return Err(AppError::validation(
                "The card terminal reference is only for card payments and can be 80 characters at most.",
            ));
        }
        reject_card_number(tender.terminal_reference.as_deref())?;
    }
    Ok(())
}

fn held_cart_amount_too_large() -> AppError {
    AppError::new(
        axum::http::StatusCode::BAD_REQUEST,
        "pos_held_cart_amount_too_large",
        "An amount on this held sale is too large.",
    )
}

/// Facts derived from validated content and stored for register rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldCartDerivedFacts {
    pub line_count: i32,
    pub estimated_gross: Option<Decimal>,
    pub order_type: Option<String>,
    pub table_label: Option<String>,
    pub guests: Option<i32>,
}

/// Syntax-only validation. Never reads the catalog, parties or prices.
pub fn validate_content(content: &PosHeldCartContent) -> Result<HeldCartDerivedFacts, AppError> {
    optional_id(content.party_id.as_deref(), "party_id", MAX_ID_CHARS)?;
    optional_id(
        content.warranty_policy_id.as_deref(),
        "warranty_policy_id",
        MAX_ID_CHARS,
    )?;
    bounded_text(content.memo.as_deref(), "memo", MAX_MEMO_CHARS, true)?;
    reject_card_number(content.memo.as_deref())?;
    bounded_text(
        content.manual_discount_reason.as_deref(),
        "manual_discount_reason",
        MAX_REASON_CHARS,
        false,
    )?;
    reject_card_number(content.manual_discount_reason.as_deref())?;
    optional_money(content.discount_amount.as_deref(), "discount_amount")?;
    optional_money(content.tip.as_deref(), "tip")?;
    if let Some(order_type) = content.order_type.as_deref()
        && !ORDER_TYPES.contains(&order_type)
    {
        return Err(AppError::validation(
            "Choose dine in, takeaway or delivery.",
        ));
    }
    if let Some(table) = content.table_label.as_deref()
        && (table.is_empty() || table != table.trim())
    {
        return Err(AppError::validation(
            "Enter the table without extra spaces.",
        ));
    }
    bounded_text(
        content.table_label.as_deref(),
        "table",
        MAX_TABLE_LABEL_CHARS,
        false,
    )?;
    optional_id(content.channel_id.as_deref(), "channel_id", MAX_ID_CHARS)?;
    if content.channel_id.is_some() && content.order_type.as_deref() != Some("delivery") {
        return Err(AppError::validation(
            "A delivery channel belongs to delivery orders.",
        ));
    }
    if content
        .order_type
        .as_deref()
        .is_some_and(|order_type| order_type != "dine_in")
        && (content.table_label.is_some() || content.guests.is_some())
    {
        return Err(AppError::validation(
            "A table and guests belong to dine in.",
        ));
    }
    if let Some(guests) = content.guests
        && !(1..=super::sale_service::MAX_GUESTS).contains(&guests)
    {
        return Err(AppError::validation(format!(
            "Enter 1 to {} guests.",
            super::sale_service::MAX_GUESTS
        )));
    }
    if content.schema_version != 1 {
        return Err(AppError::validation(
            "This held sale was saved by a different version of the app. Reload and try again.",
        ));
    }
    if content.lines.is_empty() || content.lines.len() > MAX_HELD_CART_LINES {
        return Err(AppError::validation("A held sale needs 1 to 200 lines."));
    }
    if let Some(intent) = content.tender_intent.as_deref() {
        validate_tender_intent(intent)?;
    }
    let mut client_keys = std::collections::HashSet::new();
    let mut gross = Some(Decimal::ZERO);
    for line in &content.lines {
        optional_id(
            Some(line.client_line_id.as_str()),
            "client_line_id",
            MAX_CLIENT_LINE_ID_CHARS,
        )?;
        if !client_keys.insert(line.client_line_id.as_str()) {
            return Err(AppError::validation(
                "Each line must be different. Reload and try again.",
            ));
        }
        optional_line_ids(
            line.device_id.as_deref(),
            line.variant_id.as_deref(),
            line.service_id.as_deref(),
            line.pack_version_id.as_deref(),
        )?;
        let quantity = optional_quantity(line.quantity.as_deref())?;
        let unit_price = optional_money(Some(line.unit_price.as_str()), "unit_price")?;
        validate_line_discount(
            line.discount_amount.as_deref(),
            line.discount_percent.as_deref(),
        )?;
        bounded_text(
            line.note.as_deref(),
            "kitchen_note",
            MAX_LINE_NOTE_CHARS,
            false,
        )?;
        reject_card_number(line.note.as_deref())?;
        if let Some(options) = &line.options
            && (line.kind != "accessory"
                || options.len() > super::item_options::LINE_OPTIONS_MAX
                || options
                    .iter()
                    .any(|id| id.trim().is_empty() || id.chars().count() > 128))
        {
            return Err(AppError::validation(
                "This line's options are not set up correctly. Remove it and add it again.",
            ));
        }
        let (identified, quantity) = match line.kind.as_str() {
            "device" => {
                if line.service_id.is_some() || line.pack_version_id.is_some() {
                    return Err(AppError::validation(
                        "This device line is not set up correctly. Remove it and add it again.",
                    ));
                }
                (line.device_id.is_some(), Some(Decimal::ONE))
            }
            "accessory" => {
                if line.device_id.is_some() || line.service_id.is_some() {
                    return Err(AppError::validation(
                        "This accessory line is not set up correctly. Remove it and add it again.",
                    ));
                }
                (line.variant_id.is_some(), quantity)
            }
            "service" => {
                if quantity.is_some_and(|quantity| quantity != Decimal::ONE) {
                    return Err(AppError::new(
                        axum::http::StatusCode::BAD_REQUEST,
                        "pos_held_cart_service_quantity_invalid",
                        "A service line has a quantity of 1.",
                    ));
                }
                if line.device_id.is_some()
                    || line.variant_id.is_some()
                    || line.pack_version_id.is_some()
                {
                    return Err(AppError::validation(
                        "This service line is not set up correctly. Remove it and add it again.",
                    ));
                }
                (line.service_id.is_some(), Some(Decimal::ONE))
            }
            _ => {
                return Err(AppError::validation(
                    "Each line must be a device, an accessory or a service.",
                ));
            }
        };
        gross = add_line_estimate(
            gross,
            identified,
            quantity,
            unit_price,
            held_cart_amount_too_large,
        )?;
    }
    let value = serde_json::to_value(content).map_err(|_| AppError::internal())?;
    // PostgreSQL JSONB text inserts a space after each colon/comma. Include
    // that overhead so a compact JSON body cannot pass here then fail the
    // storage bound. All numeric facts except schema_version are strings.
    fn jsonb_separator_bytes(value: &serde_json::Value) -> usize {
        match value {
            serde_json::Value::Object(fields) => {
                fields.len()
                    + fields.len().saturating_sub(1)
                    + fields.values().map(jsonb_separator_bytes).sum::<usize>()
            }
            serde_json::Value::Array(items) => {
                items.len().saturating_sub(1)
                    + items.iter().map(jsonb_separator_bytes).sum::<usize>()
            }
            _ => 0,
        }
    }
    let content_bytes = serde_json::to_vec(&value)
        .map_err(|_| AppError::internal())?
        .len()
        + jsonb_separator_bytes(&value);
    if content_bytes > MAX_HELD_CART_CONTENT_BYTES {
        return Err(AppError::validation("This held sale is too large to save."));
    }
    Ok(HeldCartDerivedFacts {
        line_count: i32::try_from(content.lines.len()).map_err(|_| AppError::internal())?,
        estimated_gross: gross,
        order_type: content.order_type.clone(),
        table_label: content.table_label.clone(),
        guests: content.guests,
    })
}

/// Typed serde output is canonical: field order is the struct order.
pub fn content_payload_hash(content: &PosHeldCartContent) -> Result<String, AppError> {
    Ok(hash_payload(&json!({
        "content": serde_json::to_value(content).map_err(|_| AppError::internal())?
    })))
}

pub(super) fn map_write_error(error: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(db) = &error {
        match db.constraint() {
            Some("pos_held_carts_party_fk") => {
                return AppError::validation("Customer or supplier not found.");
            }
            Some("pos_held_carts_content_object") => {
                return AppError::validation("This held sale is too large to save.");
            }
            _ => {}
        }
    }
    error.into()
}

pub(super) const AUDIT_ENTITY: &str = "pos_held_cart";

/// Where a held order stands in the kitchen: `sent` while any ticket is new,
/// then `ready`, then `served` once every ticket is done. Items that came
/// from another order count with the tickets that order sent.
macro_rules! kitchen_status_sql {
    () => {
        "(SELECT CASE WHEN count(*) = 0 THEN NULL
                      WHEN bool_or(kt.status = 'new') THEN 'sent'
                      WHEN bool_or(kt.status = 'ready') THEN 'ready'
                      ELSE 'served' END
          FROM kitchen_tickets kt
          WHERE kt.held_cart_id = d.id
             OR kt.held_cart_id IN (SELECT m.from_held_cart_id FROM held_order_moved_items m
                                    WHERE m.to_held_cart_id = d.id AND m.sent_quantity > 0)) AS kitchen_status"
    };
}

const VIEW_SELECT: &str = concat!(
    "SELECT d.*, p.display_name AS party_name, ",
    kitchen_status_sql!(),
    ", ",
    crate::staff_name_sql!("cu."),
    " AS created_by_name,
        doc.doc_number AS consumed_document_number
 FROM pos_held_carts d
 LEFT JOIN parties p ON p.id = d.party_id
 JOIN users cu ON cu.id = d.created_by_user_id
 LEFT JOIN documents doc ON doc.id = d.consumed_document_id
 WHERE d.id = $1 AND ($2::text IS NULL OR d.created_by_user_id = $2)"
);

fn view_from_row(row: &sqlx::postgres::PgRow) -> Result<PosHeldCartView, AppError> {
    let content: serde_json::Value = row.try_get("content")?;
    Ok(PosHeldCartView {
        id: row.try_get("id")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        party_id: row.try_get("party_id")?,
        party_name: row.try_get("party_name")?,
        content: serde_json::from_value(content).map_err(|_| AppError::internal())?,
        line_count: row.try_get("line_count")?,
        estimated_gross: row
            .try_get::<Option<Decimal>, _>("estimated_gross")?
            .map(money_string),
        created_by_user_id: row.try_get("created_by_user_id")?,
        created_by_name: row.try_get("created_by_name")?,
        updated_by_user_id: row.try_get("updated_by_user_id")?,
        created_at: timestamp(row.try_get("created_at")?),
        updated_at: timestamp(row.try_get("updated_at")?),
        consumed_document_id: row.try_get("consumed_document_id")?,
        consumed_document_number: row.try_get("consumed_document_number")?,
        consumed_at: row
            .try_get::<Option<DateTime<Utc>>, _>("consumed_at")?
            .map(timestamp),
        discarded_at: row
            .try_get::<Option<DateTime<Utc>>, _>("discarded_at")?
            .map(timestamp),
        order_number: row.try_get("order_number")?,
        order_business_date: row
            .try_get::<Option<chrono::NaiveDate>, _>("order_business_date")?
            .map(|date| date.to_string()),
        kitchen_sent_at: row
            .try_get::<Option<DateTime<Utc>>, _>("kitchen_sent_at")?
            .map(timestamp),
        kitchen_status: row.try_get("kitchen_status")?,
        kitchen_tickets: Vec::new(),
    })
}

pub(super) async fn load_view_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
) -> Result<PosHeldCartView, AppError> {
    optional_id(Some(id), "held_sale_id", MAX_ID_CHARS)?;
    let row = sqlx::query(VIEW_SELECT)
        .bind(id)
        .bind(actor.scope_filter())
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(held_cart_not_found)?;
    view_from_row(&row)
}

/// Tables and order types belong to table service. While the shop has it off,
/// a held cart may not gain a table or order type; one it already holds (kept
/// from before the switch was turned off) may stay or be cleared.
async fn require_table_service_tx(
    tx: &mut Transaction<'_, Postgres>,
    facts: &HeldCartDerivedFacts,
    stored: Option<(Option<String>, Option<String>, Option<i32>)>,
) -> Result<(), AppError> {
    let (stored_type, stored_table, stored_guests) = stored.unwrap_or((None, None, None));
    let adds_type = facts.order_type.is_some() && facts.order_type != stored_type;
    let adds_table = facts.table_label.is_some() && facts.table_label != stored_table;
    let adds_guests = facts.guests.is_some() && facts.guests != stored_guests;
    if !adds_type && !adds_table && !adds_guests {
        return Ok(());
    }
    if table_service_on_tx(tx).await? {
        Ok(())
    } else {
        Err(AppError::validation(
            "Tables are turned off. Remove the table, guests and order type, or turn on Tables and kitchen tickets in Settings.",
        ))
    }
}

/// Whether everyone who sells shares every open order: in a shop with tables
/// or rooms (Settings › Features).
pub async fn orders_are_shared(pool: &PgPool) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT capability_table_service OR capability_rooms FROM shop_settings WHERE id=1",
    )
    .fetch_one(pool)
    .await?)
}

pub(super) async fn table_service_on_tx(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<bool, AppError> {
    Ok(
        sqlx::query_scalar("SELECT capability_table_service FROM shop_settings WHERE id=1")
            .fetch_one(&mut **tx)
            .await?,
    )
}

/// The kitchen items a held order holds now: accessory lines with an item
/// and a quantity. Devices and services never go to the kitchen.
fn kitchen_items(content: &PosHeldCartContent) -> Vec<KitchenItem> {
    content
        .lines
        .iter()
        .filter(|line| line.kind == "accessory")
        .filter_map(|line| {
            let variant_id = line.variant_id.clone()?;
            let quantity = line
                .quantity
                .as_deref()
                .and_then(|value| value.parse::<Decimal>().ok())
                .filter(|quantity| *quantity > Decimal::ZERO)?;
            Some(KitchenItem {
                client_line_id: Some(line.client_line_id.clone()),
                variant_id,
                option_ids: line.options.clone().unwrap_or_default(),
                quantity,
                note: line.note.clone().unwrap_or_default(),
            })
        })
        .collect()
}

/// Sends what the kitchen does not have yet for a held order just saved at
/// `version`. The first send that has something to make takes the order's
/// number for the shop's day; nothing to send makes no ticket and takes no
/// number.
/// What one send will tell the kitchen, worked out before the held order's
/// single version step so that step can also record the order number and
/// send time (0082's guard allows one write per version).
struct KitchenSend {
    changes: Vec<kitchen::KitchenChange>,
    /// A number to give the order now; `None` when it already has one.
    new_number: Option<(i32, chrono::NaiveDate)>,
}

/// Plans a send for held order `id` (`None` for one being created) whose
/// row, when it exists, the caller has locked. `None` means nothing to send.
async fn plan_kitchen_send_tx(
    tx: &mut Transaction<'_, Postgres>,
    id: Option<&str>,
    content: &PosHeldCartContent,
) -> Result<Option<KitchenSend>, AppError> {
    if !table_service_on_tx(tx).await? {
        return Err(AppError::validation(
            "Turn on Tables and kitchen tickets in Settings to send orders to the kitchen.",
        ));
    }
    let (sent, numbered) = match id {
        Some(id) => {
            let numbered: Option<i32> =
                sqlx::query_scalar("SELECT order_number FROM pos_held_carts WHERE id = $1")
                    .bind(id)
                    .fetch_one(&mut **tx)
                    .await?;
            (kitchen::sent_lines_tx(tx, id).await?, numbered.is_some())
        }
        None => (Vec::new(), false),
    };
    let changes = kitchen::held_changes(
        &sent,
        &kitchen::without_rooms_tx(tx, kitchen_items(content)).await?,
    );
    if changes.is_empty() {
        return Ok(None);
    }
    let new_number = if numbered {
        None
    } else {
        let today = kitchen::shop_today_tx(tx).await?;
        Some((kitchen::next_order_number_tx(tx, today).await?, today))
    };
    Ok(Some(KitchenSend {
        changes,
        new_number,
    }))
}

/// Writes the planned tickets of saved `version`, headed by the held order
/// as that version step left it.
async fn write_kitchen_send_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
    version: i32,
    send: Option<KitchenSend>,
) -> Result<Vec<KitchenTicketView>, AppError> {
    let Some(send) = send else {
        return Ok(Vec::new());
    };
    let row = sqlx::query(
        "SELECT d.order_number, d.order_type, d.table_label, d.guests, p.display_name
         FROM pos_held_carts d LEFT JOIN parties p ON p.id = d.party_id
         WHERE d.id = $1",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let heading = TicketHeading {
        order_number: row.try_get("order_number")?,
        order_type: row.try_get("order_type")?,
        table_label: row.try_get("table_label")?,
        guests: row.try_get("guests")?,
        customer_name: row.try_get("display_name")?,
    };
    kitchen::write_tickets_tx(
        tx,
        actor.user_id,
        TicketSource::Held {
            held_cart_id: id,
            version,
        },
        &heading,
        &send.changes,
    )
    .await
}

/// The tickets one saved version of a held order made, for a retried send.
async fn tickets_of_version_tx(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    version: i32,
) -> Result<Vec<KitchenTicketView>, AppError> {
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM kitchen_tickets WHERE held_cart_id = $1 AND held_cart_version = $2",
    )
    .bind(id)
    .bind(version)
    .fetch_all(&mut **tx)
    .await?;
    kitchen::tickets_by_id_tx(tx, &ids).await
}

/// Idempotent on creator + key. Only create, discard and consume are audited;
/// autosave updates are not.
pub async fn create_pos_held_cart(
    pool: &PgPool,
    actor: HeldCartActor<'_>,
    request: PosHeldCartCreate,
) -> Result<PosHeldCartView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let key = request.idempotency_key.trim();
    optional_id(Some(key), "idempotency_key", 80)?;
    let facts = validate_content(&request.content)?;
    let payload_hash = content_payload_hash(&request.content)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("pos-held-cart:{}:{key}", actor.user_id))
        .execute(&mut *tx)
        .await?;
    let existing = sqlx::query(
        "SELECT id, payload_hash FROM pos_held_carts
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor.user_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(row) = existing {
        if row.try_get::<String, _>("payload_hash")? != payload_hash {
            return Err(AppError::idempotency_mismatch());
        }
        let id: String = row.try_get("id")?;
        let mut view = load_view_tx(&mut tx, actor, &id).await?;
        if request.send_to_kitchen {
            view.kitchen_tickets = tickets_of_version_tx(&mut tx, &id, 1).await?;
        }
        tx.commit().await?;
        return Ok(view);
    }
    require_table_service_tx(&mut tx, &facts, None).await?;
    let send = if request.send_to_kitchen {
        plan_kitchen_send_tx(&mut tx, None, &request.content).await?
    } else {
        None
    };
    let number = send.as_ref().and_then(|send| send.new_number);
    let id = new_id();
    sqlx::query(
        "INSERT INTO pos_held_carts
            (id,status,version,party_id,content,line_count,estimated_gross,
             created_by_user_id,updated_by_user_id,idempotency_key,payload_hash,
             order_type,table_label,guests,order_number,order_business_date,kitchen_sent_at)
         VALUES ($1,'open',1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,
                 CASE WHEN $14 THEN clock_timestamp() END)",
    )
    .bind(&id)
    .bind(&request.content.party_id)
    .bind(serde_json::to_value(&request.content).map_err(|_| AppError::internal())?)
    .bind(facts.line_count)
    .bind(facts.estimated_gross)
    .bind(actor.user_id)
    .bind(key)
    .bind(&payload_hash)
    .bind(&facts.order_type)
    .bind(&facts.table_label)
    .bind(facts.guests)
    .bind(number.map(|(number, _)| number))
    .bind(number.map(|(_, date)| date))
    .bind(send.is_some())
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    audit_tx(
        &mut tx,
        AUDIT_ENTITY,
        actor.user_id,
        "pos_held_cart.create",
        &id,
        json!({"version": 1, "line_count": facts.line_count}),
    )
    .await?;
    let tickets = write_kitchen_send_tx(&mut tx, actor, &id, 1, send).await?;
    let mut view = load_view_tx(&mut tx, actor, &id).await?;
    view.kitchen_tickets = tickets;
    tx.commit().await?;
    Ok(view)
}

pub async fn get_pos_held_cart(
    pool: &PgPool,
    actor: HeldCartActor<'_>,
    id: &str,
) -> Result<PosHeldCartView, AppError> {
    optional_id(Some(id), "held_sale_id", MAX_ID_CHARS)?;
    let row = sqlx::query(VIEW_SELECT)
        .bind(id)
        .bind(actor.scope_filter())
        .fetch_optional(pool)
        .await?
        .ok_or_else(held_cart_not_found)?;
    view_from_row(&row)
}

/// Locks the visible held-cart row; closed state wins over a stale version so a
/// client learns the held cart was posted or discarded rather than merely changed.
pub(super) async fn lock_open_held_cart_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    optional_id(Some(id), "held_sale_id", MAX_ID_CHARS)?;
    let row = sqlx::query(
        "SELECT status, version FROM pos_held_carts
         WHERE id = $1 AND ($2::text IS NULL OR created_by_user_id = $2)
         FOR UPDATE",
    )
    .bind(id)
    .bind(actor.scope_filter())
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(held_cart_not_found)?;
    if row.try_get::<String, _>("status")? != "open" {
        return Err(held_cart_closed());
    }
    if row.try_get::<i32, _>("version")? != expected_version {
        return Err(held_cart_changed());
    }
    Ok(())
}

pub async fn update_pos_held_cart(
    pool: &PgPool,
    actor: HeldCartActor<'_>,
    id: &str,
    request: PosHeldCartUpdate,
) -> Result<PosHeldCartView, AppError> {
    if request.expected_version < 1 {
        return Err(AppError::validation(
            "Something is out of date. Reload and try again.",
        ));
    }
    let facts = validate_content(&request.content)?;
    let mut tx = pool.begin().await?;
    lock_open_held_cart_tx(&mut tx, actor, id, request.expected_version).await?;
    let stored: (Option<String>, Option<String>, Option<i32>) =
        sqlx::query_as("SELECT order_type, table_label, guests FROM pos_held_carts WHERE id = $1")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
    require_table_service_tx(&mut tx, &facts, Some(stored)).await?;
    let send = if request.send_to_kitchen {
        plan_kitchen_send_tx(&mut tx, Some(id), &request.content).await?
    } else {
        None
    };
    let number = send.as_ref().and_then(|send| send.new_number);
    let updated = sqlx::query(
        "UPDATE pos_held_carts
         SET party_id = $3, content = $4, line_count = $5, estimated_gross = $6,
             updated_by_user_id = $7, order_type = $8, table_label = $9, guests = $10,
             order_number = COALESCE(order_number, $11),
             order_business_date = COALESCE(order_business_date, $12),
             kitchen_sent_at = CASE WHEN $13 THEN clock_timestamp() ELSE kitchen_sent_at END,
             version = version + 1,
             updated_at = GREATEST(clock_timestamp(), updated_at)
         WHERE id = $1 AND status = 'open' AND version = $2",
    )
    .bind(id)
    .bind(request.expected_version)
    .bind(&request.content.party_id)
    .bind(serde_json::to_value(&request.content).map_err(|_| AppError::internal())?)
    .bind(facts.line_count)
    .bind(facts.estimated_gross)
    .bind(actor.user_id)
    .bind(&facts.order_type)
    .bind(&facts.table_label)
    .bind(facts.guests)
    .bind(number.map(|(number, _)| number))
    .bind(number.map(|(_, date)| date))
    .bind(send.is_some())
    .execute(&mut *tx)
    .await
    .map_err(map_write_error)?;
    if updated.rows_affected() != 1 {
        return Err(held_cart_changed());
    }
    let version = request.expected_version + 1;
    let tickets = write_kitchen_send_tx(&mut tx, actor, id, version, send).await?;
    let mut view = load_view_tx(&mut tx, actor, id).await?;
    view.kitchen_tickets = tickets;
    tx.commit().await?;
    Ok(view)
}

/// Soft discard. Repeating a discard succeeds; a consumed held cart cannot be discarded.
pub async fn discard_pos_held_cart(
    pool: &PgPool,
    actor: HeldCartActor<'_>,
    id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    if expected_version < 1 {
        return Err(AppError::validation(
            "Something is out of date. Reload and try again.",
        ));
    }
    let mut tx = pool.begin().await?;
    optional_id(Some(id), "held_sale_id", MAX_ID_CHARS)?;
    let row = sqlx::query(
        "SELECT status, version FROM pos_held_carts
         WHERE id = $1 AND ($2::text IS NULL OR created_by_user_id = $2)
         FOR UPDATE",
    )
    .bind(id)
    .bind(actor.scope_filter())
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(held_cart_not_found)?;
    match row.try_get::<String, _>("status")?.as_str() {
        "discarded" => {
            tx.commit().await?;
            return Ok(());
        }
        "consumed" => return Err(held_cart_closed()),
        _ => {}
    }
    if row.try_get::<i32, _>("version")? != expected_version {
        return Err(held_cart_changed());
    }
    super::hotel_stays::refuse_guest_bill_tx(&mut tx, id).await?;
    discard_open_tx(&mut tx, actor, id, expected_version).await?;
    tx.commit().await?;
    Ok(())
}

/// Discards an open held cart the caller has locked.
pub(super) async fn discard_open_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
    expected_version: i32,
) -> Result<(), AppError> {
    let discarded = sqlx::query(
        "UPDATE pos_held_carts
         SET status = 'discarded', version = version + 1, updated_by_user_id = $2,
             updated_at = GREATEST(clock_timestamp(), updated_at),
             discarded_by_user_id = $2, discarded_at = clock_timestamp()
         WHERE id = $1 AND status = 'open' AND version = $3",
    )
    .bind(id)
    .bind(actor.user_id)
    .bind(expected_version)
    .execute(&mut **tx)
    .await?;
    if discarded.rows_affected() != 1 {
        return Err(held_cart_changed());
    }
    stop_sent_tx(tx, actor, id, expected_version + 1).await?;
    audit_tx(
        tx,
        AUDIT_ENTITY,
        actor.user_id,
        "pos_held_cart.discard",
        id,
        json!({"version": i64::from(expected_version) + 1}),
    )
    .await
}

/// A discarded held order tells the kitchen to stop everything it was sent.
pub(super) async fn stop_sent_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor: HeldCartActor<'_>,
    id: &str,
    version: i32,
) -> Result<(), AppError> {
    let sent = kitchen::sent_lines_tx(tx, id).await?;
    let changes = kitchen::held_changes(&sent, &[]);
    if changes.is_empty() {
        return Ok(());
    }
    let row = sqlx::query(
        "SELECT d.order_number, d.order_type, d.table_label, d.guests, p.display_name
         FROM pos_held_carts d LEFT JOIN parties p ON p.id = d.party_id
         WHERE d.id = $1",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?;
    let heading = TicketHeading {
        order_number: row.try_get("order_number")?,
        order_type: row.try_get("order_type")?,
        table_label: row.try_get("table_label")?,
        guests: row.try_get("guests")?,
        customer_name: row.try_get("display_name")?,
    };
    kitchen::write_tickets_tx(
        tx,
        actor.user_id,
        TicketSource::Held {
            held_cart_id: id,
            version,
        },
        &heading,
        &changes,
    )
    .await?;
    Ok(())
}

/// Open held carts, most recently saved first. `mine` narrows owner/accountant
/// lists to their own held carts; an actor without `sees_all` sees only theirs.
pub async fn list_pos_held_cart_page(
    pool: &PgPool,
    actor: HeldCartActor<'_>,
    mine: bool,
    search: Option<&str>,
    cursor: Option<&str>,
    limit: i64,
) -> Result<PosHeldCartPage, AppError> {
    if !(1..=100).contains(&limit) {
        return Err(AppError::validation(
            "Choose between 1 and 100 rows per page.",
        ));
    }
    let search = search.map(str::trim).filter(|value| !value.is_empty());
    bounded_text(search, "search", MAX_SEARCH_CHARS, false)?;
    let cursor = cursor.map(parse_cursor).transpose()?;
    let creator = if mine || !actor.sees_all {
        Some(actor.user_id)
    } else {
        None
    };
    let rows = sqlx::query(concat!(
        "SELECT d.id, d.status, d.version, d.party_id, p.display_name AS party_name,
                d.line_count, d.estimated_gross, d.order_type, d.table_label,
                d.guests, d.order_number, d.created_by_user_id, ",
        kitchen_status_sql!(),
        ",
                ",
        crate::staff_name_sql!("cu."),
        " AS created_by_name, d.created_at, d.updated_at
         FROM pos_held_carts d
         LEFT JOIN parties p ON p.id = d.party_id
         JOIN users cu ON cu.id = d.created_by_user_id
         WHERE d.status = 'open'
           AND ($1::text IS NULL OR d.created_by_user_id = $1)
           AND ($2::text IS NULL OR strpos(lower(
                 COALESCE(p.display_name, 'Walk-in customer') || ' ' ||
                 COALESCE(d.table_label, '') || ' ' ||
                 ",
        crate::staff_name_sql!("cu."),
        "),
                 lower($2)) > 0)
           AND ($3::timestamptz IS NULL OR (d.updated_at, d.id) < ($3, $4))
         ORDER BY d.updated_at DESC, d.id DESC
         LIMIT $5"
    ))
    .bind(creator)
    .bind(search)
    .bind(cursor.as_ref().map(|value| value.0))
    .bind(cursor.as_ref().map(|value| value.1.as_str()))
    .bind(limit + 1)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let items = rows
        .iter()
        .take(limit as usize)
        .map(|row| {
            Ok(PosHeldCartSummary {
                id: row.try_get("id")?,
                status: row.try_get("status")?,
                version: row.try_get("version")?,
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                line_count: row.try_get("line_count")?,
                estimated_gross: row
                    .try_get::<Option<Decimal>, _>("estimated_gross")?
                    .map(money_string),
                order_type: row.try_get("order_type")?,
                table_label: row.try_get("table_label")?,
                guests: row.try_get("guests")?,
                order_number: row.try_get("order_number")?,
                kitchen_status: row.try_get("kitchen_status")?,
                created_by_user_id: row.try_get("created_by_user_id")?,
                created_by_name: row.try_get("created_by_name")?,
                created_at: timestamp(row.try_get("created_at")?),
                updated_at: timestamp(row.try_get("updated_at")?),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let next_cursor = if has_more {
        items
            .last()
            .map(|item| format!("{}~{}", item.updated_at, item.id))
    } else {
        None
    };
    Ok(PosHeldCartPage { items, next_cursor })
}

/// Optional top-level link on `POST /api/sales`; removed before the strict
/// `SaleRequest` so existing idempotency hashes are unchanged without it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldCartLink {
    pub held_cart_id: String,
    pub held_cart_version: i32,
}

/// Link plus the caller's held-cart visibility, resolved from trusted auth.
#[derive(Debug, Clone)]
pub struct HeldCartPostingLink {
    pub link: HeldCartLink,
    pub sees_all: bool,
}

fn held_link_invalid() -> AppError {
    AppError::new(
        axum::http::StatusCode::BAD_REQUEST,
        "pos_held_cart_link_invalid",
        "This held sale could not be identified. Reload and try again.",
    )
}

/// Optional links are peeled off before strict sale parsing; neither persisted
/// cart content nor draft content carries authority over the submitted sale.
pub struct HeldLinkedSale {
    pub held_cart: Option<HeldCartLink>,
    pub draft: Option<super::invoice_drafts::InvoiceDraftLink>,
    pub sale: super::transaction_date::DatedRequest<super::sale::SaleRequest>,
}

impl HeldLinkedSale {
    pub fn from_value(mut value: serde_json::Value) -> Result<Self, AppError> {
        let held_cart = extract_held_link(&mut value)?;
        let linked = super::invoice_drafts::DraftLinkedSale::from_value(value)?;
        validate_link_exclusion(held_cart.as_ref(), linked.draft.as_ref())?;
        Ok(Self {
            held_cart,
            draft: linked.draft,
            sale: linked.sale,
        })
    }
}

pub fn extract_held_link(value: &mut serde_json::Value) -> Result<Option<HeldCartLink>, AppError> {
    let fields = value.as_object_mut().ok_or_else(held_link_invalid)?;
    match (
        fields.remove("held_cart_id"),
        fields.remove("held_cart_version"),
    ) {
        (None, None) => Ok(None),
        (Some(serde_json::Value::String(held_cart_id)), Some(version)) => {
            let held_cart_version = version
                .as_i64()
                .and_then(|number| i32::try_from(number).ok())
                .filter(|number| *number > 0)
                .ok_or_else(held_link_invalid)?;
            optional_id(Some(&held_cart_id), "held_cart_id", MAX_ID_CHARS)
                .map_err(|_| held_link_invalid())?;
            Ok(Some(HeldCartLink {
                held_cart_id,
                held_cart_version,
            }))
        }
        _ => Err(held_link_invalid()),
    }
}

pub fn validate_link_exclusion(
    held_cart: Option<&HeldCartLink>,
    draft: Option<&super::invoice_drafts::InvoiceDraftLink>,
) -> Result<(), AppError> {
    if let Some(link) = held_cart {
        optional_id(Some(&link.held_cart_id), "held_cart_id", MAX_ID_CHARS)
            .map_err(|_| held_link_invalid())?;
        if link.held_cart_version < 1 {
            return Err(held_link_invalid());
        }
    }
    if held_cart.is_some() && draft.is_some() {
        return Err(held_link_invalid());
    }
    Ok(())
}

impl<S> axum::extract::FromRequest<S> for HeldLinkedSale
where
    S: Send + Sync,
{
    type Rejection = AppError;
    async fn from_request(
        request: axum::extract::Request,
        state: &S,
    ) -> Result<Self, Self::Rejection> {
        let axum::Json(value) =
            <axum::Json<serde_json::Value> as axum::extract::FromRequest<S>>::from_request(
                request, state,
            )
            .await
            .map_err(|_| {
                AppError::validation("This request could not be read. Reload and try again.")
            })?;
        Self::from_value(value)
    }
}

/// Lock the linked held cart FOR UPDATE inside the posting transaction, after
/// idempotency replay resolution and before date admission or business locks.
pub async fn lock_held_cart_for_posting_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    link: &HeldCartPostingLink,
) -> Result<(), AppError> {
    lock_open_held_cart_tx(
        tx,
        HeldCartActor {
            user_id: actor_id,
            sees_all: link.sees_all,
        },
        &link.link.held_cart_id,
        link.link.held_cart_version,
    )
    .await
}

/// Consume in the same transaction as the posted sale. Commit makes both visible.
pub async fn consume_held_cart_tx(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    link: &HeldCartLink,
    document_id: &str,
) -> Result<(), AppError> {
    let consumed = sqlx::query(
        "UPDATE pos_held_carts
         SET status = 'consumed', version = version + 1, updated_by_user_id = $3,
             updated_at = GREATEST(clock_timestamp(), updated_at),
             consumed_document_id = $4, consumed_by_user_id = $3,
             consumed_at = clock_timestamp()
         WHERE id = $1 AND version = $2 AND status = 'open'",
    )
    .bind(&link.held_cart_id)
    .bind(link.held_cart_version)
    .bind(actor_id)
    .bind(document_id)
    .execute(&mut **tx)
    .await?;
    if consumed.rows_affected() != 1 {
        return Err(held_cart_changed());
    }
    audit_tx(
        tx,
        AUDIT_ENTITY,
        actor_id,
        "pos_held_cart.consume",
        &link.held_cart_id,
        json!({"version": i64::from(link.held_cart_version) + 1, "document_id": document_id}),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn content_value() -> serde_json::Value {
        json!({
            "schema_version": 1, "party_id": "customer", "memo": "Counter\nHold",
            "discount_amount": "3.50", "manual_discount_reason": "Agreed", "warranty_policy_id": "warranty",
            "lines": [
                {"client_line_id": "device", "kind": "device", "device_id": "device", "variant_id": "phone", "unit_price": "200.00", "discount_amount": "10.00"},
                {"client_line_id": "pack", "kind": "accessory", "variant_id": "cable", "quantity": "2.5", "unit_price": "20.00", "pack_version_id": "pack", "discount_percent": "5"},
                {"client_line_id": "service", "kind": "service", "service_id": "setup", "quantity": "1", "unit_price": "30.00"}
            ],
            "tender_intent": [
                {"method": "cash", "amount": "10.00", "cash_session_id": "till"},
                {"method": "card_terminal", "amount": null, "terminal_reference": "REF-123"},
                {"method": "bank_transfer", "amount": "0.00"},
                {"method": "on_account"}
            ]
        })
    }

    fn checked(value: serde_json::Value) -> Result<HeldCartDerivedFacts, AppError> {
        let content: PosHeldCartContent =
            serde_json::from_value(value).map_err(|_| AppError::validation("invalid content"))?;
        validate_content(&content)
    }

    #[test]
    fn held_content_round_trip() {
        let content: PosHeldCartContent = serde_json::from_value(content_value()).unwrap();
        let serialized = serde_json::to_value(&content).unwrap();
        assert_eq!(
            serde_json::from_value::<PosHeldCartContent>(serialized.clone()).unwrap(),
            content
        );
        assert_eq!(
            validate_content(&content).unwrap().estimated_gross,
            Some(Decimal::new(28000, 2))
        );
        assert_eq!(validate_content(&content).unwrap().line_count, 3);
        let shuffled: PosHeldCartContent = serde_json::from_str(&serialized.to_string()).unwrap();
        assert_eq!(
            content_payload_hash(&content).unwrap(),
            content_payload_hash(&shuffled).unwrap()
        );
        let mut changed = content.clone();
        changed.tender_intent.as_mut().unwrap()[0].amount = Some("11.00".into());
        assert_ne!(
            content_payload_hash(&content).unwrap(),
            content_payload_hash(&changed).unwrap()
        );
        // Missing/unavailable item references survive holding for correction.
        let mut missing = content_value();
        missing["lines"][0]["device_id"] = serde_json::Value::Null;
        assert_eq!(checked(missing).unwrap().estimated_gross, None);
    }

    #[test]
    fn held_content_keeps_table_order_type_and_kitchen_notes() {
        // Content saved before table service serializes without the new keys.
        let earlier: PosHeldCartContent = serde_json::from_value(content_value()).unwrap();
        let serialized = serde_json::to_value(&earlier).unwrap();
        for key in ["order_type", "table_label", "guests", "channel_id"] {
            assert!(serialized.get(key).is_none(), "{key}");
        }
        assert!(serialized["lines"][0].get("note").is_none());

        let mut table = content_value();
        table["order_type"] = json!("dine_in");
        table["table_label"] = json!("Terrace 4");
        table["guests"] = json!(3);
        table["lines"][1]["note"] = json!("No ice");
        let facts = checked(table.clone()).unwrap();
        assert_eq!(facts.order_type.as_deref(), Some("dine_in"));
        assert_eq!(facts.table_label.as_deref(), Some("Terrace 4"));

        for (path, value) in [
            ("order_type", json!("drive_through")),
            ("table_label", json!("")),
            ("table_label", json!(" 4")),
            ("table_label", json!("T".repeat(41))),
            ("guests", json!(0)),
            ("guests", json!(100)),
        ] {
            let mut bad = table.clone();
            bad[path] = value;
            assert!(checked(bad).is_err(), "{path}");
        }
        for note in [
            json!("n".repeat(141)),
            json!("Line\nbreak"),
            json!("4111 1111 1111 1111"),
        ] {
            let mut bad = table.clone();
            bad["lines"][1]["note"] = note;
            assert!(checked(bad).is_err());
        }
    }

    #[test]
    fn held_content_keeps_a_delivery_channel_only_on_delivery() {
        let mut delivery = content_value();
        delivery["order_type"] = json!("delivery");
        delivery["channel_id"] = json!("channel-talabat");
        assert!(checked(delivery.clone()).is_ok());
        let mut takeaway = delivery.clone();
        takeaway["order_type"] = json!("takeaway");
        assert!(checked(takeaway).is_err());
        let mut no_type = delivery.clone();
        no_type.as_object_mut().unwrap().remove("order_type");
        assert!(checked(no_type).is_err());
        delivery["channel_id"] = json!("c".repeat(MAX_ID_CHARS + 1));
        assert!(checked(delivery).is_err());
    }

    #[test]
    fn held_content_keeps_a_table_only_on_dine_in_and_the_till_choices() {
        let earlier = serde_json::to_value(
            serde_json::from_value::<PosHeldCartContent>(content_value()).unwrap(),
        )
        .unwrap();
        assert!(earlier.get("service_charge_off").is_none());
        assert!(earlier.get("tip").is_none());

        for (order_type, key, value) in [
            ("takeaway", "table_label", json!("Terrace 4")),
            ("delivery", "guests", json!(2)),
        ] {
            let mut bad = content_value();
            bad["order_type"] = json!(order_type);
            bad[key] = value;
            assert!(checked(bad).is_err(), "{order_type} {key}");
        }
        let mut no_type = content_value();
        no_type["table_label"] = json!("Terrace 4");
        assert!(checked(no_type).is_ok(), "an untyped order is dine in");

        let mut choices = content_value();
        choices["service_charge_off"] = json!(true);
        choices["tip"] = json!("5.00");
        let content: PosHeldCartContent = serde_json::from_value(choices.clone()).unwrap();
        assert!(content.service_charge_off);
        assert_eq!(content.tip.as_deref(), Some("5.00"));
        assert!(validate_content(&content).is_ok());
        choices["tip"] = json!("five");
        assert!(checked(choices).is_err());
    }

    #[test]
    fn held_content_rejects_secrets_and_authority() {
        for field in [
            "pan",
            "payment_credentials",
            "cash_received",
            "change",
            "credit_authorization",
            "credit_override_reason",
            "promotion_preview_token",
            "promotion_tokens",
            "period_id",
            "transaction_date",
            "backdate_reason",
            "location_id",
            "settlements",
            "payment_terms_days",
            "due_on",
            "customer_reference",
        ] {
            let mut value = content_value();
            value[field] = json!("forbidden");
            assert!(checked(value).is_err(), "{field}");
        }
        for field in [
            "pan",
            "credentials",
            "cash_received",
            "change",
            "credit_authorization",
            "promotion_token",
        ] {
            let mut value = content_value();
            value["tender_intent"][0][field] = json!("forbidden");
            assert!(checked(value).is_err(), "tender {field}");
        }
        let mut extra = content_value();
        extra["lines"][0]["line_amount_override"] = json!("1.00");
        assert!(checked(extra).is_err());
    }

    #[test]
    fn held_content_rejects_card_number_runs() {
        for length in 13..=19 {
            for separator in ["", " ", "-"] {
                let number = vec!["4"; length].join(separator);
                let mut memo = content_value();
                memo["memo"] = json!(format!("Note {number} done"));
                assert!(checked(memo).is_err());
                let mut reason = content_value();
                reason["manual_discount_reason"] = json!(format!("Reason {number} done"));
                assert!(checked(reason).is_err());
                let mut reference = content_value();
                reference["tender_intent"] =
                    json!([{"method":"card_terminal","terminal_reference":number}]);
                assert!(checked(reference).is_err());
            }
        }
        for text in [
            "REF-123",
            "123456789012",
            "1234567 / 1234567",
            "12345678901234567890",
        ] {
            assert!(reject_card_number(Some(text)).is_ok());
        }
    }

    #[test]
    fn held_content_rejects_card_numbers_in_discount_reasons() {
        for number in ["4111 1111 1111 1111", "4111-1111 1111-1111"] {
            let mut content = content_value();
            content["manual_discount_reason"] = json!(number);
            let error = checked(content).unwrap_err();
            assert_eq!(error.status, axum::http::StatusCode::BAD_REQUEST);
            assert_eq!(error.code, "validation_failed");
            assert!(error.message.contains("discount reasons"));
        }
        let mut content = content_value();
        content["manual_discount_reason"] = json!("Customer loyalty discount");
        assert!(checked(content).is_ok());
    }

    #[test]
    fn held_content_service_quantity_is_one() {
        for quantity in [json!(null), json!("1"), json!("1.0000")] {
            let mut content = content_value();
            content["lines"][2]["quantity"] = quantity;
            assert_eq!(
                checked(content).unwrap().estimated_gross,
                Some(Decimal::new(28000, 2))
            );
        }
        let mut absent = content_value();
        absent["lines"][2]
            .as_object_mut()
            .unwrap()
            .remove("quantity");
        assert_eq!(
            checked(absent).unwrap().estimated_gross,
            Some(Decimal::new(28000, 2))
        );
        for quantity in ["0", "0.5", "2", "2.0000"] {
            let mut content = content_value();
            content["lines"][2]["quantity"] = json!(quantity);
            let error = checked(content).unwrap_err();
            assert_eq!(error.status, axum::http::StatusCode::BAD_REQUEST);
            assert_eq!(error.code, "pos_held_cart_service_quantity_invalid");
        }
    }

    #[test]
    fn held_content_bounds_and_tender_validation() {
        for (field, value) in [
            ("schema_version", json!(2)),
            ("lines", json!([])),
            ("memo", json!("x".repeat(501))),
            ("party_id", json!("")),
            ("discount_amount", json!("-0.01")),
        ] {
            let mut content = content_value();
            content[field] = value;
            assert!(checked(content).is_err(), "{field}");
        }
        for (field, value) in [
            ("client_line_id", json!("")),
            ("unit_price", json!("1.001")),
            ("unit_price", json!("-1")),
            ("kind", json!("unknown")),
            ("discount_percent", json!("101")),
            ("discount_percent", json!("10")),
        ] {
            let mut content = content_value();
            content["lines"][0][field] = value;
            assert!(checked(content).is_err(), "line {field}");
        }
        let mut duplicate = content_value();
        duplicate["lines"][1]["client_line_id"] = json!("device");
        assert!(checked(duplicate).is_err());
        let mut oversized = content_value();
        oversized["lines"] = json!(vec![oversized["lines"][0].clone(); 201]);
        assert!(checked(oversized).is_err());
        for intent in [
            json!([{"method":"cash"},{"method":"cash"}]),
            json!([{"method":"unknown"}]),
            json!([{"method":"cash","amount":"-1"}]),
            json!([{"method":"cash","terminal_reference":"REF"}]),
            json!([{"method":"card_terminal","cash_session_id":"till"}]),
            json!([{"method":"card_terminal","terminal_reference":"é".repeat(41)}]),
        ] {
            let mut content = content_value();
            content["tender_intent"] = intent;
            assert!(checked(content).is_err());
        }
        let mut overflow = content_value();
        overflow["lines"][0]["unit_price"] = json!("1000000000000000000.00");
        assert_eq!(
            checked(overflow).unwrap_err().code,
            "pos_held_cart_amount_too_large"
        );
    }

    #[test]
    fn held_content_bounds_include_jsonb_text_overhead() {
        let mut content: PosHeldCartContent = serde_json::from_value(content_value()).unwrap();
        let compact = serde_json::to_vec(&content).unwrap().len();
        content.lines[0].unit_price = format!(
            "{}200.00",
            " ".repeat(MAX_HELD_CART_CONTENT_BYTES - compact)
        );
        assert_eq!(
            serde_json::to_vec(&content).unwrap().len(),
            MAX_HELD_CART_CONTENT_BYTES
        );
        assert!(validate_content(&content).is_err());
    }

    #[test]
    fn held_link_pair_validation() {
        for value in [
            json!({"held_cart_id":"cart"}),
            json!({"held_cart_version":1}),
            json!({"held_cart_id":null,"held_cart_version":null}),
            json!({"held_cart_id":"", "held_cart_version":1}),
            json!({"held_cart_id":"cart", "held_cart_version":0}),
            json!({"held_cart_id":"cart", "held_cart_version":-1}),
            json!({"held_cart_id":"cart", "held_cart_version":1.5}),
            json!({"held_cart_id":"cart", "held_cart_version":true}),
            json!({"held_cart_id":"cart", "held_cart_version":2147483648_i64}),
        ] {
            assert_eq!(
                extract_held_link(&mut value.clone()).unwrap_err().code,
                "pos_held_cart_link_invalid"
            );
        }
        assert!(extract_held_link(&mut json!({})).unwrap().is_none());
        let held = extract_held_link(&mut json!({"held_cart_id":"cart","held_cart_version":1}))
            .unwrap()
            .unwrap();
        let draft = super::super::invoice_drafts::InvoiceDraftLink {
            draft_id: "draft".into(),
            draft_version: 1,
        };
        assert_eq!(
            validate_link_exclusion(Some(&held), Some(&draft))
                .unwrap_err()
                .code,
            "pos_held_cart_link_invalid"
        );
    }

    #[test]
    fn invalid_identifier_messages_name_the_held_sale_and_request() {
        assert_eq!(
            optional_id(Some(" "), "held_sale_id", MAX_ID_CHARS)
                .unwrap_err()
                .message,
            "The held sale is not valid. Reload and try again."
        );
        assert_eq!(
            optional_id(Some(" "), "idempotency_key", 80)
                .unwrap_err()
                .message,
            "The request is not valid. Reload and try again."
        );
    }
}

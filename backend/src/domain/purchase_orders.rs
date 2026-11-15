use std::collections::{HashMap, HashSet};
use std::str::FromStr;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::error::AppError;
use crate::ids::new_id;
use crate::money::{money_string, quantity_string, round_money};

use super::catalog_units::{
    PackPostingSnapshot, merge_pack_identity, resolve_quantity_intake, validate_stock_quantity,
};
use super::commerce::{AccessoryIntake, DeviceIntake, IdentifierInput, SettlementInput};
use super::ledger::{
    DocumentView, hash_payload, load_document, load_document_pool, lock_idempotency,
    record_idempotency, require_idempotency_key,
};
use super::money_registers::{RegisterSort, check_paging, check_search, search_tokens};
use super::purchase::{
    AccessoryReceiptValueOverride, PurchaseRequest, ReceiptQuantitySemantics,
    post_purchase_tx_with_accessory_value_overrides,
};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PurchaseOrderLineWrite {
    pub id: Option<String>,
    pub variant_id: String,
    pub quantity: String,
    pub unit_cost: String,
    #[serde(default)]
    pub pack_version_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PurchaseOrderCreate {
    pub idempotency_key: String,
    pub supplier_id: String,
    pub supplier_reference: Option<String>,
    pub memo: Option<String>,
    pub lines: Vec<PurchaseOrderLineWrite>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PurchaseOrderUpdate {
    pub expected_version: i32,
    pub supplier_id: String,
    pub supplier_reference: Option<String>,
    pub memo: Option<String>,
    pub lines: Vec<PurchaseOrderLineWrite>,
}

#[derive(Debug, Deserialize)]
pub struct PurchaseOrderTransition {
    pub expected_version: i32,
}

#[derive(Debug, Serialize)]
pub struct PurchaseOrderView {
    pub id: String,
    pub order_number: String,
    pub supplier_id: String,
    pub supplier_name: String,
    pub supplier_reference: String,
    pub status: String,
    pub version: i32,
    pub memo: String,
    pub total: String,
    pub created_at: String,
    pub updated_at: String,
    pub confirmed_at: Option<String>,
    pub cancelled_at: Option<String>,
    pub receipt_status: String,
    pub receipts: Vec<PurchaseOrderReceiptSummary>,
    pub lines: Vec<PurchaseOrderLineView>,
}

#[derive(Debug, Serialize)]
pub struct PurchaseOrderLineView {
    pub id: String,
    pub line_no: i32,
    pub variant_id: String,
    pub product_name: String,
    pub variant_name: String,
    pub sku: String,
    pub tracking_mode: String,
    pub required_identifier_kind: Option<String>,
    pub base_unit_symbol: Option<String>,
    pub quantity: String,
    pub unit_cost: String,
    pub line_amount: String,
    pub pack_version_id: Option<String>,
    pub pack_name: Option<String>,
    pub pack_symbol: Option<String>,
    pub transaction_quantity: Option<String>,
    pub transaction_unit_cost: Option<String>,
    pub received_quantity: String,
    pub received_line_amount: String,
    pub remaining_quantity: String,
}

#[derive(Debug, Serialize)]
pub struct PurchaseOrderReceiptSummary {
    pub id: String,
    pub document_id: String,
    pub document_number: String,
    pub total: String,
    pub posted_at: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PurchaseOrderReceiptRequest {
    pub idempotency_key: String,
    pub expected_version: i32,
    pub period_id: String,
    pub memo: Option<String>,
    pub lines: Vec<PurchaseOrderReceiptLineInput>,
    pub settlements: Vec<SettlementInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PurchaseOrderReceiptLineInput {
    pub order_line_id: String,
    pub quantity: String,
    pub devices: Option<Vec<PurchaseOrderReceiptDeviceInput>>,
    #[serde(default)]
    pub supplier_lot_code: Option<String>,
    #[serde(default)]
    pub expiry_date: Option<chrono::NaiveDate>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct PurchaseOrderReceiptDeviceInput {
    pub condition: String,
    pub identifiers: Vec<IdentifierInput>,
}

#[derive(Debug, Serialize)]
pub struct PurchaseOrderReceiptResult {
    pub receipt_id: String,
    pub document: DocumentView,
    pub order: PurchaseOrderView,
}

struct ReceiptLineTruth {
    order_line_id: String,
    variant_id: String,
    tracking_mode: String,
    required_identifier_kind: Option<String>,
    product_name: String,
    variant_name: String,
    sku: String,
    base_unit_id: Option<String>,
    base_unit_symbol: Option<String>,
    unit_cost: Decimal,
    quantity: Decimal,
    receipt_line_amount: Decimal,
    pack: Option<PackPostingSnapshot>,
    stock_precision_class: Option<String>,
    devices: Vec<PurchaseOrderReceiptDeviceInput>,
    supplier_lot_code: Option<String>,
    expiry_date: Option<chrono::NaiveDate>,
}

struct ValidLine {
    id: String,
    variant_id: String,
    product_name: String,
    variant_name: String,
    sku: String,
    tracking_mode: String,
    required_identifier_kind: Option<String>,
    base_unit_id: Option<String>,
    base_unit_symbol: Option<String>,
    quantity: Decimal,
    unit_cost: Decimal,
    line_amount: Decimal,
    pack: Option<PackPostingSnapshot>,
    stock_precision_class: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PurchaseOrderSummary {
    pub id: String,
    pub order_number: String,
    pub supplier_id: String,
    pub supplier_name: String,
    pub supplier_reference: String,
    pub status: String,
    pub version: i32,
    pub total: String,
    pub line_count: i64,
    pub receipt_status: String,
    pub updated_at: String,
}

pub async fn list_purchase_orders(pool: &PgPool) -> Result<Vec<PurchaseOrderSummary>, AppError> {
    let rows = sqlx::query(
        "SELECT po.id, po.order_number, po.supplier_id, p.display_name AS supplier_name,
                po.supplier_reference, po.status, po.version, po.updated_at,
                COALESCE(SUM(pol.line_amount), 0) AS total,
                COUNT(pol.id) AS line_count,
                BOOL_OR(COALESCE(recv.qty, 0) > 0) AS any_received,
                BOOL_AND(COALESCE(recv.qty, 0) = pol.quantity) AS all_received
         FROM purchase_orders po
         JOIN parties p ON p.id = po.supplier_id
         LEFT JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
         LEFT JOIN (
            SELECT purchase_order_line_id, SUM(quantity) AS qty
            FROM purchase_order_receipt_lines
            GROUP BY purchase_order_line_id
         ) recv ON recv.purchase_order_line_id = pol.id
         GROUP BY po.id, p.display_name
         ORDER BY po.updated_at DESC, po.id DESC",
    )
    .fetch_all(pool)
    .await?;
    rows.into_iter()
        .map(|row| {
            let line_count: i64 = row.try_get("line_count")?;
            let any_received: Option<bool> = row.try_get("any_received")?;
            let all_received: Option<bool> = row.try_get("all_received")?;
            let receipt_status = if line_count == 0 || any_received != Some(true) {
                "not_received"
            } else if all_received == Some(true) {
                "fully_received"
            } else {
                "partially_received"
            };
            Ok(PurchaseOrderSummary {
                id: row.try_get("id")?,
                order_number: row.try_get("order_number")?,
                supplier_id: row.try_get("supplier_id")?,
                supplier_name: row.try_get("supplier_name")?,
                supplier_reference: row.try_get("supplier_reference")?,
                status: row.try_get("status")?,
                version: row.try_get("version")?,
                total: money_string(row.try_get("total")?),
                line_count,
                receipt_status: receipt_status.into(),
                updated_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
                    .to_rfc3339(),
            })
        })
        .collect()
}

/// Sort keys of the Purchase orders register page.
pub const PURCHASE_ORDER_SORT_KEYS: [&str; 4] = ["updated", "number", "supplier", "total"];

/// A Purchase orders register view. `Confirmed` is every confirmed order,
/// received or not; `Partial` and `Received` follow `receipt_status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PurchaseOrderRegisterStatus {
    Draft,
    Confirmed,
    Partial,
    Received,
    Cancelled,
}

impl PurchaseOrderRegisterStatus {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "draft" => Ok(Self::Draft),
            "confirmed" => Ok(Self::Confirmed),
            "partial" => Ok(Self::Partial),
            "received" => Ok(Self::Received),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(AppError::validation(
                "Choose draft, confirmed, partial, received or cancelled orders.",
            )),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Confirmed => "confirmed",
            Self::Partial => "partial",
            Self::Received => "received",
            Self::Cancelled => "cancelled",
        }
    }
}

pub struct PurchaseOrderPageFilter<'a> {
    pub status: Option<PurchaseOrderRegisterStatus>,
    pub supplier_id: Option<&'a str>,
    /// Every word must appear in the order number, the supplier's current
    /// name or the supplier reference.
    pub search: Option<&'a str>,
    /// `key` is one of [`PURCHASE_ORDER_SORT_KEYS`].
    pub sort: RegisterSort,
    pub offset: i64,
    pub limit: i64,
    /// The shop's purchase order properties: filters narrow the page and a
    /// sort property orders it before `sort`.
    pub custom: &'a super::custom_properties::CustomRecordQuery,
}

/// One page of the Purchase orders register; `total` counts every order
/// matching the filters.
#[derive(Debug, Serialize)]
pub struct PurchaseOrderPage {
    pub rows: Vec<PurchaseOrderSummary>,
    pub has_more: bool,
    pub total: i64,
}

/// The register's default order: last changed first.
pub fn purchase_order_default_sort() -> RegisterSort {
    RegisterSort {
        key: "updated",
        ascending: false,
    }
}

/// The Purchase orders register, filtered, ordered and paged by the server.
/// Every order other than last changed breaks ties last changed first.
pub async fn list_purchase_order_page(
    pool: &PgPool,
    filter: &PurchaseOrderPageFilter<'_>,
) -> Result<PurchaseOrderPage, AppError> {
    check_paging(filter.offset, filter.limit)?;
    if !PURCHASE_ORDER_SORT_KEYS.contains(&filter.sort.key) {
        return Err(AppError::validation("Choose a valid sort order."));
    }
    check_search(filter.search)?;
    let tokens = search_tokens(filter.search);
    let query = sqlx::query(concat!(
        "WITH listed AS (
            SELECT po.id, po.order_number, po.supplier_id, p.display_name AS supplier_name,
                   po.supplier_reference, po.status, po.version, po.updated_at,
                   COALESCE(SUM(pol.line_amount), 0) AS total,
                   COUNT(pol.id) AS line_count,
                   BOOL_OR(COALESCE(recv.qty, 0) > 0) AS any_received,
                   BOOL_AND(COALESCE(recv.qty, 0) = pol.quantity) AS all_received
            FROM purchase_orders po
            JOIN parties p ON p.id = po.supplier_id
            LEFT JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
            LEFT JOIN (
               SELECT purchase_order_line_id, SUM(quantity) AS qty
               FROM purchase_order_receipt_lines
               GROUP BY purchase_order_line_id
            ) recv ON recv.purchase_order_line_id = pol.id
            WHERE ($1::text IS NULL OR po.supplier_id = $1)
              AND NOT EXISTS (
                  SELECT 1 FROM unnest($2::text[]) token
                  WHERE strpos(lower(concat_ws(' ', po.order_number, p.display_name,
                                               po.supplier_reference)), token) = 0)
              AND ",
        crate::custom_property_filter_sql!("po.id", "$8", "$9", "$10"),
        "
            GROUP BY po.id, p.display_name
         ), statused AS (
            SELECT listed.*,
                   CASE
                       WHEN line_count = 0 OR any_received IS NOT TRUE THEN 'not_received'
                       WHEN all_received THEN 'fully_received'
                       ELSE 'partially_received'
                   END AS receipt_status
            FROM listed
         )
         SELECT statused.*, COUNT(*) OVER () AS total_count FROM statused",
        crate::custom_property_sort_join_sql!("statused.id", "$11"),
        "
         WHERE $3::text IS NULL
            OR ($3 IN ('draft', 'confirmed', 'cancelled') AND status = $3)
            OR ($3 = 'partial' AND receipt_status = 'partially_received')
            OR ($3 = 'received' AND receipt_status = 'fully_received')
         ORDER BY ",
        crate::custom_property_sort_sql!("$12", "$13", "$14"),
        "
            CASE WHEN $4 = 'number' AND $5 THEN length(order_number) END ASC,
            CASE WHEN $4 = 'number' AND $5 THEN order_number END ASC,
            CASE WHEN $4 = 'number' AND NOT $5 THEN length(order_number) END DESC,
            CASE WHEN $4 = 'number' AND NOT $5 THEN order_number END DESC,
            CASE WHEN $4 = 'supplier' AND $5 THEN lower(supplier_name) END ASC,
            CASE WHEN $4 = 'supplier' AND NOT $5 THEN lower(supplier_name) END DESC,
            CASE WHEN $4 = 'total' AND $5 THEN total END ASC,
            CASE WHEN $4 = 'total' AND NOT $5 THEN total END DESC,
            CASE WHEN $4 = 'updated' AND $5 THEN updated_at END ASC,
            CASE WHEN $4 = 'updated' AND $5 THEN id END ASC,
            updated_at DESC, id DESC
         LIMIT $6 OFFSET $7"
    ))
    .bind(filter.supplier_id)
    .bind(&tokens)
    .bind(filter.status.map(PurchaseOrderRegisterStatus::as_str))
    .bind(filter.sort.key)
    .bind(filter.sort.ascending)
    .bind(filter.limit + 1)
    .bind(filter.offset);
    let rows = filter
        .custom
        .bind_filters_and_sort(query)
        .fetch_all(pool)
        .await?;
    let has_more = rows.len() as i64 > filter.limit;
    let total = match rows.first() {
        Some(row) => row.try_get::<i64, _>("total_count")?,
        None => 0,
    };
    let rows = rows
        .into_iter()
        .take(filter.limit as usize)
        .map(|row| {
            Ok(PurchaseOrderSummary {
                id: row.try_get("id")?,
                order_number: row.try_get("order_number")?,
                supplier_id: row.try_get("supplier_id")?,
                supplier_name: row.try_get("supplier_name")?,
                supplier_reference: row.try_get("supplier_reference")?,
                status: row.try_get("status")?,
                version: row.try_get("version")?,
                total: money_string(row.try_get("total")?),
                line_count: row.try_get("line_count")?,
                receipt_status: row.try_get("receipt_status")?,
                updated_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
                    .to_rfc3339(),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(PurchaseOrderPage {
        rows,
        has_more,
        total,
    })
}

pub async fn get_purchase_order(pool: &PgPool, id: &str) -> Result<PurchaseOrderView, AppError> {
    load_purchase_order(pool, id).await
}

pub async fn create_purchase_order(
    pool: &PgPool,
    actor_id: &str,
    request: PurchaseOrderCreate,
) -> Result<PurchaseOrderView, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let memo = validate_memo(request.memo.as_deref())?;
    let supplier_reference = validate_supplier_reference(request.supplier_reference.as_deref())?;
    let payload_hash = hash_payload(&serde_json::to_value(&request).unwrap_or_default());
    let mut tx = pool.begin().await?;
    let lock_key = format!(
        "purchase-order:{actor_id}:{}",
        request.idempotency_key.trim()
    );
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(lock_key)
        .execute(&mut *tx)
        .await?;
    if let Some(existing) = sqlx::query(
        "SELECT id, payload_hash FROM purchase_orders
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(request.idempotency_key.trim())
    .fetch_optional(&mut *tx)
    .await?
    {
        let existing_hash: String = existing.try_get("payload_hash")?;
        if existing_hash != payload_hash {
            return Err(AppError::idempotency_mismatch());
        }
        let id: String = existing.try_get("id")?;
        tx.commit().await?;
        return load_purchase_order(pool, &id).await;
    }
    validate_supplier(&mut tx, &request.supplier_id).await?;
    let lines = validate_lines(&mut tx, &request.lines, None).await?;
    let id = new_id();
    let order_number: String = sqlx::query_scalar(
        "SELECT 'ORD-' || lpad(nextval('purchase_order_number_seq')::text, 6, '0')",
    )
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO purchase_orders (
            id, order_number, supplier_id, supplier_reference, status, memo,
            created_by_user_id, idempotency_key, payload_hash
         ) VALUES ($1,$2,$3,$4,'draft',$5,$6,$7,$8)",
    )
    .bind(&id)
    .bind(&order_number)
    .bind(&request.supplier_id)
    .bind(supplier_reference)
    .bind(memo)
    .bind(actor_id)
    .bind(request.idempotency_key.trim())
    .bind(payload_hash)
    .execute(&mut *tx)
    .await?;
    replace_lines(&mut tx, &id, lines).await?;
    write_audit(&mut tx, actor_id, "purchase_order.create", &id, 1).await?;
    tx.commit().await?;
    load_purchase_order(pool, &id).await
}

pub async fn update_purchase_order(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: PurchaseOrderUpdate,
) -> Result<PurchaseOrderView, AppError> {
    let memo = validate_memo(request.memo.as_deref())?;
    let supplier_reference = validate_supplier_reference(request.supplier_reference.as_deref())?;
    let mut tx = pool.begin().await?;
    lock_draft(&mut tx, id, request.expected_version).await?;
    validate_supplier(&mut tx, &request.supplier_id).await?;
    let lines = validate_lines(&mut tx, &request.lines, Some(id)).await?;
    sqlx::query(
        "UPDATE purchase_orders SET supplier_id = $2, supplier_reference = $3, memo = $4,
                version = version + 1, updated_at = now()
         WHERE id = $1 AND version = $5",
    )
    .bind(id)
    .bind(&request.supplier_id)
    .bind(supplier_reference)
    .bind(memo)
    .bind(request.expected_version)
    .execute(&mut *tx)
    .await?;
    replace_lines(&mut tx, id, lines).await?;
    write_audit(
        &mut tx,
        actor_id,
        "purchase_order.update",
        id,
        request.expected_version + 1,
    )
    .await?;
    tx.commit().await?;
    load_purchase_order(pool, id).await
}

pub async fn confirm_purchase_order(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: PurchaseOrderTransition,
) -> Result<PurchaseOrderView, AppError> {
    let mut tx = pool.begin().await?;
    let supplier_id = lock_draft(&mut tx, id, request.expected_version).await?;
    validate_supplier(&mut tx, &supplier_id).await?;
    let writes = load_line_writes(&mut tx, id).await?;
    let lines = validate_lines(&mut tx, &writes, Some(id)).await?;
    replace_lines(&mut tx, id, lines).await?;
    sqlx::query(
        "UPDATE purchase_orders SET status = 'confirmed', version = version + 1,
                confirmed_by_user_id = $2, confirmed_at = now(), updated_at = now()
         WHERE id = $1 AND version = $3",
    )
    .bind(id)
    .bind(actor_id)
    .bind(request.expected_version)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "purchase_order.confirm",
        id,
        request.expected_version + 1,
    )
    .await?;
    tx.commit().await?;
    load_purchase_order(pool, id).await
}

pub async fn receive_purchase_order(
    pool: &PgPool,
    actor_id: &str,
    order_id: &str,
    request: PurchaseOrderReceiptRequest,
) -> Result<PurchaseOrderReceiptResult, AppError> {
    require_idempotency_key(&request.idempotency_key)?;
    let memo = validate_memo(request.memo.as_deref())?.to_string();
    // The receipt posts a purchase, whose memo is capped like every posting memo.
    super::ledger::check_posting_memo(Some(&memo))?;
    let payload_hash = hash_payload(&json!({
        "purchase_order_id": order_id,
        "request": &request,
    }));
    let mut tx = pool.begin().await?;
    if let Some((document_id, _)) =
        lock_idempotency(&mut tx, actor_id, &request.idempotency_key, &payload_hash).await?
    {
        let receipt_id: String = sqlx::query_scalar(
            "SELECT id FROM purchase_order_receipts
             WHERE purchase_order_id = $1 AND purchase_document_id = $2",
        )
        .bind(order_id)
        .bind(&document_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            AppError::conflict(
                "We couldn't confirm this receipt was saved. Check the order before trying again.",
            )
        })?;
        tx.commit().await?;
        return Ok(PurchaseOrderReceiptResult {
            receipt_id,
            document: load_document_pool(pool, &document_id).await?,
            order: load_purchase_order(pool, order_id).await?,
        });
    }
    super::transaction_date::admit_today(&mut tx, actor_id).await?;

    let order = sqlx::query(
        "SELECT status, version, supplier_id
         FROM purchase_orders WHERE id = $1 FOR UPDATE",
    )
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("Purchase order not found."))?;
    let status: String = order.try_get("status")?;
    let version: i32 = order.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This purchase order changed. Reload it and try again.",
        ));
    }
    if status != "confirmed" {
        return Err(AppError::conflict(
            "Only a confirmed purchase order can be received.",
        ));
    }
    if request.lines.is_empty() {
        return Err(AppError::validation(
            "Enter a quantity to receive on at least one line.",
        ));
    }

    let mut requested_by_line = HashMap::new();
    for line in &request.lines {
        if requested_by_line
            .insert(line.order_line_id.as_str(), line)
            .is_some()
        {
            return Err(AppError::validation("The same line is listed twice."));
        }
    }

    let line_rows = sqlx::query(
        "SELECT pol.id, pol.variant_id, pol.product_name_snapshot,
                pol.variant_name_snapshot, pol.sku_snapshot,
                pol.tracking_mode_snapshot, pol.required_identifier_kind_snapshot,
                pol.base_unit_id_snapshot, pol.base_unit_symbol_snapshot,
                pol.quantity, pol.unit_cost, pol.line_amount,
                pol.pack_version_id_snapshot, pol.pack_key_snapshot,
                pol.pack_version_snapshot, pol.pack_name_snapshot,
                pol.pack_symbol_snapshot, pol.stock_numerator_snapshot,
                pol.stock_denominator_snapshot, pol.transaction_quantity_snapshot,
                pol.transaction_unit_cost_snapshot, pol.stock_precision_class_snapshot,
                COALESCE(SUM(porl.quantity), 0) AS received_quantity,
                COALESCE(SUM(porl.line_amount), 0) AS received_line_amount
         FROM purchase_order_lines pol
         LEFT JOIN purchase_order_receipt_lines porl ON porl.purchase_order_line_id = pol.id
         WHERE pol.purchase_order_id = $1
         GROUP BY pol.id
         ORDER BY pol.line_no",
    )
    .bind(order_id)
    .fetch_all(&mut *tx)
    .await?;
    let known_line_ids = line_rows
        .iter()
        .map(|row| row.try_get::<String, _>("id"))
        .collect::<Result<HashSet<_>, _>>()?;
    if requested_by_line
        .keys()
        .any(|line_id| !known_line_ids.contains(*line_id))
    {
        return Err(AppError::validation(
            "That line is not on this purchase order.",
        ));
    }

    let mut receipt_lines = Vec::with_capacity(request.lines.len());
    for row in line_rows {
        let order_line_id: String = row.try_get("id")?;
        let Some(input) = requested_by_line.get(order_line_id.as_str()) else {
            continue;
        };
        let quantity = Decimal::from_str(input.quantity.trim())
            .map_err(|_| AppError::validation("Enter a quantity above zero."))?;
        if quantity <= Decimal::ZERO || quantity.scale() > 4 {
            return Err(AppError::validation(
                "Enter a quantity above zero with at most 4 decimal places.",
            ));
        }
        let ordered: Decimal = row.try_get("quantity")?;
        let received: Decimal = row.try_get("received_quantity")?;
        if received + quantity > ordered {
            return Err(AppError::conflict(
                "That is more than is still to be received on this line.",
            ));
        }
        let tracking_mode: String = row.try_get("tracking_mode_snapshot")?;
        let devices = input.devices.clone().unwrap_or_default();
        if tracking_mode == "serialized" {
            if quantity.fract() != Decimal::ZERO {
                return Err(AppError::validation(
                    "Devices must be received in whole numbers.",
                ));
            }
            let expected_devices = quantity
                .to_usize()
                .ok_or_else(|| AppError::validation("That quantity of devices is too large."))?;
            if devices.len() != expected_devices {
                return Err(AppError::validation(
                    "Enter one IMEI or serial number for each device received.",
                ));
            }
        } else if !devices.is_empty() {
            return Err(AppError::validation(
                "Accessories are received by quantity. Remove the IMEI or serial numbers.",
            ));
        }
        let pack = match row.try_get::<Option<String>, _>("pack_version_id_snapshot")? {
            Some(pack_version_id) => Some(PackPostingSnapshot {
                pack_version_id,
                pack_key: row.try_get("pack_key_snapshot")?,
                version: row.try_get("pack_version_snapshot")?,
                name: row.try_get("pack_name_snapshot")?,
                symbol: row.try_get("pack_symbol_snapshot")?,
                stock_numerator: row
                    .try_get::<i64, _>("stock_numerator_snapshot")?
                    .to_string(),
                stock_denominator: row
                    .try_get::<i64, _>("stock_denominator_snapshot")?
                    .to_string(),
                transaction_quantity: row
                    .try_get::<Decimal, _>("transaction_quantity_snapshot")?
                    .to_string(),
                transaction_unit_cost: money_string(row.try_get("transaction_unit_cost_snapshot")?),
            }),
            None => None,
        };
        let ordered_line_amount: Decimal = row.try_get("line_amount")?;
        let received_line_amount: Decimal = row.try_get("received_line_amount")?;
        let receipt_line_amount = if pack.is_some() {
            let remaining_stock_quantity = ordered - received;
            let remaining_value = ordered_line_amount - received_line_amount;
            if quantity == remaining_stock_quantity {
                remaining_value
            } else {
                round_money(remaining_value * quantity / remaining_stock_quantity)
            }
        } else {
            round_money(quantity * row.try_get::<Decimal, _>("unit_cost")?)
        };
        if pack.is_some()
            && quantity != ordered - received
            && ordered_line_amount - received_line_amount - receipt_line_amount <= Decimal::ZERO
        {
            return Err(AppError::validation(
                "Receiving part of this line would use up its whole remaining value. Receive the remaining stock together.",
            ));
        }
        receipt_lines.push(ReceiptLineTruth {
            order_line_id,
            supplier_lot_code: input.supplier_lot_code.clone(),
            expiry_date: input.expiry_date,
            variant_id: row.try_get("variant_id")?,
            tracking_mode,
            required_identifier_kind: row.try_get("required_identifier_kind_snapshot")?,
            product_name: row.try_get("product_name_snapshot")?,
            variant_name: row.try_get("variant_name_snapshot")?,
            sku: row.try_get("sku_snapshot")?,
            base_unit_id: row.try_get("base_unit_id_snapshot")?,
            base_unit_symbol: row.try_get("base_unit_symbol_snapshot")?,
            unit_cost: row.try_get("unit_cost")?,
            quantity,
            receipt_line_amount,
            pack,
            stock_precision_class: row.try_get("stock_precision_class_snapshot")?,
            devices,
        });
    }
    receipt_lines.sort_by(|left, right| {
        (&left.variant_id, &left.order_line_id).cmp(&(&right.variant_id, &right.order_line_id))
    });
    validate_receipt_catalog_semantics(&mut tx, &receipt_lines).await?;

    let mut devices = Vec::new();
    let mut accessories = Vec::new();
    let mut value_overrides = Vec::new();
    for line in &receipt_lines {
        if line.tracking_mode == "serialized" {
            for device in &line.devices {
                devices.push(DeviceIntake {
                    variant_id: line.variant_id.clone(),
                    condition: device.condition.clone(),
                    unit_cost: money_string(line.unit_cost),
                    identifiers: device.identifiers.clone(),
                    notes: None,
                });
            }
        } else {
            let legacy_unconfigured = line.stock_precision_class.is_none();
            let (quantity, unit_cost, pack_version_id) = if let Some(pack) = &line.pack {
                value_overrides.push(AccessoryReceiptValueOverride {
                    variant_id: line.variant_id.clone(),
                    stock_quantity: line.quantity,
                    line_amount: line.receipt_line_amount,
                    pack: Some(pack.clone()),
                    quantity_semantics: ReceiptQuantitySemantics::ConfirmedPrecision,
                });
                (
                    pack.transaction_quantity.clone(),
                    pack.transaction_unit_cost.clone(),
                    Some(pack.pack_version_id.clone()),
                )
            } else {
                if legacy_unconfigured {
                    value_overrides.push(AccessoryReceiptValueOverride {
                        variant_id: line.variant_id.clone(),
                        stock_quantity: line.quantity,
                        line_amount: line.receipt_line_amount,
                        pack: None,
                        quantity_semantics: ReceiptQuantitySemantics::LegacyUnconfigured,
                    });
                }
                (
                    quantity_string(line.quantity),
                    money_string(line.unit_cost),
                    None,
                )
            };
            accessories.push(AccessoryIntake {
                variant_id: line.variant_id.clone(),
                quantity,
                unit_cost,
                pack_version_id,
                supplier_lot_code: line.supplier_lot_code.clone(),
                expiry_date: line.expiry_date,
                supplier_id: None,
            });
        }
    }

    let document_id = new_id();
    let supplier_id: String = order.try_get("supplier_id")?;
    let posted = post_purchase_tx_with_accessory_value_overrides(
        &mut tx,
        actor_id,
        PurchaseRequest {
            idempotency_key: request.idempotency_key.clone(),
            period_id: request.period_id,
            party_id: supplier_id,
            source: "supplier".into(),
            memo: Some(memo),
            devices: Some(devices),
            accessories: Some(accessories),
            settlements: request.settlements,
        },
        Some(document_id.clone()),
        None,
        None,
        false,
        &value_overrides,
    )
    .await?;
    apply_receipt_identity_snapshots(&mut tx, &posted.id, &receipt_lines).await?;
    let receipt_id = new_id();
    sqlx::query(
        "INSERT INTO purchase_order_receipts (
            id, purchase_order_id, purchase_document_id, created_by_user_id,
            idempotency_key, payload_hash
         ) VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(&receipt_id)
    .bind(order_id)
    .bind(&posted.id)
    .bind(actor_id)
    .bind(request.idempotency_key.trim())
    .bind(&payload_hash)
    .execute(&mut *tx)
    .await?;
    for line in &receipt_lines {
        sqlx::query(
            "INSERT INTO purchase_order_receipt_lines (
                id, receipt_id, purchase_order_line_id, quantity, line_amount
             ) VALUES ($1,$2,$3,$4,$5)",
        )
        .bind(new_id())
        .bind(&receipt_id)
        .bind(&line.order_line_id)
        .bind(line.quantity)
        .bind(line.receipt_line_amount)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "UPDATE purchase_orders SET version = version + 1, updated_at = now()
         WHERE id = $1 AND version = $2",
    )
    .bind(order_id)
    .bind(request.expected_version)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,'purchase_order.receive','purchase_order',$3,$4)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(order_id)
    .bind(json!({
        "version": request.expected_version + 1,
        "receipt_id": &receipt_id,
        "document_id": &posted.id,
    }))
    .execute(&mut *tx)
    .await?;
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
    let posted = load_document(&mut tx, &document_id).await?;
    tx.commit().await?;

    Ok(PurchaseOrderReceiptResult {
        receipt_id,
        document: posted,
        order: load_purchase_order(pool, order_id).await?,
    })
}

async fn validate_receipt_catalog_semantics(
    tx: &mut Transaction<'_, Postgres>,
    receipt_lines: &[ReceiptLineTruth],
) -> Result<(), AppError> {
    let variant_ids = receipt_lines
        .iter()
        .map(|line| line.variant_id.clone())
        .collect::<Vec<_>>();
    let rows = sqlx::query(
        "SELECT v.id, v.tracking_mode, v.required_identifier_kind, v.base_unit_id,
                v.stock_precision_class, u.symbol AS base_unit_symbol
         FROM variants v
         LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
         WHERE v.id = ANY($1)
         ORDER BY v.id
         FOR SHARE OF v",
    )
    .bind(&variant_ids)
    .fetch_all(&mut **tx)
    .await?;
    if rows.len() != receipt_lines.len() {
        return Err(AppError::conflict(
            "The item's receiving settings changed since the order was confirmed.",
        ));
    }
    for (line, row) in receipt_lines.iter().zip(rows) {
        let current_variant_id: String = row.try_get("id")?;
        let current_tracking_mode: String = row.try_get("tracking_mode")?;
        let current_identifier_kind: Option<String> = row.try_get("required_identifier_kind")?;
        let current_base_unit_id: Option<String> = row.try_get("base_unit_id")?;
        let current_base_unit_symbol: Option<String> = row.try_get("base_unit_symbol")?;
        let current_precision: Option<String> = row.try_get("stock_precision_class")?;
        if line.stock_precision_class.is_some() {
            validate_stock_quantity(tx, &line.variant_id, line.quantity).await?;
        }
        let stable_unit_matches = match (&line.base_unit_id, &line.base_unit_symbol) {
            (Some(expected_id), _) => current_base_unit_id.as_ref() == Some(expected_id),
            (None, Some(legacy_symbol)) => current_base_unit_symbol
                .as_deref()
                .is_some_and(|symbol| symbol.eq_ignore_ascii_case(legacy_symbol)),
            (None, None) => current_base_unit_id.is_none(),
        };
        if current_variant_id != line.variant_id
            || current_tracking_mode != line.tracking_mode
            || (line.tracking_mode == "serialized"
                && current_identifier_kind != line.required_identifier_kind)
            || (line.stock_precision_class.is_some()
                && current_precision != line.stock_precision_class)
            || !stable_unit_matches
        {
            return Err(AppError::conflict(
                "The item's tracking, IMEI or serial number and unit settings changed since the order was confirmed. Restore them before receiving.",
            ));
        }
        if let Some(pack) = &line.pack {
            let current_pack = sqlx::query(
                "SELECT variant_id, pack_key, version, name, symbol,
                        stock_numerator, stock_denominator
                 FROM catalog_pack_versions WHERE id = $1 FOR SHARE",
            )
            .bind(&pack.pack_version_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| {
                AppError::conflict(
                    "The pack on this order is no longer available, so it cannot be received.",
                )
            })?;
            let ratio_matches = current_pack.try_get::<String, _>("variant_id")? == line.variant_id
                && current_pack.try_get::<String, _>("pack_key")? == pack.pack_key
                && current_pack.try_get::<i32, _>("version")? == pack.version
                && current_pack.try_get::<String, _>("name")? == pack.name
                && current_pack.try_get::<String, _>("symbol")? == pack.symbol
                && current_pack
                    .try_get::<i64, _>("stock_numerator")?
                    .to_string()
                    == pack.stock_numerator
                && current_pack
                    .try_get::<i64, _>("stock_denominator")?
                    .to_string()
                    == pack.stock_denominator;
            if !ratio_matches {
                return Err(AppError::conflict(
                    "The pack settings changed since the order was confirmed.",
                ));
            }
        }
    }
    Ok(())
}

async fn apply_receipt_identity_snapshots(
    tx: &mut Transaction<'_, Postgres>,
    document_id: &str,
    receipt_lines: &[ReceiptLineTruth],
) -> Result<(), AppError> {
    let document_lines = sqlx::query(
        "SELECT id, variant_id, device_id, identity_snapshot
         FROM document_lines WHERE document_id = $1 ORDER BY line_no",
    )
    .bind(document_id)
    .fetch_all(&mut **tx)
    .await?;
    for document_line in document_lines {
        let variant_id: String = document_line
            .try_get::<Option<String>, _>("variant_id")?
            .ok_or_else(AppError::internal)?;
        let truth = receipt_lines
            .iter()
            .find(|line| line.variant_id == variant_id)
            .ok_or_else(AppError::internal)?;
        let device_id: Option<String> = document_line.try_get("device_id")?;
        let mut imeis = Vec::new();
        let mut serial: Option<String> = None;
        let mut serial_manufacturer_scope: Option<String> = None;
        if let Some(device_id) = device_id {
            let identifier_rows = sqlx::query(
                "SELECT identifier_type, value, manufacturer_scope
                 FROM device_identifiers WHERE device_id = $1 ORDER BY identifier_type, value",
            )
            .bind(device_id)
            .fetch_all(&mut **tx)
            .await?;
            for identifier in identifier_rows {
                let identifier_type: String = identifier.try_get("identifier_type")?;
                if identifier_type == "imei" {
                    imeis.push(identifier.try_get::<String, _>("value")?);
                } else if identifier_type == "serial" {
                    serial = Some(identifier.try_get::<String, _>("value")?);
                    serial_manufacturer_scope = identifier.try_get("manufacturer_scope")?;
                }
            }
        }
        let mut identity: serde_json::Value = document_line.try_get("identity_snapshot")?;
        let ordered_identity = json!({
            "recorded_at_posting": true,
            "product_name": &truth.product_name,
            "variant_name": &truth.variant_name,
            "sku": &truth.sku,
            "base_unit_name": null,
            "base_unit_symbol": &truth.base_unit_symbol,
            "imeis": imeis,
            "serial": serial,
            "serial_manufacturer_scope": serial_manufacturer_scope,
            "service_name": null,
            "stock_precision_class": &truth.stock_precision_class,
        });
        identity
            .as_object_mut()
            .ok_or_else(AppError::internal)?
            .extend(
                ordered_identity
                    .as_object()
                    .ok_or_else(AppError::internal)?
                    .clone(),
            );
        if let Some(pack) = &truth.pack {
            identity = merge_pack_identity(identity, pack);
            if let Some(object) = identity.as_object_mut() {
                object.remove("transaction_quantity");
                object.remove("transaction_unit_cost");
                object.insert(
                    "ordered_transaction_quantity".into(),
                    json!(pack.transaction_quantity),
                );
                object.insert(
                    "ordered_transaction_unit_cost".into(),
                    json!(pack.transaction_unit_cost),
                );
            }
        }
        sqlx::query("UPDATE document_lines SET identity_snapshot = $2 WHERE id = $1")
            .bind(document_line.try_get::<String, _>("id")?)
            .bind(identity)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

pub async fn cancel_purchase_order(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    request: PurchaseOrderTransition,
) -> Result<PurchaseOrderView, AppError> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT status, version FROM purchase_orders WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("Purchase order not found."))?;
    let status: String = row.try_get("status")?;
    let version: i32 = row.try_get("version")?;
    if version != request.expected_version {
        return Err(AppError::conflict(
            "This purchase order changed. Reload it and try again.",
        ));
    }
    if status == "cancelled" {
        return Err(AppError::conflict("Purchase order is already cancelled."));
    }
    let has_receipts: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM purchase_order_receipts WHERE purchase_order_id = $1)",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if has_receipts {
        return Err(AppError::conflict(
            "A purchase order cannot be cancelled after goods were received.",
        ));
    }
    sqlx::query(
        "UPDATE purchase_orders SET status = 'cancelled', version = version + 1,
                cancelled_by_user_id = $2, cancelled_at = now(), updated_at = now()
         WHERE id = $1 AND version = $3",
    )
    .bind(id)
    .bind(actor_id)
    .bind(request.expected_version)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "purchase_order.cancel",
        id,
        request.expected_version + 1,
    )
    .await?;
    tx.commit().await?;
    load_purchase_order(pool, id).await
}

fn validate_memo(value: Option<&str>) -> Result<&str, AppError> {
    let value = value.unwrap_or("").trim();
    if value.len() > 2000 {
        return Err(AppError::validation("The note is too long."));
    }
    Ok(value)
}

fn validate_supplier_reference(value: Option<&str>) -> Result<&str, AppError> {
    let value = value.unwrap_or("").trim();
    if value.len() > 200 {
        return Err(AppError::validation("The supplier reference is too long."));
    }
    Ok(value)
}

async fn validate_supplier(
    tx: &mut Transaction<'_, Postgres>,
    supplier_id: &str,
) -> Result<(), AppError> {
    let row = sqlx::query(
        "SELECT is_supplier, is_active FROM parties
         WHERE id = $1 FOR SHARE",
    )
    .bind(supplier_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| {
        AppError::validation("That supplier is not active. Choose an active supplier.")
    })?;
    let is_supplier: bool = row.try_get("is_supplier")?;
    let is_active: bool = row.try_get("is_active")?;
    if !is_supplier || !is_active {
        return Err(AppError::validation(
            "That supplier is not active. Choose an active supplier.",
        ));
    }
    Ok(())
}

async fn validate_lines(
    tx: &mut Transaction<'_, Postgres>,
    writes: &[PurchaseOrderLineWrite],
    order_id: Option<&str>,
) -> Result<Vec<ValidLine>, AppError> {
    if writes.is_empty() {
        return Err(AppError::validation(
            "Purchase order needs at least one line.",
        ));
    }
    if writes.len() > 200 {
        return Err(AppError::validation(
            "A purchase order can have at most 200 lines.",
        ));
    }
    let mut variant_ids = HashSet::new();
    let mut line_ids = HashSet::new();
    let mut resolved_line_ids = Vec::with_capacity(writes.len());
    for write in writes {
        if !variant_ids.insert(write.variant_id.as_str()) {
            return Err(AppError::validation(
                "The same item is listed twice. Combine the lines.",
            ));
        }
        let id = write.id.clone().unwrap_or_else(new_id);
        if !line_ids.insert(id.clone()) {
            return Err(AppError::validation("The same line is listed twice."));
        }
        resolved_line_ids.push(id.clone());
        if let Some(order_id) = order_id
            && write.id.is_some()
        {
            let belongs: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM purchase_order_lines
                     WHERE id = $1 AND purchase_order_id = $2)",
            )
            .bind(&id)
            .bind(order_id)
            .fetch_one(&mut **tx)
            .await?;
            if !belongs {
                return Err(AppError::validation(
                    "That line is not on this purchase order.",
                ));
            }
        }
    }

    let mut sorted_variant_ids = variant_ids
        .into_iter()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    sorted_variant_ids.sort();
    let variant_rows = sqlx::query(
        "SELECT id, product_id, sku, name, tracking_mode, required_identifier_kind,
                base_unit_id, stock_precision_class, is_active
         FROM variants WHERE id = ANY($1)
         ORDER BY id FOR SHARE",
    )
    .bind(&sorted_variant_ids)
    .fetch_all(&mut **tx)
    .await?;
    if variant_rows.len() != sorted_variant_ids.len() {
        return Err(AppError::validation("Choose an active item."));
    }
    let mut product_ids = variant_rows
        .iter()
        .map(|row| row.try_get::<String, _>("product_id"))
        .collect::<Result<Vec<_>, _>>()?;
    product_ids.sort();
    product_ids.dedup();
    let product_rows = sqlx::query(
        "SELECT id, name, is_active FROM products WHERE id = ANY($1)
         ORDER BY id FOR SHARE",
    )
    .bind(&product_ids)
    .fetch_all(&mut **tx)
    .await?;
    if product_rows.len() != product_ids.len() {
        return Err(AppError::validation("Choose an active item."));
    }
    let mut base_unit_ids = variant_rows
        .iter()
        .map(|row| row.try_get::<Option<String>, _>("base_unit_id"))
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
    base_unit_ids.sort();
    base_unit_ids.dedup();
    let base_unit_rows = sqlx::query(
        "SELECT id, symbol, is_active FROM catalog_base_units WHERE id = ANY($1)
         ORDER BY id FOR SHARE",
    )
    .bind(&base_unit_ids)
    .fetch_all(&mut **tx)
    .await?;
    if base_unit_rows.len() != base_unit_ids.len() {
        return Err(AppError::validation("Choose an active unit."));
    }

    let products = product_rows
        .into_iter()
        .map(|row| {
            Ok((
                row.try_get::<String, _>("id")?,
                (
                    row.try_get::<String, _>("name")?,
                    row.try_get::<bool, _>("is_active")?,
                ),
            ))
        })
        .collect::<Result<HashMap<_, _>, sqlx::Error>>()?;
    let base_units = base_unit_rows
        .into_iter()
        .map(|row| {
            Ok((
                row.try_get::<String, _>("id")?,
                (
                    row.try_get::<String, _>("symbol")?,
                    row.try_get::<bool, _>("is_active")?,
                ),
            ))
        })
        .collect::<Result<HashMap<_, _>, sqlx::Error>>()?;
    let variants = variant_rows
        .into_iter()
        .map(|row| Ok((row.try_get::<String, _>("id")?, row)))
        .collect::<Result<HashMap<_, _>, sqlx::Error>>()?;

    let mut result = Vec::with_capacity(writes.len());
    for (write, id) in writes.iter().zip(resolved_line_ids) {
        let row = variants
            .get(&write.variant_id)
            .ok_or_else(|| AppError::validation("Choose an active item."))?;
        let variant_active: bool = row.try_get("is_active")?;
        let product_id: String = row.try_get("product_id")?;
        let (product_name, product_active) = products
            .get(&product_id)
            .ok_or_else(|| AppError::validation("Choose an active item."))?;
        if !variant_active || !product_active {
            return Err(AppError::validation("Choose an active item."));
        }
        let base_unit_id: Option<String> = row.try_get("base_unit_id")?;
        let base_unit_symbol = if let Some(base_unit_id) = base_unit_id.as_ref() {
            let (symbol, active) = base_units
                .get(base_unit_id)
                .ok_or_else(|| AppError::validation("Choose an active unit."))?;
            if !active {
                return Err(AppError::validation("Choose an active unit."));
            }
            Some(symbol.clone())
        } else {
            None
        };
        let entered_quantity = Decimal::from_str(write.quantity.trim())
            .map_err(|_| AppError::validation("Enter a quantity above zero."))?;
        if entered_quantity <= Decimal::ZERO || entered_quantity.scale() > 4 {
            return Err(AppError::validation(
                "Enter a quantity above zero with at most 4 decimal places.",
            ));
        }
        let tracking_mode: String = row.try_get("tracking_mode")?;
        if tracking_mode == "serialized" && entered_quantity.fract() != Decimal::ZERO {
            return Err(AppError::validation(
                "Devices must be ordered in whole numbers.",
            ));
        }
        let entered_unit_cost = Decimal::from_str(write.unit_cost.trim())
            .map_err(|_| AppError::validation("Enter a cost above zero."))?;
        if entered_unit_cost <= Decimal::ZERO
            || entered_unit_cost.scale() > crate::money::money_scale()
        {
            return Err(AppError::validation(format!(
                "Enter a cost above zero with {}.",
                crate::money::decimal_places_rule()
            )));
        }
        if tracking_mode == "serialized" && write.pack_version_id.is_some() {
            return Err(AppError::validation(
                "Devices are handled one at a time and cannot use packs.",
            ));
        }
        let resolved = resolve_quantity_intake(
            tx,
            &write.variant_id,
            write.quantity.trim(),
            write.unit_cost.trim(),
            write.pack_version_id.as_deref(),
        )
        .await?;
        result.push(ValidLine {
            id,
            variant_id: write.variant_id.clone(),
            product_name: product_name.clone(),
            variant_name: row.try_get("name")?,
            sku: row.try_get("sku")?,
            tracking_mode,
            required_identifier_kind: row.try_get("required_identifier_kind")?,
            base_unit_id,
            base_unit_symbol,
            quantity: resolved.stock_quantity,
            unit_cost: entered_unit_cost,
            line_amount: resolved.line_amount,
            pack: resolved.pack,
            stock_precision_class: row.try_get("stock_precision_class")?,
        });
    }
    Ok(result)
}

async fn replace_lines(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
    lines: Vec<ValidLine>,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM purchase_order_lines WHERE purchase_order_id = $1")
        .bind(order_id)
        .execute(&mut **tx)
        .await?;
    for (index, line) in lines.into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO purchase_order_lines (
                id, purchase_order_id, line_no, variant_id, product_name_snapshot,
                variant_name_snapshot, sku_snapshot, tracking_mode_snapshot,
                required_identifier_kind_snapshot, base_unit_id_snapshot,
                base_unit_symbol_snapshot, quantity, unit_cost, line_amount,
                pack_version_id_snapshot, pack_key_snapshot, pack_version_snapshot,
                pack_name_snapshot, pack_symbol_snapshot, stock_numerator_snapshot,
                stock_denominator_snapshot, transaction_quantity_snapshot,
                transaction_unit_cost_snapshot, stock_precision_class_snapshot
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)",
        )
        .bind(line.id)
        .bind(order_id)
        .bind(index as i32 + 1)
        .bind(line.variant_id)
        .bind(line.product_name)
        .bind(line.variant_name)
        .bind(line.sku)
        .bind(line.tracking_mode)
        .bind(line.required_identifier_kind)
        .bind(line.base_unit_id)
        .bind(line.base_unit_symbol)
        .bind(line.quantity)
        .bind(line.unit_cost)
        .bind(line.line_amount)
        .bind(line.pack.as_ref().map(|pack| &pack.pack_version_id))
        .bind(line.pack.as_ref().map(|pack| &pack.pack_key))
        .bind(line.pack.as_ref().map(|pack| pack.version))
        .bind(line.pack.as_ref().map(|pack| &pack.name))
        .bind(line.pack.as_ref().map(|pack| &pack.symbol))
        .bind(line.pack.as_ref().and_then(|pack| i64::from_str(&pack.stock_numerator).ok()))
        .bind(line.pack.as_ref().and_then(|pack| i64::from_str(&pack.stock_denominator).ok()))
        .bind(line.pack.as_ref().and_then(|pack| Decimal::from_str(&pack.transaction_quantity).ok()))
        .bind(line.pack.as_ref().and_then(|pack| Decimal::from_str(&pack.transaction_unit_cost).ok()))
        .bind(line.stock_precision_class)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn load_line_writes(
    tx: &mut Transaction<'_, Postgres>,
    order_id: &str,
) -> Result<Vec<PurchaseOrderLineWrite>, AppError> {
    let rows = sqlx::query(
        "SELECT id, variant_id, quantity, unit_cost, pack_version_id_snapshot,
                transaction_quantity_snapshot, transaction_unit_cost_snapshot
         FROM purchase_order_lines
         WHERE purchase_order_id = $1 ORDER BY line_no",
    )
    .bind(order_id)
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|row| {
            Ok(PurchaseOrderLineWrite {
                id: Some(row.try_get("id")?),
                variant_id: row.try_get("variant_id")?,
                quantity: row
                    .try_get::<Option<Decimal>, _>("transaction_quantity_snapshot")?
                    .map(quantity_string)
                    .unwrap_or_else(|| {
                        quantity_string(row.try_get("quantity").unwrap_or(Decimal::ZERO))
                    }),
                unit_cost: row
                    .try_get::<Option<Decimal>, _>("transaction_unit_cost_snapshot")?
                    .map(money_string)
                    .unwrap_or_else(|| {
                        money_string(row.try_get("unit_cost").unwrap_or(Decimal::ZERO))
                    }),
                pack_version_id: row.try_get("pack_version_id_snapshot")?,
            })
        })
        .collect()
}

async fn lock_draft(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    expected_version: i32,
) -> Result<String, AppError> {
    let row = sqlx::query(
        "SELECT status, version, supplier_id FROM purchase_orders WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::not_found("Purchase order not found."))?;
    let status: String = row.try_get("status")?;
    let version: i32 = row.try_get("version")?;
    if version != expected_version {
        return Err(AppError::conflict(
            "This purchase order changed. Reload it and try again.",
        ));
    }
    if status != "draft" {
        return Err(AppError::conflict(
            "Only a draft purchase order can be changed.",
        ));
    }
    Ok(row.try_get("supplier_id")?)
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    id: &str,
    version: i32,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1,$2,$3,'purchase_order',$4,$5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(id)
    .bind(json!({ "version": version }))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn load_purchase_order(pool: &PgPool, id: &str) -> Result<PurchaseOrderView, AppError> {
    let row = sqlx::query(
        "SELECT po.id, po.order_number, po.supplier_id, p.display_name AS supplier_name,
                po.supplier_reference, po.status, po.version, po.memo, po.created_at, po.updated_at,
                po.confirmed_at, po.cancelled_at,
                COALESCE(SUM(pol.line_amount), 0) AS total
         FROM purchase_orders po
         JOIN parties p ON p.id = po.supplier_id
         LEFT JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
         WHERE po.id = $1
         GROUP BY po.id, p.display_name",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Purchase order not found."))?;
    let line_rows = sqlx::query(
        "SELECT id, line_no, variant_id, product_name_snapshot, variant_name_snapshot,
                sku_snapshot, tracking_mode_snapshot, required_identifier_kind_snapshot,
                base_unit_symbol_snapshot,
                quantity, unit_cost, line_amount,
                pack_version_id_snapshot, pack_name_snapshot, pack_symbol_snapshot,
                transaction_quantity_snapshot, transaction_unit_cost_snapshot,
                COALESCE((
                    SELECT SUM(porl.line_amount)
                    FROM purchase_order_receipt_lines porl
                    WHERE porl.purchase_order_line_id = purchase_order_lines.id
                ), 0) AS received_line_amount,
                COALESCE((
                    SELECT SUM(porl.quantity)
                    FROM purchase_order_receipt_lines porl
                    WHERE porl.purchase_order_line_id = purchase_order_lines.id
                ), 0) AS received_quantity
         FROM purchase_order_lines WHERE purchase_order_id = $1 ORDER BY line_no",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    let mut lines = Vec::with_capacity(line_rows.len());
    let mut any_received = false;
    let mut all_received = true;
    for line in line_rows {
        let quantity: Decimal = line.try_get("quantity")?;
        let received_quantity: Decimal = line.try_get("received_quantity")?;
        any_received |= received_quantity > Decimal::ZERO;
        all_received &= received_quantity == quantity;
        lines.push(PurchaseOrderLineView {
            id: line.try_get("id")?,
            line_no: line.try_get("line_no")?,
            variant_id: line.try_get("variant_id")?,
            product_name: line.try_get("product_name_snapshot")?,
            variant_name: line.try_get("variant_name_snapshot")?,
            sku: line.try_get("sku_snapshot")?,
            tracking_mode: line.try_get("tracking_mode_snapshot")?,
            required_identifier_kind: line.try_get("required_identifier_kind_snapshot")?,
            base_unit_symbol: line.try_get("base_unit_symbol_snapshot")?,
            quantity: quantity_string(quantity),
            unit_cost: line
                .try_get::<Option<Decimal>, _>("transaction_unit_cost_snapshot")?
                .map(money_string)
                .unwrap_or_else(|| {
                    money_string(line.try_get("unit_cost").unwrap_or(Decimal::ZERO))
                }),
            line_amount: money_string(line.try_get("line_amount")?),
            pack_version_id: line.try_get("pack_version_id_snapshot")?,
            pack_name: line.try_get("pack_name_snapshot")?,
            pack_symbol: line.try_get("pack_symbol_snapshot")?,
            transaction_quantity: line
                .try_get::<Option<Decimal>, _>("transaction_quantity_snapshot")?
                .map(quantity_string),
            transaction_unit_cost: line
                .try_get::<Option<Decimal>, _>("transaction_unit_cost_snapshot")?
                .map(money_string),
            received_quantity: quantity_string(received_quantity),
            received_line_amount: money_string(line.try_get("received_line_amount")?),
            remaining_quantity: quantity_string(quantity - received_quantity),
        });
    }
    let receipt_rows = sqlx::query(
        "SELECT por.id, por.purchase_document_id, d.doc_number, d.posted_at,
                COALESCE(SUM(dl.line_amount), 0) AS total
         FROM purchase_order_receipts por
         JOIN documents d ON d.id = por.purchase_document_id
         LEFT JOIN document_lines dl ON dl.document_id = d.id
         WHERE por.purchase_order_id = $1
         GROUP BY por.id, d.id
         ORDER BY d.posted_at, por.id",
    )
    .bind(id)
    .fetch_all(pool)
    .await?;
    let receipts = receipt_rows
        .into_iter()
        .map(|receipt| {
            Ok(PurchaseOrderReceiptSummary {
                id: receipt.try_get("id")?,
                document_id: receipt.try_get("purchase_document_id")?,
                document_number: receipt.try_get("doc_number")?,
                total: money_string(receipt.try_get("total")?),
                posted_at: receipt
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("posted_at")?
                    .to_rfc3339(),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let receipt_status = if !any_received {
        "not_received"
    } else if all_received {
        "fully_received"
    } else {
        "partially_received"
    };
    Ok(PurchaseOrderView {
        id: row.try_get("id")?,
        order_number: row.try_get("order_number")?,
        supplier_id: row.try_get("supplier_id")?,
        supplier_name: row.try_get("supplier_name")?,
        supplier_reference: row.try_get("supplier_reference")?,
        status: row.try_get("status")?,
        version: row.try_get("version")?,
        memo: row.try_get("memo")?,
        total: money_string(row.try_get("total")?),
        created_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?
            .to_rfc3339(),
        updated_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
            .to_rfc3339(),
        confirmed_at: row
            .try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("confirmed_at")?
            .map(|value| value.to_rfc3339()),
        cancelled_at: row
            .try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("cancelled_at")?
            .map(|value| value.to_rfc3339()),
        receipt_status: receipt_status.into(),
        receipts,
        lines,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn register_status_parses_every_view_and_rejects_others() {
        for (value, status) in [
            ("draft", PurchaseOrderRegisterStatus::Draft),
            ("confirmed", PurchaseOrderRegisterStatus::Confirmed),
            ("partial", PurchaseOrderRegisterStatus::Partial),
            ("received", PurchaseOrderRegisterStatus::Received),
            ("cancelled", PurchaseOrderRegisterStatus::Cancelled),
        ] {
            let parsed = PurchaseOrderRegisterStatus::parse(value).expect("known view");
            assert_eq!(parsed, status);
            assert_eq!(parsed.as_str(), value);
        }
        for value in ["", "open", "Draft", "partially_received", "all"] {
            let error = PurchaseOrderRegisterStatus::parse(value).unwrap_err();
            assert_eq!(error.code, "validation_failed");
        }
    }

    #[test]
    fn register_sort_takes_only_order_keys() {
        assert_eq!(
            purchase_order_default_sort(),
            RegisterSort {
                key: "updated",
                ascending: false,
            }
        );
        for key in PURCHASE_ORDER_SORT_KEYS {
            for (direction, ascending) in [("asc", true), ("desc", false)] {
                let sort =
                    RegisterSort::parse(&format!("{key}_{direction}"), &PURCHASE_ORDER_SORT_KEYS)
                        .expect("register sort");
                assert_eq!(sort.key, key);
                assert_eq!(sort.ascending, ascending);
            }
        }
        for value in ["date_desc", "updated", "total_up", "lines_asc", ""] {
            assert!(RegisterSort::parse(value, &PURCHASE_ORDER_SORT_KEYS).is_err());
        }
    }
}

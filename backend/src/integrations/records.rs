//! What an outside app sees of a shop's records: the same shape from the
//! API, a webhook and an assistant. Every field is named here on purpose;
//! nothing internal is ever passed through (cost, profit, credit limits,
//! staff names and notes stay in the shop).
use chrono::NaiveDate;
use rust_decimal::Decimal;
use schemars::JsonSchema;
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::custom_properties::CustomRecordQuery;
use crate::domain::customer_register::{
    CustomerRegisterFilter, CustomerRegisterRow, CustomerSort, CustomerSortKey,
    SupplierRegisterFilter, SupplierSort, list_customer_register_page, list_supplier_register_page,
};
use crate::domain::ledger::{
    self, DocumentSummary, DocumentView, RegisterPageFilter, derive_payment_state,
};
use crate::domain::money_registers::{
    PaymentRegisterFilter, PaymentRegisterRow, RecordStatus, list_payment_register_page,
};
use crate::domain::party::{Party, PartyEntityType};
use crate::domain::sales_work::quote_approval::QuotePublicSnapshot;
use crate::error::AppError;
use crate::money::{money_string, quantity_string};

/// One page of records and whether more follow.
pub(crate) struct Page<T> {
    pub(crate) rows: Vec<T>,
    pub(crate) has_more: bool,
}

/// Which records of a list to read.
#[derive(Debug, Default, Clone)]
pub(crate) struct Span {
    pub(crate) offset: i64,
    pub(crate) limit: i64,
    pub(crate) search: Option<String>,
    pub(crate) date_from: Option<NaiveDate>,
    pub(crate) date_to: Option<NaiveDate>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Named {
    pub(crate) id: Option<String>,
    pub(crate) name: String,
}

/// A sale, a sale return or a bill.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Document {
    pub(crate) id: String,
    /// `sale`, `return` or `purchase`.
    pub(crate) kind: &'static str,
    pub(crate) number: String,
    /// `completed` or `cancelled`.
    pub(crate) status: &'static str,
    pub(crate) date: Option<NaiveDate>,
    pub(crate) created_at: Option<String>,
    pub(crate) currency: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) customer: Option<Named>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) supplier: Option<Named>,
    pub(crate) total: String,
    /// Sales: still owed on it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) balance_due: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) due_on: Option<NaiveDate>,
    /// Sales: `paid`, `partially_paid`, `unpaid`, `overdue` or
    /// `not_applicable`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) payment_status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) has_returns: Option<bool>,
    /// A return: the sale it takes back.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) sale_id: Option<String>,
    /// Only when one record is read; a list leaves lines out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) lines: Option<Vec<Line>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) payments: Option<Vec<Tender>>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Line {
    pub(crate) line: i32,
    /// `item`, `service`, `discount` or `charge`.
    pub(crate) kind: &'static str,
    pub(crate) item_id: Option<String>,
    pub(crate) service_id: Option<String>,
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    /// IMEIs or the serial number of a device.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) serial_numbers: Vec<String>,
    pub(crate) quantity: String,
    pub(crate) unit: Option<String>,
    pub(crate) unit_price: String,
    /// Bills only: what one cost.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) unit_cost: Option<String>,
    pub(crate) amount: String,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Tender {
    pub(crate) method: String,
    pub(crate) amount: String,
}

fn status(cancelled: bool) -> &'static str {
    if cancelled { "cancelled" } else { "completed" }
}

fn kind_of(doc_type: &str) -> Option<&'static str> {
    match doc_type {
        "sale" => Some("sale"),
        "sale_return" => Some("return"),
        "supplier_purchase" | "customer_purchase" => Some("purchase"),
        _ => None,
    }
}

fn party_of(
    kind: &str,
    id: Option<String>,
    name: Option<String>,
) -> (Option<Named>, Option<Named>) {
    let named = name.map(|name| Named { id, name });
    if kind == "purchase" {
        (None, named)
    } else {
        (named, None)
    }
}

fn listed(row: DocumentSummary) -> Option<Document> {
    let kind = kind_of(&row.doc_type)?;
    let sale = kind == "sale";
    let (customer, supplier) = party_of(kind, row.party_id, row.party_name);
    Some(Document {
        id: row.id,
        kind,
        number: row.doc_number,
        status: status(row.reversed),
        date: row.transaction_date,
        created_at: row.posted_at,
        currency: crate::money::book_currency(),
        customer,
        supplier,
        total: row.total,
        balance_due: row.outstanding_amount,
        due_on: row.due_on,
        payment_status: sale.then_some(row.payment_state),
        has_returns: sale.then_some(row.has_returns),
        sale_id: (kind == "return")
            .then_some(row.originating_document_id)
            .flatten(),
        lines: None,
        payments: None,
    })
}

/// A page of sales (`sale`) or bills (`purchases`), newest first.
pub(crate) async fn documents(
    pool: &PgPool,
    scope: &str,
    span: &Span,
) -> Result<Page<Document>, AppError> {
    let page = ledger::list_document_register_page_filtered(
        pool,
        &RegisterPageFilter {
            scope,
            cashier_only: false,
            search: span.search.as_deref(),
            date_from: span.date_from,
            date_to: span.date_to,
            oldest_first: false,
            offset: span.offset,
            limit: span.limit,
            payment_states: &[],
            sort: None,
            custom: &CustomRecordQuery::default(),
        },
    )
    .await?;
    Ok(Page {
        rows: page.rows.into_iter().filter_map(listed).collect(),
        has_more: page.has_more,
    })
}

/// One sale, return or bill with its lines. Only the kinds asked for exist.
pub(crate) async fn document(
    pool: &PgPool,
    id: &str,
    kinds: &[&str],
) -> Result<Document, AppError> {
    let missing = || AppError::not_found("Not found.");
    let head = sqlx::query(
        "SELECT d.doc_type,
                COALESCE(document_recorded_customer_name(d.id), p.display_name) AS party_name,
                COALESCE(d.transaction_date,
                         (d.posted_at AT TIME ZONE business_time_zone())::date) AS business_date,
                (clock_timestamp() AT TIME ZONE business_time_zone())::date AS today,
                COALESCE((SELECT SUM(CASE WHEN l.line_kind = 'account'
                                          THEN -l.line_amount ELSE l.line_amount END)
                            FROM document_lines l WHERE l.document_id = d.id), 0) AS total,
                ar.open, ar.due_on, COALESCE(ar.entries, 0) AS entries,
                EXISTS (SELECT 1 FROM documents r
                         WHERE r.originating_document_id = d.id
                           AND r.doc_type = 'sale_return' AND r.status = 'posted') AS has_returns
           FROM documents d
           LEFT JOIN parties p ON p.id = d.party_id
           LEFT JOIN LATERAL (
                SELECT SUM(s.open_amount) AS open, MIN(s.due_on) AS due_on, COUNT(*) AS entries
                  FROM subledger_entries s
                 WHERE s.document_id = d.id AND s.entry_kind = 'receivable') ar ON TRUE
          WHERE d.id = $1 AND d.posted_at IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(missing)?;
    let doc_type: String = head.try_get("doc_type")?;
    let kind = kind_of(&doc_type)
        .filter(|kind| kinds.contains(kind))
        .ok_or_else(missing)?;
    let view = ledger::load_document_pool(pool, id).await?;
    let sale = kind == "sale";
    let total: Decimal = head.try_get("total")?;
    let open: Decimal = head
        .try_get::<Option<Decimal>, _>("open")?
        .unwrap_or_default();
    let due_on: Option<NaiveDate> = head.try_get("due_on")?;
    let payment = derive_payment_state(
        &doc_type,
        view.reversed,
        total,
        head.try_get("entries")?,
        open,
        due_on,
        head.try_get("today")?,
    );
    let (customer, supplier) = party_of(kind, view.party_id.clone(), head.try_get("party_name")?);
    Ok(Document {
        id: view.id.clone(),
        kind,
        number: view.doc_number.clone(),
        status: status(view.reversed),
        date: head.try_get("business_date")?,
        created_at: view.posted_at.clone(),
        currency: view.currency.clone(),
        customer,
        supplier,
        total: money_string(total),
        balance_due: sale.then(|| money_string(open)),
        due_on: sale.then_some(due_on).flatten(),
        payment_status: sale.then(|| payment.to_string()),
        has_returns: if sale {
            Some(head.try_get("has_returns")?)
        } else {
            None
        },
        sale_id: (kind == "return")
            .then(|| view.originating_document_id.clone())
            .flatten(),
        lines: Some(lines(&view, kind == "purchase")),
        payments: Some(
            view.settlements
                .into_iter()
                .map(|paid| Tender {
                    method: paid.method,
                    amount: paid.amount,
                })
                .collect(),
        ),
    })
}

fn lines(view: &DocumentView, with_cost: bool) -> Vec<Line> {
    view.lines
        .iter()
        .map(|line| {
            let known = &line.identity;
            let kind = match line.line_kind.as_str() {
                "account" => "discount",
                "charge" => "charge",
                "service" => "service",
                _ => "item",
            };
            let item_name = [known.product_name.as_deref(), known.variant_name.as_deref()]
                .into_iter()
                .flatten()
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join(" · ");
            let name = known
                .service_name
                .clone()
                .filter(|name| !name.is_empty())
                .or_else(|| (!item_name.is_empty()).then_some(item_name))
                .unwrap_or_else(|| line.memo.clone());
            Line {
                line: line.line_no,
                kind,
                item_id: line.variant_id.clone(),
                service_id: line.service_id.clone(),
                name,
                sku: known.sku.clone(),
                serial_numbers: known.imeis.iter().chain(&known.serial).cloned().collect(),
                quantity: line.quantity.clone(),
                unit: known.base_unit_symbol.clone(),
                unit_price: line.unit_price.clone(),
                unit_cost: with_cost.then(|| line.unit_cost.clone()).flatten(),
                amount: line.line_amount.clone(),
            }
        })
        .collect()
}

/// A customer and what they owe.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Customer {
    pub(crate) id: String,
    pub(crate) name: String,
    /// `person`, `company` or `unknown`.
    #[serde(rename = "type")]
    pub(crate) entity: PartyEntityType,
    pub(crate) legal_name: Option<String>,
    pub(crate) phone: Option<String>,
    pub(crate) email: Option<String>,
    pub(crate) address: Option<String>,
    pub(crate) contact_name: Option<String>,
    pub(crate) contact_phone: Option<String>,
    pub(crate) contact_email: Option<String>,
    pub(crate) balance_due: String,
    pub(crate) overdue: String,
    /// False once moved to the trash.
    pub(crate) active: bool,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

fn text(value: String) -> Option<String> {
    (!value.is_empty()).then_some(value)
}

fn customer_of(row: CustomerRegisterRow) -> Customer {
    let party = row.party;
    Customer {
        id: party.id,
        name: party.display_name,
        entity: party.entity_type,
        legal_name: party.legal_name,
        phone: text(party.phone),
        email: text(party.email),
        address: party.address,
        contact_name: party.contact_name,
        contact_phone: party.contact_phone,
        contact_email: party.contact_email,
        balance_due: row.owed,
        overdue: row.overdue_amount,
        active: party.is_active,
        created_at: party.created_at,
        updated_at: party.updated_at,
    }
}

async fn customer_page(
    pool: &PgPool,
    span: &Span,
    archived: bool,
    id: Option<&str>,
) -> Result<Page<Customer>, AppError> {
    let page = list_customer_register_page(
        pool,
        &CustomerRegisterFilter {
            archived,
            search: span.search.as_deref(),
            balances: &[],
            entity_type: None,
            customer_group_id: None,
            party_id: id,
            custom: &CustomRecordQuery::default(),
            sort: CustomerSort {
                key: CustomerSortKey::Added,
                ascending: false,
            },
            offset: span.offset,
            limit: span.limit,
        },
    )
    .await?;
    Ok(Page {
        rows: page.rows.into_iter().map(customer_of).collect(),
        has_more: page.has_more,
    })
}

pub(crate) async fn customers(pool: &PgPool, span: &Span) -> Result<Page<Customer>, AppError> {
    customer_page(pool, span, false, None).await
}

/// One customer, archived or not. A supplier who is not a customer is not
/// found here.
pub(crate) async fn customer(pool: &PgPool, id: &str) -> Result<Customer, AppError> {
    let one = Span {
        limit: 1,
        ..Span::default()
    };
    for archived in [false, true] {
        let page = customer_page(pool, &one, archived, Some(id)).await?;
        if let Some(found) = page.rows.into_iter().next() {
            return Ok(found);
        }
    }
    Err(AppError::not_found("Not found."))
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Supplier {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) legal_name: Option<String>,
    pub(crate) phone: Option<String>,
    pub(crate) email: Option<String>,
    pub(crate) address: Option<String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
}

impl From<Party> for Supplier {
    fn from(party: Party) -> Self {
        Self {
            id: party.id,
            name: party.display_name,
            legal_name: party.legal_name,
            phone: text(party.phone),
            email: text(party.email),
            address: party.address,
            created_at: party.created_at,
            updated_at: party.updated_at,
        }
    }
}

pub(crate) async fn suppliers(pool: &PgPool, span: &Span) -> Result<Page<Supplier>, AppError> {
    let page = list_supplier_register_page(
        pool,
        &SupplierRegisterFilter {
            archived: false,
            search: span.search.as_deref(),
            entity_type: None,
            party_id: None,
            custom: &CustomRecordQuery::default(),
            sort: SupplierSort {
                added: true,
                ascending: false,
            },
            offset: span.offset,
            limit: span.limit,
        },
    )
    .await?;
    Ok(Page {
        rows: page.rows.into_iter().map(Supplier::from).collect(),
        has_more: page.has_more,
    })
}

/// Money received or paid.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Payment {
    pub(crate) id: String,
    /// `receipt`, `deposit`, `deposit_refund`, `supplier_payment`,
    /// `supplier_advance` or `supplier_advance_refund`.
    pub(crate) kind: String,
    /// `in` or `out`.
    pub(crate) direction: &'static str,
    pub(crate) number: String,
    pub(crate) status: &'static str,
    pub(crate) date: NaiveDate,
    pub(crate) created_at: Option<String>,
    pub(crate) currency: String,
    pub(crate) party: Option<Named>,
    pub(crate) amount: String,
    pub(crate) payments: Vec<Tender>,
    pub(crate) applied_to: Vec<Applied>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Applied {
    pub(crate) id: String,
    pub(crate) number: String,
    pub(crate) amount: String,
}

fn payment_of(row: PaymentRegisterRow) -> Payment {
    Payment {
        id: row.id,
        kind: row
            .doc_type
            .strip_prefix("customer_")
            .unwrap_or(&row.doc_type)
            .to_string(),
        direction: row.direction,
        number: row.doc_number,
        status: status(row.status == RecordStatus::Cancelled),
        date: row.transaction_date,
        created_at: row.posted_at,
        currency: crate::money::book_currency(),
        party: row.party_name.map(|name| Named {
            id: row.party_id,
            name,
        }),
        amount: row.amount,
        payments: row
            .settlements
            .into_iter()
            .map(|paid| Tender {
                method: paid.method,
                amount: paid.amount,
            })
            .collect(),
        applied_to: row
            .applied_to
            .into_iter()
            .map(|to| Applied {
                id: to.document_id,
                number: to.doc_number,
                amount: to.amount,
            })
            .collect(),
    }
}

/// A page of payments, or one by `id`.
pub(crate) async fn payments(
    pool: &PgPool,
    span: &Span,
    id: Option<&str>,
) -> Result<Page<Payment>, AppError> {
    let page = list_payment_register_page(
        pool,
        &PaymentRegisterFilter {
            kinds: crate::domain::money_registers::payment_kinds(None, None, false)?,
            methods: Vec::new(),
            party_id: None,
            status: None,
            date_from: span.date_from,
            date_to: span.date_to,
            search: span.search.as_deref(),
            id,
            sort: crate::domain::money_registers::RegisterSort::default(),
            offset: span.offset,
            limit: span.limit,
        },
    )
    .await?;
    Ok(Page {
        rows: page.rows.into_iter().map(payment_of).collect(),
        has_more: page.has_more,
    })
}

/// Something the shop sells from stock, one row for each size or colour.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Item {
    pub(crate) id: String,
    pub(crate) product_id: String,
    pub(crate) product: String,
    pub(crate) name: String,
    pub(crate) brand: Option<String>,
    pub(crate) category: Option<String>,
    pub(crate) sku: String,
    pub(crate) barcode: Option<String>,
    pub(crate) price: Option<String>,
    pub(crate) currency: String,
    pub(crate) unit: Option<String>,
    /// At the shop's current location; null for an item made to order.
    pub(crate) in_stock: Option<String>,
    pub(crate) sold_out: bool,
    pub(crate) active: bool,
    pub(crate) updated_at: String,
}

/// A page of items by item code, or one by `id`. Stock is counted for the
/// page alone.
pub(crate) async fn items(
    pool: &PgPool,
    span: &Span,
    id: Option<&str>,
) -> Result<Page<Item>, AppError> {
    let rows = sqlx::query(
        "SELECT v.id, v.product_id, p.name AS product, v.name, v.sku, v.barcode,
                COALESCE(b.name, NULLIF(p.brand, '')) AS brand, c.name AS category,
                v.base_selling_price, u.symbol AS unit, v.tracking_mode, v.stock_mode,
                p.sold_out, v.is_active AND p.is_active AS active,
                GREATEST(v.updated_at, p.updated_at) AS updated_at,
                CASE WHEN v.stock_mode = 'made_to_order' THEN NULL
                     WHEN v.tracking_mode = 'serialized' THEN (
                          SELECT COUNT(*)::numeric FROM devices x
                           WHERE x.variant_id = v.id AND x.status = 'available'
                             AND x.location_id = h.current_location_id)
                     ELSE COALESCE((
                          SELECT SUM(e.quantity) FROM stock_cost_events e
                           WHERE e.variant_id = v.id AND e.device_id IS NULL
                             AND e.location_id = h.current_location_id), 0)
                END AS in_stock
           FROM (SELECT v.* FROM variants v JOIN products p ON p.id = v.product_id
                  WHERE CASE WHEN $1::text IS NULL THEN v.is_active AND p.is_active
                             ELSE v.id = $1 END
                    AND ($2::text IS NULL OR lower(v.sku) = lower($2) OR v.barcode = $2
                         OR strpos(lower(p.name || ' ' || v.name), lower($2)) > 0)
                  ORDER BY v.sku, v.id LIMIT $3 OFFSET $4) v
           JOIN products p ON p.id = v.product_id
           JOIN shop_settings h ON h.id = 1
           LEFT JOIN catalog_base_units u ON u.id = v.base_unit_id
           LEFT JOIN brands b ON b.id = p.brand_id
           LEFT JOIN catalog_categories c ON c.id = p.category_id
          ORDER BY v.sku, v.id",
    )
    .bind(id)
    .bind(span.search.as_deref())
    .bind(span.limit + 1)
    .bind(span.offset)
    .fetch_all(pool)
    .await?;
    let has_more = rows.len() as i64 > span.limit;
    let rows = rows
        .into_iter()
        .take(usize::try_from(span.limit).unwrap_or_default())
        .map(|row| {
            Ok(Item {
                id: row.try_get("id")?,
                product_id: row.try_get("product_id")?,
                product: row.try_get("product")?,
                name: row.try_get("name")?,
                brand: row.try_get("brand")?,
                category: row.try_get("category")?,
                sku: row.try_get("sku")?,
                barcode: row.try_get("barcode")?,
                price: row
                    .try_get::<Option<Decimal>, _>("base_selling_price")?
                    .map(money_string),
                currency: crate::money::book_currency(),
                unit: row.try_get("unit")?,
                in_stock: row
                    .try_get::<Option<Decimal>, _>("in_stock")?
                    .map(quantity_string),
                sold_out: row.try_get("sold_out")?,
                active: row.try_get("active")?,
                updated_at: row
                    .try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
                    .to_rfc3339(),
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(Page { rows, has_more })
}

/// An item at or under the level the shop set for reordering.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct LowItem {
    pub(crate) id: String,
    pub(crate) product: String,
    pub(crate) name: String,
    pub(crate) sku: String,
    pub(crate) unit: String,
    pub(crate) in_stock: String,
    pub(crate) on_order: String,
    pub(crate) reorder_level: String,
    pub(crate) suggested_order: String,
}

pub(crate) async fn low_stock(pool: &PgPool) -> Result<Vec<LowItem>, AppError> {
    let mut conn = pool.acquire().await?;
    Ok(crate::domain::reorder::list_suggestions_on(&mut conn)
        .await?
        .into_iter()
        .filter(|item| item.needs_reorder)
        .map(|item| LowItem {
            id: item.variant_id,
            product: item.product_name,
            name: item.variant_name,
            sku: item.sku,
            unit: item.base_unit_symbol,
            in_stock: item.on_hand,
            on_order: item.outstanding_quantity,
            reorder_level: item.reorder_point,
            suggested_order: item.suggested_quantity,
        })
        .collect())
}

/// One version of a quote, as the customer was shown it.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct Quote {
    pub(crate) id: String,
    pub(crate) number: String,
    pub(crate) version: i32,
    /// `open`, `approved`, `declined`, `replaced`, `cancelled` or `expired`.
    pub(crate) status: &'static str,
    pub(crate) issued_at: String,
    pub(crate) valid_until: String,
    pub(crate) currency: String,
    pub(crate) customer: Option<Named>,
    pub(crate) subtotal: String,
    pub(crate) discount: String,
    pub(crate) total: String,
    pub(crate) lines: Vec<QuoteLine>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) declined_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub(crate) struct QuoteLine {
    pub(crate) line: i32,
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    pub(crate) quantity: String,
    pub(crate) unit: Option<String>,
    pub(crate) unit_price: String,
    pub(crate) amount: String,
}

/// A quote's newest version, or the one named by `revision`.
pub(crate) async fn quote(
    pool: &PgPool,
    id: &str,
    revision: Option<&str>,
) -> Result<Quote, AppError> {
    let row = sqlx::query(
        "SELECT q.revision_number, q.state, q.issued_at, q.expires_at, q.public_snapshot,
                d.reason AS declined_reason, d.revision_id IS NOT NULL AS declined
           FROM quote_revisions q
           LEFT JOIN quote_decline_receipts d ON d.revision_id = q.id
          WHERE q.work_item_id = $1 AND ($2::text IS NULL OR q.id = $2)
          ORDER BY q.revision_number DESC LIMIT 1",
    )
    .bind(id)
    .bind(revision)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::not_found("Not found."))?;
    let shown: QuotePublicSnapshot = serde_json::from_value(row.try_get("public_snapshot")?)
        .map_err(|_| AppError::internal())?;
    let ends: chrono::DateTime<chrono::Utc> = row.try_get("expires_at")?;
    let state: String = row.try_get("state")?;
    let status = match state.as_str() {
        "accepted" => "approved",
        "superseded" => "replaced",
        "cancelled" => "cancelled",
        "declined" => "declined",
        _ if row.try_get::<bool, _>("declined")? => "declined",
        _ if ends <= chrono::Utc::now() => "expired",
        _ => "open",
    };
    Ok(Quote {
        id: id.to_string(),
        number: shown.quote_number,
        version: row.try_get("revision_number")?,
        status,
        issued_at: row
            .try_get::<chrono::DateTime<chrono::Utc>, _>("issued_at")?
            .to_rfc3339(),
        valid_until: ends.to_rfc3339(),
        currency: shown.currency,
        customer: shown.customer.map(|customer| Named {
            id: shown.party_id,
            name: customer.display_name,
        }),
        subtotal: shown.gross,
        discount: shown.discount,
        total: shown.net,
        lines: shown
            .lines
            .into_iter()
            .map(|line| QuoteLine {
                line: line.line_no,
                name: line.description,
                sku: line.sku,
                quantity: line.quantity,
                unit: line.unit_symbol,
                unit_price: line.unit_price,
                amount: line.net,
            })
            .collect(),
        declined_reason: row.try_get("declined_reason")?,
    })
}

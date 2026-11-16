//! What happened in the shop, for the shop calendar: a read-only feed built
//! from records that already exist (no table of its own).
//!
//! Every source is one SQL definition that returns the same columns and takes
//! `$1` from and `$2` to (exclusive, shop dates). The day counts and the day
//! list both wrap that one definition, so they cannot disagree.
//!
//! An entry carries a label (the document number or the record's name), who
//! did it, where and a link target. It never carries an amount, a cost, a memo,
//! a note or any `audit_events.payload`: the sources do not select them, and a
//! unit test refuses those words in any source.
//!
//! Access follows the register that normally shows each record, and where the
//! two could disagree the stricter one wins. Documents follow
//! `cashier_may_view_doc`, so there is no second list to keep in step.
use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::calendar::{StaffNames, parse_date, short_label, staff_names, validate_range};
use crate::error::AppError;
use crate::http::business::cashier_may_view_doc;

/// Entries in one page of a day.
pub const ACTIVITY_PAGE_SIZE: usize = 100;
const MAX_CURSOR_CHARS: usize = 300;
const EARLIEST_CURSOR_YEAR: i32 = 1970;
const LATEST_CURSOR_YEAR: i32 = 2200;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct ActivityDayCount {
    pub date: String,
    pub kind: String,
    pub count: i64,
}

#[derive(Debug, Serialize)]
pub struct ActivityCounts {
    pub days: Vec<ActivityDayCount>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct ActivityTarget {
    #[serde(rename = "type")]
    pub target_type: &'static str,
    pub id: String,
}

/// One thing that happened. `id` is `<kind>:<source id>`.
#[derive(Debug, Serialize)]
pub struct ActivityEntry {
    pub id: String,
    pub kind: String,
    /// When it was recorded.
    pub at: String,
    /// The shop date it belongs to (a back-dated document sits on its date).
    pub date: String,
    pub label: String,
    pub party_name: Option<String>,
    pub actor_name: Option<String>,
    pub location_name: Option<String>,
    /// True when the document's date differs from the day it was recorded.
    pub backdated: bool,
    pub target: Option<ActivityTarget>,
}

#[derive(Debug, Serialize)]
pub struct ActivityDayPage {
    pub entries: Vec<ActivityEntry>,
    pub next_cursor: Option<String>,
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

/// Who a source is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Audience {
    /// Every staff role.
    Everyone,
    /// A document type: owner and accountant, and a cashier only for the types
    /// `cashier_may_view_doc` allows.
    Document,
    /// Owner and accountant.
    Books,
    /// Staff with sales document read (the quote register).
    SalesDocuments,
}

/// Which activity kinds the viewer may read.
#[derive(Debug, Clone, Copy)]
pub struct ActivityAccess {
    is_cashier: bool,
    sales_documents: bool,
}

impl ActivityAccess {
    pub fn for_staff(is_cashier: bool, can_read_sales_documents: bool) -> Self {
        Self {
            is_cashier,
            sales_documents: can_read_sales_documents,
        }
    }

    fn allows(&self, source: &ActivitySource) -> bool {
        match source.audience {
            Audience::Everyone => true,
            Audience::Document => !self.is_cashier || cashier_may_view_doc(source.kind),
            Audience::Books => !self.is_cashier,
            Audience::SalesDocuments => self.sales_documents,
        }
    }

    /// The condition a cancellation must meet on its original document. A
    /// cashier sees a cancellation only for a document type they may open.
    fn reversal_original(&self) -> String {
        if !self.is_cashier {
            return "TRUE".to_owned();
        }
        let types: Vec<String> = DOCUMENT_TYPES
            .iter()
            .filter(|doc_type| cashier_may_view_doc(doc_type))
            .map(|doc_type| format!("'{doc_type}'"))
            .collect();
        format!("orig.doc_type IN ({})", types.join(", "))
    }
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

/// One kind of activity. Each query returns `source_id`, `at`, `on_date`,
/// `label`, `party_name`, `actor_user_id`, `location_name`, `backdated` and
/// `target_id`, and binds `$1` from and `$2` to (exclusive).
struct ActivitySource {
    kind: &'static str,
    /// The kind of record `target_id` opens; `None` when no page opens it.
    target_type: Option<&'static str>,
    audience: Audience,
    sql: &'static str,
}

/// A timestamp column inside `[$1, $2)` in the shop's zone.
macro_rules! in_range {
    ($column:literal) => {
        concat!(
            $column,
            " >= ($1::date::timestamp AT TIME ZONE business_time_zone()) AND ",
            $column,
            " < ($2::date::timestamp AT TIME ZONE business_time_zone())"
        )
    };
}

/// The shop date of a timestamp column.
macro_rules! shop_day {
    ($column:literal) => {
        concat!("(", $column, " AT TIME ZONE business_time_zone())::date")
    };
}

/// The one location a document's stock moved at, when it is only one.
macro_rules! stock_location {
    () => {
        "(SELECT l.name FROM inventory_locations l
          WHERE l.id = (SELECT MIN(e.location_id) FROM stock_cost_events e
                        WHERE e.document_id = d.id
                        HAVING COUNT(DISTINCT e.location_id) = 1))"
    };
}

/// A live posted document of one type, on its effective date. A cancelled
/// document counts nowhere (`docs/policies.md`): its `reversal` entry names and
/// opens it instead. The predicate keeps `transaction_date` bare, so
/// `documents_effective_date_idx` serves the dated rows and the per-type
/// `posted_at` index the older ones that never got a date.
macro_rules! document_source {
    ($doc_type:literal, $location:expr, $target:literal, $joins:literal) => {
        concat!(
            "SELECT d.id AS source_id, COALESCE(d.posted_at, d.created_at) AS at,
                    COALESCE(d.transaction_date, ", shop_day!("d.posted_at"), ") AS on_date,
                    d.doc_number AS label,
                    COALESCE(document_recorded_customer_name(d.id), p.display_name) AS party_name,
                    COALESCE(d.posted_by_user_id, d.created_by_user_id) AS actor_user_id,
                    ", $location, " AS location_name,
                    COALESCE(d.transaction_date <> ", shop_day!("d.posted_at"), ", FALSE) AS backdated,
                    ", $target, " AS target_id
             FROM documents d
             LEFT JOIN parties p ON p.id = d.party_id ", $joins, "
             WHERE d.doc_type = '", $doc_type, "' AND d.status IN ('posted', 'reversed')
               AND ((d.transaction_date >= $1 AND d.transaction_date < $2)
                    OR (d.transaction_date IS NULL AND ", in_range!("d.posted_at"), "))
               AND NOT EXISTS (SELECT 1 FROM documents rev
                               WHERE rev.originating_document_id = d.id
                                 AND rev.doc_type = 'reversal' AND rev.status = 'posted')"
        )
    };
}

/// A document type that moved no stock or no single place.
macro_rules! plain_document {
    ($doc_type:literal) => {
        document_source!($doc_type, "NULL::text", "d.id", "")
    };
}

/// A document type whose stock moves at one place show that place.
macro_rules! stocked_document {
    ($doc_type:literal) => {
        document_source!($doc_type, stock_location!(), "d.id", "")
    };
}

/// A purchase order step: the time and the person are columns of the order.
macro_rules! purchase_order_step {
    ($at:literal, $by:literal, $required:literal) => {
        concat!(
            "SELECT po.id AS source_id, ",
            $at,
            " AS at, ",
            shop_day!($at),
            " AS on_date,
                    po.order_number AS label, s.display_name AS party_name,
                    ",
            $by,
            " AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, po.id AS target_id
             FROM purchase_orders po
             JOIN parties s ON s.id = po.supplier_id
             WHERE ",
            $required,
            in_range!($at)
        )
    };
}

/// A step of a transfer, read from its audit row (the payload is never read).
macro_rules! transfer_step {
    ($action:literal, $location:literal) => {
        concat!(
            "SELECT ae.id AS source_id, ae.occurred_at AS at, ",
            shop_day!("ae.occurred_at"),
            " AS on_date,
                    concat_ws(' → ', src.name, dst.name) AS label, NULL::text AS party_name,
                    ae.actor_user_id AS actor_user_id, ",
            $location,
            " AS location_name,
                    FALSE AS backdated, t.id AS target_id
             FROM audit_events ae
             JOIN inventory_transfers t ON t.id = ae.entity_id
             JOIN inventory_locations src ON src.id = t.source_location_id
             JOIN inventory_locations dst ON dst.id = t.dest_location_id
             WHERE ae.entity_type = 'inventory_transfer' AND ae.action = '",
            $action,
            "'
               AND ",
            in_range!("ae.occurred_at")
        )
    };
}

/// A quote step, read from its audit row (the payload is never read). An
/// approved quote becomes a sales order on the same row, so the kind cannot
/// tell a quote's steps apart: each source names actions only a quote has.
macro_rules! quote_step {
    ($condition:literal) => {
        concat!(
            "SELECT ae.id AS source_id, ae.occurred_at AS at, ",
            shop_day!("ae.occurred_at"),
            " AS on_date,
                    swi.work_number AS label, p.display_name AS party_name,
                    ae.actor_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, swi.id AS target_id
             FROM audit_events ae
             JOIN sales_work_items swi ON swi.id = ae.entity_id
             LEFT JOIN parties p ON p.id = swi.party_id
             WHERE ae.entity_type = 'sales_work_item' AND ",
            $condition,
            "
               AND ",
            in_range!("ae.occurred_at")
        )
    };
}

/// A step of an accounting period, read from its audit row.
macro_rules! period_step {
    ($action:literal) => {
        concat!(
            "SELECT ae.id AS source_id, ae.occurred_at AS at, ",
            shop_day!("ae.occurred_at"),
            " AS on_date,
                    ap.name AS label, NULL::text AS party_name,
                    ae.actor_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, NULL::text AS target_id
             FROM audit_events ae
             JOIN accounting_periods ap ON ap.id = ae.entity_id
             WHERE ae.entity_type = 'accounting_period' AND ae.action = '",
            $action,
            "'
               AND ",
            in_range!("ae.occurred_at")
        )
    };
}

/// A new party of one role, by when its record was made. This also covers
/// imported parties, which have no `party.create` audit row.
macro_rules! party_added {
    ($role:literal) => {
        concat!(
            "SELECT p.id AS source_id, p.created_at AS at, ",
            shop_day!("p.created_at"),
            " AS on_date,
                    p.display_name AS label, NULL::text AS party_name,
                    p.created_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, p.id AS target_id
             FROM parties p
             WHERE p.",
            $role,
            " AND ",
            in_range!("p.created_at")
        )
    };
}

/// An item as the catalog names it: product, then the variant name when that
/// differs.
macro_rules! item_name {
    () => {
        "btrim(concat_ws(' ', pr.name, NULLIF(v.name, pr.name)))"
    };
}

/// The marker the cancellation source carries for the access check; replaced
/// by [`ActivityAccess::reversal_original`] before the query runs.
const REVERSAL_ACCESS: &str = "{REVERSAL_ACCESS}";

/// Every document type in the schema except `reversal`, which is its own
/// source below (the `documents_doc_type_check` constraint, last widened by
/// migration 0057; a live test compares the two).
pub(crate) const DOCUMENT_TYPES: [&str; 21] = [
    "sale",
    "sale_return",
    "customer_receipt",
    "customer_deposit",
    "customer_deposit_refund",
    "cash_movement",
    "warranty_claim",
    "supplier_purchase",
    "customer_purchase",
    "purchase_return",
    "supplier_payment",
    "supplier_advance",
    "supplier_advance_refund",
    "cash_expense",
    "card_settlement",
    "inventory_adjustment",
    "opening_balance",
    "accountant_journal",
    "trade_in_offset",
    "cash_variance",
    "sale_credit_note",
];

const ACTIVITY_SOURCES: &[ActivitySource] = &[
    // Documents: one kind per type. A cancelled document keeps its own entry.
    ActivitySource {
        kind: "sale",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: stocked_document!("sale"),
    },
    ActivitySource {
        kind: "sale_return",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: stocked_document!("sale_return"),
    },
    ActivitySource {
        kind: "customer_receipt",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("customer_receipt"),
    },
    ActivitySource {
        kind: "customer_deposit",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("customer_deposit"),
    },
    ActivitySource {
        kind: "customer_deposit_refund",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("customer_deposit_refund"),
    },
    ActivitySource {
        kind: "cash_movement",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("cash_movement"),
    },
    ActivitySource {
        kind: "warranty_claim",
        target_type: Some("warranty_claim"),
        audience: Audience::Document,
        sql: document_source!(
            "warranty_claim",
            "NULL::text",
            "c.id",
            "LEFT JOIN warranty_claims c ON c.document_id = d.id"
        ),
    },
    ActivitySource {
        kind: "supplier_purchase",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: stocked_document!("supplier_purchase"),
    },
    ActivitySource {
        kind: "customer_purchase",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: stocked_document!("customer_purchase"),
    },
    ActivitySource {
        kind: "purchase_return",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: stocked_document!("purchase_return"),
    },
    ActivitySource {
        kind: "supplier_payment",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("supplier_payment"),
    },
    ActivitySource {
        kind: "supplier_advance",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("supplier_advance"),
    },
    ActivitySource {
        kind: "supplier_advance_refund",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("supplier_advance_refund"),
    },
    ActivitySource {
        kind: "cash_expense",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("cash_expense"),
    },
    ActivitySource {
        kind: "card_settlement",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("card_settlement"),
    },
    ActivitySource {
        kind: "inventory_adjustment",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: stocked_document!("inventory_adjustment"),
    },
    ActivitySource {
        kind: "opening_balance",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("opening_balance"),
    },
    ActivitySource {
        kind: "accountant_journal",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("accountant_journal"),
    },
    ActivitySource {
        kind: "trade_in_offset",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("trade_in_offset"),
    },
    ActivitySource {
        kind: "cash_variance",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("cash_variance"),
    },
    ActivitySource {
        kind: "sale_credit_note",
        target_type: Some("document"),
        audience: Audience::Document,
        sql: plain_document!("sale_credit_note"),
    },
    // A cancellation points at the document it cancelled, and carries that
    // document's number and customer. Reversal documents are owner and
    // accountant only, so a cashier sees one only when the original is a type
    // they may open.
    ActivitySource {
        kind: "reversal",
        target_type: Some("document"),
        audience: Audience::Everyone,
        sql: concat!(
            "SELECT d.id AS source_id, COALESCE(d.posted_at, d.created_at) AS at,
                    COALESCE(d.transaction_date, ", shop_day!("d.posted_at"), ") AS on_date,
                    orig.doc_number AS label,
                    COALESCE(document_recorded_customer_name(orig.id), p.display_name) AS party_name,
                    COALESCE(d.posted_by_user_id, d.created_by_user_id) AS actor_user_id,
                    ", stock_location!(), " AS location_name,
                    COALESCE(d.transaction_date <> ", shop_day!("d.posted_at"), ", FALSE) AS backdated,
                    orig.id AS target_id
             FROM documents d
             JOIN documents orig ON orig.id = d.originating_document_id
             LEFT JOIN parties p ON p.id = orig.party_id
             WHERE d.doc_type = 'reversal' AND d.status IN ('posted', 'reversed')
               AND {REVERSAL_ACCESS}
               AND ((d.transaction_date >= $1 AND d.transaction_date < $2)
                    OR (d.transaction_date IS NULL AND ", in_range!("d.posted_at"), "))"
        ),
    },
    // Owner corrections of a posted invoice. The reason is never read.
    ActivitySource {
        kind: "invoice_corrected",
        target_type: Some("document"),
        audience: Audience::Books,
        sql: concat!(
            "SELECT dc.id AS source_id, dc.created_at AS at, ", shop_day!("dc.created_at"), " AS on_date,
                    d.doc_number AS label,
                    COALESCE(document_recorded_customer_name(d.id), p.display_name) AS party_name,
                    dc.corrected_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, d.id AS target_id
             FROM document_corrections dc
             JOIN documents d ON d.id = dc.document_id
             LEFT JOIN parties p ON p.id = d.party_id
             WHERE ", in_range!("dc.created_at")
        ),
    },
    // People.
    ActivitySource {
        kind: "customer_added",
        target_type: Some("party"),
        audience: Audience::Everyone,
        sql: party_added!("is_customer"),
    },
    ActivitySource {
        kind: "supplier_added",
        target_type: Some("party"),
        audience: Audience::Books,
        sql: party_added!("is_supplier"),
    },
    // Catalog. An item's creation is the product's own record; its edits are
    // audit rows (migration-free: `catalog.rs` writes them with an empty
    // payload).
    ActivitySource {
        kind: "product_added",
        target_type: Some("product"),
        audience: Audience::Everyone,
        sql: concat!(
            "SELECT pr.id AS source_id, pr.created_at AS at, ", shop_day!("pr.created_at"), " AS on_date,
                    pr.name AS label, NULL::text AS party_name,
                    pr.created_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, pr.id AS target_id
             FROM products pr WHERE ", in_range!("pr.created_at")
        ),
    },
    ActivitySource {
        kind: "service_added",
        target_type: Some("service"),
        audience: Audience::Everyone,
        sql: concat!(
            "SELECT sv.id AS source_id, sv.created_at AS at, ", shop_day!("sv.created_at"), " AS on_date,
                    sv.name AS label, NULL::text AS party_name,
                    sv.created_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, sv.id AS target_id
             FROM services sv WHERE ", in_range!("sv.created_at")
        ),
    },
    ActivitySource {
        kind: "product_edited",
        target_type: Some("product"),
        audience: Audience::Everyone,
        sql: concat!(
            "SELECT ae.id AS source_id, ae.occurred_at AS at, ", shop_day!("ae.occurred_at"), " AS on_date,
                    pr.name AS label, NULL::text AS party_name,
                    ae.actor_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, pr.id AS target_id
             FROM audit_events ae
             JOIN products pr ON pr.id = ae.entity_id
             WHERE ae.entity_type = 'product' AND ae.action = 'product.update'
               AND ", in_range!("ae.occurred_at"), "
             UNION ALL
             SELECT ae.id, ae.occurred_at, ", shop_day!("ae.occurred_at"), ",
                    ", item_name!(), ", NULL::text,
                    ae.actor_user_id, NULL::text, FALSE, pr.id
             FROM audit_events ae
             JOIN variants v ON v.id = ae.entity_id
             JOIN products pr ON pr.id = v.product_id
             WHERE ae.entity_type = 'variant' AND ae.action = 'variant.update'
               AND ", in_range!("ae.occurred_at")
        ),
    },
    ActivitySource {
        kind: "service_edited",
        target_type: Some("service"),
        audience: Audience::Everyone,
        sql: concat!(
            "SELECT ae.id AS source_id, ae.occurred_at AS at, ", shop_day!("ae.occurred_at"), " AS on_date,
                    sv.name AS label, NULL::text AS party_name,
                    ae.actor_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, sv.id AS target_id
             FROM audit_events ae
             JOIN services sv ON sv.id = ae.entity_id
             WHERE ae.entity_type = 'service' AND ae.action = 'service.update'
               AND ", in_range!("ae.occurred_at")
        ),
    },
    // Quotes (sales document read). Drafts are left out: a quote is listed
    // once it is sent, and cancelled only if it had been sent.
    ActivitySource {
        kind: "quote_issued",
        target_type: Some("quote"),
        audience: Audience::SalesDocuments,
        sql: quote_step!(
            "(ae.action = 'quote.revision.issue'
                  OR (ae.action = 'sales_work.issue' AND swi.quote_revision_id IS NULL))"
        ),
    },
    ActivitySource {
        kind: "quote_approved",
        target_type: Some("quote"),
        audience: Audience::SalesDocuments,
        // Accepting also confirms a draft sales order, which was never sent.
        sql: quote_step!(
            "(ae.action = 'quote.approve'
                  OR (ae.action = 'sales_work.accept' AND swi.issued_at IS NOT NULL))"
        ),
    },
    ActivitySource {
        kind: "quote_declined",
        target_type: Some("quote"),
        audience: Audience::SalesDocuments,
        sql: quote_step!("ae.action = 'quote.decline'"),
    },
    ActivitySource {
        kind: "quote_cancelled",
        target_type: Some("quote"),
        audience: Audience::SalesDocuments,
        sql: quote_step!(
            "ae.action = 'sales_work.cancel'
             AND swi.kind = 'quotation'
             AND (swi.quote_revision_id IS NOT NULL OR swi.issued_at IS NOT NULL)"
        ),
    },
    // Purchase orders (owner and accountant, as the register).
    ActivitySource {
        kind: "purchase_order",
        target_type: Some("purchase_order"),
        audience: Audience::Books,
        sql: purchase_order_step!("po.created_at", "po.created_by_user_id", ""),
    },
    ActivitySource {
        kind: "purchase_order_confirmed",
        target_type: Some("purchase_order"),
        audience: Audience::Books,
        sql: purchase_order_step!(
            "po.confirmed_at",
            "po.confirmed_by_user_id",
            "po.confirmed_at IS NOT NULL AND "
        ),
    },
    ActivitySource {
        kind: "purchase_order_cancelled",
        target_type: Some("purchase_order"),
        audience: Audience::Books,
        sql: purchase_order_step!(
            "po.cancelled_at",
            "po.cancelled_by_user_id",
            "po.cancelled_at IS NOT NULL AND "
        ),
    },
    // Transfers (owner and accountant). The label names both places; the
    // place is the one the step happened at.
    ActivitySource {
        kind: "transfer",
        target_type: Some("transfer"),
        audience: Audience::Books,
        sql: transfer_step!("inventory_transfer.create", "src.name"),
    },
    ActivitySource {
        kind: "transfer_dispatched",
        target_type: Some("transfer"),
        audience: Audience::Books,
        sql: transfer_step!("inventory_transfer.dispatch", "src.name"),
    },
    ActivitySource {
        kind: "transfer_received",
        target_type: Some("transfer"),
        audience: Audience::Books,
        sql: transfer_step!("inventory_transfer.receive", "dst.name"),
    },
    ActivitySource {
        kind: "transfer_returned",
        target_type: Some("transfer"),
        audience: Audience::Books,
        sql: transfer_step!("inventory_transfer.return", "src.name"),
    },
    ActivitySource {
        kind: "transfer_cancelled",
        target_type: Some("transfer"),
        audience: Audience::Books,
        sql: transfer_step!("inventory_transfer.cancel", "src.name"),
    },
    // Stock counts (owner and accountant).
    ActivitySource {
        kind: "stocktake",
        target_type: Some("stocktake"),
        audience: Audience::Books,
        sql: concat!(
            "SELECT st.id AS source_id, st.created_at AS at, ", shop_day!("st.created_at"), " AS on_date,
                    l.name AS label, NULL::text AS party_name,
                    st.created_by_user_id AS actor_user_id, l.name AS location_name,
                    FALSE AS backdated, st.id AS target_id
             FROM stocktake_sessions st
             JOIN inventory_locations l ON l.id = st.location_id
             WHERE ", in_range!("st.created_at")
        ),
    },
    ActivitySource {
        kind: "stocktake_approved",
        target_type: Some("stocktake"),
        audience: Audience::Books,
        sql: concat!(
            "SELECT st.id AS source_id, st.posted_at AS at, ", shop_day!("st.posted_at"), " AS on_date,
                    l.name AS label, NULL::text AS party_name,
                    st.approved_by_user_id AS actor_user_id, l.name AS location_name,
                    FALSE AS backdated, st.id AS target_id
             FROM stocktake_sessions st
             JOIN inventory_locations l ON l.id = st.location_id
             WHERE st.posted_at IS NOT NULL AND ", in_range!("st.posted_at")
        ),
    },
    // Tills (owner and accountant: a cashier lists only their own sessions).
    // A till has no page of its own and no place.
    ActivitySource {
        kind: "till_opened",
        target_type: None,
        audience: Audience::Books,
        sql: concat!(
            "SELECT cs.id AS source_id, cs.opened_at AS at, ", shop_day!("cs.opened_at"), " AS on_date,
                    'Till' AS label, NULL::text AS party_name,
                    cs.opened_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, NULL::text AS target_id
             FROM cash_sessions cs WHERE ", in_range!("cs.opened_at")
        ),
    },
    ActivitySource {
        kind: "till_closed",
        target_type: None,
        audience: Audience::Books,
        sql: concat!(
            "SELECT cs.id AS source_id, cs.closed_at AS at, ", shop_day!("cs.closed_at"), " AS on_date,
                    'Till' AS label, NULL::text AS party_name,
                    cs.closed_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, NULL::text AS target_id
             FROM cash_sessions cs
             WHERE cs.closed_at IS NOT NULL AND ", in_range!("cs.closed_at")
        ),
    },
    // Accounting periods (owner and accountant). Opening is the period's own
    // record; closing and reopening are audit rows, because a reopened period
    // loses its close time.
    ActivitySource {
        kind: "period_opened",
        target_type: None,
        audience: Audience::Books,
        sql: concat!(
            "SELECT ap.id AS source_id, ap.created_at AS at, ", shop_day!("ap.created_at"), " AS on_date,
                    ap.name AS label, NULL::text AS party_name,
                    ap.created_by_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, NULL::text AS target_id
             FROM accounting_periods ap WHERE ", in_range!("ap.created_at")
        ),
    },
    ActivitySource {
        kind: "period_closed",
        target_type: None,
        audience: Audience::Books,
        sql: period_step!("period.close"),
    },
    ActivitySource {
        kind: "period_reopened",
        target_type: None,
        audience: Audience::Books,
        sql: period_step!("period.reopen"),
    },
    // Devices (owner and accountant, as the device correction routes). The
    // place is where the device is now, and only while it is in stock.
    ActivitySource {
        kind: "device_identifier_corrected",
        target_type: Some("device"),
        audience: Audience::Books,
        sql: concat!(
            "SELECT dic.id AS source_id, dic.corrected_at AS at, ", shop_day!("dic.corrected_at"), " AS on_date,
                    ", item_name!(), " AS label, NULL::text AS party_name,
                    dic.actor_user_id AS actor_user_id, dl.name AS location_name,
                    FALSE AS backdated, dv.id AS target_id
             FROM device_identifier_corrections dic
             JOIN devices dv ON dv.id = dic.device_id
             JOIN variants v ON v.id = dv.variant_id
             JOIN products pr ON pr.id = v.product_id
             LEFT JOIN inventory_locations dl ON dl.id = dv.location_id
             WHERE ", in_range!("dic.corrected_at")
        ),
    },
    ActivitySource {
        kind: "device_hold_released",
        target_type: Some("device"),
        audience: Audience::Books,
        sql: concat!(
            "SELECT ae.id AS source_id, ae.occurred_at AS at, ", shop_day!("ae.occurred_at"), " AS on_date,
                    ", item_name!(), " AS label, NULL::text AS party_name,
                    ae.actor_user_id AS actor_user_id, dl.name AS location_name,
                    FALSE AS backdated, dv.id AS target_id
             FROM audit_events ae
             JOIN devices dv ON dv.id = ae.entity_id
             JOIN variants v ON v.id = dv.variant_id
             JOIN products pr ON pr.id = v.product_id
             LEFT JOIN inventory_locations dl ON dl.id = dv.location_id
             WHERE ae.entity_type = 'device' AND ae.action = 'device.release_hold'
               AND ", in_range!("ae.occurred_at")
        ),
    },
    // A warranty claim changing status. The claim's first row is its document
    // above; the notes at that moment are never read. The customer is the
    // name the sale recorded, like the sale's own row, not the current name.
    ActivitySource {
        kind: "warranty_claim_updated",
        target_type: Some("warranty_claim"),
        audience: Audience::Everyone,
        sql: concat!(
            "SELECT wce.id AS source_id, wce.created_at AS at, ", shop_day!("wce.created_at"), " AS on_date,
                    COALESCE(cd.doc_number, 'Warranty claim') AS label,
                    COALESCE(document_recorded_customer_name(sd.id), pa.display_name) AS party_name,
                    wce.actor_user_id AS actor_user_id, NULL::text AS location_name,
                    FALSE AS backdated, wc.id AS target_id
             FROM warranty_claim_events wce
             JOIN warranty_claims wc ON wc.id = wce.claim_id
             LEFT JOIN documents cd ON cd.id = wc.document_id
             LEFT JOIN device_warranties w ON w.id = wc.warranty_id
             LEFT JOIN documents sd ON sd.id = w.sale_document_id
             LEFT JOIN parties pa ON pa.id = sd.party_id
             WHERE wce.from_status <> wce.to_status AND ", in_range!("wce.created_at")
        ),
    },
];

/// The sources the viewer may read, narrowed to one kind when asked. An
/// unknown kind, or one the viewer may not read, is simply not there.
fn readable_sources(access: ActivityAccess, kind: Option<&str>) -> Vec<&'static ActivitySource> {
    ACTIVITY_SOURCES
        .iter()
        .filter(|source| access.allows(source))
        .filter(|source| kind.is_none_or(|kind| source.kind == kind))
        .collect()
}

fn source_for_kind(kind: &str) -> Option<&'static ActivitySource> {
    ACTIVITY_SOURCES.iter().find(|source| source.kind == kind)
}

/// The source's query with the viewer's access applied.
fn source_sql(source: &ActivitySource, access: ActivityAccess) -> String {
    source
        .sql
        .replace(REVERSAL_ACCESS, &access.reversal_original())
}

/// A source's query as an owner would run it, for plan checks in live tests.
#[cfg(test)]
pub(crate) fn source_query_for_test(kind: &str) -> String {
    let source = source_for_kind(kind).expect("a known kind");
    source_sql(source, ActivityAccess::for_staff(false, true))
}

/// Every audit action a source reads, for the index check in live tests.
#[cfg(test)]
pub(crate) fn audit_actions_for_test() -> std::collections::BTreeSet<String> {
    ACTIVITY_SOURCES
        .iter()
        .flat_map(|source| source.sql.split("ae.action = '").skip(1))
        .filter_map(|rest| rest.split('\'').next())
        .map(str::to_owned)
        .collect()
}

/// One `SELECT` per source, joined, each projecting `columns` from the
/// source's own query `s`. `kind` and `id` are added for every source. The
/// text is built only from the static source table (kinds, queries and the
/// document types in [`DOCUMENT_TYPES`]); nothing from the request is ever
/// spliced into it, so it is safe to run as dynamic SQL. Request values are
/// always bound.
fn union_of(sources: &[&ActivitySource], access: ActivityAccess, columns: &str) -> String {
    sources
        .iter()
        .map(|source| {
            format!(
                "SELECT '{kind}'::text AS kind, '{kind}:' || s.source_id AS id, {columns}
                 FROM ({sql}) s",
                kind = source.kind,
                sql = source_sql(source, access),
            )
        })
        .collect::<Vec<_>>()
        .join("\nUNION ALL\n")
}

// ---------------------------------------------------------------------------
// Cursor
// ---------------------------------------------------------------------------

fn bad_cursor() -> AppError {
    AppError::validation("The list could not be loaded further. Reload and try again.")
}

/// `<microseconds since the epoch>~<entry id>`: the place after the last
/// entry of a page. Entries are ordered newest first, ties by id.
fn encode_cursor(at: DateTime<Utc>, id: &str) -> String {
    format!("{}~{id}", at.timestamp_micros())
}

fn parse_cursor(cursor: &str) -> Result<(DateTime<Utc>, String), AppError> {
    if cursor.is_empty()
        || cursor.chars().count() > MAX_CURSOR_CHARS
        || cursor.chars().any(char::is_control)
    {
        return Err(bad_cursor());
    }
    let (micros, id) = cursor.split_once('~').ok_or_else(bad_cursor)?;
    if micros.is_empty() || !micros.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(bad_cursor());
    }
    let micros: i64 = micros.parse().map_err(|_| bad_cursor())?;
    let at = DateTime::from_timestamp_micros(micros).ok_or_else(bad_cursor)?;
    let year = chrono::Datelike::year(&at);
    if !(EARLIEST_CURSOR_YEAR..=LATEST_CURSOR_YEAR).contains(&year) {
        return Err(bad_cursor());
    }
    // An id is always `<kind>:<source id>` of a known kind.
    let (kind, source_id) = id.split_once(':').ok_or_else(bad_cursor)?;
    if source_for_kind(kind).is_none() || source_id.is_empty() {
        return Err(bad_cursor());
    }
    Ok((at, id.to_owned()))
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/// A managed shop never shows the internal `managed-<id>` account name.
fn display_name(names: StaffNames<'_>, name: &str) -> Option<String> {
    let hidden = matches!(names, StaffNames::Managed { .. }) && name.starts_with("managed-");
    (!hidden && !name.trim().is_empty()).then(|| name.to_owned())
}

/// How many things happened on each shop day in `[from, to)`, by kind.
pub async fn activity_counts(
    pool: &PgPool,
    from: &str,
    to: &str,
    access: ActivityAccess,
) -> Result<ActivityCounts, AppError> {
    let (from, to) = validate_range(from, to)?;
    let sources = readable_sources(access, None);
    if sources.is_empty() {
        return Ok(ActivityCounts { days: Vec::new() });
    }
    let sql = format!(
        "SELECT a.kind, a.on_date, COUNT(*)::bigint AS count
         FROM (\n{}\n) a GROUP BY a.kind, a.on_date ORDER BY a.on_date, a.kind",
        union_of(&sources, access, "s.on_date")
    );
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(from)
        .bind(to)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let days = rows
        .into_iter()
        .map(|row| {
            Ok(ActivityDayCount {
                date: row.try_get::<NaiveDate, _>("on_date")?.to_string(),
                kind: row.try_get("kind")?,
                count: row.try_get("count")?,
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(ActivityCounts { days })
}

fn bad_day() -> AppError {
    AppError::validation("Choose a day as year-month-day.")
}

/// One page of what happened on a shop day, newest first.
pub async fn activity_day(
    pool: &PgPool,
    names: StaffNames<'_>,
    date: &str,
    kind: Option<&str>,
    cursor: Option<&str>,
    access: ActivityAccess,
) -> Result<ActivityDayPage, AppError> {
    let day = parse_date(date.trim()).ok_or_else(bad_day)?;
    let next_day = day.succ_opt().ok_or_else(bad_day)?;
    let after = cursor.map(parse_cursor).transpose()?;
    let kind = kind.map(str::trim).filter(|kind| !kind.is_empty());
    let sources = readable_sources(access, kind);
    if sources.is_empty() {
        return Ok(ActivityDayPage {
            entries: Vec::new(),
            next_cursor: None,
        });
    }
    let columns = "s.at, s.on_date, s.label, s.party_name, s.actor_user_id,
                   s.location_name, s.backdated, s.target_id";
    let mut sql = format!(
        "SELECT a.* FROM (\n{}\n) a",
        union_of(&sources, access, columns)
    );
    if after.is_some() {
        sql.push_str(
            r#" WHERE (a.at, a.id COLLATE "C") < ($3::timestamptz, $4::text COLLATE "C")"#,
        );
    }
    sql.push_str(&format!(
        r#" ORDER BY a.at DESC, a.id COLLATE "C" DESC LIMIT {}"#,
        ACTIVITY_PAGE_SIZE + 1
    ));

    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let mut query = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(day)
        .bind(next_day);
    if let Some((at, id)) = &after {
        query = query.bind(*at).bind(id.as_str());
    }
    let mut rows = query.fetch_all(&mut *tx).await?;
    let has_more = rows.len() > ACTIVITY_PAGE_SIZE;
    rows.truncate(ACTIVITY_PAGE_SIZE);

    let mut actor_ids: Vec<String> = rows
        .iter()
        .filter_map(|row| {
            row.try_get::<Option<String>, _>("actor_user_id")
                .ok()
                .flatten()
        })
        .collect();
    actor_ids.sort_unstable();
    actor_ids.dedup();
    let resolved = staff_names(&mut *tx, names, &actor_ids).await?;
    tx.commit().await?;

    let mut entries = Vec::with_capacity(rows.len());
    let mut last: Option<(DateTime<Utc>, String)> = None;
    for row in rows {
        let kind: String = row.try_get("kind")?;
        let id: String = row.try_get("id")?;
        let at: DateTime<Utc> = row.try_get("at")?;
        let actor_name = row
            .try_get::<Option<String>, _>("actor_user_id")?
            .and_then(|user_id| resolved.get(&user_id).cloned())
            .and_then(|name| display_name(names, &name));
        let target_id: Option<String> = row.try_get("target_id")?;
        let target = source_for_kind(&kind)
            .and_then(|source| source.target_type)
            .zip(target_id)
            .map(|(target_type, id)| ActivityTarget { target_type, id });
        let label: Option<String> = row.try_get("label")?;
        last = Some((at, id.clone()));
        entries.push(ActivityEntry {
            id,
            kind,
            at: at.to_rfc3339(),
            date: row.try_get::<NaiveDate, _>("on_date")?.to_string(),
            label: short_label(label.as_deref().unwrap_or("")),
            party_name: row.try_get("party_name")?,
            actor_name,
            location_name: row.try_get("location_name")?,
            backdated: row.try_get("backdated")?,
            target,
        });
    }
    let next_cursor = if has_more {
        last.map(|(at, id)| encode_cursor(at, &id))
    } else {
        None
    };
    Ok(ActivityDayPage {
        entries,
        next_cursor,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn kinds_for(access: ActivityAccess) -> BTreeSet<&'static str> {
        readable_sources(access, None)
            .into_iter()
            .map(|source| source.kind)
            .collect()
    }

    #[test]
    fn cursor_round_trips() {
        let at = DateTime::from_timestamp_micros(1_793_000_000_123_456).unwrap();
        let cursor = encode_cursor(at, "sale:abc-123");
        assert_eq!(cursor, "1793000000123456~sale:abc-123");
        assert_eq!(
            parse_cursor(&cursor).unwrap(),
            (at, "sale:abc-123".to_owned())
        );
    }

    #[test]
    fn cursor_refuses_anything_else() {
        let long = format!("1793000000123456~sale:{}", "x".repeat(400));
        for bad in [
            "",
            "~",
            "~sale:a",
            "1793000000123456",
            "1793000000123456~",
            "1793000000123456~sale",
            "1793000000123456~sale:",
            "1793000000123456~nothing:a",
            "-5~sale:a",
            "17x3~sale:a",
            " 1793000000123456~sale:a",
            "1793000000123456~sale:a\n",
            "99999999999999999999~sale:a",
            "9999999999999999~sale:a",
            long.as_str(),
        ] {
            let error = parse_cursor(bad).unwrap_err();
            assert_eq!(error.code, "validation_failed", "{bad:?}");
        }
    }

    #[test]
    fn kinds_are_unique_and_documents_are_all_sources() {
        let mut seen = BTreeSet::new();
        for source in ACTIVITY_SOURCES {
            assert!(seen.insert(source.kind), "duplicate kind {}", source.kind);
        }
        for doc_type in DOCUMENT_TYPES {
            let source = source_for_kind(doc_type).expect(doc_type);
            assert_eq!(source.audience, Audience::Document, "{doc_type}");
        }
        assert!(source_for_kind("reversal").is_some());
        // Only document kinds and the cancellation use the document audience.
        for source in ACTIVITY_SOURCES {
            if source.audience == Audience::Document {
                assert!(DOCUMENT_TYPES.contains(&source.kind), "{}", source.kind);
            }
        }
    }

    #[test]
    fn no_source_reads_money_text_or_payloads() {
        for source in ACTIVITY_SOURCES {
            let sql = source.sql.to_lowercase();
            for word in [
                "payload",
                "amount",
                "memo",
                "notes",
                "notes_snapshot",
                "reason",
                "price",
                "before_facts",
                "after_facts",
                "terminal_reference",
                "opening_cash",
                "counted_cash",
            ] {
                assert!(
                    !sql.contains(word),
                    "{} must not read `{word}`",
                    source.kind
                );
            }
        }
    }

    #[test]
    fn every_source_exposes_the_same_columns_and_range() {
        for source in ACTIVITY_SOURCES {
            for column in [
                " AS source_id",
                " AS at",
                " AS on_date",
                " AS label",
                " AS party_name",
                " AS actor_user_id",
                " AS location_name",
                " AS backdated",
                " AS target_id",
            ] {
                assert!(
                    source.sql.contains(column),
                    "{} lacks `{column}`",
                    source.kind
                );
            }
            assert!(
                source.sql.contains("$1") && source.sql.contains("$2"),
                "{} must bind the range",
                source.kind
            );
            assert!(
                !source.sql.contains("$3"),
                "{} binds more than the range",
                source.kind
            );
            // A target page exists exactly when the source names a type.
            assert_eq!(
                source.target_type.is_none(),
                source.sql.contains("NULL::text AS target_id"),
                "{}",
                source.kind
            );
        }
    }

    #[test]
    fn a_cashier_reads_only_what_a_cashier_may_open() {
        let cashier = kinds_for(ActivityAccess::for_staff(true, true));
        let expected: BTreeSet<&str> = [
            "sale",
            "sale_return",
            "customer_receipt",
            "customer_deposit",
            "customer_deposit_refund",
            "cash_movement",
            "warranty_claim",
            "reversal",
            "customer_added",
            "product_added",
            "service_added",
            "product_edited",
            "service_edited",
            "warranty_claim_updated",
            "quote_issued",
            "quote_approved",
            "quote_declined",
            "quote_cancelled",
        ]
        .into_iter()
        .collect();
        assert_eq!(cashier, expected);
        // Quotes follow sales document read.
        let without_quotes = kinds_for(ActivityAccess::for_staff(true, false));
        assert!(!without_quotes.contains("quote_issued"));
        assert!(without_quotes.contains("sale"));
    }

    #[test]
    fn owner_and_accountant_read_every_source() {
        let all = kinds_for(ActivityAccess::for_staff(false, true));
        assert_eq!(all.len(), ACTIVITY_SOURCES.len());
    }

    #[test]
    fn books_only_kinds_stay_away_from_cashiers() {
        let cashier = kinds_for(ActivityAccess::for_staff(true, true));
        for kind in [
            "supplier_purchase",
            "customer_purchase",
            "purchase_return",
            "supplier_payment",
            "supplier_advance",
            "supplier_advance_refund",
            "cash_expense",
            "card_settlement",
            "inventory_adjustment",
            "opening_balance",
            "accountant_journal",
            "trade_in_offset",
            "cash_variance",
            "sale_credit_note",
            "invoice_corrected",
            "supplier_added",
            "purchase_order",
            "purchase_order_confirmed",
            "purchase_order_cancelled",
            "transfer",
            "transfer_dispatched",
            "transfer_received",
            "transfer_returned",
            "transfer_cancelled",
            "stocktake",
            "stocktake_approved",
            "till_opened",
            "till_closed",
            "period_opened",
            "period_closed",
            "period_reopened",
            "device_identifier_corrected",
            "device_hold_released",
        ] {
            assert!(source_for_kind(kind).is_some(), "{kind}");
            assert!(!cashier.contains(kind), "{kind} reaches a cashier");
        }
    }

    #[test]
    fn a_cashier_sees_a_cancellation_only_of_documents_they_may_open() {
        let cashier = ActivityAccess::for_staff(true, true).reversal_original();
        assert!(cashier.starts_with("orig.doc_type IN ("), "{cashier}");
        for doc_type in DOCUMENT_TYPES {
            assert_eq!(
                cashier.contains(&format!("'{doc_type}'")),
                cashier_may_view_doc(doc_type),
                "{doc_type}"
            );
        }
        assert_eq!(
            ActivityAccess::for_staff(false, true).reversal_original(),
            "TRUE"
        );
        let reversal = source_for_kind("reversal").unwrap();
        let sql = source_sql(reversal, ActivityAccess::for_staff(true, true));
        assert!(!sql.contains(REVERSAL_ACCESS));
        assert!(sql.contains("orig.doc_type IN ("));
    }

    #[test]
    fn document_dates_keep_the_index_usable() {
        for doc_type in DOCUMENT_TYPES {
            let sql = source_for_kind(doc_type).unwrap().sql;
            assert!(
                sql.contains("d.transaction_date >= $1 AND d.transaction_date < $2"),
                "{doc_type}"
            );
            assert!(sql.contains("d.transaction_date IS NULL"), "{doc_type}");
        }
    }

    #[test]
    fn managed_accounts_never_show_their_internal_name() {
        let managed = StaffNames::Managed { business_id: "b" };
        assert_eq!(display_name(managed, "managed-123"), None);
        assert_eq!(display_name(managed, "  "), None);
        assert_eq!(display_name(managed, "Aisha"), Some("Aisha".into()));
        assert_eq!(
            display_name(StaffNames::Legacy, "managed-clerk"),
            Some("managed-clerk".into())
        );
    }

    #[test]
    fn the_union_projects_one_select_per_source() {
        let access = ActivityAccess::for_staff(false, true);
        let sources = readable_sources(access, Some("sale"));
        assert_eq!(sources.len(), 1);
        let sql = union_of(&sources, access, "s.on_date");
        assert!(sql.starts_with("SELECT 'sale'::text AS kind, 'sale:' || s.source_id AS id"));
        assert!(readable_sources(access, Some("no_such_kind")).is_empty());
        assert!(
            readable_sources(
                ActivityAccess::for_staff(true, true),
                Some("supplier_purchase")
            )
            .is_empty()
        );
    }
}

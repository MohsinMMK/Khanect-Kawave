//! Custom properties (migrations 0101, 0102 and 0104): properties a shop
//! adds itself to its customers, suppliers, catalog items, models, brands,
//! services and devices, and each record's value for them. The type decides
//! what a value may be (a number only takes figures, a choice only one of
//! its options, a linked record property only records of the kind it links
//! to). The linked record reads the link back. Removing a property archives
//! it and clears every record's value for it; removing a choice clears it
//! from every record that had it. Either way the audit row keeps each record
//! id with its old value. The server-paged registers filter and sort by a
//! property's values through `parse_custom_query` and `resolve_custom_query`.
//! Descriptive only; nothing financial or stock-related reads them.
use std::collections::BTreeMap;
use std::str::FromStr;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::auth::extract::Role;
use crate::domain::property_lookups::{
    PropertySource, check_source, computed_values, require_no_readers,
};
use crate::domain::system_relations::{SystemLinks, load_system_links};
use crate::error::AppError;
use crate::ids::new_id;

/// At most this many custom properties per kind of record.
pub const CUSTOM_PROPERTIES_MAX: i64 = 30;
/// At most this many choices in one select or multi-select property.
pub const CUSTOM_OPTIONS_MAX: usize = 50;

/// At most this many linked records in one record's value.
pub const CUSTOM_LINKS_MAX: usize = 50;
/// How many records a search for the link picker returns.
const RECORD_SEARCH_LIMIT: i64 = 20;

/// The columns `map_property` reads, from `custom_properties`. Each query
/// adds its own `WHERE`.
macro_rules! property_select {
    () => {
        "SELECT id, record_kind, name, property_type, options, target_kind, id_prefix,
                source, position, version, created_at, updated_at,
                COALESCE((
                    SELECT jsonb_object_agg(rule.role, rule.access)
                    FROM custom_property_access rule
                    WHERE rule.property_id = custom_properties.id
                ), '{}'::jsonb) AS access
         FROM custom_properties"
    };
}

/// A lookup or rollup keeps its type, and nothing else becomes one: its
/// values are worked out, so none would carry over.
fn computed_type_fixed() -> AppError {
    AppError::validation("A lookup or rollup keeps its type. Add a new property for another type.")
}

/// A choice the request names is not among the property's options.
fn option_gone() -> AppError {
    AppError::validation("An option no longer exists. Reload to see the latest.")
}

const NAME_MAX_CHARS: usize = 60;
const OPTION_MAX_CHARS: usize = 60;
const TEXT_MAX_CHARS: usize = 500;
const PHONE_MAX_CHARS: usize = 40;
const EMAIL_MAX_CHARS: usize = 254;
/// At most this many characters before an ID property's numbers.
const ID_PREFIX_MAX_CHARS: usize = 10;
/// At most this many people in one record's value.
pub const CUSTOM_PEOPLE_MAX: usize = 20;
/// The most decimals any shop currency uses.
pub(crate) const MONEY_MAX_DECIMALS: u32 = 3;

/// SQL that holds when a record (`$record_id`, an SQL column such as
/// `p.id`) meets every custom property filter. `$ids`, `$ops` and
/// `$operands` are the bind parameter numbers (such as `"$11"`) of
/// `CustomRecordQuery`'s three filter arrays, bound as `text[]`. Fixed text:
/// every value is a bind parameter, and each operation is one `CASE` arm
/// chosen by the checked, canonical operation name. Each filter probes one
/// value by the primary key `(property_id, record_id)`, or a linked record
/// property's links by theirs, gathered into the same list shape. Empty
/// arrays keep every record without reading any value.
#[macro_export]
macro_rules! custom_property_filter_sql {
    ($record_id:literal, $ids:literal, $ops:literal, $operands:literal) => {
        concat!(
            "(cardinality(", $ids, "::text[]) = 0 OR NOT EXISTS (
                SELECT 1
                FROM unnest(", $ids, "::text[], ", $ops, "::text[], ", $operands, "::text[])
                    AS cpf(property_id, op, operand)
                LEFT JOIN LATERAL (
                    SELECT cpfvv.value
                    FROM custom_property_values cpfvv
                    WHERE cpfvv.property_id = cpf.property_id AND cpfvv.record_id = ", $record_id, "
                    UNION ALL
                    SELECT jsonb_agg(cpfl.target_id)
                    FROM custom_property_links cpfl
                    WHERE cpfl.property_id = cpf.property_id AND cpfl.record_id = ", $record_id, "
                    HAVING count(*) > 0
                ) cpfv ON TRUE
                WHERE NOT COALESCE(CASE cpf.op
                    WHEN 'empty' THEN cpfv.value IS NULL
                    WHEN 'not_empty' THEN cpfv.value IS NOT NULL
                    WHEN 'checked' THEN cpfv.value = 'true'::jsonb
                    WHEN 'unchecked' THEN cpfv.value IS NULL OR cpfv.value <> 'true'::jsonb
                    WHEN 'text_is' THEN lower(cpfv.value #>> '{}') = lower(cpf.operand)
                    WHEN 'text_contains' THEN strpos(lower(cpfv.value #>> '{}'), lower(cpf.operand)) > 0
                    WHEN 'option_is' THEN cpfv.value #>> '{}' = cpf.operand
                    WHEN 'has' THEN jsonb_typeof(cpfv.value) = 'array' AND cpfv.value ? cpf.operand
                    WHEN 'num_eq' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'numeric') AND pg_input_is_valid(cpf.operand, 'numeric') THEN (cpfv.value #>> '{}')::numeric = cpf.operand::numeric END
                    WHEN 'num_lt' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'numeric') AND pg_input_is_valid(cpf.operand, 'numeric') THEN (cpfv.value #>> '{}')::numeric < cpf.operand::numeric END
                    WHEN 'num_lte' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'numeric') AND pg_input_is_valid(cpf.operand, 'numeric') THEN (cpfv.value #>> '{}')::numeric <= cpf.operand::numeric END
                    WHEN 'num_gt' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'numeric') AND pg_input_is_valid(cpf.operand, 'numeric') THEN (cpfv.value #>> '{}')::numeric > cpf.operand::numeric END
                    WHEN 'num_gte' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'numeric') AND pg_input_is_valid(cpf.operand, 'numeric') THEN (cpfv.value #>> '{}')::numeric >= cpf.operand::numeric END
                    WHEN 'date_eq' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'date') AND pg_input_is_valid(cpf.operand, 'date') THEN (cpfv.value #>> '{}')::date = cpf.operand::date END
                    WHEN 'date_lt' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'date') AND pg_input_is_valid(cpf.operand, 'date') THEN (cpfv.value #>> '{}')::date < cpf.operand::date END
                    WHEN 'date_lte' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'date') AND pg_input_is_valid(cpf.operand, 'date') THEN (cpfv.value #>> '{}')::date <= cpf.operand::date END
                    WHEN 'date_gt' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'date') AND pg_input_is_valid(cpf.operand, 'date') THEN (cpfv.value #>> '{}')::date > cpf.operand::date END
                    WHEN 'date_gte' THEN CASE WHEN pg_input_is_valid(cpfv.value #>> '{}', 'date') AND pg_input_is_valid(cpf.operand, 'date') THEN (cpfv.value #>> '{}')::date >= cpf.operand::date END
                END, FALSE)
            ))"
        )
    };
}

/// A `LEFT JOIN LATERAL` that brings one record's value for the sort
/// property (`$property`, bound as `text`, null for none) as
/// `cps.cp_sort_value`. It adds no other column, so `SELECT listed.*` and
/// unqualified names keep their meaning.
#[macro_export]
macro_rules! custom_property_sort_join_sql {
    ($record_id:literal, $property:literal) => {
        concat!(
            " LEFT JOIN LATERAL (
                SELECT cpsv.value AS cp_sort_value
                FROM custom_property_values cpsv
                WHERE cpsv.property_id = ",
            $property,
            "::text
                  AND cpsv.record_id = ",
            $record_id,
            "
            ) cps ON TRUE "
        )
    };
}

/// `ORDER BY` keys for the sort property, ending in a comma so the
/// register's own keys (and its id tie-break) follow. `$kind` is the sort
/// kind (`text`, null for none), `$descending` a `boolean` and `$options` a
/// choice property's option ids (`text[]`). Blanks come last either way,
/// apart from a tick box, where a blank is unticked.
#[macro_export]
macro_rules! custom_property_sort_sql {
    ($kind:literal, $descending:literal, $options:literal) => {
        concat!(
            "CASE WHEN ",
            $kind,
            "::text IS NULL OR ",
            $kind,
            " = 'checkbox' THEN 0
                  WHEN cps.cp_sort_value IS NULL THEN 1 ELSE 0 END ASC,
             CASE WHEN ",
            $kind,
            " = 'number' AND NOT ",
            $descending,
            "::boolean
                  THEN CASE WHEN pg_input_is_valid(cps.cp_sort_value #>> '{}', 'numeric') THEN (cps.cp_sort_value #>> '{}')::numeric END END ASC,
             CASE WHEN ",
            $kind,
            " = 'number' AND ",
            $descending,
            "
                  THEN CASE WHEN pg_input_is_valid(cps.cp_sort_value #>> '{}', 'numeric') THEN (cps.cp_sort_value #>> '{}')::numeric END END DESC,
             CASE WHEN ",
            $kind,
            " = 'date' AND NOT ",
            $descending,
            "
                  THEN CASE WHEN pg_input_is_valid(cps.cp_sort_value #>> '{}', 'date') THEN (cps.cp_sort_value #>> '{}')::date END END ASC,
             CASE WHEN ",
            $kind,
            " = 'date' AND ",
            $descending,
            "
                  THEN CASE WHEN pg_input_is_valid(cps.cp_sort_value #>> '{}', 'date') THEN (cps.cp_sort_value #>> '{}')::date END END DESC,
             CASE WHEN ",
            $kind,
            " = 'text' AND NOT ",
            $descending,
            "
                  THEN lower(cps.cp_sort_value #>> '{}') END ASC,
             CASE WHEN ",
            $kind,
            " = 'text' AND ",
            $descending,
            "
                  THEN lower(cps.cp_sort_value #>> '{}') END DESC,
             CASE WHEN ",
            $kind,
            " = 'option' AND NOT ",
            $descending,
            "
                  THEN array_position(",
            $options,
            "::text[], cps.cp_sort_value #>> '{}') END ASC,
             CASE WHEN ",
            $kind,
            " = 'option' AND ",
            $descending,
            "
                  THEN array_position(",
            $options,
            "::text[], cps.cp_sort_value #>> '{}') END DESC,
             CASE WHEN ",
            $kind,
            " = 'checkbox' AND NOT ",
            $descending,
            "
                  THEN cps.cp_sort_value IS NOT NULL END ASC,
             CASE WHEN ",
            $kind,
            " = 'checkbox' AND ",
            $descending,
            "
                  THEN cps.cp_sort_value IS NOT NULL END DESC,"
        )
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordKind {
    Customer,
    Supplier,
    /// An item (variant) of a model.
    CatalogItem,
    /// A model (product).
    CatalogProduct,
    CatalogBrand,
    CatalogCategory,
    CatalogService,
    Device,
    /// A sale or a sale's return (`documents`).
    Sale,
    /// A supplier or customer purchase or a purchase return (`documents`).
    Purchase,
    /// A quote, and the sales order it becomes on the same row.
    Quote,
    PurchaseOrder,
}

impl RecordKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Customer => "customer",
            Self::Supplier => "supplier",
            Self::CatalogItem => "catalog_item",
            Self::CatalogProduct => "catalog_product",
            Self::CatalogBrand => "catalog_brand",
            Self::CatalogCategory => "catalog_category",
            Self::CatalogService => "catalog_service",
            Self::Device => "device",
            Self::Sale => "sale",
            Self::Purchase => "purchase",
            Self::Quote => "quote",
            Self::PurchaseOrder => "purchase_order",
        }
    }

    /// Purchases and purchase orders, which a cashier never sees.
    pub fn is_purchasing(self) -> bool {
        matches!(self, Self::Purchase | Self::PurchaseOrder)
    }

    pub(crate) fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "customer" => Ok(Self::Customer),
            "supplier" => Ok(Self::Supplier),
            "catalog_item" => Ok(Self::CatalogItem),
            "catalog_product" => Ok(Self::CatalogProduct),
            "catalog_brand" => Ok(Self::CatalogBrand),
            "catalog_category" => Ok(Self::CatalogCategory),
            "catalog_service" => Ok(Self::CatalogService),
            "device" => Ok(Self::Device),
            "sale" => Ok(Self::Sale),
            "purchase" => Ok(Self::Purchase),
            "quote" => Ok(Self::Quote),
            "purchase_order" => Ok(Self::PurchaseOrder),
            _ => Err(AppError::internal()),
        }
    }

    /// Every record of this kind with one of these ids, with the name the
    /// screens show for it (archived records included).
    pub(crate) fn names_sql(self) -> &'static str {
        match self {
            Self::Customer => {
                "SELECT id, display_name FROM parties WHERE id = ANY($1) AND is_customer"
            }
            Self::Supplier => {
                "SELECT id, display_name FROM parties WHERE id = ANY($1) AND is_supplier"
            }
            Self::CatalogItem => {
                "SELECT v.id, concat_ws(' · ', p.name, NULLIF(v.name, ''))
                 FROM variants v JOIN products p ON p.id = v.product_id
                 WHERE v.id = ANY($1)"
            }
            Self::CatalogProduct => "SELECT id, name FROM products WHERE id = ANY($1)",
            Self::CatalogBrand => "SELECT id, name FROM brands WHERE id = ANY($1)",
            Self::CatalogCategory => "SELECT id, name FROM catalog_categories WHERE id = ANY($1)",
            Self::CatalogService => "SELECT id, name FROM services WHERE id = ANY($1)",
            Self::Device => {
                // A device is known by its model, item and first IMEI or serial.
                "SELECT d.id, concat_ws(' · ', p.name, NULLIF(v.name, ''), ident.value)
                 FROM devices d
                 JOIN variants v ON v.id = d.variant_id
                 JOIN products p ON p.id = v.product_id
                 LEFT JOIN LATERAL (
                     SELECT i.value FROM device_identifiers i
                     WHERE i.device_id = d.id
                     ORDER BY i.identifier_type, i.value
                     LIMIT 1
                 ) ident ON TRUE
                 WHERE d.id = ANY($1)"
            }
            // A document is known by its number and the customer or
            // supplier it names.
            Self::Sale => {
                "SELECT d.id, concat_ws(' · ', d.doc_number,
                        COALESCE(document_recorded_customer_name(d.id), p.display_name))
                 FROM documents d LEFT JOIN parties p ON p.id = d.party_id
                 WHERE d.id = ANY($1) AND d.doc_type IN ('sale', 'sale_return')"
            }
            Self::Purchase => {
                "SELECT d.id, concat_ws(' · ', d.doc_number, p.display_name)
                 FROM documents d LEFT JOIN parties p ON p.id = d.party_id
                 WHERE d.id = ANY($1)
                   AND d.doc_type IN ('supplier_purchase', 'customer_purchase', 'purchase_return')"
            }
            Self::Quote => {
                "SELECT w.id, concat_ws(' · ', w.work_number, p.display_name)
                 FROM sales_work_items w LEFT JOIN parties p ON p.id = w.party_id
                 WHERE w.id = ANY($1) AND w.kind IN ('quotation', 'sales_order')"
            }
            Self::PurchaseOrder => {
                "SELECT o.id, concat_ws(' · ', o.order_number, p.display_name)
                 FROM purchase_orders o JOIN parties p ON p.id = o.supplier_id
                 WHERE o.id = ANY($1)"
            }
        }
    }

    /// Records in use of this kind whose name holds the search text (`$1`),
    /// at most `$2` of them, for the link picker.
    fn search_sql(self) -> &'static str {
        match self {
            Self::Customer => {
                "SELECT id, display_name FROM parties
                 WHERE is_customer AND is_active
                   AND ($1 = '' OR position(lower($1) in lower(display_name)) > 0)
                 ORDER BY lower(display_name), id
                 LIMIT $2"
            }
            Self::Supplier => {
                "SELECT id, display_name FROM parties
                 WHERE is_supplier AND is_active
                   AND ($1 = '' OR position(lower($1) in lower(display_name)) > 0)
                 ORDER BY lower(display_name), id
                 LIMIT $2"
            }
            Self::CatalogItem => {
                // An item is known by its product and variant together.
                "SELECT v.id, concat_ws(' · ', p.name, NULLIF(v.name, '')) AS label
                 FROM variants v JOIN products p ON p.id = v.product_id
                 WHERE v.is_active
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', p.name, v.name, v.sku))) > 0)
                 ORDER BY lower(concat_ws(' ', p.name, v.name)), v.id
                 LIMIT $2"
            }
            Self::CatalogProduct => {
                "SELECT p.id, p.name FROM products p
                 LEFT JOIN brands b ON b.id = p.brand_id
                 WHERE p.is_active
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', COALESCE(b.name, p.brand), p.name))) > 0)
                 ORDER BY lower(p.name), p.id
                 LIMIT $2"
            }
            Self::CatalogBrand => {
                "SELECT id, name FROM brands
                 WHERE is_active
                   AND ($1 = '' OR position(lower($1) in lower(name)) > 0)
                 ORDER BY lower(name), id
                 LIMIT $2"
            }
            Self::CatalogCategory => {
                "SELECT id, name FROM catalog_categories
                 WHERE is_active
                   AND ($1 = '' OR position(lower($1) in lower(name)) > 0)
                 ORDER BY lower(name), id
                 LIMIT $2"
            }
            Self::CatalogService => {
                "SELECT id, name FROM services
                 WHERE is_active
                   AND ($1 = '' OR position(lower($1) in lower(name)) > 0)
                 ORDER BY lower(name), id
                 LIMIT $2"
            }
            Self::Device => {
                // Devices still held or sold; a written-off one is out of use.
                // Found by model, item, code, IMEI or serial.
                "SELECT d.id, concat_ws(' · ', p.name, NULLIF(v.name, ''), ident.value) AS label
                 FROM devices d
                 JOIN variants v ON v.id = d.variant_id
                 JOIN products p ON p.id = v.product_id
                 LEFT JOIN LATERAL (
                     SELECT i.value FROM device_identifiers i
                     WHERE i.device_id = d.id
                     ORDER BY i.identifier_type, i.value
                     LIMIT 1
                 ) ident ON TRUE
                 WHERE d.status <> 'written_off'
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', p.name, v.name, v.sku))) > 0
                        OR EXISTS (
                            SELECT 1 FROM device_identifiers i
                            WHERE i.device_id = d.id
                              AND position(lower($1) in lower(i.value)) > 0
                        ))
                 ORDER BY lower(concat_ws(' ', p.name, v.name)), d.id
                 LIMIT $2"
            }
            // Documents that stand, newest first, by number or party.
            Self::Sale => {
                "SELECT d.id, concat_ws(' · ', d.doc_number,
                        COALESCE(document_recorded_customer_name(d.id), p.display_name)) AS label
                 FROM documents d LEFT JOIN parties p ON p.id = d.party_id
                 WHERE d.doc_type IN ('sale', 'sale_return') AND d.status = 'posted'
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', d.doc_number,
                            document_recorded_customer_name(d.id), p.display_name))) > 0)
                 ORDER BY d.posted_at DESC NULLS LAST, d.id
                 LIMIT $2"
            }
            Self::Purchase => {
                "SELECT d.id, concat_ws(' · ', d.doc_number, p.display_name) AS label
                 FROM documents d LEFT JOIN parties p ON p.id = d.party_id
                 WHERE d.doc_type IN ('supplier_purchase', 'customer_purchase', 'purchase_return')
                   AND d.status = 'posted'
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', d.doc_number, p.display_name))) > 0)
                 ORDER BY d.posted_at DESC NULLS LAST, d.id
                 LIMIT $2"
            }
            Self::Quote => {
                "SELECT w.id, concat_ws(' · ', w.work_number, p.display_name) AS label
                 FROM sales_work_items w LEFT JOIN parties p ON p.id = w.party_id
                 WHERE w.kind IN ('quotation', 'sales_order') AND w.status <> 'cancelled'
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', w.work_number, p.display_name))) > 0)
                 ORDER BY w.created_at DESC, w.id
                 LIMIT $2"
            }
            Self::PurchaseOrder => {
                "SELECT o.id, concat_ws(' · ', o.order_number, p.display_name) AS label
                 FROM purchase_orders o JOIN parties p ON p.id = o.supplier_id
                 WHERE o.status <> 'cancelled'
                   AND ($1 = ''
                        OR position(lower($1) in lower(concat_ws(' ', o.order_number, p.display_name))) > 0)
                 ORDER BY o.created_at DESC, o.id
                 LIMIT $2"
            }
        }
    }

    /// The table that holds records of this kind (as `t`) and the condition
    /// that keeps only them, for numbering an ID property.
    fn table_sql(self) -> (&'static str, &'static str) {
        match self {
            Self::Customer => ("parties", "t.is_customer"),
            Self::Supplier => ("parties", "t.is_supplier"),
            Self::CatalogItem => ("variants", "TRUE"),
            Self::CatalogProduct => ("products", "TRUE"),
            Self::CatalogBrand => ("brands", "TRUE"),
            Self::CatalogCategory => ("catalog_categories", "TRUE"),
            Self::CatalogService => ("services", "TRUE"),
            Self::Device => ("devices", "TRUE"),
            Self::Sale => ("documents", "t.doc_type IN ('sale', 'sale_return')"),
            Self::Purchase => (
                "documents",
                "t.doc_type IN ('supplier_purchase', 'customer_purchase', 'purchase_return')",
            ),
            Self::Quote => ("sales_work_items", "t.kind IN ('quotation', 'sales_order')"),
            Self::PurchaseOrder => ("purchase_orders", "TRUE"),
        }
    }

    /// Every record of this kind with its creation and last edit (0108): the
    /// record's own creation time, its creator where the row keeps one and
    /// otherwise the history's, and the latest edit the history stamped. A
    /// record nobody edited shows its creation.
    fn stamps_sql(self) -> &'static str {
        macro_rules! stamps {
            ($table:literal, $entity:literal, $creator:literal, $filter:literal) => {
                concat!(
                    "SELECT t.id, t.created_at, COALESCE(",
                    $creator,
                    ", s.created_by_user_id) AS created_by,
                     GREATEST(t.created_at, COALESCE(s.edited_at, t.created_at)) AS edited_at,
                     CASE WHEN s.edited_at IS NULL OR s.edited_at < t.created_at
                          THEN COALESCE(",
                    $creator,
                    ", s.created_by_user_id)
                          ELSE s.edited_by_user_id END AS edited_by
                     FROM ",
                    $table,
                    " t LEFT JOIN record_stamps s ON s.entity_type = '",
                    $entity,
                    "' AND s.entity_id = t.id WHERE ",
                    $filter
                )
            };
        }
        match self {
            Self::Customer => stamps!("parties", "party", "t.created_by_user_id", "t.is_customer"),
            Self::Supplier => stamps!("parties", "party", "t.created_by_user_id", "t.is_supplier"),
            Self::CatalogItem => stamps!("variants", "variant", "NULL::text", "TRUE"),
            Self::CatalogProduct => stamps!("products", "product", "t.created_by_user_id", "TRUE"),
            Self::CatalogBrand => stamps!("brands", "brand", "t.created_by_user_id", "TRUE"),
            Self::CatalogCategory => {
                stamps!(
                    "catalog_categories",
                    "catalog_category",
                    "NULL::text",
                    "TRUE"
                )
            }
            Self::CatalogService => stamps!("services", "service", "t.created_by_user_id", "TRUE"),
            Self::Device => stamps!("devices", "device", "NULL::text", "TRUE"),
            // A posted document's row is sealed; its edits live in the stamp.
            Self::Sale => stamps!(
                "documents",
                "document",
                "t.created_by_user_id",
                "t.doc_type IN ('sale', 'sale_return')"
            ),
            Self::Purchase => stamps!(
                "documents",
                "document",
                "t.created_by_user_id",
                "t.doc_type IN ('supplier_purchase', 'customer_purchase', 'purchase_return')"
            ),
            Self::Quote => stamps!(
                "sales_work_items",
                "sales_work_item",
                "t.created_by_user_id",
                "t.kind IN ('quotation', 'sales_order')"
            ),
            Self::PurchaseOrder => stamps!(
                "purchase_orders",
                "purchase_order",
                "t.created_by_user_id",
                "TRUE"
            ),
        }
    }

    /// The history's name for the table records of this kind live in, as
    /// `audit_events.entity_type` and `record_stamps.entity_type` keep it.
    pub fn entity_type(self) -> &'static str {
        match self {
            Self::Customer | Self::Supplier => "party",
            Self::CatalogItem => "variant",
            Self::CatalogProduct => "product",
            Self::CatalogBrand => "brand",
            Self::CatalogCategory => "catalog_category",
            Self::CatalogService => "service",
            Self::Device => "device",
            Self::Sale | Self::Purchase => "document",
            Self::Quote => "sales_work_item",
            Self::PurchaseOrder => "purchase_order",
        }
    }

    /// How many of the ids (`$1`) are records of this kind.
    pub(crate) fn count_sql(self) -> &'static str {
        match self {
            Self::Customer => "SELECT count(*) FROM parties WHERE id = ANY($1) AND is_customer",
            Self::Supplier => "SELECT count(*) FROM parties WHERE id = ANY($1) AND is_supplier",
            Self::CatalogItem => "SELECT count(*) FROM variants WHERE id = ANY($1)",
            Self::CatalogProduct => "SELECT count(*) FROM products WHERE id = ANY($1)",
            Self::CatalogBrand => "SELECT count(*) FROM brands WHERE id = ANY($1)",
            Self::CatalogCategory => "SELECT count(*) FROM catalog_categories WHERE id = ANY($1)",
            Self::CatalogService => "SELECT count(*) FROM services WHERE id = ANY($1)",
            Self::Device => "SELECT count(*) FROM devices WHERE id = ANY($1)",
            Self::Sale => {
                "SELECT count(*) FROM documents
                 WHERE id = ANY($1) AND doc_type IN ('sale', 'sale_return')"
            }
            Self::Purchase => {
                "SELECT count(*) FROM documents WHERE id = ANY($1)
                   AND doc_type IN ('supplier_purchase', 'customer_purchase', 'purchase_return')"
            }
            Self::Quote => {
                "SELECT count(*) FROM sales_work_items
                 WHERE id = ANY($1) AND kind IN ('quotation', 'sales_order')"
            }
            Self::PurchaseOrder => "SELECT count(*) FROM purchase_orders WHERE id = ANY($1)",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PropertyType {
    Text,
    Number,
    Money,
    Select,
    MultiSelect,
    Date,
    Checkbox,
    Phone,
    Email,
    Url,
    /// Links to other records of the property's `target_kind`.
    Relation,
    /// One of its options, each in a group (to do, in progress, done).
    Status,
    /// The shop's staff a record names.
    Person,
    /// A number given to each record by itself, after the property's prefix.
    UniqueId,
    /// A field of each linked record, worked out on every read
    /// (`property_lookups`).
    Lookup,
    /// The linked records counted or summed up, worked out on every read.
    Rollup,
}

impl PropertyType {
    fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Number => "number",
            Self::Money => "money",
            Self::Select => "select",
            Self::MultiSelect => "multi_select",
            Self::Date => "date",
            Self::Checkbox => "checkbox",
            Self::Phone => "phone",
            Self::Email => "email",
            Self::Url => "url",
            Self::Relation => "relation",
            Self::Status => "status",
            Self::Person => "person",
            Self::UniqueId => "unique_id",
            Self::Lookup => "lookup",
            Self::Rollup => "rollup",
        }
    }

    pub(crate) fn parse(value: &str) -> Result<Self, AppError> {
        serde_json::from_value(Value::String(value.to_owned())).map_err(|_| AppError::internal())
    }

    fn has_options(self) -> bool {
        matches!(self, Self::Select | Self::MultiSelect | Self::Status)
    }

    /// A value of this type is one option id.
    fn is_single_option(self) -> bool {
        matches!(self, Self::Select | Self::Status)
    }

    /// A lookup or rollup: its values are worked out from linked records,
    /// never typed or stored.
    pub fn is_computed(self) -> bool {
        matches!(self, Self::Lookup | Self::Rollup)
    }
}

/// A choice's colour: one of the named badge colours in DESIGN.md (the
/// `Badge` variants), never a free colour. Options saved before colours
/// existed read as `secondary`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OptionColor {
    #[default]
    Secondary,
    Outline,
    Info,
    Success,
    Warning,
    Destructive,
}

impl OptionColor {
    fn as_str(self) -> &'static str {
        match self {
            Self::Secondary => "secondary",
            Self::Outline => "outline",
            Self::Info => "info",
            Self::Success => "success",
            Self::Warning => "warning",
            Self::Destructive => "destructive",
        }
    }
}

/// The group a status option belongs to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusGroup {
    #[default]
    Todo,
    InProgress,
    Done,
}

impl StatusGroup {
    fn as_str(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "in_progress",
            Self::Done => "done",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyOption {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub color: OptionColor,
    /// A status option's group; no other option has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<StatusGroup>,
    /// A hidden option stays on the records that already have it but is
    /// not chosen anew. Left out when false, so options saved before keep
    /// their stored form.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomProperty {
    pub id: String,
    pub record_kind: RecordKind,
    pub name: String,
    pub property_type: PropertyType,
    pub options: Vec<PropertyOption>,
    /// The kind of record a linked record property links to.
    pub target_kind: Option<RecordKind>,
    /// What an ID property's numbers start with, such as `CUS`.
    pub id_prefix: Option<String>,
    /// Where a lookup or rollup reads from; no other property has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<PropertySource>,
    pub position: i32,
    pub version: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    /// What the accountant and the cashier may do with it; the owner always
    /// changes it.
    pub access: PropertyAccess,
}

/// What a role may do with one of the shop's own properties.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FieldAccess {
    /// Sees and changes its values.
    #[default]
    Edit,
    /// Sees its values, never changes them or the property.
    Read,
    /// Never sees the property, its values or its links.
    Hidden,
}

impl FieldAccess {
    fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "edit" => Ok(Self::Edit),
            "read" => Ok(Self::Read),
            "hidden" => Ok(Self::Hidden),
            _ => Err(AppError::internal()),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Edit => "edit",
            Self::Read => "read",
            Self::Hidden => "hidden",
        }
    }
}

/// Each role's access to a property (owner decision 8: per role, never per
/// person). The owner is never limited.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PropertyAccess {
    pub accountant: FieldAccess,
    pub cashier: FieldAccess,
}

impl PropertyAccess {
    pub fn of(self, role: Role) -> FieldAccess {
        match role {
            Role::Owner => FieldAccess::Edit,
            Role::Accountant => self.accountant,
            Role::Cashier => self.cashier,
        }
    }

    fn from_rules(rules: &Value) -> Result<Self, AppError> {
        let read = |role: &str| -> Result<FieldAccess, AppError> {
            rules
                .get(role)
                .and_then(Value::as_str)
                .map_or(Ok(FieldAccess::Edit), FieldAccess::parse)
        };
        Ok(Self {
            accountant: read("accountant")?,
            cashier: read("cashier")?,
        })
    }
}

impl CustomProperty {
    /// Whether a role may know the property exists.
    pub fn visible_to(&self, role: Role) -> bool {
        self.access.of(role) != FieldAccess::Hidden
    }

    /// Whether the property links to, or reads, purchases or purchase
    /// orders, which a cashier never sees.
    pub fn leads_to_purchasing(&self) -> bool {
        self.target_kind.is_some_and(RecordKind::is_purchasing)
            || self
                .source
                .as_ref()
                .and_then(|source| source.target_kind)
                .is_some_and(RecordKind::is_purchasing)
    }

    /// Refuses a change by a role that may not make it: one that cannot
    /// see the property finds nothing; one that may only read it is told
    /// so (`403 field_locked`).
    fn require_edit(&self, role: Role) -> Result<(), AppError> {
        match self.access.of(role) {
            FieldAccess::Edit => Ok(()),
            FieldAccess::Read => Err(AppError::field_locked(&self.id)),
            FieldAccess::Hidden => Err(not_found()),
        }
    }
}

/// A kind's properties in order, and every record's values by record id and
/// then property id.
#[derive(Debug, Serialize)]
pub struct CustomPropertySet {
    pub properties: Vec<CustomProperty>,
    pub values: BTreeMap<String, BTreeMap<String, Value>>,
    /// The name of every record a link here points to or comes from, by id.
    /// A linked id with no name here no longer has a record.
    pub records: BTreeMap<String, String>,
    /// The links other records hold to records of this kind.
    pub back_links: Vec<BackLinks>,
    /// When each record was made and last edited, and by whom, by record
    /// id. A person's name is in `records`; a missing person is unknown.
    pub stamps: BTreeMap<String, RecordStamp>,
    /// The names the shop gave its built-in columns, by field.
    pub labels: BTreeMap<String, String>,
    /// The links this kind's own tables keep, as read-only columns
    /// (`system_relations`). A linked record's name is in `records`.
    pub system_links: Vec<SystemLinks>,
}

impl CustomPropertySet {
    /// A cashier's copy: no links to purchases or purchase orders, and no
    /// links from them, with their names gone too.
    pub fn without_purchasing(mut self) -> Self {
        let hidden: Vec<String> = self
            .properties
            .iter()
            .filter(|property| property.target_kind.is_some_and(RecordKind::is_purchasing))
            .map(|property| property.id.clone())
            .collect();
        let mut gone: Vec<String> = Vec::new();
        for record in self.values.values_mut() {
            for id in &hidden {
                if let Some(Value::Array(links)) = record.remove(id) {
                    gone.extend(
                        links
                            .iter()
                            .filter_map(|link| link.as_str().map(str::to_owned)),
                    );
                }
            }
        }
        self.values.retain(|_, record| !record.is_empty());
        self.properties
            .retain(|property| !hidden.contains(&property.id));
        self.back_links.retain(|back| {
            if back.property.record_kind.is_purchasing() {
                gone.extend(back.links.values().flatten().cloned());
                false
            } else {
                true
            }
        });
        self.system_links.retain(|system| {
            if system.target_kind.is_purchasing() {
                gone.extend(system.links.values().flatten().cloned());
                false
            } else {
                true
            }
        });
        for id in gone {
            self.records.remove(&id);
        }
        self
    }
}

/// When a record was made and last edited, and the staff ids who did it.
#[derive(Debug, Serialize)]
pub struct RecordStamp {
    pub created_at: DateTime<Utc>,
    pub created_by: Option<String>,
    pub edited_at: DateTime<Utc>,
    pub edited_by: Option<String>,
}

/// One linked record property that links to this kind, seen from the linked
/// side: for each linked record, the records that link to it.
#[derive(Debug, Serialize)]
pub struct BackLinks {
    pub property: CustomProperty,
    pub links: BTreeMap<String, Vec<String>>,
}

/// A record as the link picker lists it.
#[derive(Debug, Serialize)]
pub struct RecordLabel {
    pub id: String,
    pub label: String,
}

/// A choice as written: an existing choice keeps its id, a new one has none.
/// Without a colour, an existing choice keeps its colour and a new one is
/// `secondary`.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PropertyOptionWrite {
    #[serde(default)]
    pub id: Option<String>,
    pub label: String,
    #[serde(default)]
    pub color: Option<OptionColor>,
    /// A status option's group; without one, an existing option keeps its
    /// group and a new one is `todo`.
    #[serde(default)]
    pub group: Option<StatusGroup>,
    /// Whether the option is hidden from new choices; without it, an
    /// existing option keeps its state and a new one is shown.
    #[serde(default)]
    pub hidden: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPropertyCreate {
    pub record_kind: RecordKind,
    pub name: String,
    pub property_type: PropertyType,
    #[serde(default)]
    pub options: Vec<PropertyOptionWrite>,
    /// What a linked record property links to.
    #[serde(default)]
    pub target_kind: Option<RecordKind>,
    /// What an ID property's numbers start with; none for no prefix.
    #[serde(default)]
    pub id_prefix: Option<String>,
    /// Where a lookup or rollup reads from.
    #[serde(default)]
    pub source: Option<PropertySource>,
    /// One key per new property, reused on retry: the same key with the same
    /// request returns the property already added.
    #[serde(default)]
    pub idempotency_key: String,
}

/// A changed property, and how many records lost a value because one of
/// its choices was removed or it did not fit a new type.
#[derive(Debug, Serialize)]
pub struct CustomPropertyChanged {
    #[serde(flatten)]
    pub property: CustomProperty,
    pub values_cleared: usize,
}

/// A removed (archived) property: how many records' values were cleared.
#[derive(Debug, Serialize)]
pub struct CustomPropertyRemoved {
    pub archived: bool,
    pub values_cleared: usize,
}

/// A property's name, choices, ID prefix and type. A new type converts each
/// record's value (see `convert_values`); a value that does not fit the new
/// type is cleared, which `check_type_change` tells the screen first. A
/// linked record property keeps what it links to unless its type changes.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPropertyChange {
    pub expected_version: i32,
    pub name: String,
    #[serde(default)]
    pub options: Vec<PropertyOptionWrite>,
    /// The new type; none keeps the type.
    #[serde(default)]
    pub property_type: Option<PropertyType>,
    /// What a property that becomes a linked record property links to.
    #[serde(default)]
    pub target_kind: Option<RecordKind>,
    /// An ID property's prefix; none or blank for no prefix.
    #[serde(default)]
    pub id_prefix: Option<String>,
    /// A lookup's or rollup's new source; none keeps it.
    #[serde(default)]
    pub source: Option<PropertySource>,
}

/// A type the screen would change a property to, for `check_type_change`.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomTypeCheck {
    pub property_type: PropertyType,
    #[serde(default)]
    pub target_kind: Option<RecordKind>,
}

/// What a type change would do to the values: how many records have one,
/// how many would be cleared because they do not fit, and a few of those
/// values as the screen shows them.
#[derive(Debug, Serialize)]
pub struct CustomTypeCheckResult {
    pub values: usize,
    pub unfit: usize,
    pub examples: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPropertyRemove {
    pub expected_version: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomValueWrite {
    /// The new value; null, blank, an unticked box or no tags clears it.
    pub value: Value,
}

#[derive(Debug, Serialize)]
pub struct CustomValue {
    pub property_id: String,
    pub record_id: String,
    pub value: Option<Value>,
}

fn check_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::validation("Enter a name for the property."));
    }
    if name.chars().count() > NAME_MAX_CHARS {
        return Err(AppError::validation(format!(
            "Use at most {NAME_MAX_CHARS} characters for the name."
        )));
    }
    Ok(name.to_owned())
}

/// The choices a new status property starts with when none are sent.
fn default_status_options() -> Vec<PropertyOption> {
    [
        ("Not started", OptionColor::Secondary, StatusGroup::Todo),
        ("In progress", OptionColor::Info, StatusGroup::InProgress),
        ("Done", OptionColor::Success, StatusGroup::Done),
    ]
    .into_iter()
    .map(|(label, color, group)| PropertyOption {
        id: new_id(),
        label: label.to_owned(),
        color,
        group: Some(group),
        hidden: false,
    })
    .collect()
}

/// The choices as stored, in the order written: trimmed labels, no label
/// twice, kept ids only when the property already has them, a fresh id
/// otherwise, and each choice's colour (kept when not sent). A status
/// option also keeps (or is given) its group; other options have none. A
/// status property always has at least one option.
fn check_options(
    property_type: PropertyType,
    written: &[PropertyOptionWrite],
    existing: &[PropertyOption],
) -> Result<Vec<PropertyOption>, AppError> {
    if !property_type.has_options() {
        if written.is_empty() {
            return Ok(Vec::new());
        }
        return Err(AppError::validation(
            "Only a choice, tags or status property has options.",
        ));
    }
    let status = property_type == PropertyType::Status;
    if status && written.is_empty() {
        return Err(AppError::validation("A status needs at least one option."));
    }
    if written.len() > CUSTOM_OPTIONS_MAX {
        return Err(AppError::validation(format!(
            "A property can have at most {CUSTOM_OPTIONS_MAX} options."
        )));
    }
    let mut options: Vec<PropertyOption> = Vec::with_capacity(written.len());
    for option in written {
        let label = option.label.trim();
        if label.is_empty() {
            return Err(AppError::validation("Enter a name for each option."));
        }
        if label.chars().count() > OPTION_MAX_CHARS {
            return Err(AppError::validation(format!(
                "Use at most {OPTION_MAX_CHARS} characters for an option."
            )));
        }
        if options
            .iter()
            .any(|other| other.label.to_lowercase() == label.to_lowercase())
        {
            return Err(AppError::validation(format!(
                "The option {label} is listed twice."
            )));
        }
        let (id, kept_color, kept_group, kept_hidden) = match option.id.as_deref() {
            Some(id) => {
                let Some(kept) = existing.iter().find(|other| other.id == id) else {
                    return Err(option_gone());
                };
                if options.iter().any(|other| other.id == id) {
                    return Err(option_gone());
                }
                (id.to_owned(), kept.color, kept.group, kept.hidden)
            }
            None => (new_id(), OptionColor::default(), None, false),
        };
        if !status && option.group.is_some() {
            return Err(AppError::validation("Only a status option has a group."));
        }
        options.push(PropertyOption {
            id,
            label: label.to_owned(),
            color: option.color.unwrap_or(kept_color),
            group: status.then(|| option.group.or(kept_group).unwrap_or_default()),
            hidden: option.hidden.unwrap_or(kept_hidden),
        });
    }
    Ok(options)
}

/// An ID property's prefix: letters and figures, at most ten, or none. No
/// other property has one.
fn check_prefix(
    property_type: PropertyType,
    prefix: Option<&str>,
) -> Result<Option<String>, AppError> {
    let prefix = prefix.map(str::trim).filter(|prefix| !prefix.is_empty());
    match (property_type, prefix) {
        (_, None) => Ok(None),
        (PropertyType::UniqueId, Some(prefix)) => {
            if prefix.chars().count() > ID_PREFIX_MAX_CHARS
                || !prefix.chars().all(|c| c.is_ascii_alphanumeric())
            {
                return Err(AppError::validation(format!(
                    "Use up to {ID_PREFIX_MAX_CHARS} letters or figures for the prefix."
                )));
            }
            Ok(Some(prefix.to_owned()))
        }
        (_, Some(_)) => Err(AppError::validation("Only an ID property has a prefix.")),
    }
}

/// What a property links to: needed for a linked record property and for
/// no other.
fn check_target(
    property_type: PropertyType,
    target_kind: Option<RecordKind>,
) -> Result<Option<RecordKind>, AppError> {
    match (property_type, target_kind) {
        (PropertyType::Relation, None) => {
            Err(AppError::validation("Choose what the property links to."))
        }
        (PropertyType::Relation, target) => Ok(target),
        (_, None) => Ok(None),
        (_, Some(_)) => Err(AppError::validation(
            "Only a linked record property links to records.",
        )),
    }
}

fn text_value(value: &Value, max_chars: usize) -> Result<Option<String>, AppError> {
    let Value::String(text) = value else {
        return Err(AppError::validation("Enter text."));
    };
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    if text.chars().count() > max_chars {
        return Err(AppError::validation(format!(
            "Use at most {max_chars} characters."
        )));
    }
    Ok(Some(text.to_owned()))
}

fn decimal_value(value: &Value, problem: &str) -> Result<Option<Decimal>, AppError> {
    let text = match value {
        Value::String(text) => text.trim().to_owned(),
        Value::Number(number) => number.to_string(),
        _ => return Err(AppError::validation(problem)),
    };
    if text.is_empty() {
        return Ok(None);
    }
    Decimal::from_str(&text)
        .map(|decimal| Some(decimal.normalize()))
        .map_err(|_| AppError::validation(problem))
}

/// The value as stored for a property of this type, or `None` when it is
/// blank and the stored value is removed.
pub fn check_value(
    property_type: PropertyType,
    options: &[PropertyOption],
    value: &Value,
) -> Result<Option<Value>, AppError> {
    if property_type.is_computed() {
        return Err(AppError::validation(
            "This value is worked out from linked records.",
        ));
    }
    if value.is_null() {
        return Ok(None);
    }
    let stored = match property_type {
        PropertyType::Text => text_value(value, TEXT_MAX_CHARS)?.map(Value::String),
        PropertyType::Phone => match text_value(value, PHONE_MAX_CHARS)? {
            Some(phone) if !crate::phone::is_valid(&phone) => {
                return Err(AppError::validation(
                    "The mobile number must have 7 to 15 digits.",
                ));
            }
            phone => phone.map(Value::String),
        },
        PropertyType::Number => {
            decimal_value(value, "Enter a number.")?.map(|number| Value::String(number.to_string()))
        }
        PropertyType::Money => {
            let problem = "Enter an amount, such as 25.50.";
            match decimal_value(value, problem)? {
                Some(amount)
                    if amount.is_sign_negative() || amount.scale() > MONEY_MAX_DECIMALS =>
                {
                    return Err(AppError::validation(problem));
                }
                amount => amount.map(|amount| Value::String(amount.to_string())),
            }
        }
        PropertyType::Date => match text_value(value, 10)? {
            Some(date) => {
                NaiveDate::parse_from_str(&date, "%Y-%m-%d")
                    .map_err(|_| AppError::validation("Enter a date."))?;
                Some(Value::String(date))
            }
            None => None,
        },
        PropertyType::Checkbox => match value {
            Value::Bool(true) => Some(Value::Bool(true)),
            Value::Bool(false) => None,
            _ => return Err(AppError::validation("Tick or untick the box.")),
        },
        PropertyType::Email => match text_value(value, EMAIL_MAX_CHARS)? {
            Some(email) => {
                let valid = email.split_once('@').is_some_and(|(name, domain)| {
                    !name.is_empty()
                        && !domain.contains('@')
                        && domain.split('.').count() >= 2
                        && domain.split('.').all(|part| !part.is_empty())
                }) && !email.contains(char::is_whitespace);
                if !valid {
                    return Err(AppError::validation("Enter an email address."));
                }
                Some(Value::String(email))
            }
            None => None,
        },
        PropertyType::Url => match text_value(value, TEXT_MAX_CHARS)? {
            Some(link) => {
                let rest = link
                    .strip_prefix("https://")
                    .or_else(|| link.strip_prefix("http://"));
                if rest.is_none_or(str::is_empty) || link.contains(char::is_whitespace) {
                    return Err(AppError::validation(
                        "Enter a link that starts with https://.",
                    ));
                }
                Some(Value::String(link))
            }
            None => None,
        },
        PropertyType::UniqueId => {
            return Err(AppError::validation("An ID is filled in by itself."));
        }
        PropertyType::Select | PropertyType::Status => match value {
            Value::String(id) if id.is_empty() => None,
            Value::String(id) if options.iter().any(|option| &option.id == id) => {
                Some(Value::String(id.clone()))
            }
            _ => return Err(AppError::validation("Choose one of the options.")),
        },
        PropertyType::MultiSelect => {
            let Value::Array(chosen) = value else {
                return Err(AppError::validation("Choose from the options."));
            };
            if chosen.iter().any(|id| {
                !id.as_str()
                    .is_some_and(|id| options.iter().any(|option| option.id == id))
            }) {
                return Err(AppError::validation("Choose from the options."));
            }
            // Kept in the options' order, each once.
            let kept: Vec<Value> = options
                .iter()
                .filter(|option| chosen.iter().any(|id| id.as_str() == Some(&option.id)))
                .map(|option| Value::String(option.id.clone()))
                .collect();
            (!kept.is_empty()).then_some(Value::Array(kept))
        }
        PropertyType::Relation => {
            let problem = "Choose records from the list.";
            let Value::Array(chosen) = value else {
                return Err(AppError::validation(problem));
            };
            // Kept in the order chosen, each once. Whether each is a record
            // of the linked kind is checked against the shop's records.
            let mut kept: Vec<Value> = Vec::with_capacity(chosen.len());
            for id in chosen {
                match id.as_str() {
                    Some(text) if !text.is_empty() => {
                        if !kept.contains(id) {
                            kept.push(id.clone());
                        }
                    }
                    _ => return Err(AppError::validation(problem)),
                }
            }
            if kept.len() > CUSTOM_LINKS_MAX {
                return Err(AppError::validation(format!(
                    "Link at most {CUSTOM_LINKS_MAX} records."
                )));
            }
            (!kept.is_empty()).then_some(Value::Array(kept))
        }
        PropertyType::Person => {
            let problem = "Choose people from the list.";
            let Value::Array(chosen) = value else {
                return Err(AppError::validation(problem));
            };
            // Kept in the order chosen, each once. Whether each is one of
            // the shop's staff is checked against its accounts.
            let mut kept: Vec<Value> = Vec::with_capacity(chosen.len());
            for id in chosen {
                match id.as_str() {
                    Some(text) if !text.is_empty() => {
                        if !kept.contains(id) {
                            kept.push(id.clone());
                        }
                    }
                    _ => return Err(AppError::validation(problem)),
                }
            }
            if kept.len() > CUSTOM_PEOPLE_MAX {
                return Err(AppError::validation(format!(
                    "Choose at most {CUSTOM_PEOPLE_MAX} people."
                )));
            }
            (!kept.is_empty()).then_some(Value::Array(kept))
        }
        PropertyType::Lookup | PropertyType::Rollup => unreachable!("refused above"),
    };
    Ok(stored)
}

/// A role never receives a property hidden from it, nor its values, its
/// links or the names only it would need. With `record_ids` (a register
/// page's rows), values, lookups, rollups, links, built-in links and stamps
/// are read for those records only; without, for every record of the kind.
/// Its one write stores the numbers of records an ID property has not
/// numbered yet ([`fill_missing_ids`]), so a number once shown never moves.
pub async fn list_custom_properties(
    pool: &PgPool,
    kind: RecordKind,
    role: Role,
    record_ids: Option<&[String]>,
) -> Result<CustomPropertySet, AppError> {
    let properties = sqlx::query(concat!(
        property_select!(),
        "
         WHERE record_kind = $1 AND archived_at IS NULL
         ORDER BY position, created_at, id",
    ))
    .bind(kind.as_str())
    .fetch_all(pool)
    .await?
    .iter()
    .map(map_property)
    .filter(|property| {
        property
            .as_ref()
            .map_or(true, |property| property.visible_to(role))
    })
    .collect::<Result<Vec<_>, _>>()?;
    // A record added since an ID property last numbered the records gets
    // its number stored before it is first shown, so a number once seen
    // never changes when a record with an older creation time joins the
    // kind later. It takes the properties lock only when a record is still
    // unnumbered; otherwise this is one read per ID property.
    let id_properties: Vec<String> = properties
        .iter()
        .filter(|property| property.property_type == PropertyType::UniqueId)
        .map(|property| property.id.clone())
        .collect();
    if !id_properties.is_empty() {
        fill_missing_ids(pool, kind, &id_properties).await?;
    }
    let shown: Vec<&str> = properties
        .iter()
        .map(|property| property.id.as_str())
        .collect();
    // `$3` is null for every record.
    let page: Option<Vec<String>> = record_ids.map(<[String]>::to_vec);
    let rows = sqlx::query(
        "SELECT value.property_id, value.record_id, value.value
         FROM custom_property_values value
         JOIN custom_properties property ON property.id = value.property_id
         WHERE property.record_kind = $1 AND property.archived_at IS NULL
           AND property.id = ANY($2)
           AND ($3::text[] IS NULL OR value.record_id = ANY($3::text[]))",
    )
    .bind(kind.as_str())
    .bind(&shown)
    .bind(&page)
    .fetch_all(pool)
    .await?;
    let mut values: BTreeMap<String, BTreeMap<String, Value>> = BTreeMap::new();
    for row in rows {
        values
            .entry(row.try_get("record_id")?)
            .or_default()
            .insert(row.try_get("property_id")?, row.try_get("value")?);
    }
    // A linked record value is its links, in their order.
    let rows = sqlx::query(
        "SELECT link.property_id, link.record_id,
                jsonb_agg(link.target_id ORDER BY link.position) AS value
         FROM custom_property_links link
         JOIN custom_properties property ON property.id = link.property_id
         WHERE property.record_kind = $1 AND property.archived_at IS NULL
           AND property.id = ANY($2)
           AND ($3::text[] IS NULL OR link.record_id = ANY($3::text[]))
         GROUP BY link.property_id, link.record_id",
    )
    .bind(kind.as_str())
    .bind(&shown)
    .bind(&page)
    .fetch_all(pool)
    .await?;
    for row in rows {
        values
            .entry(row.try_get("record_id")?)
            .or_default()
            .insert(row.try_get("property_id")?, row.try_get("value")?);
    }
    // Lookups and rollups, worked out now; one reading what the role can't
    // see is left out.
    let computed = computed_values(pool, role, &properties, record_ids).await?;
    let mut properties = properties;
    properties.retain(|property| !computed.hidden.contains(&property.id));
    for (property_id, by_record) in computed.values {
        for (record_id, value) in by_record {
            values
                .entry(record_id)
                .or_default()
                .insert(property_id.clone(), value);
        }
    }

    // The ids whose names the screens need, by the kind of record they are.
    let mut wanted: BTreeMap<RecordKind, Vec<String>> = BTreeMap::new();
    let mut named = |kind: RecordKind, id: &str| {
        wanted.entry(kind).or_default().push(id.to_owned());
    };
    let mut people: Vec<String> = Vec::new();
    for property in &properties {
        if property.property_type == PropertyType::Person {
            for record in values.values() {
                people.extend(linked_ids(record.get(&property.id)).map(str::to_owned));
            }
            continue;
        }
        let Some(target) = property.target_kind else {
            continue;
        };
        for record in values.values() {
            for id in linked_ids(record.get(&property.id)) {
                named(target, id);
            }
        }
    }

    // The links other records hold to records of this kind.
    let linking = sqlx::query(concat!(
        property_select!(),
        "
         WHERE target_kind = $1 AND archived_at IS NULL
         ORDER BY record_kind, position, created_at, id",
    ))
    .bind(kind.as_str())
    .fetch_all(pool)
    .await?
    .iter()
    .map(map_property)
    .filter(|property| {
        property
            .as_ref()
            .map_or(true, |property| property.visible_to(role))
    })
    .collect::<Result<Vec<_>, _>>()?;
    // One read for every linking property; the shared order keeps each
    // property's links oldest first.
    let linking_ids: Vec<&str> = linking
        .iter()
        .map(|property| property.id.as_str())
        .collect();
    let rows = if linking_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query(
            "SELECT property_id, record_id, target_id FROM custom_property_links
             WHERE property_id = ANY($1)
               AND ($2::text[] IS NULL OR target_id = ANY($2::text[]))
             ORDER BY created_at, record_id, position",
        )
        .bind(&linking_ids)
        .bind(&page)
        .fetch_all(pool)
        .await?
    };
    let linking_kinds: BTreeMap<&str, RecordKind> = linking
        .iter()
        .map(|property| (property.id.as_str(), property.record_kind))
        .collect();
    let mut links_by_property: BTreeMap<String, BTreeMap<String, Vec<String>>> = BTreeMap::new();
    for row in rows {
        let property_id: String = row.try_get("property_id")?;
        let source: String = row.try_get("record_id")?;
        let target: String = row.try_get("target_id")?;
        let Some(&source_kind) = linking_kinds.get(property_id.as_str()) else {
            continue;
        };
        let sources = links_by_property
            .entry(property_id)
            .or_default()
            .entry(target)
            .or_default();
        if !sources.contains(&source) {
            sources.push(source.clone());
        }
        named(source_kind, &source);
    }
    let back_links: Vec<BackLinks> = linking
        .into_iter()
        .map(|property| {
            let links = links_by_property.remove(&property.id).unwrap_or_default();
            BackLinks { property, links }
        })
        .collect();

    // The links the kind's own tables keep, with their records' names.
    let system_links = load_system_links(pool, kind, record_ids).await?;
    for system in &system_links {
        for id in system.links.values().flatten() {
            named(system.target_kind, id);
        }
    }

    let mut records: BTreeMap<String, String> = BTreeMap::new();
    for (kind, mut ids) in wanted {
        ids.sort();
        ids.dedup();
        let rows: Vec<(String, String)> = sqlx::query_as(kind.names_sql())
            .bind(&ids)
            .fetch_all(pool)
            .await?;
        records.extend(rows);
    }
    let mut stamps: BTreeMap<String, RecordStamp> = BTreeMap::new();
    let stamp_rows = match record_ids {
        None => sqlx::query(kind.stamps_sql()).fetch_all(pool).await?,
        Some(record_ids) => {
            // Only the fixed text of `stamps_sql` is in the query.
            let sql = format!("{} AND t.id = ANY($1::text[])", kind.stamps_sql());
            sqlx::query(sqlx::AssertSqlSafe(sql))
                .bind(record_ids)
                .fetch_all(pool)
                .await?
        }
    };
    for row in stamp_rows {
        let stamp = RecordStamp {
            created_at: row.try_get("created_at")?,
            created_by: row.try_get("created_by")?,
            edited_at: row.try_get("edited_at")?,
            edited_by: row.try_get("edited_by")?,
        };
        people.extend(stamp.created_by.iter().cloned());
        people.extend(stamp.edited_by.iter().cloned());
        stamps.insert(row.try_get("id")?, stamp);
    }
    let labels: BTreeMap<String, String> =
        sqlx::query_as("SELECT field, label FROM built_in_property_labels WHERE record_kind = $1")
            .bind(kind.as_str())
            .fetch_all(pool)
            .await?
            .into_iter()
            .collect();
    // A person's name sits beside the records': staff and record ids never
    // repeat one another.
    if !people.is_empty() {
        people.sort();
        people.dedup();
        let rows: Vec<(String, String)> = sqlx::query_as(STAFF_NAMES_SQL)
            .bind(&people)
            .fetch_all(pool)
            .await?;
        records.extend(rows);
    }
    Ok(CustomPropertySet {
        properties,
        values,
        records,
        back_links,
        stamps,
        labels,
        system_links,
    })
}

/// The record ids a linked record value holds.
fn linked_ids(value: Option<&Value>) -> impl Iterator<Item = &str> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// Records of one kind whose name (or an item's code, or a device's code,
/// IMEI or serial) holds the search text, for the link picker. Archived (or
/// written-off) records are left out: a link is added to a record in use,
/// and a link already made stays.
pub async fn search_records(
    pool: &PgPool,
    kind: RecordKind,
    search: &str,
) -> Result<Vec<RecordLabel>, AppError> {
    let rows: Vec<(String, String)> = sqlx::query_as(kind.search_sql())
        .bind(search.trim())
        .bind(RECORD_SEARCH_LIMIT)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, label)| RecordLabel { id, label })
        .collect())
}

/// A property's record kind, which decides who may set its values, and the
/// kind of record it leads to: a linked record property's target, or the
/// records a lookup or rollup reads. An archived property is not found.
pub async fn custom_property_kind(
    pool: &PgPool,
    id: &str,
) -> Result<(RecordKind, Option<RecordKind>), AppError> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT record_kind, COALESCE(target_kind, source ->> 'target_kind')
         FROM custom_properties
         WHERE id = $1 AND archived_at IS NULL",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    let (kind, target) = row.ok_or_else(not_found)?;
    Ok((
        RecordKind::parse(&kind)?,
        target.as_deref().map(RecordKind::parse).transpose()?,
    ))
}

/// A cashier never sets up a lookup or rollup that leads to purchases. The
/// target is the one worked out from the links read through, not the one
/// the request names.
fn refuse_purchasing_source(role: Role, source: Option<&PropertySource>) -> Result<(), AppError> {
    let leads_to_purchases = source
        .and_then(|source| source.target_kind)
        .is_some_and(RecordKind::is_purchasing);
    if role == Role::Cashier && leads_to_purchases {
        return Err(AppError::forbidden());
    }
    Ok(())
}

/// Refuses a lookup or rollup that reads a field the role cannot see: the
/// value would stay hidden from the person who chose it.
async fn refuse_hidden_source(
    tx: &mut Transaction<'_, Postgres>,
    role: Role,
    source: Option<&PropertySource>,
) -> Result<(), AppError> {
    let Some(crate::domain::property_lookups::SourceField::Property(field_id)) =
        source.and_then(|source| source.field.as_ref())
    else {
        return Ok(());
    };
    let field = load_property(tx, field_id).await?;
    if !field.visible_to(role) {
        return Err(AppError::validation(
            "You cannot read that field, so it cannot be looked up. Choose another field.",
        ));
    }
    Ok(())
}

pub async fn create_custom_property(
    pool: &PgPool,
    actor_id: &str,
    role: Role,
    write: CustomPropertyCreate,
) -> Result<CustomProperty, AppError> {
    super::ledger::require_idempotency_key(&write.idempotency_key)?;
    let key = write.idempotency_key.trim();
    let name = check_name(&write.name)?;
    let options = if write.property_type == PropertyType::Status && write.options.is_empty() {
        default_status_options()
    } else {
        check_options(write.property_type, &write.options, &[])?
    };
    let target_kind = check_target(write.property_type, write.target_kind)?;
    let id_prefix = check_prefix(write.property_type, write.id_prefix.as_deref())?;
    let mut tx = pool.begin().await?;
    // The properties lock also serializes two tries with the same key.
    lock_properties(&mut tx).await?;
    let source = check_source(
        &mut tx,
        write.record_kind,
        write.property_type,
        write.source.as_ref(),
    )
    .await?;
    refuse_purchasing_source(role, source.as_ref())?;
    refuse_hidden_source(&mut tx, role, source.as_ref()).await?;
    let hash = create_hash(
        &write,
        &name,
        &options,
        target_kind,
        id_prefix.as_deref(),
        source.as_ref(),
    );
    let saved: Option<(String, String)> = sqlx::query_as(
        "SELECT id, request_hash FROM custom_properties
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, saved_hash)) = saved {
        if saved_hash != hash {
            return Err(AppError::idempotency_mismatch());
        }
        // A retry returns the property as it is now, even if since removed.
        let property = fetch_property(&mut tx, &id, true).await?;
        tx.commit().await?;
        return Ok(property);
    }
    let (count, last): (i64, Option<i32>) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE archived_at IS NULL), max(position)
         FROM custom_properties WHERE record_kind = $1",
    )
    .bind(write.record_kind.as_str())
    .fetch_one(&mut *tx)
    .await?;
    if count >= CUSTOM_PROPERTIES_MAX {
        return Err(AppError::validation(format!(
            "You can add at most {CUSTOM_PROPERTIES_MAX} properties here."
        )));
    }
    name_is_free(&mut tx, write.record_kind, &name, None).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO custom_properties (
            id, record_kind, name, property_type, options, position,
            created_by_user_id, updated_by_user_id, target_kind,
            idempotency_key, request_hash, id_prefix, source
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, $11, $12)",
    )
    .bind(&id)
    .bind(write.record_kind.as_str())
    .bind(&name)
    .bind(write.property_type.as_str())
    .bind(options_json(&options)?)
    .bind(last.map_or(0, |position| position + 1))
    .bind(actor_id)
    .bind(target_kind.map(RecordKind::as_str))
    .bind(key)
    .bind(&hash)
    .bind(&id_prefix)
    .bind(source_json(source.as_ref())?)
    .execute(&mut *tx)
    .await?;
    if write.property_type == PropertyType::UniqueId {
        assign_ids(&mut tx, &id, write.record_kind, Some(actor_id)).await?;
    }
    let after = load_property(&mut tx, &id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.create",
        &id,
        serde_json::json!({ "after": after }),
    )
    .await?;
    tx.commit().await?;
    Ok(after)
}

pub async fn change_custom_property(
    pool: &PgPool,
    actor_id: &str,
    role: Role,
    id: &str,
    write: CustomPropertyChange,
) -> Result<CustomPropertyChanged, AppError> {
    let name = check_name(&write.name)?;
    let mut tx = pool.begin().await?;
    lock_properties(&mut tx).await?;
    let before = load_property(&mut tx, id).await?;
    before.require_edit(role)?;
    if before.version != write.expected_version {
        return Err(changed_elsewhere());
    }
    let new_type = write.property_type.unwrap_or(before.property_type);
    let id_prefix = check_prefix(new_type, write.id_prefix.as_deref())?;
    name_is_free(&mut tx, before.record_kind, &name, Some(id)).await?;
    if new_type != before.property_type
        && (new_type.is_computed() || before.property_type.is_computed())
    {
        return Err(computed_type_fixed());
    }
    let source = match (&write.source, &before.source) {
        (Some(_), _) => {
            check_source(&mut tx, before.record_kind, new_type, write.source.as_ref()).await?
        }
        (None, kept) => kept.clone(),
    };
    refuse_purchasing_source(role, source.as_ref())?;
    if write.source.is_some() {
        refuse_hidden_source(&mut tx, role, source.as_ref()).await?;
    }
    if new_type != before.property_type {
        require_no_readers(&mut tx, id).await?;
        let changed = change_type(
            &mut tx,
            actor_id,
            &before,
            TypeChange {
                name: &name,
                new_type,
                target_kind: write.target_kind,
                id_prefix: id_prefix.as_deref(),
                options: &write.options,
            },
        )
        .await?;
        tx.commit().await?;
        return Ok(changed);
    }
    if write
        .target_kind
        .is_some_and(|target| Some(target) != before.target_kind)
    {
        return Err(AppError::validation(
            "Change the type to link to another kind of record.",
        ));
    }
    let options = check_options(before.property_type, &write.options, &before.options)?;
    sqlx::query(
        "UPDATE custom_properties
         SET name = $2, options = $3, id_prefix = $5, source = $6, version = version + 1,
             updated_at = now(), updated_by_user_id = $4
         WHERE id = $1",
    )
    .bind(id)
    .bind(&name)
    .bind(options_json(&options)?)
    .bind(actor_id)
    .bind(&id_prefix)
    .bind(source_json(source.as_ref())?)
    .execute(&mut *tx)
    .await?;
    // A removed choice leaves every record that had it. The values as they
    // were are kept first, so the audit row names each record that lost one.
    let removed_options: Vec<&PropertyOption> = before
        .options
        .iter()
        .filter(|option| !options.iter().any(|kept| kept.id == option.id))
        .collect();
    let values_before = if removed_options.is_empty() {
        BTreeMap::new()
    } else {
        property_values(&mut tx, id).await?
    };
    for removed in &removed_options {
        if before.property_type.is_single_option() {
            sqlx::query(
                "DELETE FROM custom_property_values
                 WHERE property_id = $1 AND value = to_jsonb($2::text)",
            )
            .bind(id)
            .bind(&removed.id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "UPDATE custom_property_values SET value = value - $2::text
                 WHERE property_id = $1 AND value ? $2::text",
            )
            .bind(id)
            .bind(&removed.id)
            .execute(&mut *tx)
            .await?;
        }
    }
    sqlx::query(
        "DELETE FROM custom_property_values
         WHERE property_id = $1 AND value = '[]'::jsonb",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let cleared_values: Vec<Value> = if removed_options.is_empty() {
        Vec::new()
    } else {
        let values_after = property_values(&mut tx, id).await?;
        values_before
            .into_iter()
            .filter(|(record_id, value)| values_after.get(record_id) != Some(value))
            .map(|(record_id, value)| {
                serde_json::json!({
                    "record_id": record_id,
                    "value": value,
                    "after": values_after.get(&record_id),
                })
            })
            .collect()
    };
    let after = load_property(&mut tx, id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.update",
        id,
        serde_json::json!({
            "before": before,
            "after": after,
            "cleared_values": cleared_values,
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(CustomPropertyChanged {
        property: after,
        values_cleared: cleared_values.len(),
    })
}

/// A new type for a property, as `change_custom_property` checked it.
struct TypeChange<'a> {
    name: &'a str,
    new_type: PropertyType,
    target_kind: Option<RecordKind>,
    id_prefix: Option<&'a str>,
    options: &'a [PropertyOptionWrite],
}

/// Gives the property its new type and converts every record's value. A
/// value that does not fit is cleared; the audit row keeps each one. An ID
/// property numbers every record afresh, in the order they were added.
async fn change_type(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    before: &CustomProperty,
    change: TypeChange<'_>,
) -> Result<CustomPropertyChanged, AppError> {
    let target_kind = check_target(change.new_type, change.target_kind)?;
    let options = if change.options.is_empty() {
        carried_options(before, change.new_type)
    } else {
        check_options(change.new_type, change.options, &before.options)?
    };
    // A list shows an ID's newest numbers before they are stored; store
    // them now, under the lock, so the conversion keeps what was shown.
    if before.property_type == PropertyType::UniqueId {
        assign_ids(tx, &before.id, before.record_kind, None).await?;
    }
    let values = property_values(tx, &before.id).await?;
    let names = value_names(tx, before, &values).await?;
    let staff = if change.new_type == PropertyType::Person {
        active_staff(tx).await?
    } else {
        Vec::new()
    };
    let conversion = convert_values(before, change.new_type, options, &values, &names, &staff);
    clear_property(tx, &before.id).await?;
    let (record_ids, converted): (Vec<String>, Vec<Value>) = conversion.values.into_iter().unzip();
    if !record_ids.is_empty() {
        sqlx::query(
            "INSERT INTO custom_property_values (
                property_id, record_id, value, updated_by_user_id
             )
             SELECT $1, converted.record_id, converted.value, $4
             FROM unnest($2::text[], $3::jsonb[]) AS converted(record_id, value)",
        )
        .bind(&before.id)
        .bind(&record_ids)
        .bind(&converted)
        .bind(actor_id)
        .execute(&mut **tx)
        .await?;
    }
    sqlx::query(
        "UPDATE custom_properties
         SET name = $2, property_type = $3, options = $4, target_kind = $5,
             id_prefix = $6, next_number = 1, version = version + 1,
             updated_at = now(), updated_by_user_id = $7
         WHERE id = $1",
    )
    .bind(&before.id)
    .bind(change.name)
    .bind(change.new_type.as_str())
    .bind(options_json(&conversion.options)?)
    .bind(target_kind.map(RecordKind::as_str))
    .bind(change.id_prefix)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    if change.new_type == PropertyType::UniqueId {
        assign_ids(tx, &before.id, before.record_kind, Some(actor_id)).await?;
    }
    let cleared_values: Vec<Value> = conversion
        .unfit
        .iter()
        .map(|(record_id, _)| {
            serde_json::json!({ "record_id": record_id, "value": values.get(record_id) })
        })
        .collect();
    let after = load_property(tx, &before.id).await?;
    write_audit(
        tx,
        actor_id,
        "custom_property.update",
        &before.id,
        serde_json::json!({
            "before": before,
            "after": after,
            "type_changed": true,
            "cleared_values": cleared_values,
        }),
    )
    .await?;
    Ok(CustomPropertyChanged {
        property: after,
        values_cleared: cleared_values.len(),
    })
}

/// Tells the screen what changing a property to a type would do to its
/// values, before it asks. Nothing is changed.
pub async fn check_type_change(
    pool: &PgPool,
    role: Role,
    id: &str,
    check: CustomTypeCheck,
) -> Result<CustomTypeCheckResult, AppError> {
    check_target(check.property_type, check.target_kind)?;
    let mut tx = pool.begin().await?;
    let before = load_property(&mut tx, id).await?;
    before.require_edit(role)?;
    if check.property_type != before.property_type
        && (check.property_type.is_computed() || before.property_type.is_computed())
    {
        return Err(computed_type_fixed());
    }
    let mut values = property_values(&mut tx, id).await?;
    // The numbers a list already shows but has not stored count too.
    if before.property_type == PropertyType::UniqueId {
        values.extend(pending_ids(&mut *tx, before.record_kind, id, None).await?);
    }
    if check.property_type == before.property_type {
        tx.rollback().await?;
        return Ok(CustomTypeCheckResult {
            values: values.len(),
            unfit: 0,
            examples: Vec::new(),
        });
    }
    let names = value_names(&mut tx, &before, &values).await?;
    let staff = if check.property_type == PropertyType::Person {
        active_staff(&mut tx).await?
    } else {
        Vec::new()
    };
    tx.rollback().await?;
    let options = carried_options(&before, check.property_type);
    let conversion = convert_values(
        &before,
        check.property_type,
        options,
        &values,
        &names,
        &staff,
    );
    let mut examples: Vec<String> = Vec::new();
    for (_, text) in &conversion.unfit {
        if !text.is_empty() && !examples.contains(text) && examples.len() < TYPE_CHECK_EXAMPLES {
            examples.push(text.clone());
        }
    }
    Ok(CustomTypeCheckResult {
        values: values.len(),
        unfit: conversion.unfit.len(),
        examples,
    })
}

/// How many values that would not fit a new type the check shows.
const TYPE_CHECK_EXAMPLES: usize = 3;

/// The options a property keeps when its type changes and the screen sends
/// none: its own (with a group for a status, none otherwise), or a new
/// status's starting options.
fn carried_options(before: &CustomProperty, new_type: PropertyType) -> Vec<PropertyOption> {
    if !new_type.has_options() {
        return Vec::new();
    }
    if before.options.is_empty() {
        return if new_type == PropertyType::Status {
            default_status_options()
        } else {
            Vec::new()
        };
    }
    before
        .options
        .iter()
        .map(|option| PropertyOption {
            group: (new_type == PropertyType::Status).then(|| option.group.unwrap_or_default()),
            ..option.clone()
        })
        .collect()
}

/// Each record's value in the new type, and the values that do not fit.
#[derive(Debug)]
struct Conversion {
    values: BTreeMap<String, Value>,
    /// Each record whose value does not fit, with that value as shown.
    unfit: Vec<(String, String)>,
    /// The new type's options, with any a choice value added.
    options: Vec<PropertyOption>,
}

/// Words a tick box value reads as ticked, and as unticked.
const TICKED_WORDS: [&str; 6] = ["yes", "true", "1", "x", "checked", "ticked"];
const UNTICKED_WORDS: [&str; 5] = ["no", "false", "0", "unchecked", "unticked"];

/// The parts one value is made of, as shown: each choice's label, linked
/// record's name or person's name, or the value's text. An ID shows its
/// prefix unless `raw_number`.
pub(crate) fn value_parts(
    property: &CustomProperty,
    value: &Value,
    names: &BTreeMap<String, String>,
    raw_number: bool,
) -> Vec<String> {
    let label = |id: &str| {
        property
            .options
            .iter()
            .find(|option| option.id == id)
            .map(|option| option.label.clone())
    };
    match value {
        Value::Bool(true) => vec!["Yes".to_owned()],
        Value::String(text) if property.property_type.is_single_option() => {
            label(text).into_iter().collect()
        }
        Value::String(number) if property.property_type == PropertyType::UniqueId => {
            match property.id_prefix.as_deref() {
                Some(prefix) if !raw_number => vec![format!("{prefix}-{number}")],
                _ => vec![number.clone()],
            }
        }
        Value::String(text) => vec![text.clone()],
        Value::Array(ids) => ids
            .iter()
            .filter_map(Value::as_str)
            .filter_map(|id| {
                if property.property_type == PropertyType::MultiSelect {
                    label(id)
                } else {
                    names.get(id).cloned()
                }
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// Converts every value to the new type: through the value as shown, so a
/// number becomes text, text that is a number becomes a number, a choice
/// keeps its label, and a label not yet among the options is added (while
/// there is room). A person is matched by name. Nothing converts to a
/// linked record or an ID; an ID property numbers every record afresh.
fn convert_values(
    before: &CustomProperty,
    new_type: PropertyType,
    mut options: Vec<PropertyOption>,
    values: &BTreeMap<String, Value>,
    names: &BTreeMap<String, String>,
    staff: &[(String, String)],
) -> Conversion {
    let mut converted: BTreeMap<String, Value> = BTreeMap::new();
    let mut unfit: Vec<(String, String)> = Vec::new();
    let raw_number = matches!(new_type, PropertyType::Number | PropertyType::Money);
    let text_like = !before.property_type.has_options()
        && !matches!(
            before.property_type,
            PropertyType::Relation | PropertyType::Person
        );
    for (record_id, value) in values {
        let mut parts = value_parts(before, value, names, raw_number);
        let shown = parts.join(", ");
        if text_like && matches!(new_type, PropertyType::MultiSelect | PropertyType::Person) {
            parts = shown
                .split(',')
                .map(str::trim)
                .filter(|part| !part.is_empty())
                .map(str::to_owned)
                .collect();
        }
        let fitted: Option<Option<Value>> = match new_type {
            PropertyType::Relation | PropertyType::UniqueId => None,
            PropertyType::Checkbox => {
                let word = shown.trim().to_lowercase();
                if TICKED_WORDS.contains(&word.as_str()) {
                    Some(Some(Value::Bool(true)))
                } else if UNTICKED_WORDS.contains(&word.as_str()) {
                    Some(None)
                } else {
                    None
                }
            }
            PropertyType::Select | PropertyType::Status => match parts.as_slice() {
                [label] => {
                    option_for(&mut options, new_type, label).map(|id| Some(Value::String(id)))
                }
                _ => None,
            },
            PropertyType::MultiSelect => {
                let mut ids: Vec<Value> = Vec::new();
                let mut fits = !parts.is_empty();
                for part in &parts {
                    match option_for(&mut options, new_type, part) {
                        Some(id) if !ids.contains(&Value::String(id.clone())) => {
                            ids.push(Value::String(id));
                        }
                        Some(_) => {}
                        None => fits = false,
                    }
                }
                fits.then(|| {
                    check_value(PropertyType::MultiSelect, &options, &Value::Array(ids))
                        .ok()
                        .flatten()
                })
            }
            PropertyType::Person => {
                let ids: Option<Vec<Value>> = parts
                    .iter()
                    .map(|part| {
                        staff
                            .iter()
                            .find(|(_, name)| name.to_lowercase() == part.to_lowercase())
                            .map(|(id, _)| Value::String(id.clone()))
                    })
                    .collect();
                ids.filter(|ids| !ids.is_empty())
                    .and_then(|ids| check_value(PropertyType::Person, &[], &Value::Array(ids)).ok())
            }
            _ => check_value(new_type, &[], &Value::String(shown.clone())).ok(),
        };
        match fitted {
            Some(Some(value)) => {
                converted.insert(record_id.clone(), value);
            }
            Some(None) => {}
            None => unfit.push((record_id.clone(), shown)),
        }
    }
    Conversion {
        values: converted,
        unfit,
        options,
    }
}

/// The id of the option with this label (any case), adding one when there
/// is none and room for it.
fn option_for(
    options: &mut Vec<PropertyOption>,
    property_type: PropertyType,
    label: &str,
) -> Option<String> {
    let label = label.trim();
    if label.is_empty() {
        return None;
    }
    if let Some(option) = options
        .iter()
        .find(|option| option.label.to_lowercase() == label.to_lowercase())
    {
        return Some(option.id.clone());
    }
    if options.len() >= CUSTOM_OPTIONS_MAX || label.chars().count() > OPTION_MAX_CHARS {
        return None;
    }
    let option = PropertyOption {
        id: new_id(),
        label: label.to_owned(),
        color: OptionColor::default(),
        group: (property_type == PropertyType::Status).then_some(StatusGroup::Todo),
        hidden: false,
    };
    let id = option.id.clone();
    options.push(option);
    Some(id)
}

/// The names a property's values show: linked records' names, or people's.
async fn value_names(
    tx: &mut Transaction<'_, Postgres>,
    property: &CustomProperty,
    values: &BTreeMap<String, Value>,
) -> Result<BTreeMap<String, String>, AppError> {
    let mut ids: Vec<String> = values
        .values()
        .flat_map(|value| linked_ids(Some(value)))
        .map(str::to_owned)
        .collect();
    ids.sort();
    ids.dedup();
    if ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let rows: Vec<(String, String)> = match (property.property_type, property.target_kind) {
        (PropertyType::Relation, Some(target)) => {
            sqlx::query_as(target.names_sql())
                .bind(&ids)
                .fetch_all(&mut **tx)
                .await?
        }
        (PropertyType::Person, _) => {
            sqlx::query_as(STAFF_NAMES_SQL)
                .bind(&ids)
                .fetch_all(&mut **tx)
                .await?
        }
        _ => Vec::new(),
    };
    Ok(rows.into_iter().collect())
}

/// The names of the staff accounts with these ids.
pub(crate) async fn staff_names(
    pool: &PgPool,
    ids: &[String],
) -> Result<BTreeMap<String, String>, AppError> {
    if ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let rows: Vec<(String, String)> = sqlx::query_as(STAFF_NAMES_SQL)
        .bind(ids)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().collect())
}

/// The properties in use with these ids, of any kind.
pub(crate) async fn live_properties(
    pool: &PgPool,
    ids: &[String],
) -> Result<Vec<CustomProperty>, AppError> {
    sqlx::query(concat!(
        property_select!(),
        "
         WHERE id = ANY($1) AND archived_at IS NULL",
    ))
    .bind(ids)
    .fetch_all(pool)
    .await?
    .iter()
    .map(map_property)
    .collect()
}

/// Each staff account with one of these ids (`$1`), with its name.
const STAFF_NAMES_SQL: &str = concat!(
    "SELECT u.id, ",
    crate::staff_name_sql!("u."),
    " FROM users u WHERE u.id = ANY($1)"
);

/// The shop's active staff, with their names, by name.
const ACTIVE_STAFF_SQL: &str = concat!(
    "SELECT u.id, ",
    crate::staff_name_sql!("u."),
    " AS name FROM users u WHERE u.is_active ORDER BY lower(",
    crate::staff_name_sql!("u."),
    "), u.id"
);

async fn active_staff(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<Vec<(String, String)>, AppError> {
    Ok(sqlx::query_as(ACTIVE_STAFF_SQL)
        .fetch_all(&mut **tx)
        .await?)
}

/// The shop's active staff whose name holds the search text, for the
/// person picker.
pub async fn search_people(pool: &PgPool, search: &str) -> Result<Vec<RecordLabel>, AppError> {
    let search = search.trim().to_lowercase();
    let rows: Vec<(String, String)> = sqlx::query_as(ACTIVE_STAFF_SQL).fetch_all(pool).await?;
    Ok(rows
        .into_iter()
        .filter(|(_, name)| search.is_empty() || name.to_lowercase().contains(&search))
        .take(RECORD_SEARCH_LIMIT as usize)
        .map(|(id, label)| RecordLabel { id, label })
        .collect())
}

/// Gives every record of the kind that has no number for this ID property
/// the next numbers, in the order the records were added. The caller holds
/// the properties lock. Without an actor, the numbers are the property
/// adder's.
async fn assign_ids(
    tx: &mut Transaction<'_, Postgres>,
    property_id: &str,
    kind: RecordKind,
    actor_id: Option<&str>,
) -> Result<(), AppError> {
    let (table, condition) = kind.table_sql();
    let sql = format!(
        "WITH missing AS (
            SELECT t.id, row_number() OVER (ORDER BY t.created_at, t.id) AS n
            FROM {table} t
            WHERE {condition}
              AND NOT EXISTS (
                SELECT 1 FROM custom_property_values v
                WHERE v.property_id = $1 AND v.record_id = t.id
              )
         ), property AS (
            SELECT next_number, created_by_user_id FROM custom_properties WHERE id = $1
         ), added AS (
            INSERT INTO custom_property_values (property_id, record_id, value, updated_by_user_id)
            SELECT $1, missing.id, to_jsonb((property.next_number + missing.n - 1)::text),
                   COALESCE($2, property.created_by_user_id)
            FROM missing CROSS JOIN property
            RETURNING 1
         )
         UPDATE custom_properties
         SET next_number = next_number + (SELECT count(*) FROM added)::int
         WHERE id = $1"
    );
    // Only the fixed table and condition of `table_sql` are in the text.
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(property_id)
        .bind(actor_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// The numbers an ID property would give the records it has not numbered
/// yet, by record id: exactly what [`assign_ids`] would store now, in the
/// order the records were added from the property's next number. With
/// `record_ids`, for those records only. It reads and never writes; a type
/// check and a lookup use it for records numbered since the last list read.
pub(super) async fn pending_ids<'e>(
    executor: impl sqlx::PgExecutor<'e>,
    kind: RecordKind,
    property_id: &str,
    record_ids: Option<&[String]>,
) -> Result<BTreeMap<String, Value>, AppError> {
    let (table, condition) = kind.table_sql();
    let sql = format!(
        "SELECT missing.id, to_jsonb((property.next_number + missing.n - 1)::text) AS value
         FROM (
            SELECT t.id, row_number() OVER (ORDER BY t.created_at, t.id) AS n
            FROM {table} t
            WHERE {condition}
              AND NOT EXISTS (
                SELECT 1 FROM custom_property_values v
                WHERE v.property_id = $1 AND v.record_id = t.id
              )
         ) missing
         CROSS JOIN (
            SELECT next_number FROM custom_properties
            WHERE id = $1 AND property_type = 'unique_id' AND archived_at IS NULL
         ) property
         WHERE $2::text[] IS NULL OR missing.id = ANY($2::text[])"
    );
    // Only the fixed table and condition of `table_sql` are in the text.
    let rows: Vec<(String, Value)> = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(property_id)
        .bind(record_ids.map(<[String]>::to_vec))
        .fetch_all(executor)
        .await?;
    Ok(rows.into_iter().collect())
}

/// Stores the numbers of the records added since each of these ID
/// properties last numbered them, before a list read shows them or a
/// filter or sort by an ID reads them. It takes the properties lock only
/// when a record is still unnumbered.
pub async fn fill_missing_ids(
    pool: &PgPool,
    kind: RecordKind,
    property_ids: &[String],
) -> Result<(), AppError> {
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM custom_properties
         WHERE record_kind = $1 AND property_type = 'unique_id' AND archived_at IS NULL
           AND id = ANY($2)",
    )
    .bind(kind.as_str())
    .bind(property_ids)
    .fetch_all(pool)
    .await?;
    if ids.is_empty() {
        return Ok(());
    }
    let (table, condition) = kind.table_sql();
    let missing_sql = format!(
        "SELECT EXISTS (
            SELECT 1 FROM {table} t
            WHERE {condition}
              AND NOT EXISTS (
                SELECT 1 FROM custom_property_values v
                WHERE v.property_id = $1 AND v.record_id = t.id
              )
         )"
    );
    for id in ids {
        // Only the fixed table and condition of `table_sql` are in the text.
        let missing: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(missing_sql.as_str()))
            .bind(&id)
            .fetch_one(pool)
            .await?;
        if !missing {
            continue;
        }
        let mut tx = pool.begin().await?;
        lock_properties(&mut tx).await?;
        // Still an ID property in use, now the lock is held.
        let still: bool = sqlx::query_scalar(
            "SELECT EXISTS (
                SELECT 1 FROM custom_properties
                WHERE id = $1 AND property_type = 'unique_id' AND archived_at IS NULL
             )",
        )
        .bind(&id)
        .fetch_one(&mut *tx)
        .await?;
        if still {
            assign_ids(&mut tx, &id, kind, None).await?;
        }
        tx.commit().await?;
    }
    Ok(())
}

/// Archives the property and clears every record's value for it. The
/// definition stays (for the audit trail); the audit row keeps each record
/// id with the value it held. An archived property's name is free again.
pub async fn remove_custom_property(
    pool: &PgPool,
    actor_id: &str,
    role: Role,
    id: &str,
    write: CustomPropertyRemove,
) -> Result<CustomPropertyRemoved, AppError> {
    let mut tx = pool.begin().await?;
    lock_properties(&mut tx).await?;
    let before = load_property(&mut tx, id).await?;
    before.require_edit(role)?;
    if before.version != write.expected_version {
        return Err(changed_elsewhere());
    }
    require_no_readers(&mut tx, id).await?;
    // Every record's number goes into the audit, stored or not yet.
    if before.property_type == PropertyType::UniqueId {
        assign_ids(&mut tx, id, before.record_kind, None).await?;
    }
    sqlx::query(
        "UPDATE custom_properties
         SET archived_at = now(), archived_by_user_id = $2, version = version + 1,
             updated_at = now(), updated_by_user_id = $2
         WHERE id = $1 AND archived_at IS NULL",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    // By record id, as `property_values` keeps them.
    let cleared = property_values(&mut tx, id).await?;
    clear_property(&mut tx, id).await?;
    let cleared_values: Vec<Value> = cleared
        .iter()
        .map(|(record_id, value)| serde_json::json!({ "record_id": record_id, "value": value }))
        .collect();
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.archive",
        id,
        serde_json::json!({ "before": before, "cleared_values": cleared_values }),
    )
    .await?;
    tx.commit().await?;
    Ok(CustomPropertyRemoved {
        archived: true,
        values_cleared: cleared_values.len(),
    })
}

/// How many records have a value for each live property, by property id.
/// A linked record property counts the records with at least one link; a
/// lookup or rollup holds no values and counts 0. `skip_purchasing` leaves
/// out the properties of purchases and purchase orders.
pub async fn property_usage(
    pool: &PgPool,
    role: Role,
    skip_purchasing: bool,
) -> Result<BTreeMap<String, i64>, AppError> {
    // A property hidden from this role is left out, like everywhere else.
    let hidden = hidden_property_ids(pool, role).await?;
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT p.id,
                (SELECT count(*) FROM custom_property_values v WHERE v.property_id = p.id)
                + (SELECT count(DISTINCT l.record_id) FROM custom_property_links l
                   WHERE l.property_id = p.id)
         FROM custom_properties p
         WHERE p.archived_at IS NULL
           AND NOT ($1 AND p.record_kind IN ('purchase', 'purchase_order'))
           AND NOT (p.id = ANY($2))",
    )
    .bind(skip_purchasing)
    .bind(&hidden)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().collect())
}

/// How many records hold each of a choice, tags or status property's
/// options, by option id (0 for an option no record holds). A property
/// hidden from this role is not found.
pub async fn option_usage(
    pool: &PgPool,
    role: Role,
    id: &str,
) -> Result<BTreeMap<String, i64>, AppError> {
    if hidden_property_ids(pool, role)
        .await?
        .iter()
        .any(|hidden| hidden == id)
    {
        return Err(not_found());
    }
    let mut tx = pool.begin().await?;
    let property = load_property(&mut tx, id).await?;
    let counts: Vec<(String, i64)> = match property.property_type {
        PropertyType::Select | PropertyType::Status => {
            sqlx::query_as(
                "SELECT value #>> '{}', count(*) FROM custom_property_values
                 WHERE property_id = $1 AND jsonb_typeof(value) = 'string'
                 GROUP BY 1",
            )
            .bind(id)
            .fetch_all(&mut *tx)
            .await?
        }
        PropertyType::MultiSelect => {
            sqlx::query_as(
                "SELECT chosen, count(*) FROM custom_property_values v,
                        jsonb_array_elements_text(
                            CASE WHEN jsonb_typeof(v.value) = 'array' THEN v.value
                                 ELSE '[]'::jsonb END
                        ) AS chosen
                 WHERE v.property_id = $1
                 GROUP BY 1",
            )
            .bind(id)
            .fetch_all(&mut *tx)
            .await?
        }
        _ => {
            return Err(AppError::validation(
                "Only a choice, tags or status property has options.",
            ));
        }
    };
    tx.commit().await?;
    let counted: BTreeMap<String, i64> = counts.into_iter().collect();
    Ok(property
        .options
        .iter()
        .map(|option| {
            (
                option.id.clone(),
                counted.get(&option.id).copied().unwrap_or(0),
            )
        })
        .collect())
}

/// The record kind (and link target) of a property in the trash.
pub async fn archived_property_kind(
    pool: &PgPool,
    id: &str,
) -> Result<(RecordKind, Option<RecordKind>), AppError> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT record_kind, COALESCE(target_kind, source ->> 'target_kind')
         FROM custom_properties
         WHERE id = $1 AND archived_at IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    let (kind, target) = row.ok_or_else(not_found)?;
    Ok((
        RecordKind::parse(&kind)?,
        target.as_deref().map(RecordKind::parse).transpose()?,
    ))
}

/// What a restore brought back.
#[derive(Debug, Serialize)]
pub struct CustomPropertyRestored {
    pub restored: bool,
    pub values_restored: usize,
}

/// Brings an archived property back from the trash with the values it held
/// when it was archived (kept in its `custom_property.archive` audit row).
/// Its name must be free again among live properties of its kind (`409`
/// otherwise). Audited `custom_property.restore`.
pub async fn restore_custom_property(
    pool: &PgPool,
    actor_id: &str,
    role: Role,
    id: &str,
    write: CustomPropertyRemove,
) -> Result<CustomPropertyRestored, AppError> {
    let mut tx = pool.begin().await?;
    lock_properties(&mut tx).await?;
    let before = fetch_property(&mut tx, id, true).await?;
    before.require_edit(role)?;
    let archived: bool = sqlx::query_scalar(
        "SELECT archived_at IS NOT NULL FROM custom_properties WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if !archived {
        return Err(AppError::conflict("This property is not in the trash."));
    }
    if before.version != write.expected_version {
        return Err(changed_elsewhere());
    }
    let taken: bool = sqlx::query_scalar(
        "SELECT EXISTS (
            SELECT 1 FROM custom_properties
            WHERE record_kind = $1 AND lower(name) = lower($2)
              AND archived_at IS NULL AND id <> $3
         )",
    )
    .bind(before.record_kind.as_str())
    .bind(&before.name)
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if taken {
        return Err(AppError::conflict(format!(
            "Another property is already called {}. Rename it first.",
            before.name
        )));
    }
    sqlx::query(
        "UPDATE custom_properties
         SET archived_at = NULL, archived_by_user_id = NULL, version = version + 1,
             updated_at = now(), updated_by_user_id = $2
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    let cleared: Option<Value> = sqlx::query_scalar(
        "SELECT payload -> 'cleared_values' FROM audit_events
         WHERE entity_type = 'custom_property' AND entity_id = $1
           AND action = 'custom_property.archive'
         ORDER BY occurred_at DESC, id DESC LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .flatten();
    let mut restored = 0usize;
    for entry in cleared
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let (Some(record_id), Some(value)) = (
            entry.get("record_id").and_then(Value::as_str),
            entry.get("value").filter(|value| !value.is_null()),
        ) else {
            continue;
        };
        if before.property_type == PropertyType::Relation {
            let targets: Vec<String> = linked_ids(Some(value)).map(str::to_owned).collect();
            write_links(&mut tx, actor_id, id, record_id, &targets).await?;
        } else {
            sqlx::query(
                "INSERT INTO custom_property_values (
                    property_id, record_id, value, updated_by_user_id
                 ) VALUES ($1, $2, $3, $4)
                 ON CONFLICT (property_id, record_id) DO NOTHING",
            )
            .bind(id)
            .bind(record_id)
            .bind(value)
            .bind(actor_id)
            .execute(&mut *tx)
            .await?;
        }
        restored += 1;
    }
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.restore",
        id,
        serde_json::json!({ "values_restored": restored }),
    )
    .await?;
    tx.commit().await?;
    Ok(CustomPropertyRestored {
        restored: true,
        values_restored: restored,
    })
}

/// Each role's access to a property, with the version the caller read.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPropertyAccessWrite {
    pub access: PropertyAccess,
    pub expected_version: i32,
}

/// Sets who may see and change a property (owner only, in the route).
/// `edit` keeps no rule; a change gives the property a new version and is
/// audited `custom_property.access` with the access before and after.
pub async fn set_property_access(
    pool: &PgPool,
    actor_id: &str,
    id: &str,
    write: CustomPropertyAccessWrite,
) -> Result<CustomProperty, AppError> {
    let mut tx = pool.begin().await?;
    lock_properties(&mut tx).await?;
    let before = load_property(&mut tx, id).await?;
    if before.version != write.expected_version {
        return Err(changed_elsewhere());
    }
    if before.access == write.access {
        tx.commit().await?;
        return Ok(before);
    }
    for (role, access) in [
        ("accountant", write.access.accountant),
        ("cashier", write.access.cashier),
    ] {
        if access == FieldAccess::Edit {
            sqlx::query("DELETE FROM custom_property_access WHERE property_id = $1 AND role = $2")
                .bind(id)
                .bind(role)
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(
                "INSERT INTO custom_property_access (property_id, role, access, updated_by_user_id)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (property_id, role) DO UPDATE
                 SET access = EXCLUDED.access, updated_at = now(),
                     updated_by_user_id = EXCLUDED.updated_by_user_id",
            )
            .bind(id)
            .bind(role)
            .bind(access.as_str())
            .bind(actor_id)
            .execute(&mut *tx)
            .await?;
        }
    }
    sqlx::query(
        "UPDATE custom_properties
         SET version = version + 1, updated_at = now(), updated_by_user_id = $2
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.access",
        id,
        serde_json::json!({ "before": before.access, "after": write.access }),
    )
    .await?;
    let after = load_property(&mut tx, id).await?;
    tx.commit().await?;
    Ok(after)
}

/// The properties hidden from a role, of every kind; none for the owner.
pub async fn hidden_property_ids(pool: &PgPool, role: Role) -> Result<Vec<String>, AppError> {
    let role = match role {
        Role::Owner => return Ok(Vec::new()),
        Role::Accountant => "accountant",
        Role::Cashier => "cashier",
    };
    Ok(sqlx::query_scalar(
        "SELECT property_id FROM custom_property_access WHERE role = $1 AND access = 'hidden'",
    )
    .bind(role)
    .fetch_all(pool)
    .await?)
}

/// Linked record properties that point to purchases or purchase orders, of
/// every kind, archived ones included: a cashier never sees them.
pub async fn purchasing_link_property_ids(pool: &PgPool) -> Result<Vec<String>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM custom_properties WHERE target_kind IN ('purchase', 'purchase_order')",
    )
    .fetch_all(pool)
    .await?)
}

/// One property's place in a new order, with the version the caller read.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPropertyPlace {
    pub id: String,
    pub expected_version: i32,
}

/// A kind's properties in their new order: every property of the kind that
/// is not archived, each once.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomPropertyOrder {
    pub record_kind: RecordKind,
    pub order: Vec<CustomPropertyPlace>,
}

fn order_changed() -> AppError {
    AppError::conflict("The properties were changed on another screen. Reload to see the latest.")
}

/// Checks a new order against the kind's properties the role can see as
/// they are now and returns each property whose position changes, with its
/// new position. Properties hidden from the role keep their places; the
/// ones it sees fill the other places in its order. A property listed twice
/// is a bad request; a property missing, unknown or at another version
/// means the list changed elsewhere (`409`).
fn check_order(
    current: &[CustomProperty],
    order: &[CustomPropertyPlace],
    role: Role,
) -> Result<Vec<(String, i32)>, AppError> {
    for (index, place) in order.iter().enumerate() {
        if order[..index].iter().any(|other| other.id == place.id) {
            return Err(AppError::validation("A property is listed twice."));
        }
    }
    let seen = current
        .iter()
        .filter(|property| property.visible_to(role))
        .count();
    if order.len() != seen {
        return Err(order_changed());
    }
    let mut placed = order.iter();
    let mut moves: Vec<(String, i32)> = Vec::new();
    for (index, at) in current.iter().enumerate() {
        let property = if at.visible_to(role) {
            let place = placed.next().ok_or_else(order_changed)?;
            let property = current
                .iter()
                .find(|property| property.id == place.id && property.visible_to(role))
                .ok_or_else(order_changed)?;
            if property.version != place.expected_version {
                return Err(order_changed());
            }
            // A property this role may only view keeps its place: the
            // order may move others around it, never it.
            if property.id != at.id {
                property.require_edit(role)?;
            }
            property
        } else {
            at
        };
        let position = i32::try_from(index).map_err(|_| AppError::internal())?;
        if property.position != position {
            moves.push((property.id.clone(), position));
        }
    }
    Ok(moves)
}

/// A kind's properties in use, in order, locked until the transaction ends.
async fn kind_properties(
    tx: &mut Transaction<'_, Postgres>,
    kind: RecordKind,
) -> Result<Vec<CustomProperty>, AppError> {
    sqlx::query(concat!(
        property_select!(),
        "
         WHERE record_kind = $1 AND archived_at IS NULL
         ORDER BY position, created_at, id
         FOR UPDATE",
    ))
    .bind(kind.as_str())
    .fetch_all(&mut **tx)
    .await?
    .iter()
    .map(map_property)
    .collect()
}

/// Puts a kind's properties in a new order. Each property that moves gets
/// its new position and a new version; the rest are untouched. Audited
/// `custom_property.reorder` against the kind, with the order before and
/// after.
pub async fn reorder_custom_properties(
    pool: &PgPool,
    actor_id: &str,
    role: Role,
    write: CustomPropertyOrder,
) -> Result<Vec<CustomProperty>, AppError> {
    let kind = write.record_kind;
    let mut tx = pool.begin().await?;
    lock_properties(&mut tx).await?;
    let before = kind_properties(&mut tx, kind).await?;
    let moves = check_order(&before, &write.order, role)?;
    if moves.is_empty() {
        tx.commit().await?;
        return Ok(before
            .into_iter()
            .filter(|property| property.visible_to(role))
            .collect());
    }
    let (ids, positions): (Vec<String>, Vec<i32>) = moves.into_iter().unzip();
    sqlx::query(
        "UPDATE custom_properties property
         SET position = moved.position, version = property.version + 1,
             updated_at = now(), updated_by_user_id = $3
         FROM unnest($1::text[], $2::int4[]) AS moved(id, position)
         WHERE property.id = moved.id AND property.archived_at IS NULL",
    )
    .bind(&ids)
    .bind(&positions)
    .bind(actor_id)
    .execute(&mut *tx)
    .await?;
    let after = kind_properties(&mut tx, kind).await?;
    let order_of = |properties: &[CustomProperty]| -> Vec<String> {
        properties
            .iter()
            .map(|property| property.id.clone())
            .collect()
    };
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.reorder",
        kind.as_str(),
        serde_json::json!({
            "record_kind": kind,
            "before": order_of(&before),
            "after": order_of(&after),
            "moved": ids,
        }),
    )
    .await?;
    tx.commit().await?;
    Ok(after
        .into_iter()
        .filter(|property| property.visible_to(role))
        .collect())
}

/// At most this many `cp_filter` parameters on one list request.
pub const CUSTOM_FILTERS_MAX: usize = 10;
/// The longest text a filter value may hold.
const FILTER_VALUE_MAX_CHARS: usize = 500;

/// One `cp_filter=<property_id>:<op>:<value>` parameter as sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomFilterParam {
    pub property_id: String,
    pub op: String,
    pub value: String,
}

/// The `cp_sort=<property_id>:<asc|desc>` parameter as sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomSortParam {
    pub property_id: String,
    pub descending: bool,
}

/// The custom property filters and sort a list request asks for, read from
/// its query string, not yet checked against the shop's properties.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CustomQueryParams {
    pub filters: Vec<CustomFilterParam>,
    pub sort: Option<CustomSortParam>,
}

impl CustomQueryParams {
    pub fn is_empty(&self) -> bool {
        self.filters.is_empty() && self.sort.is_none()
    }
}

/// Reads every `cp_filter` and the one `cp_sort` from a raw query string.
/// Other parameters are left to the route's own query type. `cp_filter`
/// may repeat (every filter must hold); `cp_sort` may not.
pub fn parse_custom_query(raw: Option<&str>) -> Result<CustomQueryParams, AppError> {
    let mut params = CustomQueryParams::default();
    let Some(raw) = raw else {
        return Ok(params);
    };
    for (key, value) in url::form_urlencoded::parse(raw.as_bytes()) {
        match key.as_ref() {
            "cp_filter" => {
                if params.filters.len() >= CUSTOM_FILTERS_MAX {
                    return Err(AppError::validation(format!(
                        "Filter by at most {CUSTOM_FILTERS_MAX} properties at once."
                    )));
                }
                let mut parts = value.splitn(3, ':');
                let property_id = parts.next().unwrap_or_default().trim();
                let op = parts.next().unwrap_or_default().trim();
                let operand = parts.next().unwrap_or_default();
                if property_id.is_empty() || op.is_empty() {
                    return Err(AppError::validation(
                        "A property filter is not valid. Reload and try again.",
                    ));
                }
                if operand.chars().count() > FILTER_VALUE_MAX_CHARS {
                    return Err(AppError::validation(format!(
                        "Use at most {FILTER_VALUE_MAX_CHARS} characters in a filter."
                    )));
                }
                params.filters.push(CustomFilterParam {
                    property_id: property_id.to_owned(),
                    op: op.to_owned(),
                    value: operand.to_owned(),
                });
            }
            "cp_sort" => {
                if params.sort.is_some() {
                    return Err(AppError::validation("Sort by one property at a time."));
                }
                let invalid =
                    || AppError::validation("A property sort is not valid. Reload and try again.");
                let (property_id, direction) = value.split_once(':').ok_or_else(invalid)?;
                let property_id = property_id.trim();
                if property_id.is_empty() {
                    return Err(invalid());
                }
                let descending = match direction.trim() {
                    "asc" => false,
                    "desc" => true,
                    _ => return Err(invalid()),
                };
                params.sort = Some(CustomSortParam {
                    property_id: property_id.to_owned(),
                    descending,
                });
            }
            _ => {}
        }
    }
    Ok(params)
}

/// The checked filters and sort, as the bind parameters the SQL fragments
/// below read. The three filter arrays run in parallel, one entry per
/// filter; empty arrays filter nothing. With no sort property, the sort
/// fragment orders nothing and the register's own order applies.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CustomRecordQuery {
    pub filter_property_ids: Vec<String>,
    /// Canonical operations: `empty`, `not_empty`, `checked`, `unchecked`,
    /// `text_is`, `text_contains`, `option_is`, `has`, `num_eq|lt|lte|gt|gte`
    /// and `date_eq|lt|lte|gt|gte`.
    pub filter_ops: Vec<&'static str>,
    /// Each filter's normalised value (blank for the operations without one).
    pub filter_operands: Vec<String>,
    pub sort_property_id: Option<String>,
    /// `number`, `date`, `text`, `option` or `checkbox`.
    pub sort_kind: Option<&'static str>,
    pub sort_descending: bool,
    /// A choice property's option ids in their order, which is the order
    /// its values sort in.
    pub sort_option_ids: Vec<String>,
}

impl CustomRecordQuery {
    pub fn has_sort(&self) -> bool {
        self.sort_property_id.is_some()
    }

    /// Binds the three filter arrays, in the order
    /// `custom_property_filter_sql!` numbers them. Call it where those
    /// parameters fall in the query's positional order.
    pub fn bind_filters<'q>(&self, query: PgQuery<'q>) -> PgQuery<'q> {
        query
            .bind(&self.filter_property_ids)
            .bind(&self.filter_ops)
            .bind(&self.filter_operands)
    }

    /// Binds the filter arrays and then the sort's property, kind,
    /// direction and option order: the seven consecutive parameters of
    /// `custom_property_filter_sql!`, `custom_property_sort_join_sql!` and
    /// `custom_property_sort_sql!` when a register numbers them in that order.
    pub fn bind_filters_and_sort<'q>(&self, query: PgQuery<'q>) -> PgQuery<'q> {
        self.bind_filters(query)
            .bind(self.sort_property_id.as_deref())
            .bind(self.sort_kind)
            .bind(self.sort_descending)
            .bind(&self.sort_option_ids)
    }
}

/// A plain Postgres query with positional arguments, as `sqlx::query` returns.
type PgQuery<'q> = sqlx::query::Query<'q, Postgres, sqlx::postgres::PgArguments>;

/// Parses and checks a route's `cp_filter`/`cp_sort` parameters for one
/// record kind: the shared first step of every register that accepts them.
pub async fn custom_query_from_raw(
    pool: &PgPool,
    kind: RecordKind,
    role: Role,
    raw_query: Option<&str>,
) -> Result<CustomRecordQuery, AppError> {
    resolve_custom_query(pool, kind, role, &parse_custom_query(raw_query)?).await
}

/// Checks the filters and sort against the kind's properties in use. An
/// unknown (or archived) property, one hidden from the role (so nobody can
/// learn its values by filtering), an operation that does not suit the
/// property's type or a value it cannot hold is `400`.
pub async fn resolve_custom_query(
    pool: &PgPool,
    kind: RecordKind,
    role: Role,
    params: &CustomQueryParams,
) -> Result<CustomRecordQuery, AppError> {
    if params.is_empty() {
        return Ok(CustomRecordQuery::default());
    }
    let properties = sqlx::query(concat!(
        property_select!(),
        "
         WHERE record_kind = $1 AND archived_at IS NULL",
    ))
    .bind(kind.as_str())
    .fetch_all(pool)
    .await?
    .iter()
    .map(map_property)
    .filter(|property| {
        property.as_ref().map_or(true, |property| {
            property.visible_to(role)
                // A cashier never filters or sorts by purchasing records.
                && !(role == Role::Cashier && property.leads_to_purchasing())
        })
    })
    .collect::<Result<Vec<_>, _>>()?;
    let query = build_custom_query(&properties, params)?;
    // An ID filter or sort reads numbers every record has, so only then
    // are new records' numbers stored first; a filter or sort by anything
    // else writes nothing.
    let id_properties: Vec<String> = properties
        .iter()
        .filter(|property| property.property_type == PropertyType::UniqueId)
        .filter(|property| {
            query.filter_property_ids.contains(&property.id)
                || query.sort_property_id.as_deref() == Some(property.id.as_str())
        })
        .map(|property| property.id.clone())
        .collect();
    if !id_properties.is_empty() {
        fill_missing_ids(pool, kind, &id_properties).await?;
    }
    Ok(query)
}

fn unknown_property() -> AppError {
    AppError::validation("A property in this view no longer exists. Reload to see the latest.")
}

fn build_custom_query(
    properties: &[CustomProperty],
    params: &CustomQueryParams,
) -> Result<CustomRecordQuery, AppError> {
    let mut query = CustomRecordQuery::default();
    for filter in &params.filters {
        let property = properties
            .iter()
            .find(|property| property.id == filter.property_id)
            .ok_or_else(unknown_property)?;
        let (op, operand) = filter_op(property, &filter.op, &filter.value)?;
        query.filter_property_ids.push(property.id.clone());
        query.filter_ops.push(op);
        query.filter_operands.push(operand);
    }
    if let Some(sort) = &params.sort {
        let property = properties
            .iter()
            .find(|property| property.id == sort.property_id)
            .ok_or_else(unknown_property)?;
        let sort_kind = match property.property_type {
            PropertyType::Number | PropertyType::Money | PropertyType::UniqueId => "number",
            PropertyType::Date => "date",
            PropertyType::Text | PropertyType::Phone | PropertyType::Email | PropertyType::Url => {
                "text"
            }
            PropertyType::Select | PropertyType::Status => "option",
            PropertyType::Checkbox => "checkbox",
            PropertyType::MultiSelect
            | PropertyType::Relation
            | PropertyType::Person
            | PropertyType::Lookup
            | PropertyType::Rollup => {
                return Err(AppError::validation(format!(
                    "The list cannot be sorted by {}.",
                    property.name
                )));
            }
        };
        if sort_kind == "option" {
            query.sort_option_ids = property
                .options
                .iter()
                .map(|option| option.id.clone())
                .collect();
        }
        query.sort_property_id = Some(property.id.clone());
        query.sort_kind = Some(sort_kind);
        query.sort_descending = sort.descending;
    }
    Ok(query)
}

/// The canonical operation and normalised value for one filter, by the
/// property's type. Every type takes `empty` and `not_empty`.
fn filter_op(
    property: &CustomProperty,
    op: &str,
    value: &str,
) -> Result<(&'static str, String), AppError> {
    let unsuited = || {
        AppError::validation(format!(
            "That filter does not suit the property {}.",
            property.name
        ))
    };
    if property.property_type.is_computed() {
        return Err(AppError::validation(format!(
            "The list cannot be filtered by {}.",
            property.name
        )));
    }
    match op {
        "empty" => return Ok(("empty", String::new())),
        "not_empty" => return Ok(("not_empty", String::new())),
        _ => {}
    }
    let value = value.trim();
    match property.property_type {
        PropertyType::Text | PropertyType::Phone | PropertyType::Email | PropertyType::Url => {
            let op = match op {
                "is" => "text_is",
                "contains" => "text_contains",
                _ => return Err(unsuited()),
            };
            if value.is_empty() {
                return Err(AppError::validation("Enter text to filter by."));
            }
            Ok((op, value.to_owned()))
        }
        PropertyType::Number | PropertyType::Money | PropertyType::UniqueId => {
            let op = match op {
                "is" | "eq" => "num_eq",
                "lt" => "num_lt",
                "lte" => "num_lte",
                "gt" => "num_gt",
                "gte" => "num_gte",
                _ => return Err(unsuited()),
            };
            let number = Decimal::from_str(value)
                .map_err(|_| AppError::validation("Enter a number to filter by."))?;
            Ok((op, number.normalize().to_string()))
        }
        PropertyType::Date => {
            let op = match op {
                "is" | "eq" => "date_eq",
                "before" | "lt" => "date_lt",
                "on_or_before" | "lte" => "date_lte",
                "after" | "gt" => "date_gt",
                "on_or_after" | "gte" => "date_gte",
                _ => return Err(unsuited()),
            };
            let date = NaiveDate::parse_from_str(value, "%Y-%m-%d")
                .map_err(|_| AppError::validation("Enter a date to filter by."))?;
            Ok((op, date.format("%Y-%m-%d").to_string()))
        }
        PropertyType::Select | PropertyType::Status | PropertyType::MultiSelect => {
            let op = match (property.property_type, op) {
                (PropertyType::Select | PropertyType::Status, "is") => "option_is",
                (PropertyType::MultiSelect, "has") => "has",
                _ => return Err(unsuited()),
            };
            if !property.options.iter().any(|option| option.id == value) {
                return Err(option_gone());
            }
            Ok((op, value.to_owned()))
        }
        PropertyType::Relation | PropertyType::Person => {
            if op != "has" {
                return Err(unsuited());
            }
            if value.is_empty() {
                return Err(AppError::validation(
                    if property.property_type == PropertyType::Person {
                        "Choose a person to filter by."
                    } else {
                        "Choose a record to filter by."
                    },
                ));
            }
            Ok(("has", value.to_owned()))
        }
        PropertyType::Checkbox => match (op, value) {
            ("is", "true") => Ok(("checked", String::new())),
            ("is", "false") => Ok(("unchecked", String::new())),
            _ => Err(unsuited()),
        },
        PropertyType::Lookup | PropertyType::Rollup => Err(unsuited()),
    }
}

/// Every record's value for one property, by record id, locked until the
/// transaction ends.
async fn property_values(
    tx: &mut Transaction<'_, Postgres>,
    property_id: &str,
) -> Result<BTreeMap<String, Value>, AppError> {
    let rows: Vec<(String, Value)> = sqlx::query_as(
        "SELECT record_id, value FROM custom_property_values
         WHERE property_id = $1
         FOR UPDATE",
    )
    .bind(property_id)
    .fetch_all(&mut **tx)
    .await?;
    let mut values: BTreeMap<String, Value> = rows.into_iter().collect();
    // A linked record value is its links, in their order.
    let links: Vec<(String, String)> = sqlx::query_as(
        "SELECT record_id, target_id FROM custom_property_links
         WHERE property_id = $1
         ORDER BY record_id, position
         FOR UPDATE",
    )
    .bind(property_id)
    .fetch_all(&mut **tx)
    .await?;
    for (record_id, target_id) in links {
        if let Value::Array(list) = values
            .entry(record_id)
            .or_insert_with(|| Value::Array(Vec::new()))
        {
            list.push(Value::String(target_id));
        }
    }
    Ok(values)
}

/// Clears every record's value for one property, links included.
async fn clear_property(
    tx: &mut Transaction<'_, Postgres>,
    property_id: &str,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM custom_property_values WHERE property_id = $1")
        .bind(property_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM custom_property_links WHERE property_id = $1")
        .bind(property_id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// One record's links for a linked record property, in their order, or
/// none; locked until the transaction ends.
async fn record_links(
    tx: &mut Transaction<'_, Postgres>,
    property_id: &str,
    record_id: &str,
) -> Result<Option<Value>, AppError> {
    let targets: Vec<String> = sqlx::query_scalar(
        "SELECT target_id FROM custom_property_links
         WHERE property_id = $1 AND record_id = $2
         ORDER BY position
         FOR UPDATE",
    )
    .bind(property_id)
    .bind(record_id)
    .fetch_all(&mut **tx)
    .await?;
    Ok((!targets.is_empty())
        .then(|| Value::Array(targets.into_iter().map(Value::String).collect())))
}

/// Makes one record's links exactly `targets`, in that order. A link kept
/// keeps its row, so the linked record's side keeps its order.
async fn write_links(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    property_id: &str,
    record_id: &str,
    targets: &[String],
) -> Result<(), AppError> {
    sqlx::query(
        "DELETE FROM custom_property_links
         WHERE property_id = $1 AND record_id = $2 AND NOT (target_id = ANY($3))",
    )
    .bind(property_id)
    .bind(record_id)
    .bind(targets)
    .execute(&mut **tx)
    .await?;
    if targets.is_empty() {
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO custom_property_links (
            property_id, record_id, target_id, position, created_by_user_id
         )
         SELECT $1, $2, chosen.target_id, (chosen.place - 1)::int, $4
         FROM unnest($3::text[]) WITH ORDINALITY AS chosen(target_id, place)
         ON CONFLICT (property_id, record_id, target_id) DO UPDATE
         SET position = EXCLUDED.position
         WHERE custom_property_links.position <> EXCLUDED.position",
    )
    .bind(property_id)
    .bind(record_id)
    .bind(targets)
    .bind(actor_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// The new property's facts for idempotency, compared on a retry with the
/// same key.
fn create_hash(
    write: &CustomPropertyCreate,
    name: &str,
    options: &[PropertyOption],
    target_kind: Option<RecordKind>,
    id_prefix: Option<&str>,
    source: Option<&PropertySource>,
) -> String {
    let labels: Vec<&str> = options.iter().map(|option| option.label.as_str()).collect();
    let colors: Vec<&str> = options.iter().map(|option| option.color.as_str()).collect();
    let mut payload = serde_json::json!({
        "route": "custom_property_create",
        "record_kind": write.record_kind.as_str(),
        "name": name,
        "property_type": write.property_type.as_str(),
        "options": labels,
        "option_colors": colors,
        "target_kind": target_kind.map(RecordKind::as_str),
    });
    // Added only when present, so a retry from before these existed keeps
    // its hash.
    let groups: Vec<&str> = options
        .iter()
        .filter_map(|option| option.group.map(StatusGroup::as_str))
        .collect();
    if !groups.is_empty() {
        payload["option_groups"] = serde_json::json!(groups);
    }
    let hidden: Vec<bool> = options.iter().map(|option| option.hidden).collect();
    if hidden.contains(&true) {
        payload["option_hidden"] = serde_json::json!(hidden);
    }
    if let Some(prefix) = id_prefix {
        payload["id_prefix"] = serde_json::json!(prefix);
    }
    if let Some(source) = source {
        payload["source"] = serde_json::json!(source);
    }
    super::ledger::hash_payload(&payload)
}

/// Sets one record's value for a property, or clears it when blank.
pub async fn set_custom_value(
    pool: &PgPool,
    actor_id: &str,
    role: Role,
    property_id: &str,
    record_id: &str,
    write: CustomValueWrite,
) -> Result<CustomValue, AppError> {
    let mut tx = pool.begin().await?;
    let property = load_property(&mut tx, property_id).await?;
    property.require_edit(role)?;
    if records_found(&mut tx, property.record_kind, &[record_id.to_owned()]).await? != 1 {
        return Err(AppError::not_found("Record not found."));
    }
    let mut value = check_value(property.property_type, &property.options, &write.value)?;
    if let Some(target) = property.target_kind {
        // Every linked id is a record of the kind the property links to.
        let linked: Vec<String> = linked_ids(value.as_ref()).map(str::to_owned).collect();
        if records_found(&mut tx, target, &linked).await? != linked.len() as i64 {
            return Err(AppError::validation(
                "A linked record no longer exists. Reload to see the latest.",
            ));
        }
    }
    if property.property_type == PropertyType::Person {
        // Every person is a staff account of the shop; one since turned off
        // may stay on a record, but is not newly added.
        let people: Vec<String> = linked_ids(value.as_ref()).map(str::to_owned).collect();
        let found: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM users u
             WHERE u.id = ANY($1)
               AND (u.is_active OR EXISTS (
                    SELECT 1 FROM custom_property_values v
                    WHERE v.property_id = $2 AND v.record_id = $3 AND v.value ? u.id
               ))",
        )
        .bind(&people)
        .bind(property_id)
        .bind(record_id)
        .fetch_one(&mut *tx)
        .await?;
        if found != people.len() as i64 {
            return Err(AppError::validation(
                "A person no longer exists. Reload to see the latest.",
            ));
        }
    }
    let linked = property.property_type == PropertyType::Relation;
    let before: Option<Value> = if linked {
        // A record with no links yet has no rows to lock, so two first saves
        // would both insert: take turns on the record's links instead.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(format!("custom_property_links:{property_id}:{record_id}"))
            .execute(&mut *tx)
            .await?;
        record_links(&mut tx, property_id, record_id).await?
    } else {
        sqlx::query_scalar(
            "SELECT value FROM custom_property_values
             WHERE property_id = $1 AND record_id = $2
             FOR UPDATE",
        )
        .bind(property_id)
        .bind(record_id)
        .fetch_optional(&mut *tx)
        .await?
    };
    if property.options.iter().any(|option| option.hidden) {
        // A hidden option stays on a record that has it, but is not newly
        // chosen.
        let had = |id: &str| match &before {
            Some(Value::String(saved)) => saved == id,
            Some(Value::Array(saved)) => saved.iter().any(|saved| saved.as_str() == Some(id)),
            _ => false,
        };
        let chosen: Vec<&str> = match &value {
            Some(Value::String(id)) => vec![id.as_str()],
            Some(Value::Array(ids)) => ids.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        let newly_hidden = chosen.iter().any(|id| {
            !had(id)
                && property
                    .options
                    .iter()
                    .any(|option| option.hidden && option.id == *id)
        });
        if newly_hidden {
            return Err(AppError::validation(
                "This option is hidden. Choose another one.",
            ));
        }
    }
    if property.property_type == PropertyType::Phone {
        // Stored in international form, as a customer's own number is; a
        // number sent back exactly as saved stays as saved.
        if let Some(Value::String(phone)) = value.as_mut() {
            let unchanged =
                matches!(&before, Some(Value::String(saved)) if saved.as_str() == phone.as_str());
            if !unchanged {
                *phone =
                    crate::phone::to_international(phone, crate::phone::home_dial(pool).await?);
            }
        }
    }
    if before != value {
        match &value {
            _ if linked => {
                let targets: Vec<String> = linked_ids(value.as_ref()).map(str::to_owned).collect();
                write_links(&mut tx, actor_id, property_id, record_id, &targets).await?;
            }
            Some(value) => {
                sqlx::query(
                    "INSERT INTO custom_property_values (
                        property_id, record_id, value, updated_by_user_id
                     ) VALUES ($1, $2, $3, $4)
                     ON CONFLICT (property_id, record_id) DO UPDATE
                     SET value = EXCLUDED.value, updated_at = now(),
                         updated_by_user_id = EXCLUDED.updated_by_user_id",
                )
                .bind(property_id)
                .bind(record_id)
                .bind(value)
                .bind(actor_id)
                .execute(&mut *tx)
                .await?;
            }
            None => {
                sqlx::query(
                    "DELETE FROM custom_property_values
                     WHERE property_id = $1 AND record_id = $2",
                )
                .bind(property_id)
                .bind(record_id)
                .execute(&mut *tx)
                .await?;
            }
        }
        write_audit(
            &mut tx,
            actor_id,
            "custom_property.set_value",
            property_id,
            serde_json::json!({
                "record_kind": property.record_kind,
                "record_id": record_id,
                "before": before,
                "after": value,
            }),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(CustomValue {
        property_id: property_id.to_owned(),
        record_id: record_id.to_owned(),
        value,
    })
}

/// How many of these ids are records of this kind.
async fn records_found(
    tx: &mut Transaction<'_, Postgres>,
    kind: RecordKind,
    ids: &[String],
) -> Result<i64, AppError> {
    if ids.is_empty() {
        return Ok(0);
    }
    Ok(sqlx::query_scalar(kind.count_sql())
        .bind(ids)
        .fetch_one(&mut **tx)
        .await?)
}

fn not_found() -> AppError {
    AppError::not_found("Property not found.")
}

fn changed_elsewhere() -> AppError {
    AppError::conflict("This property was changed on another screen. Reload to see the latest.")
}

fn source_json(source: Option<&PropertySource>) -> Result<Option<Value>, AppError> {
    source
        .map(serde_json::to_value)
        .transpose()
        .map_err(|_| AppError::internal())
}

fn options_json(options: &[PropertyOption]) -> Result<Value, AppError> {
    serde_json::to_value(options).map_err(|_| AppError::internal())
}

async fn lock_properties(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    sqlx::query(
        "SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('custom_properties'))",
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn name_is_free(
    tx: &mut Transaction<'_, Postgres>,
    kind: RecordKind,
    name: &str,
    except_id: Option<&str>,
) -> Result<(), AppError> {
    let taken: bool = sqlx::query_scalar(
        "SELECT EXISTS (
            SELECT 1 FROM custom_properties
            WHERE record_kind = $1 AND lower(name) = lower($2)
              AND archived_at IS NULL
              AND ($3::text IS NULL OR id <> $3)
         )",
    )
    .bind(kind.as_str())
    .bind(name)
    .bind(except_id)
    .fetch_one(&mut **tx)
    .await?;
    if taken {
        return Err(AppError::validation(
            "A property with this name already exists.",
        ));
    }
    Ok(())
}

/// A property in use; an archived one is not found.
async fn load_property(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<CustomProperty, AppError> {
    fetch_property(tx, id, false).await
}

async fn fetch_property(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    include_archived: bool,
) -> Result<CustomProperty, AppError> {
    let row = sqlx::query(concat!(
        property_select!(),
        "
         WHERE id = $1 AND ($2 OR archived_at IS NULL)
         FOR SHARE",
    ))
    .bind(id)
    .bind(include_archived)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(not_found)?;
    map_property(&row)
}

fn map_property(row: &sqlx::postgres::PgRow) -> Result<CustomProperty, AppError> {
    let record_kind: String = row.try_get("record_kind")?;
    let property_type: String = row.try_get("property_type")?;
    let options: Value = row.try_get("options")?;
    let target_kind: Option<String> = row.try_get("target_kind")?;
    let source: Option<Value> = row.try_get("source")?;
    Ok(CustomProperty {
        id: row.try_get("id")?,
        record_kind: RecordKind::parse(&record_kind)?,
        name: row.try_get("name")?,
        property_type: PropertyType::parse(&property_type)?,
        options: serde_json::from_value(options).map_err(|_| AppError::internal())?,
        target_kind: target_kind.as_deref().map(RecordKind::parse).transpose()?,
        id_prefix: row.try_get("id_prefix")?,
        source: source
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| AppError::internal())?,
        position: row.try_get("position")?,
        version: row.try_get("version")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
        access: PropertyAccess::from_rules(&row.try_get::<Value, _>("access")?)?,
    })
}

async fn write_audit(
    tx: &mut Transaction<'_, Postgres>,
    actor_id: &str,
    action: &str,
    entity_id: &str,
    payload: Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'custom_property', $4, $5)",
    )
    .bind(new_id())
    .bind(actor_id)
    .bind(action)
    .bind(entity_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// A built-in column a shop may turn into its own property (Change type on
/// a built-in column): each record's text for it, as the screens show it.
/// Only fields kept on the record are here; figures worked out from sales,
/// payments or stock are not.
fn built_in_field_sql(kind: RecordKind, field: &str) -> Option<&'static str> {
    use RecordKind::{CatalogItem, CatalogProduct, CatalogService, Customer, Device, Supplier};
    macro_rules! party {
        ($text:literal) => {
            match kind {
                Customer => concat!("SELECT id, ", $text, " FROM parties p WHERE p.is_customer"),
                _ => concat!("SELECT id, ", $text, " FROM parties p WHERE p.is_supplier"),
            }
        };
    }
    let party_kind = matches!(kind, Customer | Supplier);
    Some(match (field, kind) {
        ("phone", _) if party_kind => party!("p.phone"),
        ("email", _) if party_kind => party!("p.email"),
        ("type", _) if party_kind => party!(
            "CASE p.entity_type WHEN 'person' THEN 'Person' WHEN 'company' THEN 'Company' END"
        ),
        ("contact", _) if party_kind => party!("p.contact_name"),
        ("legal", _) if party_kind => party!("p.legal_name"),
        ("address", _) if party_kind => party!("p.address"),
        ("notes", _) if party_kind => party!("p.notes"),
        ("group", Customer) => {
            "SELECT p.id, g.name FROM parties p
             LEFT JOIN customer_groups g ON g.id = p.customer_group_id
             WHERE p.is_customer"
        }
        ("role", Supplier) => party!("p.contact_role"),
        ("contactPhone", Supplier) => party!("p.contact_phone"),
        ("contactEmail", Supplier) => party!("p.contact_email"),
        ("terms", Supplier) => party!("p.supplier_payment_terms_days::text"),
        ("condition", Device) => "SELECT id, initcap(condition_at_acquisition) FROM devices",
        ("location", Device) => {
            "SELECT d.id, l.name FROM devices d
             LEFT JOIN inventory_locations l ON l.id = d.location_id"
        }
        ("barcode", CatalogItem) => "SELECT id, barcode FROM variants",
        ("product", CatalogItem) => {
            "SELECT v.id, p.name FROM variants v JOIN products p ON p.id = v.product_id"
        }
        ("edition", CatalogItem) => {
            "SELECT v.id, t.name FROM variants v
             LEFT JOIN product_trims t ON t.id = v.trim_id"
        }
        ("brand", CatalogItem) => {
            "SELECT v.id, COALESCE(b.name, NULLIF(btrim(p.brand), '')) FROM variants v
             JOIN products p ON p.id = v.product_id
             LEFT JOIN brands b ON b.id = p.brand_id"
        }
        ("category", CatalogItem) => {
            "SELECT v.id, c.name FROM variants v
             JOIN products p ON p.id = v.product_id
             LEFT JOIN catalog_categories c ON c.id = p.category_id"
        }
        ("brand", CatalogProduct) => {
            "SELECT p.id, COALESCE(b.name, NULLIF(btrim(p.brand), '')) FROM products p
             LEFT JOIN brands b ON b.id = p.brand_id"
        }
        ("category", CatalogProduct) => {
            "SELECT p.id, c.name FROM products p
             LEFT JOIN catalog_categories c ON c.id = p.category_id"
        }
        ("notes", CatalogProduct) => "SELECT id, notes FROM products",
        ("notes", CatalogService) => "SELECT id, notes FROM services",
        _ => return None,
    })
}

fn not_copyable() -> AppError {
    AppError::validation("This column's type can't change.")
}

/// Every record's text for a built-in field, blank ones left out.
async fn built_in_values(
    tx: &mut Transaction<'_, Postgres>,
    kind: RecordKind,
    field: &str,
) -> Result<BTreeMap<String, Value>, AppError> {
    let sql = built_in_field_sql(kind, field).ok_or_else(not_copyable)?;
    let rows: Vec<(String, Option<String>)> = sqlx::query_as(sql).fetch_all(&mut **tx).await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, text)| {
            let text: String = text?.trim().chars().take(TEXT_MAX_CHARS).collect();
            (!text.is_empty()).then_some((id, Value::String(text)))
        })
        .collect())
}

/// A built-in field read as a text property, for converting its values.
fn text_stand_in(kind: RecordKind, name: &str) -> CustomProperty {
    let now = Utc::now();
    CustomProperty {
        id: String::new(),
        record_kind: kind,
        name: name.to_owned(),
        property_type: PropertyType::Text,
        options: Vec::new(),
        target_kind: None,
        id_prefix: None,
        source: None,
        position: 0,
        version: 0,
        created_at: now,
        updated_at: now,
        access: PropertyAccess::default(),
    }
}

/// Nothing becomes a linked record or an ID, as for a shop's own property.
fn check_copy_type(property_type: PropertyType) -> Result<(), AppError> {
    if matches!(
        property_type,
        PropertyType::Relation | PropertyType::UniqueId
    ) {
        return Err(AppError::validation(
            "Choose another type: a built-in column can't become a linked record or an ID.",
        ));
    }
    if property_type.is_computed() {
        return Err(computed_type_fixed());
    }
    Ok(())
}

/// A built-in column and the type the screen would give it.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BuiltInFieldCheck {
    pub record_kind: RecordKind,
    pub field: String,
    pub property_type: PropertyType,
}

/// A shop's own name for a built-in column, or none to go back to Kawave's.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BuiltInLabelWrite {
    pub record_kind: RecordKind,
    pub field: String,
    pub label: Option<String>,
}

pub const BUILT_IN_LABEL_MAX: usize = 60;

/// Renames a built-in column for the whole shop, in every view. Screen
/// words only: documents and books keep their own names.
pub async fn set_built_in_label(
    pool: &PgPool,
    actor_id: &str,
    write: BuiltInLabelWrite,
) -> Result<BTreeMap<String, String>, AppError> {
    let field = write.field.trim();
    let valid_field = !field.is_empty()
        && field.len() <= 60
        && field.starts_with(|c: char| c.is_ascii_alphabetic())
        && field
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !valid_field {
        return Err(AppError::validation("Choose a column to rename."));
    }
    let label = write
        .label
        .as_deref()
        .map(str::trim)
        .filter(|label| !label.is_empty());
    if let Some(label) = label
        && label.chars().count() > BUILT_IN_LABEL_MAX
    {
        return Err(AppError::validation(format!(
            "A column name can have up to {BUILT_IN_LABEL_MAX} characters."
        )));
    }
    let mut tx = pool.begin().await?;
    let before: Option<String> = sqlx::query_scalar(
        "SELECT label FROM built_in_property_labels WHERE record_kind = $1 AND field = $2",
    )
    .bind(write.record_kind.as_str())
    .bind(field)
    .fetch_optional(&mut *tx)
    .await?;
    match label {
        Some(label) => {
            sqlx::query(
                "INSERT INTO built_in_property_labels (record_kind, field, label, updated_by_user_id)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (record_kind, field)
                 DO UPDATE SET label = EXCLUDED.label, updated_at = now(),
                     updated_by_user_id = EXCLUDED.updated_by_user_id",
            )
            .bind(write.record_kind.as_str())
            .bind(field)
            .bind(label)
            .bind(actor_id)
            .execute(&mut *tx)
            .await?;
        }
        None => {
            sqlx::query(
                "DELETE FROM built_in_property_labels WHERE record_kind = $1 AND field = $2",
            )
            .bind(write.record_kind.as_str())
            .bind(field)
            .execute(&mut *tx)
            .await?;
        }
    }
    if before.as_deref() != label {
        write_audit(
            &mut tx,
            actor_id,
            "custom_property.label",
            &format!("{}:{field}", write.record_kind.as_str()),
            serde_json::json!({
                "record_kind": write.record_kind.as_str(),
                "field": field,
                "before": before,
                "after": label,
            }),
        )
        .await?;
    }
    let labels: BTreeMap<String, String> =
        sqlx::query_as("SELECT field, label FROM built_in_property_labels WHERE record_kind = $1")
            .bind(write.record_kind.as_str())
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .collect();
    tx.commit().await?;
    Ok(labels)
}

/// What turning a built-in column into a property of a type would keep:
/// how many records have a value and how many would not fit. Changes
/// nothing.
pub async fn check_built_in_field(
    pool: &PgPool,
    check: BuiltInFieldCheck,
) -> Result<CustomTypeCheckResult, AppError> {
    check_copy_type(check.property_type)?;
    let mut tx = pool.begin().await?;
    let values = built_in_values(&mut tx, check.record_kind, &check.field).await?;
    let staff = if check.property_type == PropertyType::Person {
        active_staff(&mut tx).await?
    } else {
        Vec::new()
    };
    tx.rollback().await?;
    let before = text_stand_in(check.record_kind, "");
    let options = carried_options(&before, check.property_type);
    let conversion = convert_values(
        &before,
        check.property_type,
        options,
        &values,
        &BTreeMap::new(),
        &staff,
    );
    let mut examples: Vec<String> = Vec::new();
    for (_, text) in &conversion.unfit {
        if !text.is_empty() && !examples.contains(text) && examples.len() < TYPE_CHECK_EXAMPLES {
            examples.push(text.clone());
        }
    }
    Ok(CustomTypeCheckResult {
        values: values.len(),
        unfit: conversion.unfit.len(),
        examples,
    })
}

/// Turns a built-in column into the shop's own property of a type.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BuiltInFieldCopy {
    pub record_kind: RecordKind,
    pub field: String,
    pub name: String,
    pub property_type: PropertyType,
    #[serde(default)]
    pub idempotency_key: String,
}

/// Change type on a built-in column: a new property of the shop's own,
/// holding each record's value of the field converted to the type (a value
/// that does not fit is left out and counted). The built-in field itself is
/// untouched, so documents, books, filters and reports that read it go on
/// as before.
pub async fn copy_built_in_field(
    pool: &PgPool,
    actor_id: &str,
    write: BuiltInFieldCopy,
) -> Result<CustomPropertyChanged, AppError> {
    super::ledger::require_idempotency_key(&write.idempotency_key)?;
    check_copy_type(write.property_type)?;
    built_in_field_sql(write.record_kind, &write.field).ok_or_else(not_copyable)?;
    let key = write.idempotency_key.trim();
    let name = check_name(&write.name)?;
    let hash = super::ledger::hash_payload(&serde_json::json!({
        "route": "custom_property_from_field",
        "record_kind": write.record_kind.as_str(),
        "field": write.field,
        "name": name,
        "property_type": write.property_type.as_str(),
    }));
    let mut tx = pool.begin().await?;
    lock_properties(&mut tx).await?;
    let saved: Option<(String, String)> = sqlx::query_as(
        "SELECT id, request_hash FROM custom_properties
         WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, saved_hash)) = saved {
        if saved_hash != hash {
            return Err(AppError::idempotency_mismatch());
        }
        let property = fetch_property(&mut tx, &id, true).await?;
        tx.commit().await?;
        return Ok(CustomPropertyChanged {
            property,
            values_cleared: 0,
        });
    }
    let (count, last): (i64, Option<i32>) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE archived_at IS NULL), max(position)
         FROM custom_properties WHERE record_kind = $1",
    )
    .bind(write.record_kind.as_str())
    .fetch_one(&mut *tx)
    .await?;
    if count >= CUSTOM_PROPERTIES_MAX {
        return Err(AppError::validation(format!(
            "You can add at most {CUSTOM_PROPERTIES_MAX} properties here."
        )));
    }
    name_is_free(&mut tx, write.record_kind, &name, None).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO custom_properties (
            id, record_kind, name, property_type, options, position,
            created_by_user_id, updated_by_user_id, idempotency_key, request_hash
         ) VALUES ($1, $2, $3, 'text', '[]'::jsonb, $4, $5, $5, $6, $7)",
    )
    .bind(&id)
    .bind(write.record_kind.as_str())
    .bind(&name)
    .bind(last.map_or(0, |position| position + 1))
    .bind(actor_id)
    .bind(key)
    .bind(&hash)
    .execute(&mut *tx)
    .await?;
    let values = built_in_values(&mut tx, write.record_kind, &write.field).await?;
    let (record_ids, texts): (Vec<String>, Vec<Value>) = values.into_iter().unzip();
    if !record_ids.is_empty() {
        sqlx::query(
            "INSERT INTO custom_property_values (
                property_id, record_id, value, updated_by_user_id
             )
             SELECT $1, copied.record_id, copied.value, $4
             FROM unnest($2::text[], $3::jsonb[]) AS copied(record_id, value)",
        )
        .bind(&id)
        .bind(&record_ids)
        .bind(&texts)
        .bind(actor_id)
        .execute(&mut *tx)
        .await?;
    }
    let as_text = load_property(&mut tx, &id).await?;
    write_audit(
        &mut tx,
        actor_id,
        "custom_property.create",
        &id,
        serde_json::json!({ "after": as_text, "from_field": write.field }),
    )
    .await?;
    let changed = if write.property_type == PropertyType::Text {
        CustomPropertyChanged {
            property: as_text,
            values_cleared: 0,
        }
    } else {
        change_type(
            &mut tx,
            actor_id,
            &as_text,
            TypeChange {
                name: &name,
                new_type: write.property_type,
                target_kind: None,
                id_prefix: None,
                options: &[],
            },
        )
        .await?
    };
    tx.commit().await?;
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::{Value, json};

    use chrono::Utc;

    use crate::auth::extract::Role;

    use super::{
        CUSTOM_FILTERS_MAX, CUSTOM_LINKS_MAX, CustomFilterParam, CustomProperty,
        CustomPropertyPlace, CustomQueryParams, CustomSortParam, FieldAccess, OptionColor,
        PropertyAccess, PropertyOption, PropertyOptionWrite, PropertyType, RecordKind,
        build_custom_query, check_options, check_order, check_target, check_value,
        parse_custom_query,
    };
    use super::{
        CUSTOM_PEOPLE_MAX, Conversion, StatusGroup, carried_options, check_prefix, convert_values,
        default_status_options, filter_op,
    };

    fn options() -> Vec<PropertyOption> {
        vec![
            PropertyOption {
                id: "a".into(),
                label: "Gold".into(),
                color: OptionColor::Warning,
                group: None,
                hidden: false,
            },
            PropertyOption {
                id: "b".into(),
                label: "Silver".into(),
                color: OptionColor::Secondary,
                group: None,
                hidden: false,
            },
        ]
    }

    fn written(id: Option<&str>, label: &str) -> PropertyOptionWrite {
        PropertyOptionWrite {
            id: id.map(str::to_owned),
            label: label.to_owned(),
            color: None,
            group: None,
            hidden: None,
        }
    }

    fn property(id: &str, property_type: PropertyType, position: i32) -> CustomProperty {
        CustomProperty {
            id: id.to_owned(),
            record_kind: RecordKind::Customer,
            name: format!("Property {id}"),
            property_type,
            options: if property_type == PropertyType::Select
                || property_type == PropertyType::MultiSelect
            {
                options()
            } else {
                Vec::new()
            },
            target_kind: (property_type == PropertyType::Relation).then_some(RecordKind::Supplier),
            id_prefix: None,
            source: None,
            position,
            version: 1,
            access: PropertyAccess::default(),
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    fn place(id: &str, expected_version: i32) -> CustomPropertyPlace {
        CustomPropertyPlace {
            id: id.to_owned(),
            expected_version,
        }
    }

    fn filter(property_id: &str, op: &str, value: &str) -> CustomQueryParams {
        CustomQueryParams {
            filters: vec![CustomFilterParam {
                property_id: property_id.to_owned(),
                op: op.to_owned(),
                value: value.to_owned(),
            }],
            sort: None,
        }
    }

    fn sort(property_id: &str, descending: bool) -> CustomQueryParams {
        CustomQueryParams {
            filters: Vec::new(),
            sort: Some(CustomSortParam {
                property_id: property_id.to_owned(),
                descending,
            }),
        }
    }

    #[test]
    fn a_number_takes_only_figures() {
        let check = |value| check_value(PropertyType::Number, &[], &value);
        assert_eq!(check(json!("12.50")).unwrap(), Some(json!("12.5")));
        assert_eq!(check(json!(7)).unwrap(), Some(json!("7")));
        assert_eq!(check(json!("-3")).unwrap(), Some(json!("-3")));
        assert_eq!(check(json!("  ")).unwrap(), None);
        assert_eq!(check(json!(null)).unwrap(), None);
        assert!(check(json!("twelve")).is_err());
        assert!(check(json!(true)).is_err());
    }

    #[test]
    fn an_amount_is_not_negative_and_has_at_most_three_decimals() {
        let check = |value| check_value(PropertyType::Money, &[], &value);
        assert_eq!(check(json!("25.50")).unwrap(), Some(json!("25.5")));
        assert_eq!(check(json!("1.125")).unwrap(), Some(json!("1.125")));
        assert!(check(json!("-1")).is_err());
        assert!(check(json!("1.1255")).is_err());
        assert!(check(json!("QAR 5")).is_err());
    }

    #[test]
    fn text_dates_ticks_emails_and_links_are_checked() {
        let check = |kind, value| check_value(kind, &[], &value);
        assert_eq!(
            check(PropertyType::Text, json!("  VIP ")).unwrap(),
            Some(json!("VIP"))
        );
        assert!(check(PropertyType::Text, json!("x".repeat(501))).is_err());
        assert!(check(PropertyType::Text, json!(5)).is_err());
        assert!(
            check(PropertyType::Date, json!("2026-11-14"))
                .unwrap()
                .is_some()
        );
        assert!(check(PropertyType::Date, json!("14/11/2026")).is_err());
        assert_eq!(
            check(PropertyType::Checkbox, json!(true)).unwrap(),
            Some(json!(true))
        );
        assert_eq!(check(PropertyType::Checkbox, json!(false)).unwrap(), None);
        assert!(check(PropertyType::Checkbox, json!("yes")).is_err());
        assert!(
            check(PropertyType::Email, json!("a@b.qa"))
                .unwrap()
                .is_some()
        );
        assert!(check(PropertyType::Email, json!("nope")).is_err());
        assert!(check(PropertyType::Email, json!("a@b")).is_err());
        assert!(
            check(PropertyType::Url, json!("https://kawave.app"))
                .unwrap()
                .is_some()
        );
        assert!(check(PropertyType::Url, json!("kawave.app")).is_err());
        assert!(check(PropertyType::Url, json!("https://")).is_err());
    }

    #[test]
    fn a_choice_is_one_of_the_options_and_tags_keep_their_order() {
        let options = options();
        let one = |value| check_value(PropertyType::Select, &options, &value);
        assert_eq!(one(json!("b")).unwrap(), Some(json!("b")));
        assert_eq!(one(json!("")).unwrap(), None);
        assert!(one(json!("c")).is_err());
        let many = |value| check_value(PropertyType::MultiSelect, &options, &value);
        assert_eq!(
            many(json!(["b", "a", "b"])).unwrap(),
            Some(json!(["a", "b"]))
        );
        assert_eq!(many(json!([])).unwrap(), None);
        assert!(many(json!(["a", "c"])).is_err());
        assert!(many(json!("a")).is_err());
    }

    #[test]
    fn links_keep_their_order_once_each_and_only_a_link_names_a_target() {
        let check = |value| check_value(PropertyType::Relation, &[], &value);
        assert_eq!(
            check(json!(["b", "a", "b"])).unwrap(),
            Some(json!(["b", "a"]))
        );
        assert_eq!(check(json!([])).unwrap(), None);
        assert_eq!(check(json!(null)).unwrap(), None);
        assert!(check(json!("a")).is_err());
        assert!(check(json!(["a", 5])).is_err());
        assert!(check(json!([""])).is_err());
        let many: Vec<String> = (0..=CUSTOM_LINKS_MAX).map(|n| n.to_string()).collect();
        assert!(check(json!(many)).is_err());

        assert_eq!(
            check_target(PropertyType::Relation, Some(RecordKind::Customer)).unwrap(),
            Some(RecordKind::Customer)
        );
        assert!(check_target(PropertyType::Relation, None).is_err());
        assert!(check_target(PropertyType::Text, Some(RecordKind::Customer)).is_err());
        assert_eq!(check_target(PropertyType::Text, None).unwrap(), None);
    }

    #[test]
    fn options_keep_known_ids_and_refuse_repeats() {
        let existing = options();
        let kept = check_options(
            PropertyType::Select,
            &[written(Some("b"), " Silver "), written(None, "Bronze")],
            &existing,
        )
        .unwrap();
        assert_eq!(kept[0].id, "b");
        assert_eq!(kept[0].label, "Silver");
        assert_eq!(kept[1].label, "Bronze");
        assert!(!kept[1].id.is_empty());
        let refused = |options: &[PropertyOptionWrite]| {
            check_options(PropertyType::Select, options, &existing).is_err()
        };
        assert!(refused(&[written(None, "Gold"), written(None, "gold")]));
        assert!(refused(&[written(None, "  ")]));
        assert!(refused(&[written(Some("zzz"), "Lost")]));
        assert!(refused(&[
            written(Some("a"), "One"),
            written(Some("a"), "Two")
        ]));
        // Only a choice or tags property has options.
        assert!(check_options(PropertyType::Text, &[written(None, "x")], &[]).is_err());
        assert!(
            check_options(PropertyType::Text, &[], &[])
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn every_kind_reads_back_and_links_may_target_it() {
        for (text, kind) in [
            ("customer", RecordKind::Customer),
            ("supplier", RecordKind::Supplier),
            ("catalog_item", RecordKind::CatalogItem),
            ("catalog_product", RecordKind::CatalogProduct),
            ("catalog_brand", RecordKind::CatalogBrand),
            ("catalog_category", RecordKind::CatalogCategory),
            ("catalog_service", RecordKind::CatalogService),
            ("device", RecordKind::Device),
        ] {
            assert_eq!(kind.as_str(), text);
            assert_eq!(serde_json::to_value(kind).unwrap(), json!(text));
            assert_eq!(
                serde_json::from_value::<RecordKind>(json!(text)).unwrap(),
                kind
            );
            assert_eq!(
                check_target(PropertyType::Relation, Some(kind)).unwrap(),
                Some(kind)
            );
        }
        assert!(serde_json::from_value::<RecordKind>(json!("warehouse")).is_err());
    }

    #[test]
    fn an_option_saved_without_a_colour_reads_as_secondary() {
        let old: PropertyOption =
            serde_json::from_value(json!({"id": "a", "label": "Gold"})).unwrap();
        assert_eq!(old.color, OptionColor::Secondary);
        let coloured: PropertyOption =
            serde_json::from_value(json!({"id": "a", "label": "Gold", "color": "success"}))
                .unwrap();
        assert_eq!(coloured.color, OptionColor::Success);
        assert_eq!(
            serde_json::to_value(&coloured).unwrap(),
            json!({"id": "a", "label": "Gold", "color": "success"})
        );
        assert!(
            serde_json::from_value::<PropertyOption>(
                json!({"id": "a", "label": "Gold", "color": "#ff0000"})
            )
            .is_err()
        );
    }

    #[test]
    fn options_keep_their_colour_unless_a_new_one_is_sent() {
        let existing = options();
        let mut recoloured = written(Some("b"), "Silver");
        recoloured.color = Some(OptionColor::Info);
        let kept = check_options(
            PropertyType::Select,
            &[
                written(Some("a"), "Gold"),
                recoloured,
                written(None, "Bronze"),
            ],
            &existing,
        )
        .unwrap();
        assert_eq!(kept[0].color, OptionColor::Warning);
        assert_eq!(kept[1].color, OptionColor::Info);
        assert_eq!(kept[2].color, OptionColor::Secondary);
    }

    #[test]
    fn a_new_order_names_every_property_once_at_the_version_read() {
        let current = [
            property("a", PropertyType::Text, 0),
            property("b", PropertyType::Text, 1),
            property("c", PropertyType::Text, 2),
        ];
        let moves = check_order(
            &current,
            &[place("c", 1), place("a", 1), place("b", 1)],
            Role::Owner,
        )
        .unwrap();
        assert_eq!(
            moves,
            vec![
                ("c".to_owned(), 0),
                ("a".to_owned(), 1),
                ("b".to_owned(), 2)
            ]
        );
        assert!(
            check_order(
                &current,
                &[place("a", 1), place("b", 1), place("c", 1)],
                Role::Owner
            )
            .unwrap()
            .is_empty()
        );
        let status = |order: &[CustomPropertyPlace]| {
            check_order(&current, order, Role::Owner)
                .unwrap_err()
                .status
        };
        assert_eq!(
            status(&[place("a", 1), place("a", 1), place("c", 1)]).as_u16(),
            400
        );
        assert_eq!(status(&[place("a", 1), place("b", 1)]).as_u16(), 409);
        assert_eq!(
            status(&[place("a", 1), place("b", 1), place("z", 1)]).as_u16(),
            409
        );
        assert_eq!(
            status(&[place("a", 1), place("b", 2), place("c", 1)]).as_u16(),
            409
        );
    }

    #[test]
    fn a_property_hidden_from_a_role_keeps_its_place_when_that_role_reorders() {
        let mut hidden = property("b", PropertyType::Text, 1);
        hidden.access.cashier = FieldAccess::Hidden;
        let current = [
            property("a", PropertyType::Text, 0),
            hidden,
            property("c", PropertyType::Text, 2),
        ];
        let moves = check_order(&current, &[place("c", 1), place("a", 1)], Role::Cashier).unwrap();
        assert_eq!(moves, vec![("c".to_owned(), 0), ("a".to_owned(), 2)]);
        let status = |order: &[CustomPropertyPlace]| {
            check_order(&current, order, Role::Cashier)
                .unwrap_err()
                .status
                .as_u16()
        };
        // Naming the hidden one is a stale order, never a way to learn of it.
        assert_eq!(status(&[place("c", 1), place("b", 1), place("a", 1)]), 409);
        assert_eq!(status(&[place("c", 1), place("b", 1)]), 409);
        // The owner and the accountant see all three.
        assert_eq!(
            check_order(
                &current,
                &[place("b", 1), place("a", 1), place("c", 1)],
                Role::Accountant
            )
            .unwrap(),
            vec![("b".to_owned(), 0), ("a".to_owned(), 1)]
        );
    }

    #[test]
    fn a_cashier_is_refused_a_rollup_whose_links_lead_to_purchases() {
        use super::{PropertySource, refuse_purchasing_source};
        use crate::domain::property_lookups::Via;
        let leading_to = |target: RecordKind| PropertySource {
            via: Via::System("bills".to_owned()),
            field: None,
            aggregate: None,
            target_kind: Some(target),
            money: false,
        };
        let bills = leading_to(RecordKind::Purchase);
        let invoices = leading_to(RecordKind::Sale);
        assert!(refuse_purchasing_source(Role::Cashier, Some(&bills)).is_err());
        assert!(refuse_purchasing_source(Role::Cashier, Some(&invoices)).is_ok());
        assert!(refuse_purchasing_source(Role::Cashier, None).is_ok());
        assert!(refuse_purchasing_source(Role::Owner, Some(&bills)).is_ok());
        assert!(refuse_purchasing_source(Role::Accountant, Some(&bills)).is_ok());
    }

    #[test]
    fn a_property_a_role_may_only_view_keeps_its_place_when_that_role_reorders() {
        let mut viewed = property("b", PropertyType::Text, 1);
        viewed.access.accountant = FieldAccess::Read;
        let current = [
            property("a", PropertyType::Text, 0),
            viewed,
            property("c", PropertyType::Text, 2),
        ];
        // Others may swap around it.
        assert_eq!(
            check_order(
                &current,
                &[place("c", 1), place("b", 1), place("a", 1)],
                Role::Accountant
            )
            .unwrap(),
            vec![("c".to_owned(), 0), ("a".to_owned(), 2)]
        );
        // Moving it, or moving another into its place, is refused.
        assert_eq!(
            check_order(
                &current,
                &[place("b", 1), place("a", 1), place("c", 1)],
                Role::Accountant
            )
            .unwrap_err()
            .status
            .as_u16(),
            403
        );
        // The owner may move it.
        assert!(
            check_order(
                &current,
                &[place("b", 1), place("a", 1), place("c", 1)],
                Role::Owner
            )
            .is_ok()
        );
    }

    #[test]
    fn access_rules_read_from_the_database_narrow_only_the_named_roles() {
        let access = PropertyAccess::from_rules(
            &serde_json::json!({"cashier": "hidden", "accountant": "read"}),
        )
        .unwrap();
        assert_eq!(access.of(Role::Owner), FieldAccess::Edit);
        assert_eq!(access.of(Role::Accountant), FieldAccess::Read);
        assert_eq!(access.of(Role::Cashier), FieldAccess::Hidden);
        let open = PropertyAccess::from_rules(&serde_json::json!({})).unwrap();
        assert_eq!(open.of(Role::Cashier), FieldAccess::Edit);
        let mut locked = property("x", PropertyType::Text, 0);
        locked.access = access;
        assert!(locked.require_edit(Role::Owner).is_ok());
        assert_eq!(
            locked
                .require_edit(Role::Accountant)
                .unwrap_err()
                .status
                .as_u16(),
            403
        );
        assert_eq!(
            locked
                .require_edit(Role::Cashier)
                .unwrap_err()
                .status
                .as_u16(),
            404
        );
    }

    #[test]
    fn filters_repeat_and_one_sort_is_read_from_the_query_string() {
        let params = parse_custom_query(Some(
            "search=ali&cp_filter=p1%3Acontains%3AVIP%3A+gold&cp_filter=p2:empty&cp_sort=p3:desc",
        ))
        .unwrap();
        assert_eq!(
            params.filters,
            vec![
                CustomFilterParam {
                    property_id: "p1".into(),
                    op: "contains".into(),
                    value: "VIP: gold".into(),
                },
                CustomFilterParam {
                    property_id: "p2".into(),
                    op: "empty".into(),
                    value: String::new(),
                },
            ]
        );
        assert_eq!(
            params.sort,
            Some(CustomSortParam {
                property_id: "p3".into(),
                descending: true,
            })
        );
        assert!(parse_custom_query(None).unwrap().is_empty());
        assert!(parse_custom_query(Some("search=x")).unwrap().is_empty());
        assert!(parse_custom_query(Some("cp_filter=p1")).is_err());
        assert!(parse_custom_query(Some("cp_filter=:is:x")).is_err());
        assert!(parse_custom_query(Some("cp_sort=p1")).is_err());
        assert!(parse_custom_query(Some("cp_sort=p1:up")).is_err());
        assert!(parse_custom_query(Some("cp_sort=p1:asc&cp_sort=p2:asc")).is_err());
        let too_many = ["cp_filter=p:empty"; CUSTOM_FILTERS_MAX + 1].join("&");
        assert!(parse_custom_query(Some(&too_many)).is_err());
        let enough = ["cp_filter=p:empty"; CUSTOM_FILTERS_MAX].join("&");
        assert!(parse_custom_query(Some(&enough)).is_ok());
    }

    #[test]
    fn filters_suit_the_property_type_and_hold_checked_values() {
        let properties = [
            property("text", PropertyType::Text, 0),
            property("number", PropertyType::Number, 1),
            property("date", PropertyType::Date, 2),
            property("choice", PropertyType::Select, 3),
            property("tags", PropertyType::MultiSelect, 4),
            property("tick", PropertyType::Checkbox, 5),
            property("link", PropertyType::Relation, 6),
        ];
        let built = |id: &str, op: &str, value: &str| {
            build_custom_query(&properties, &filter(id, op, value))
                .map(|query| (query.filter_ops[0], query.filter_operands[0].clone()))
        };
        assert_eq!(
            built("text", "contains", " Gold ").unwrap(),
            ("text_contains", "Gold".to_owned())
        );
        assert_eq!(
            built("number", "gte", "12.50").unwrap(),
            ("num_gte", "12.5".to_owned())
        );
        assert_eq!(
            built("date", "before", "2026-11-14").unwrap(),
            ("date_lt", "2026-11-14".to_owned())
        );
        assert_eq!(
            built("choice", "is", "a").unwrap(),
            ("option_is", "a".to_owned())
        );
        assert_eq!(built("tags", "has", "b").unwrap(), ("has", "b".to_owned()));
        assert_eq!(
            built("tick", "is", "true").unwrap(),
            ("checked", String::new())
        );
        assert_eq!(
            built("tick", "is", "false").unwrap(),
            ("unchecked", String::new())
        );
        assert_eq!(
            built("link", "has", "s1").unwrap(),
            ("has", "s1".to_owned())
        );
        assert_eq!(
            built("tags", "empty", "").unwrap(),
            ("empty", String::new())
        );
        assert_eq!(
            built("link", "not_empty", "").unwrap(),
            ("not_empty", String::new())
        );

        let refused = |id: &str, op: &str, value: &str| {
            build_custom_query(&properties, &filter(id, op, value))
                .unwrap_err()
                .status
                .as_u16()
        };
        assert_eq!(refused("gone", "empty", ""), 400);
        assert_eq!(refused("text", "gt", "a"), 400);
        assert_eq!(refused("text", "is", "  "), 400);
        assert_eq!(refused("number", "gt", "ten"), 400);
        assert_eq!(refused("date", "is", "14/11/2026"), 400);
        assert_eq!(refused("choice", "is", "zzz"), 400);
        assert_eq!(refused("choice", "has", "a"), 400);
        assert_eq!(refused("tags", "is", "a"), 400);
        assert_eq!(refused("tick", "is", "yes"), 400);
        assert_eq!(refused("link", "is", "s1"), 400);
    }

    #[test]
    fn a_lookup_or_rollup_is_never_filtered_or_sorted() {
        let properties = [
            property("seen", PropertyType::Lookup, 0),
            property("summed", PropertyType::Rollup, 1),
        ];
        for id in ["seen", "summed"] {
            for (op, value) in [("empty", ""), ("not_empty", ""), ("is", "1"), ("gt", "1")] {
                assert_eq!(
                    build_custom_query(&properties, &filter(id, op, value))
                        .unwrap_err()
                        .status
                        .as_u16(),
                    400
                );
            }
            assert!(build_custom_query(&properties, &sort(id, false)).is_err());
        }
    }

    #[test]
    fn a_sort_names_a_property_that_can_be_ordered() {
        let properties = [
            property("number", PropertyType::Money, 0),
            property("choice", PropertyType::Select, 1),
            property("tags", PropertyType::MultiSelect, 2),
            property("link", PropertyType::Relation, 3),
            property("tick", PropertyType::Checkbox, 4),
        ];
        let number = build_custom_query(&properties, &sort("number", true)).unwrap();
        assert_eq!(number.sort_property_id.as_deref(), Some("number"));
        assert_eq!(number.sort_kind, Some("number"));
        assert!(number.sort_descending);
        assert!(number.sort_option_ids.is_empty());
        let choice = build_custom_query(&properties, &sort("choice", false)).unwrap();
        assert_eq!(choice.sort_kind, Some("option"));
        assert_eq!(choice.sort_option_ids, vec!["a".to_owned(), "b".to_owned()]);
        assert_eq!(
            build_custom_query(&properties, &sort("tick", false))
                .unwrap()
                .sort_kind,
            Some("checkbox")
        );
        assert!(build_custom_query(&properties, &sort("tags", false)).is_err());
        assert!(build_custom_query(&properties, &sort("link", false)).is_err());
        assert!(build_custom_query(&properties, &sort("gone", false)).is_err());
        assert!(
            !build_custom_query(&properties, &CustomQueryParams::default())
                .unwrap()
                .has_sort()
        );
    }

    #[test]
    fn the_sql_fragments_bind_every_value() {
        let filter_sql = crate::custom_property_filter_sql!("p.id", "$11", "$12", "$13");
        assert!(filter_sql.starts_with("(cardinality($11::text[]) = 0 OR NOT EXISTS ("));
        assert!(filter_sql.trim_end().ends_with("))"));
        assert!(filter_sql.contains("unnest($11::text[], $12::text[], $13::text[])"));
        assert!(filter_sql.contains("cpfvv.record_id = p.id"));
        assert!(filter_sql.contains("cpfl.record_id = p.id"));
        let join_sql = crate::custom_property_sort_join_sql!("listed.id", "$14");
        assert!(join_sql.contains("cpsv.property_id = $14::text"));
        let sort_sql = crate::custom_property_sort_sql!("$15", "$16", "$17");
        assert!(sort_sql.contains("$15::text IS NULL"));
        assert!(sort_sql.contains("$17::text[]"));
        assert!(sort_sql.trim_end().ends_with(','));
    }

    /// A value left from before a type change (text where a number or date
    /// now belongs) fails to match or sorts as blank instead of failing the
    /// whole read with a cast error.
    #[test]
    fn number_and_date_casts_are_guarded_against_stale_values() {
        let filter_sql = crate::custom_property_filter_sql!("p.id", "$11", "$12", "$13");
        for ty in ["numeric", "date"] {
            let cast = format!("(cpfv.value #>> '{{}}')::{ty}");
            let guard = format!("pg_input_is_valid(cpfv.value #>> '{{}}', '{ty}')");
            assert_eq!(filter_sql.matches(&cast).count(), 5, "{ty}");
            assert_eq!(filter_sql.matches(&guard).count(), 5, "{ty}");
            assert_eq!(
                filter_sql
                    .matches(&format!("pg_input_is_valid(cpf.operand, '{ty}')"))
                    .count(),
                5,
                "{ty}"
            );
        }
        let sort_sql = crate::custom_property_sort_sql!("$15", "$16", "$17");
        for ty in ["numeric", "date"] {
            let cast = format!("(cps.cp_sort_value #>> '{{}}')::{ty}");
            let guard = format!("pg_input_is_valid(cps.cp_sort_value #>> '{{}}', '{ty}')");
            assert_eq!(sort_sql.matches(&cast).count(), 2, "{ty}");
            assert_eq!(sort_sql.matches(&guard).count(), 2, "{ty}");
        }
    }

    fn values(pairs: &[(&str, Value)]) -> BTreeMap<String, Value> {
        pairs
            .iter()
            .map(|(id, value)| ((*id).to_owned(), value.clone()))
            .collect()
    }

    fn convert(
        before: &CustomProperty,
        new_type: PropertyType,
        pairs: &[(&str, Value)],
    ) -> Conversion {
        convert_values(
            before,
            new_type,
            carried_options(before, new_type),
            &values(pairs),
            &BTreeMap::new(),
            &[],
        )
    }

    fn unfit_ids(conversion: &Conversion) -> Vec<&str> {
        conversion.unfit.iter().map(|(id, _)| id.as_str()).collect()
    }

    #[test]
    fn a_status_person_and_id_check_their_values() {
        let status = default_status_options();
        assert_eq!(
            status.iter().map(|option| option.group).collect::<Vec<_>>(),
            vec![
                Some(StatusGroup::Todo),
                Some(StatusGroup::InProgress),
                Some(StatusGroup::Done)
            ]
        );
        let done = Value::String(status[2].id.clone());
        assert_eq!(
            check_value(PropertyType::Status, &status, &done).unwrap(),
            Some(done.clone())
        );
        assert!(check_value(PropertyType::Status, &status, &Value::String("x".into())).is_err());
        assert!(
            check_value(PropertyType::UniqueId, &[], &Value::String("4".into())).is_err(),
            "an ID is never typed"
        );
        assert_eq!(
            check_value(
                PropertyType::Person,
                &[],
                &serde_json::json!(["u1", "u2", "u1"])
            )
            .unwrap(),
            Some(serde_json::json!(["u1", "u2"]))
        );
        assert!(check_value(PropertyType::Person, &[], &serde_json::json!("u1")).is_err());
        let many: Vec<String> = (0..=CUSTOM_PEOPLE_MAX).map(|n| format!("u{n}")).collect();
        assert!(check_value(PropertyType::Person, &[], &serde_json::json!(many)).is_err());
        assert_eq!(
            check_value(PropertyType::Person, &[], &serde_json::json!([])).unwrap(),
            None
        );
    }

    #[test]
    fn only_an_id_has_a_prefix_of_up_to_ten_letters_or_figures() {
        assert_eq!(
            check_prefix(PropertyType::UniqueId, Some(" INV ")).unwrap(),
            Some("INV".to_owned())
        );
        assert_eq!(
            check_prefix(PropertyType::UniqueId, Some("  ")).unwrap(),
            None
        );
        assert_eq!(check_prefix(PropertyType::Text, None).unwrap(), None);
        assert!(check_prefix(PropertyType::UniqueId, Some("IN-V")).is_err());
        assert!(check_prefix(PropertyType::UniqueId, Some("ABCDEFGHIJK")).is_err());
        assert!(check_prefix(PropertyType::Text, Some("INV")).is_err());
    }

    #[test]
    fn status_options_keep_a_group_and_others_have_none() {
        let mut written = vec![written(None, "Waiting")];
        written[0].group = Some(StatusGroup::InProgress);
        let options = check_options(PropertyType::Status, &written, &[]).unwrap();
        assert_eq!(options[0].group, Some(StatusGroup::InProgress));
        let plain =
            check_options(PropertyType::Status, &[self::written(None, "New")], &[]).unwrap();
        assert_eq!(plain[0].group, Some(StatusGroup::Todo));
        assert!(check_options(PropertyType::Status, &[], &[]).is_err());
        assert!(check_options(PropertyType::Select, &written, &[]).is_err());
    }

    #[test]
    fn a_new_type_keeps_values_that_fit_and_clears_the_rest() {
        let text = property("t", PropertyType::Text, 0);
        let to_number = convert(
            &text,
            PropertyType::Number,
            &[
                ("r1", Value::String("12.5".into())),
                ("r2", Value::String("twelve".into())),
            ],
        );
        assert_eq!(
            to_number.values.get("r1"),
            Some(&Value::String("12.5".into()))
        );
        assert_eq!(unfit_ids(&to_number), vec!["r2"]);
        assert_eq!(to_number.unfit[0].1, "twelve");

        let to_tick = convert(
            &text,
            PropertyType::Checkbox,
            &[
                ("r1", Value::String("Yes".into())),
                ("r2", Value::String("no".into())),
                ("r3", Value::String("maybe".into())),
            ],
        );
        assert_eq!(to_tick.values.get("r1"), Some(&Value::Bool(true)));
        assert!(!to_tick.values.contains_key("r2"), "no is left blank");
        assert_eq!(unfit_ids(&to_tick), vec!["r3"]);

        let to_tags = convert(
            &text,
            PropertyType::MultiSelect,
            &[("r1", Value::String("Red, blue, red".into()))],
        );
        assert_eq!(to_tags.options.len(), 2, "a label is added once");
        assert_eq!(to_tags.values["r1"].as_array().map(Vec::len), Some(2));

        let to_link = convert(
            &text,
            PropertyType::Relation,
            &[("r1", Value::String("a".into()))],
        );
        assert_eq!(unfit_ids(&to_link), vec!["r1"]);
    }

    #[test]
    fn a_choice_keeps_its_label_through_a_type_change() {
        let choice = property("c", PropertyType::Select, 0);
        let to_text = convert(
            &choice,
            PropertyType::Text,
            &[("r1", Value::String("a".into()))],
        );
        assert_eq!(to_text.values["r1"], Value::String("Gold".into()));

        let to_status = convert(
            &choice,
            PropertyType::Status,
            &[("r1", Value::String("b".into()))],
        );
        assert_eq!(to_status.values["r1"], Value::String("b".into()));
        assert!(
            to_status
                .options
                .iter()
                .all(|option| option.group == Some(StatusGroup::Todo))
        );

        let tags = property("g", PropertyType::MultiSelect, 0);
        let to_choice = convert(
            &tags,
            PropertyType::Select,
            &[
                ("r1", serde_json::json!(["a"])),
                ("r2", serde_json::json!(["a", "b"])),
            ],
        );
        assert_eq!(to_choice.values["r1"], Value::String("a".into()));
        assert_eq!(unfit_ids(&to_choice), vec!["r2"]);
        assert_eq!(to_choice.unfit[0].1, "Gold, Silver");
    }

    #[test]
    fn people_are_matched_by_name_and_an_id_shows_its_prefix() {
        let text = property("t", PropertyType::Text, 0);
        let staff = vec![
            ("u1".to_owned(), "Sara Ali".to_owned()),
            ("u2".to_owned(), "Omar".to_owned()),
        ];
        let conversion = convert_values(
            &text,
            PropertyType::Person,
            Vec::new(),
            &values(&[
                ("r1", Value::String("sara ali, Omar".into())),
                ("r2", Value::String("Nobody".into())),
            ]),
            &BTreeMap::new(),
            &staff,
        );
        assert_eq!(conversion.values["r1"], serde_json::json!(["u1", "u2"]));
        assert_eq!(unfit_ids(&conversion), vec!["r2"]);

        let mut id = property("i", PropertyType::UniqueId, 0);
        id.id_prefix = Some("JOB".into());
        let to_text = convert(
            &id,
            PropertyType::Text,
            &[("r1", Value::String("7".into()))],
        );
        assert_eq!(to_text.values["r1"], Value::String("JOB-7".into()));
        let to_number = convert(
            &id,
            PropertyType::Number,
            &[("r1", Value::String("7".into()))],
        );
        assert_eq!(to_number.values["r1"], Value::String("7".into()));
        let renumbered = convert(
            &text,
            PropertyType::UniqueId,
            &[("r1", Value::String("x".into()))],
        );
        assert_eq!(unfit_ids(&renumbered), vec!["r1"]);
    }

    #[test]
    fn status_and_id_filter_and_sort_like_a_choice_and_a_number() {
        let status = property("s", PropertyType::Status, 0);
        let id = property("i", PropertyType::UniqueId, 1);
        let person = property("p", PropertyType::Person, 2);
        assert_eq!(
            filter_op(&id, "gte", "3").unwrap(),
            ("num_gte", "3".to_owned())
        );
        assert_eq!(
            filter_op(&person, "has", "u1").unwrap(),
            ("has", "u1".to_owned())
        );
        assert!(filter_op(&person, "is", "u1").is_err());
        assert!(filter_op(&status, "is", "gone").is_err());
        let properties = vec![status, id, person];
        assert_eq!(
            build_custom_query(&properties, &sort("i", false))
                .unwrap()
                .sort_kind,
            Some("number")
        );
        assert_eq!(
            build_custom_query(&properties, &sort("s", false))
                .unwrap()
                .sort_kind,
            Some("option")
        );
        assert!(build_custom_query(&properties, &sort("p", false)).is_err());
    }
}

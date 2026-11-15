//! Built-in links shown as read-only linked record columns (DB-1, owner
//! approval 15 Nov 2026, "system relations"). Each record kind lists the
//! links its own tables already keep through foreign keys and that its
//! register does not show as a column of its own: a customer's invoices,
//! returns and quotes, a supplier's bills, purchase orders and the items it
//! supplies, and so on. They are read from those keys each time, never
//! stored and never written here; a link changes only through the record's
//! own flow (choosing the customer on an invoice draft), so posting rules
//! stay in one place.

use std::collections::BTreeMap;

use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::domain::custom_properties::RecordKind;
use crate::error::AppError;

/// The most links one record shows in one built-in link column: the newest.
pub const SYSTEM_LINKS_SHOWN: i64 = 25;

/// One built-in link a record kind can show.
#[derive(Debug, Clone, Copy)]
pub struct SystemRelation {
    /// Stable key, part of the column id.
    pub key: &'static str,
    pub label: &'static str,
    pub target_kind: RecordKind,
    /// `(record_id, target_id, linked_at)` for every link, where `linked_at` orders a
    /// record's links newest first.
    links_sql: &'static str,
}

/// One built-in link column's links: for each record, the linked records,
/// newest first, at most [`SYSTEM_LINKS_SHOWN`].
#[derive(Debug, Serialize)]
pub struct SystemLinks {
    pub key: &'static str,
    pub label: &'static str,
    pub target_kind: RecordKind,
    pub links: BTreeMap<String, Vec<String>>,
}

/// A link query, `(record_id, target_id, linked_at)` for every link, kept
/// to each record's newest `$1` links, newest first.
macro_rules! ranked {
    ($links:literal) => {
        concat!(
            "SELECT record_id, target_id FROM (
                 SELECT link.record_id, link.target_id, link.linked_at,
                        row_number() OVER (
                            PARTITION BY link.record_id
                            ORDER BY link.linked_at DESC, link.target_id
                        ) AS place
                 FROM (",
            $links,
            ") link
             ) ranked
             WHERE place <= $1
             ORDER BY record_id, linked_at DESC, target_id"
        )
    };
}

/// The built-in links each kind shows, in column order.
pub fn system_relations(kind: RecordKind) -> &'static [SystemRelation] {
    match kind {
        RecordKind::Customer => &[
            SystemRelation {
                key: "invoices",
                label: "Invoices",
                target_kind: RecordKind::Sale,
                links_sql: ranked!(
                    "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale' AND party_id IS NOT NULL"
                ),
            },
            SystemRelation {
                key: "sale_returns",
                label: "Returns",
                target_kind: RecordKind::Sale,
                links_sql: ranked!(
                    "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale_return' AND party_id IS NOT NULL"
                ),
            },
            SystemRelation {
                key: "quotes",
                label: "Quotes",
                target_kind: RecordKind::Quote,
                links_sql: ranked!(
                    "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM sales_work_items
                            WHERE kind IN ('quotation', 'sales_order') AND party_id IS NOT NULL"
                ),
            },
        ],
        RecordKind::Supplier => &[
            SystemRelation {
                key: "bills",
                label: "Bills",
                target_kind: RecordKind::Purchase,
                links_sql: ranked!(
                    "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'supplier_purchase' AND party_id IS NOT NULL"
                ),
            },
            SystemRelation {
                key: "purchase_orders",
                label: "Purchase orders",
                target_kind: RecordKind::PurchaseOrder,
                links_sql: ranked!(
                    "SELECT supplier_id AS record_id, id AS target_id, created_at AS linked_at
                     FROM purchase_orders"
                ),
            },
            SystemRelation {
                key: "items_supplied",
                label: "Items supplied",
                target_kind: RecordKind::CatalogItem,
                links_sql: ranked!(
                    "SELECT preferred_supplier_id AS record_id, variant_id AS target_id,
                                   updated_at AS linked_at
                            FROM variant_reorder_policies
                            WHERE preferred_supplier_id IS NOT NULL"
                ),
            },
        ],
        RecordKind::CatalogItem => &[SystemRelation {
            key: "devices",
            label: "Devices",
            target_kind: RecordKind::Device,
            links_sql: ranked!(
                "SELECT variant_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM devices"
            ),
        }],
        RecordKind::CatalogProduct => &[SystemRelation {
            key: "items",
            label: "Items",
            target_kind: RecordKind::CatalogItem,
            links_sql: ranked!(
                "SELECT product_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM variants"
            ),
        }],
        RecordKind::CatalogBrand => &[SystemRelation {
            key: "models",
            label: "Models",
            target_kind: RecordKind::CatalogProduct,
            links_sql: ranked!(
                "SELECT brand_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM products
                        WHERE brand_id IS NOT NULL"
            ),
        }],
        RecordKind::CatalogCategory => &[SystemRelation {
            key: "models",
            label: "Models",
            target_kind: RecordKind::CatalogProduct,
            links_sql: ranked!(
                "SELECT category_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM products
                        WHERE category_id IS NOT NULL"
            ),
        }],
        RecordKind::Sale => &[
            SystemRelation {
                key: "quote",
                label: "Quote",
                target_kind: RecordKind::Quote,
                links_sql: ranked!(
                    "SELECT sale_document_id AS record_id, work_item_id AS target_id,
                                   created_at AS linked_at
                            FROM sales_work_fulfillments"
                ),
            },
            SystemRelation {
                key: "sale_returns",
                label: "Returns",
                target_kind: RecordKind::Sale,
                links_sql: ranked!(
                    "SELECT originating_document_id AS record_id, id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale_return'
                              AND originating_document_id IS NOT NULL"
                ),
            },
            SystemRelation {
                key: "returned_sale",
                label: "Return of",
                target_kind: RecordKind::Sale,
                links_sql: ranked!(
                    "SELECT id AS record_id, originating_document_id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale_return'
                              AND originating_document_id IS NOT NULL"
                ),
            },
        ],
        RecordKind::Purchase => &[
            SystemRelation {
                key: "purchase_order",
                label: "Purchase order",
                target_kind: RecordKind::PurchaseOrder,
                links_sql: ranked!(
                    "SELECT purchase_document_id AS record_id,
                                   purchase_order_id AS target_id, created_at AS linked_at
                            FROM purchase_order_receipts"
                ),
            },
            SystemRelation {
                key: "purchase_returns",
                label: "Returns",
                target_kind: RecordKind::Purchase,
                links_sql: ranked!(
                    "SELECT originating_document_id AS record_id, id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'purchase_return'
                              AND originating_document_id IS NOT NULL"
                ),
            },
            SystemRelation {
                key: "returned_purchase",
                label: "Return of",
                target_kind: RecordKind::Purchase,
                links_sql: ranked!(
                    "SELECT id AS record_id, originating_document_id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'purchase_return'
                              AND originating_document_id IS NOT NULL"
                ),
            },
        ],
        RecordKind::Quote => &[SystemRelation {
            key: "invoices",
            label: "Invoices",
            target_kind: RecordKind::Sale,
            links_sql: ranked!(
                "SELECT work_item_id AS record_id, sale_document_id AS target_id,
                               created_at AS linked_at
                        FROM sales_work_fulfillments"
            ),
        }],
        RecordKind::PurchaseOrder => &[SystemRelation {
            key: "bills",
            label: "Bills",
            target_kind: RecordKind::Purchase,
            links_sql: ranked!(
                "SELECT purchase_order_id AS record_id,
                               purchase_document_id AS target_id, created_at AS linked_at
                        FROM purchase_order_receipts"
            ),
        }],
        RecordKind::CatalogService | RecordKind::Device => &[],
    }
}

/// Every built-in link of a kind, read from its foreign keys: each record's
/// newest [`SYSTEM_LINKS_SHOWN`] links per column.
pub async fn load_system_links(
    pool: &PgPool,
    kind: RecordKind,
) -> Result<Vec<SystemLinks>, AppError> {
    let mut all = Vec::new();
    for relation in system_relations(kind) {
        let mut links: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for row in sqlx::query(relation.links_sql)
            .bind(SYSTEM_LINKS_SHOWN)
            .fetch_all(pool)
            .await?
        {
            links
                .entry(row.try_get("record_id")?)
                .or_default()
                .push(row.try_get("target_id")?);
        }
        all.push(SystemLinks {
            key: relation.key,
            label: relation.label,
            target_kind: relation.target_kind,
            links,
        });
    }
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KINDS: [RecordKind; 12] = [
        RecordKind::Customer,
        RecordKind::Supplier,
        RecordKind::CatalogItem,
        RecordKind::CatalogProduct,
        RecordKind::CatalogBrand,
        RecordKind::CatalogCategory,
        RecordKind::CatalogService,
        RecordKind::Device,
        RecordKind::Sale,
        RecordKind::Purchase,
        RecordKind::Quote,
        RecordKind::PurchaseOrder,
    ];

    #[test]
    fn keys_are_unique_within_a_kind_and_safe_in_a_column_id() {
        for kind in KINDS {
            let relations = system_relations(kind);
            for (place, relation) in relations.iter().enumerate() {
                assert!(
                    relation
                        .key
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c == '_'),
                    "{}",
                    relation.key
                );
                assert!(
                    relations[place + 1..]
                        .iter()
                        .all(|other| other.key != relation.key),
                    "{} repeats on {}",
                    relation.key,
                    kind.as_str()
                );
            }
        }
    }

    #[test]
    fn every_link_query_names_its_three_columns() {
        for kind in KINDS {
            for relation in system_relations(kind) {
                assert!(
                    relation.links_sql.contains("WHERE place <= $1"),
                    "{} on {} is not kept to the newest links",
                    relation.key,
                    kind.as_str()
                );
                for column in ["AS record_id", "AS target_id", "AS linked_at"] {
                    assert!(
                        relation.links_sql.contains(column),
                        "{} on {} lacks {column}",
                        relation.key,
                        kind.as_str()
                    );
                }
            }
        }
    }
}

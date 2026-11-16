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
    /// Each record's newest `$1` links, as [`ranked!`] keeps them.
    links_sql: &'static str,
    /// Every link, newest first within a record, for lookups and rollups
    /// (`property_lookups`), which read them all.
    all_links_sql: &'static str,
    /// As `links_sql`, for the records in `$2` (`text[]`) only: a register
    /// page reads its own rows' links, not the whole shop's.
    links_for_sql: &'static str,
    /// As `all_links_sql`, for the records in `$1` (`text[]`) only.
    all_links_for_sql: &'static str,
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

/// As [`ranked!`], for the records in `$2` only. The filter sits below the
/// ranking, so each record keeps the same newest links.
macro_rules! ranked_for {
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
                 WHERE link.record_id = ANY($2::text[])
             ) ranked
             WHERE place <= $1
             ORDER BY record_id, linked_at DESC, target_id"
        )
    };
}

/// A link query, `(record_id, target_id, linked_at)` for every link, kept
/// whole and ordered newest first within each record.
macro_rules! every {
    ($links:literal) => {
        concat!(
            "SELECT record_id, target_id FROM (",
            $links,
            ") link
             ORDER BY record_id, linked_at DESC, target_id"
        )
    };
}

/// As [`every!`], for the records in `$1` only.
macro_rules! every_for {
    ($links:literal) => {
        concat!(
            "SELECT record_id, target_id FROM (",
            $links,
            ") link
             WHERE link.record_id = ANY($1::text[])
             ORDER BY record_id, linked_at DESC, target_id"
        )
    };
}

/// One built-in link from its query: the newest links for the column, and
/// every link for lookups and rollups.
macro_rules! relation {
    ($key:literal, $label:literal, $target:expr, $links:literal) => {
        SystemRelation {
            key: $key,
            label: $label,
            target_kind: $target,
            links_sql: ranked!($links),
            all_links_sql: every!($links),
            links_for_sql: ranked_for!($links),
            all_links_for_sql: every_for!($links),
        }
    };
}

/// The built-in links each kind shows, in column order.
pub fn system_relations(kind: RecordKind) -> &'static [SystemRelation] {
    match kind {
        RecordKind::Customer => &[
            relation!(
                "invoices",
                "Invoices",
                RecordKind::Sale,
                "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale' AND status = 'posted'
                              AND party_id IS NOT NULL"
            ),
            relation!(
                "sale_returns",
                "Returns",
                RecordKind::Sale,
                "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale_return' AND status = 'posted'
                              AND party_id IS NOT NULL"
            ),
            relation!(
                "quotes",
                "Quotes",
                RecordKind::Quote,
                "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM sales_work_items
                            WHERE kind IN ('quotation', 'sales_order') AND party_id IS NOT NULL"
            ),
        ],
        RecordKind::Supplier => &[
            relation!(
                "bills",
                "Bills",
                RecordKind::Purchase,
                "SELECT party_id AS record_id, id AS target_id, created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'supplier_purchase' AND status = 'posted'
                              AND party_id IS NOT NULL"
            ),
            relation!(
                "purchase_orders",
                "Purchase orders",
                RecordKind::PurchaseOrder,
                "SELECT supplier_id AS record_id, id AS target_id, created_at AS linked_at
                     FROM purchase_orders"
            ),
            relation!(
                "items_supplied",
                "Items supplied",
                RecordKind::CatalogItem,
                "SELECT preferred_supplier_id AS record_id, variant_id AS target_id,
                                   updated_at AS linked_at
                            FROM variant_reorder_policies
                            WHERE preferred_supplier_id IS NOT NULL"
            ),
        ],
        RecordKind::CatalogItem => &[relation!(
            "devices",
            "Devices",
            RecordKind::Device,
            "SELECT variant_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM devices"
        )],
        RecordKind::CatalogProduct => &[relation!(
            "items",
            "Items",
            RecordKind::CatalogItem,
            "SELECT product_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM variants"
        )],
        RecordKind::CatalogBrand => &[relation!(
            "models",
            "Models",
            RecordKind::CatalogProduct,
            "SELECT brand_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM products
                        WHERE brand_id IS NOT NULL"
        )],
        RecordKind::CatalogCategory => &[relation!(
            "models",
            "Models",
            RecordKind::CatalogProduct,
            "SELECT category_id AS record_id, id AS target_id, created_at AS linked_at
                        FROM products
                        WHERE category_id IS NOT NULL"
        )],
        RecordKind::Sale => &[
            relation!(
                "quote",
                "Quote",
                RecordKind::Quote,
                "SELECT sale_document_id AS record_id, work_item_id AS target_id,
                                   created_at AS linked_at
                            FROM sales_work_fulfillments"
            ),
            relation!(
                "sale_returns",
                "Returns",
                RecordKind::Sale,
                "SELECT originating_document_id AS record_id, id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale_return' AND status = 'posted'
                              AND originating_document_id IS NOT NULL"
            ),
            relation!(
                "returned_sale",
                "Return of",
                RecordKind::Sale,
                "SELECT id AS record_id, originating_document_id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'sale_return' AND status = 'posted'
                              AND originating_document_id IS NOT NULL"
            ),
        ],
        RecordKind::Purchase => &[
            relation!(
                "purchase_order",
                "Purchase order",
                RecordKind::PurchaseOrder,
                "SELECT purchase_document_id AS record_id,
                                   purchase_order_id AS target_id, created_at AS linked_at
                            FROM purchase_order_receipts"
            ),
            relation!(
                "purchase_returns",
                "Returns",
                RecordKind::Purchase,
                "SELECT originating_document_id AS record_id, id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'purchase_return' AND status = 'posted'
                              AND originating_document_id IS NOT NULL"
            ),
            relation!(
                "returned_purchase",
                "Return of",
                RecordKind::Purchase,
                "SELECT id AS record_id, originating_document_id AS target_id,
                                   created_at AS linked_at
                            FROM documents
                            WHERE doc_type = 'purchase_return' AND status = 'posted'
                              AND originating_document_id IS NOT NULL"
            ),
        ],
        RecordKind::Quote => &[relation!(
            "invoices",
            "Invoices",
            RecordKind::Sale,
            "SELECT work_item_id AS record_id, sale_document_id AS target_id,
                               created_at AS linked_at
                        FROM sales_work_fulfillments"
        )],
        RecordKind::PurchaseOrder => &[relation!(
            "bills",
            "Bills",
            RecordKind::Purchase,
            "SELECT purchase_order_id AS record_id,
                               purchase_document_id AS target_id, created_at AS linked_at
                        FROM purchase_order_receipts"
        )],
        RecordKind::CatalogService | RecordKind::Device => &[],
    }
}

/// Every built-in link of a kind, read from its foreign keys: each record's
/// newest [`SYSTEM_LINKS_SHOWN`] links per column. With `record_ids`, only
/// those records' links are read.
pub async fn load_system_links(
    pool: &PgPool,
    kind: RecordKind,
    record_ids: Option<&[String]>,
) -> Result<Vec<SystemLinks>, AppError> {
    let mut all = Vec::new();
    for relation in system_relations(kind) {
        let mut links: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let rows = match record_ids {
            None => {
                sqlx::query(relation.links_sql)
                    .bind(SYSTEM_LINKS_SHOWN)
                    .fetch_all(pool)
                    .await?
            }
            Some(record_ids) => {
                sqlx::query(relation.links_for_sql)
                    .bind(SYSTEM_LINKS_SHOWN)
                    .bind(record_ids)
                    .fetch_all(pool)
                    .await?
            }
        };
        for row in rows {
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

/// One built-in link of a kind, found by its key.
pub fn system_relation(kind: RecordKind, key: &str) -> Option<&'static SystemRelation> {
    system_relations(kind)
        .iter()
        .find(|relation| relation.key == key)
}

/// Every record's links through one built-in link, newest first, with no
/// limit: what a lookup or rollup reads through. With `record_ids`, only
/// those records' links are read.
pub async fn load_all_links(
    pool: &PgPool,
    relation: &SystemRelation,
    record_ids: Option<&[String]>,
) -> Result<BTreeMap<String, Vec<String>>, AppError> {
    let mut links: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let rows = match record_ids {
        None => sqlx::query(relation.all_links_sql).fetch_all(pool).await?,
        Some(record_ids) => {
            sqlx::query(relation.all_links_for_sql)
                .bind(record_ids)
                .fetch_all(pool)
                .await?
        }
    };
    for row in rows {
        links
            .entry(row.try_get("record_id")?)
            .or_default()
            .push(row.try_get("target_id")?);
    }
    Ok(links)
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
                assert!(
                    !relation.all_links_sql.contains("$1"),
                    "{} on {} limits every link",
                    relation.key,
                    kind.as_str()
                );
                assert!(
                    relation
                        .links_for_sql
                        .contains("WHERE link.record_id = ANY($2::text[])")
                        && relation.links_for_sql.contains("WHERE place <= $1"),
                    "{} on {} reads past the page",
                    relation.key,
                    kind.as_str()
                );
                assert!(
                    relation
                        .all_links_for_sql
                        .contains("WHERE link.record_id = ANY($1::text[])"),
                    "{} on {} reads past the page",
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

    /// Drafts never show as a customer's invoices or a supplier's bills, and
    /// so never reach a count or sum over them.
    #[test]
    fn document_links_read_posted_documents_only() {
        for kind in KINDS {
            for relation in system_relations(kind) {
                if relation.all_links_sql.contains("FROM documents") {
                    assert!(
                        relation.all_links_sql.contains("status = 'posted'"),
                        "{} on {} reads drafts",
                        relation.key,
                        kind.as_str()
                    );
                }
            }
        }
        assert!(
            system_relation(RecordKind::Customer, "invoices")
                .unwrap()
                .all_links_sql
                .contains("doc_type = 'sale' AND status = 'posted'")
        );
    }
}

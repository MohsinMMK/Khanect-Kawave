//! Lookups and rollups (migration 0112; DB-1, owner approval 15 Nov 2026,
//! decisions 11 and 18): two kinds of the shop's own property whose values
//! are worked out from linked records on every read and never stored.
//!
//! * A lookup shows one field of each record a record links to, through a
//!   linked record property of the same kind or one of the kind's built-in
//!   links: the linked record's name, one of its kind's own properties, or
//!   an invoice's or bill's posted total.
//! * A rollup counts those linked records, or sums, averages or takes the
//!   least or most of a number or money property of theirs, or of their
//!   posted totals.
//!
//! Money reads posted documents only (decision 11); a draft or reversed
//! document has no total here. There are no formulas (decision 18).
//! Descriptive only: no document, posting, price or stock rule reads them.

use std::collections::{BTreeMap, BTreeSet};
use std::str::FromStr;

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, Postgres, Row, Transaction};

use crate::auth::extract::Role;
use crate::domain::custom_properties::{
    CustomProperty, MONEY_MAX_DECIMALS, PropertyType, RecordKind, live_properties, pending_ids,
    staff_names, value_parts,
};
use crate::domain::system_relations::{load_all_links, system_relation};
use crate::error::AppError;

/// The decimals an average of plain numbers keeps.
const NUMBER_AVERAGE_DECIMALS: u32 = 6;

/// The links a lookup or rollup reads through.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Via {
    /// A linked record property of the same kind, by id.
    Property(String),
    /// One of the kind's built-in links, by key (`system_relations`).
    System(String),
}

/// A figure every record of a kind has without a property of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuiltInFigure {
    /// The name the screens show for the record.
    Name,
    /// An invoice's or bill's posted total.
    Total,
}

/// What a lookup shows, or a rollup sums, of each linked record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceField {
    /// One of the linked kind's own properties, by id.
    Property(String),
    BuiltIn(BuiltInFigure),
}

/// How a rollup sums up the linked records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Aggregate {
    Count,
    Sum,
    Average,
    Min,
    Max,
}

/// Where a lookup or rollup reads from, as stored in
/// `custom_properties.source`. `target_kind` and `money` are worked out
/// by the server on every write; what a request sends for them is ignored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PropertySource {
    pub via: Via,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<SourceField>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aggregate: Option<Aggregate>,
    /// The kind of record the links lead to.
    #[serde(default)]
    pub target_kind: Option<RecordKind>,
    /// Whether the values are amounts of money.
    #[serde(default)]
    pub money: bool,
}

fn invalid(message: &str) -> AppError {
    AppError::validation(message)
}

/// Whether a kind keeps a posted total.
fn has_total(kind: RecordKind) -> bool {
    matches!(kind, RecordKind::Sale | RecordKind::Purchase)
}

/// The source as stored for a property of this type: needed for a lookup
/// or rollup and for no other, read through a link of the property's own
/// kind, to a field the linked kind has.
pub(super) async fn check_source(
    tx: &mut Transaction<'_, Postgres>,
    kind: RecordKind,
    property_type: PropertyType,
    source: Option<&PropertySource>,
) -> Result<Option<PropertySource>, AppError> {
    let computed = property_type.is_computed();
    let source = match (computed, source) {
        (false, None) => return Ok(None),
        (false, Some(_)) => {
            return Err(invalid(
                "Only a lookup or rollup reads from linked records.",
            ));
        }
        (true, None) => return Err(invalid("Choose the links to read through.")),
        (true, Some(source)) => source,
    };
    let target_kind = match &source.via {
        Via::Property(id) => {
            let target: Option<Option<String>> = sqlx::query_scalar(
                "SELECT target_kind FROM custom_properties
                 WHERE id = $1 AND record_kind = $2 AND property_type = 'relation'
                   AND archived_at IS NULL",
            )
            .bind(id)
            .bind(kind.as_str())
            .fetch_optional(&mut **tx)
            .await?;
            match target.flatten() {
                Some(target) => RecordKind::parse(&target)?,
                None => return Err(invalid("Choose the links to read through.")),
            }
        }
        Via::System(key) => match system_relation(kind, key) {
            Some(relation) => relation.target_kind,
            None => return Err(invalid("Choose the links to read through.")),
        },
    };
    let field_type = match &source.field {
        Some(SourceField::Property(id)) => {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT property_type FROM custom_properties
                 WHERE id = $1 AND record_kind = $2 AND archived_at IS NULL",
            )
            .bind(id)
            .bind(target_kind.as_str())
            .fetch_optional(&mut **tx)
            .await?;
            match found {
                Some(found) => Some(PropertyType::parse(&found)?),
                None => {
                    return Err(invalid(
                        "A field no longer exists. Reload to see the latest.",
                    ));
                }
            }
        }
        Some(SourceField::BuiltIn(BuiltInFigure::Total)) if !has_total(target_kind) => {
            return Err(invalid("Only invoices and bills have a total."));
        }
        _ => None,
    };
    let reads_money = field_type == Some(PropertyType::Money)
        || source.field == Some(SourceField::BuiltIn(BuiltInFigure::Total));
    let money = if property_type == PropertyType::Lookup {
        if source.aggregate.is_some() {
            return Err(invalid("Only a rollup sums up the linked records."));
        }
        match (&source.field, field_type) {
            (None, _) => return Err(invalid("Choose what to show from the linked records.")),
            (Some(_), Some(found)) if found == PropertyType::Relation || found.is_computed() => {
                return Err(invalid(
                    "Choose another field: a lookup can't show linked records, lookups or rollups.",
                ));
            }
            _ => reads_money,
        }
    } else {
        match source.aggregate {
            None => return Err(invalid("Choose how to sum up the linked records.")),
            Some(Aggregate::Count) => {
                if source.field.is_some() {
                    return Err(invalid("A count needs no field."));
                }
                false
            }
            Some(_) => {
                let figure = matches!(field_type, Some(PropertyType::Number | PropertyType::Money))
                    || source.field == Some(SourceField::BuiltIn(BuiltInFigure::Total));
                if !figure {
                    return Err(invalid("Choose a number or amount to sum up."));
                }
                reads_money
            }
        }
    };
    Ok(Some(PropertySource {
        via: source.via.clone(),
        field: source.field.clone(),
        aggregate: source.aggregate,
        target_kind: Some(target_kind),
        money,
    }))
}

/// The shop's lookups and rollups that read through or from a property,
/// by name: it can't be removed or change type while they do.
pub(super) async fn require_no_readers(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<(), AppError> {
    let readers: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM custom_properties
         WHERE archived_at IS NULL AND source IS NOT NULL
           AND (source->'via'->>'property' = $1 OR source->'field'->>'property' = $1)
         ORDER BY name",
    )
    .bind(id)
    .fetch_all(&mut **tx)
    .await?;
    if readers.is_empty() {
        return Ok(());
    }
    Err(AppError::validation(format!(
        "{} {} from this property. Remove {} first.",
        readers.join(", "),
        if readers.len() == 1 { "reads" } else { "read" },
        if readers.len() == 1 { "it" } else { "them" },
    )))
}

/// The lookups and rollups a role may not see, and every record's value
/// for the rest, by property id and then record id.
#[derive(Debug, Default)]
pub(super) struct ComputedValues {
    pub hidden: BTreeSet<String>,
    pub values: BTreeMap<String, BTreeMap<String, Value>>,
}

/// A lookup or rollup is hidden from a role that can't see what it reads:
/// the property it reads through or from, and for a cashier, purchasing
/// records and posted totals. `properties` are the kind's properties the
/// role sees. With `record_ids`, only those records' values are worked out.
pub(super) async fn computed_values(
    pool: &PgPool,
    role: Role,
    properties: &[CustomProperty],
    record_ids: Option<&[String]>,
) -> Result<ComputedValues, AppError> {
    let mut computed = ComputedValues::default();
    let field_ids: Vec<String> = properties
        .iter()
        .filter_map(|property| match property.source.as_ref()?.field.as_ref()? {
            SourceField::Property(id) => Some(id.clone()),
            SourceField::BuiltIn(_) => None,
        })
        .collect();
    let fields: BTreeMap<String, CustomProperty> = if field_ids.is_empty() {
        BTreeMap::new()
    } else {
        live_properties(pool, &field_ids)
            .await?
            .into_iter()
            .map(|property| (property.id.clone(), property))
            .collect()
    };
    for property in properties {
        let Some(source) = property.source.as_ref() else {
            continue;
        };
        let field = match &source.field {
            Some(SourceField::Property(id)) => match fields.get(id) {
                Some(field) if field.visible_to(role) => Some(Ok(field)),
                _ => {
                    computed.hidden.insert(property.id.clone());
                    continue;
                }
            },
            Some(SourceField::BuiltIn(figure)) => Some(Err(*figure)),
            None => None,
        };
        let through_shown = match &source.via {
            Via::Property(id) => properties.iter().any(|shown| &shown.id == id),
            Via::System(_) => true,
        };
        let cashier_kept_out = role == Role::Cashier
            && (source.target_kind.is_some_and(RecordKind::is_purchasing)
                || matches!(field, Some(Err(BuiltInFigure::Total))));
        if !through_shown || cashier_kept_out {
            computed.hidden.insert(property.id.clone());
            continue;
        }
        let Some(target_kind) = source.target_kind else {
            continue;
        };
        let links = read_links(pool, property.record_kind, &source.via, record_ids).await?;
        let mut targets: Vec<String> = links.values().flatten().cloned().collect();
        targets.sort();
        targets.dedup();
        // A count of invoices or bills counts posted, unreversed ones only,
        // whichever link leads to them.
        let posted_only = has_total(target_kind)
            && property.property_type == PropertyType::Rollup
            && source.aggregate == Some(Aggregate::Count);
        let figures = if posted_only {
            posted_documents(pool, &targets).await?
        } else {
            read_figures(pool, target_kind, field, &targets).await?
        };
        let mut values: BTreeMap<String, Value> = BTreeMap::new();
        for (record_id, linked) in &links {
            let value = match (property.property_type, source.aggregate) {
                (PropertyType::Lookup, _) => lookup_value(linked, &figures),
                (_, Some(aggregate)) => {
                    rollup_value(aggregate, source.money, linked, &figures, posted_only)
                }
                _ => None,
            };
            if let Some(value) = value {
                values.insert(record_id.clone(), value);
            }
        }
        computed.values.insert(property.id.clone(), values);
    }
    Ok(computed)
}

/// Every record's links, in the order the record shows them; with
/// `record_ids`, those records' links only.
async fn read_links(
    pool: &PgPool,
    kind: RecordKind,
    via: &Via,
    record_ids: Option<&[String]>,
) -> Result<BTreeMap<String, Vec<String>>, AppError> {
    match via {
        Via::Property(id) => {
            let rows: Vec<(String, String)> = match record_ids {
                None => {
                    sqlx::query_as(
                        "SELECT record_id, target_id FROM custom_property_links
                         WHERE property_id = $1
                         ORDER BY record_id, position",
                    )
                    .bind(id)
                    .fetch_all(pool)
                    .await?
                }
                Some(record_ids) => {
                    sqlx::query_as(
                        "SELECT record_id, target_id FROM custom_property_links
                         WHERE property_id = $1 AND record_id = ANY($2)
                         ORDER BY record_id, position",
                    )
                    .bind(id)
                    .bind(record_ids)
                    .fetch_all(pool)
                    .await?
                }
            };
            let mut links: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for (record_id, target_id) in rows {
                links.entry(record_id).or_default().push(target_id);
            }
            Ok(links)
        }
        Via::System(key) => match system_relation(kind, key) {
            Some(relation) => load_all_links(pool, relation, record_ids).await,
            None => Ok(BTreeMap::new()),
        },
    }
}

/// What each linked record has for the field: the parts a lookup shows and,
/// when it is a figure, the number a rollup sums.
#[derive(Debug, Default)]
struct Figure {
    parts: Vec<String>,
    number: Option<Decimal>,
}

/// The linked documents that are posted, each with no figure: what a count
/// of invoices or bills counts.
async fn posted_documents(
    pool: &PgPool,
    targets: &[String],
) -> Result<BTreeMap<String, Figure>, AppError> {
    if targets.is_empty() {
        return Ok(BTreeMap::new());
    }
    // As the sums read them: one reversed since no longer counts.
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT d.id FROM documents d
         WHERE d.id = ANY($1) AND d.status = 'posted'
           AND NOT EXISTS (
               SELECT 1 FROM documents rev
               WHERE rev.originating_document_id = d.id
                 AND rev.doc_type = 'reversal' AND rev.status = 'posted'
           )",
    )
    .bind(targets)
    .fetch_all(pool)
    .await?;
    Ok(ids.into_iter().map(|id| (id, Figure::default())).collect())
}

/// The amount a rollup adds for a document's total: a return takes money
/// back, so it subtracts. A lookup still shows the total as the register
/// does.
fn rollup_amount(doc_type: &str, total: Decimal) -> Decimal {
    match doc_type {
        "sale_return" | "purchase_return" | "sale_credit_note" => -total,
        _ => total,
    }
}

async fn read_figures(
    pool: &PgPool,
    target_kind: RecordKind,
    field: Option<Result<&CustomProperty, BuiltInFigure>>,
    targets: &[String],
) -> Result<BTreeMap<String, Figure>, AppError> {
    let mut figures: BTreeMap<String, Figure> = BTreeMap::new();
    if targets.is_empty() {
        return Ok(figures);
    }
    match field {
        None => {}
        Some(Err(BuiltInFigure::Name)) => {
            let rows: Vec<(String, String)> = sqlx::query_as(target_kind.names_sql())
                .bind(targets)
                .fetch_all(pool)
                .await?;
            for (id, name) in rows {
                figures.insert(
                    id,
                    Figure {
                        parts: vec![name],
                        number: None,
                    },
                );
            }
        }
        Some(Err(BuiltInFigure::Total)) => {
            // As the registers total a document; one reversed since has
            // no posted total.
            let rows = sqlx::query(
                "SELECT d.id, d.doc_type,
                        COALESCE(SUM(CASE WHEN dl.line_kind = 'account'
                                          THEN -dl.line_amount ELSE dl.line_amount END), 0)
                            AS total
                 FROM documents d
                 LEFT JOIN document_lines dl ON dl.document_id = d.id
                 WHERE d.id = ANY($1) AND d.status = 'posted'
                   AND NOT EXISTS (
                       SELECT 1 FROM documents rev
                       WHERE rev.originating_document_id = d.id
                         AND rev.doc_type = 'reversal' AND rev.status = 'posted'
                   )
                 GROUP BY d.id, d.doc_type",
            )
            .bind(targets)
            .fetch_all(pool)
            .await?;
            for row in rows {
                let total: Decimal = row.try_get("total")?;
                let doc_type: String = row.try_get("doc_type")?;
                figures.insert(
                    row.try_get("id")?,
                    Figure {
                        parts: vec![total.normalize().to_string()],
                        number: Some(rollup_amount(&doc_type, total)),
                    },
                );
            }
        }
        Some(Ok(property)) => {
            let mut rows: Vec<(String, Value)> = sqlx::query_as(
                "SELECT record_id, value FROM custom_property_values
                 WHERE property_id = $1 AND record_id = ANY($2)",
            )
            .bind(&property.id)
            .bind(targets)
            .fetch_all(pool)
            .await?;
            // An ID's numbers not stored yet, as the next write stores them.
            if property.property_type == PropertyType::UniqueId {
                rows.extend(
                    pending_ids(pool, property.record_kind, &property.id, Some(targets)).await?,
                );
            }
            let names = if property.property_type == PropertyType::Person {
                let mut people: Vec<String> = rows
                    .iter()
                    .flat_map(|(_, value)| value.as_array().into_iter().flatten())
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                people.sort();
                people.dedup();
                staff_names(pool, &people).await?
            } else {
                BTreeMap::new()
            };
            let figure_type = matches!(
                property.property_type,
                PropertyType::Number | PropertyType::Money
            );
            for (record_id, value) in rows {
                let number = match &value {
                    Value::String(text) if figure_type => Decimal::from_str(text).ok(),
                    _ => None,
                };
                figures.insert(
                    record_id,
                    Figure {
                        parts: value_parts(property, &value, &names, false),
                        number,
                    },
                );
            }
        }
    }
    Ok(figures)
}

/// Each linked record's parts, in link order; none when no linked record
/// has any.
fn lookup_value(linked: &[String], figures: &BTreeMap<String, Figure>) -> Option<Value> {
    let parts: Vec<Value> = linked
        .iter()
        .filter_map(|id| figures.get(id))
        .flat_map(|figure| figure.parts.iter().cloned().map(Value::String))
        .collect();
    (!parts.is_empty()).then_some(Value::Array(parts))
}

/// The linked records summed up, as a decimal string; a count of every
/// linked record (or, with `count_listed`, of those in `figures`), and the
/// rest over those with a figure (none when none has one).
fn rollup_value(
    aggregate: Aggregate,
    money: bool,
    linked: &[String],
    figures: &BTreeMap<String, Figure>,
    count_listed: bool,
) -> Option<Value> {
    if aggregate == Aggregate::Count {
        let count = if count_listed {
            linked.iter().filter(|id| figures.contains_key(*id)).count()
        } else {
            linked.len()
        };
        return Some(Value::String(count.to_string()));
    }
    let numbers: Vec<Decimal> = linked
        .iter()
        .filter_map(|id| figures.get(id)?.number)
        .collect();
    if numbers.is_empty() {
        return None;
    }
    let result = match aggregate {
        Aggregate::Count => unreachable!("counted above"),
        Aggregate::Sum => numbers.iter().copied().sum(),
        Aggregate::Average => {
            let sum: Decimal = numbers.iter().copied().sum();
            let decimals = if money {
                MONEY_MAX_DECIMALS
            } else {
                NUMBER_AVERAGE_DECIMALS
            };
            (sum / Decimal::from(numbers.len())).round_dp(decimals)
        }
        Aggregate::Min => numbers.iter().copied().min()?,
        Aggregate::Max => numbers.iter().copied().max()?,
    };
    Some(Value::String(result.normalize().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn figures(numbers: &[(&str, &str)]) -> BTreeMap<String, Figure> {
        numbers
            .iter()
            .map(|(id, number)| {
                (
                    (*id).to_owned(),
                    Figure {
                        parts: vec![(*number).to_owned()],
                        number: Decimal::from_str(number).ok(),
                    },
                )
            })
            .collect()
    }

    fn linked(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|id| (*id).to_owned()).collect()
    }

    #[test]
    fn a_source_reads_and_writes_as_tagged_json() {
        let source: PropertySource = serde_json::from_value(serde_json::json!({
            "via": {"system": "invoices"},
            "field": {"built_in": "total"},
            "aggregate": "sum",
        }))
        .unwrap();
        assert_eq!(source.via, Via::System("invoices".to_owned()));
        assert_eq!(
            source.field,
            Some(SourceField::BuiltIn(BuiltInFigure::Total))
        );
        assert_eq!(source.aggregate, Some(Aggregate::Sum));
        let lookup: PropertySource = serde_json::from_value(serde_json::json!({
            "via": {"property": "p1"},
            "field": {"property": "p2"},
        }))
        .unwrap();
        assert_eq!(lookup.via, Via::Property("p1".to_owned()));
        assert_eq!(lookup.field, Some(SourceField::Property("p2".to_owned())));
        assert!(
            serde_json::from_value::<PropertySource>(serde_json::json!({
                "via": {"property": "p1"},
                "formula": "1 + 1",
            }))
            .is_err()
        );
    }

    #[test]
    fn a_count_counts_every_linked_record() {
        let figures = figures(&[("a", "2")]);
        assert_eq!(
            rollup_value(
                Aggregate::Count,
                false,
                &linked(&["a", "b", "c"]),
                &figures,
                false
            ),
            Some(Value::String("3".to_owned()))
        );
    }

    #[test]
    fn a_count_of_documents_counts_the_posted_ones_only() {
        // `posted_documents` lists posted, unreversed documents only; a
        // draft or reversed one is absent.
        let posted = figures(&[("posted-1", "0"), ("posted-2", "0")]);
        assert_eq!(
            rollup_value(
                Aggregate::Count,
                false,
                &linked(&["posted-1", "draft", "posted-2"]),
                &posted,
                true
            ),
            Some(Value::String("2".to_owned()))
        );
    }

    #[test]
    fn returns_subtract_from_a_rollup_of_totals() {
        let hundred = Decimal::from(100);
        assert_eq!(rollup_amount("sale", hundred), hundred);
        assert_eq!(rollup_amount("supplier_purchase", hundred), hundred);
        assert_eq!(rollup_amount("customer_purchase", hundred), hundred);
        assert_eq!(rollup_amount("sale_return", hundred), -hundred);
        assert_eq!(rollup_amount("purchase_return", hundred), -hundred);
        let figures: BTreeMap<String, Figure> =
            [("invoice", "sale", "100"), ("return", "sale_return", "30")]
                .into_iter()
                .map(|(id, doc_type, total)| {
                    let total = Decimal::from_str(total).unwrap();
                    (
                        id.to_owned(),
                        Figure {
                            parts: vec![total.to_string()],
                            number: Some(rollup_amount(doc_type, total)),
                        },
                    )
                })
                .collect();
        assert_eq!(
            rollup_value(
                Aggregate::Sum,
                true,
                &linked(&["invoice", "return"]),
                &figures,
                false
            ),
            Some(Value::String("70".to_owned()))
        );
        // A lookup shows the return's total as the register does.
        assert_eq!(
            lookup_value(&linked(&["return"]), &figures),
            Some(serde_json::json!(["30"]))
        );
    }

    #[test]
    fn sums_averages_and_extremes_skip_records_without_a_figure() {
        let figures = figures(&[("a", "10.5"), ("b", "2"), ("c", "x")]);
        let all = linked(&["a", "b", "c", "d"]);
        let value = |aggregate, money| rollup_value(aggregate, money, &all, &figures, false);
        assert_eq!(
            value(Aggregate::Sum, true),
            Some(Value::String("12.5".to_owned()))
        );
        assert_eq!(
            value(Aggregate::Average, true),
            Some(Value::String("6.25".to_owned()))
        );
        assert_eq!(
            value(Aggregate::Min, false),
            Some(Value::String("2".to_owned()))
        );
        assert_eq!(
            value(Aggregate::Max, false),
            Some(Value::String("10.5".to_owned()))
        );
        assert_eq!(
            rollup_value(Aggregate::Sum, false, &linked(&["c", "d"]), &figures, false),
            None
        );
    }

    #[test]
    fn a_money_average_keeps_the_money_decimals() {
        let figures = figures(&[("a", "1"), ("b", "1"), ("c", "2")]);
        assert_eq!(
            rollup_value(
                Aggregate::Average,
                true,
                &linked(&["a", "b", "c"]),
                &figures,
                false
            ),
            Some(Value::String("1.333".to_owned()))
        );
    }

    #[test]
    fn a_lookup_shows_each_linked_records_parts_in_link_order() {
        let figures = figures(&[("a", "Alpha"), ("b", "Beta")]);
        assert_eq!(
            lookup_value(&linked(&["b", "gone", "a"]), &figures),
            Some(serde_json::json!(["Beta", "Alpha"]))
        );
        assert_eq!(lookup_value(&linked(&["gone"]), &figures), None);
    }
}

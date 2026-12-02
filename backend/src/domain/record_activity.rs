//! A record's history (owner approval, 15 Nov 2026): every change the
//! history log kept about one customer, supplier, catalog record or device,
//! newest first, with who made it and what changed. Read-only; the log is
//! never rewritten. A cashier never sees credit or cost figures here, the
//! same as on the record itself (the reference cost stays open to them), and
//! nobody sees edits to a property hidden from their role.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row};

use crate::auth::extract::Role;
use crate::domain::custom_properties::RecordKind;
use crate::error::AppError;

/// The most changes one read returns.
pub const RECORD_ACTIVITY_LIMIT: i64 = 100;
/// Rows read to fill one page after the role's filters drop some; a cashier
/// can lose many rows to hidden actions, so the scan reads further back.
const RECORD_ACTIVITY_SCAN: i64 = RECORD_ACTIVITY_LIMIT * 5;

#[derive(Debug, Serialize, PartialEq)]
pub struct ActivityActor {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct FieldChange {
    pub field: String,
    pub before: Value,
    pub after: Value,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RecordActivity {
    pub id: String,
    pub occurred_at: DateTime<Utc>,
    /// Who did it; none when Kawave itself did.
    pub actor: Option<ActivityActor>,
    pub action: String,
    /// The shop's own property a value edit was on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub property: Option<String>,
    pub changes: Vec<FieldChange>,
}

const ACTIVITY_SQL: &str = concat!(
    "SELECT a.id, a.occurred_at, a.actor_user_id, a.action, a.entity_type, a.entity_id,
            a.payload, p.name AS property_name,
            CASE WHEN u.id IS NULL THEN a.actor_snapshot ->> 'username' ELSE ",
    crate::staff_name_sql!("u."),
    " END AS actor_name
     FROM audit_events a
     LEFT JOIN users u ON u.id = a.actor_user_id
     LEFT JOIN custom_properties p
       ON a.entity_type = 'custom_property' AND p.id = a.entity_id
     WHERE ((a.entity_type = $1 AND a.entity_id = $2)
        OR (a.entity_type = 'custom_property' AND a.action = 'custom_property.set_value'
            AND a.payload ->> 'record_id' = $2 AND a.payload ->> 'record_kind' = $3
            AND a.entity_id <> ALL($5)))
     ORDER BY a.occurred_at DESC, a.id DESC
     LIMIT $4"
);

pub async fn record_activity(
    pool: &PgPool,
    role: Role,
    kind: RecordKind,
    record_id: &str,
) -> Result<Vec<RecordActivity>, AppError> {
    let found: i64 = sqlx::query_scalar(kind.count_sql())
        .bind(vec![record_id.to_owned()])
        .fetch_one(pool)
        .await?;
    if found == 0 {
        return Err(AppError::not_found("Record not found."));
    }
    // A value edit on a property hidden from the role is left out whole.
    let mut hidden = crate::domain::custom_properties::hidden_property_ids(pool, role).await?;
    if role == Role::Cashier {
        // Nor does a cashier see links to purchases or purchase orders.
        hidden.extend(crate::domain::custom_properties::purchasing_link_property_ids(pool).await?);
    }
    // Hidden properties are left out in SQL; the remaining role filters run
    // below, so the scan reads past the page size and the page is cut after
    // filtering. Otherwise hidden rows would use up the page.
    let rows = sqlx::query(ACTIVITY_SQL)
        .bind(kind.entity_type())
        .bind(record_id)
        .bind(kind.as_str())
        .bind(RECORD_ACTIVITY_SCAN)
        .bind(&hidden)
        .fetch_all(pool)
        .await?;
    let mut activity = Vec::with_capacity(rows.len().min(RECORD_ACTIVITY_LIMIT as usize));
    for row in rows {
        if activity.len() >= RECORD_ACTIVITY_LIMIT as usize {
            break;
        }
        let action: String = row.try_get("action")?;
        if role == Role::Cashier && hidden_from_cashier(&action) {
            continue;
        }
        let entity_type: String = row.try_get("entity_type")?;
        if entity_type == "custom_property"
            && hidden.contains(&row.try_get::<String, _>("entity_id")?)
        {
            continue;
        }
        let payload: Value = row.try_get("payload")?;
        let actor_id: Option<String> = row.try_get("actor_user_id")?;
        let actor_name: Option<String> = row.try_get("actor_name")?;
        let is_value = entity_type == "custom_property";
        let property: Option<String> = row.try_get("property_name")?;
        let changes = if is_value {
            // The property's own access already decided whether this role
            // reads it; its display name is the shop's word, not a key.
            vec![FieldChange {
                field: property.clone().unwrap_or_default(),
                before: payload.get("before").cloned().unwrap_or(Value::Null),
                after: payload.get("after").cloned().unwrap_or(Value::Null),
            }]
        } else {
            let all = payload_changes(&action, &payload);
            let changed = !all.is_empty();
            let mine: Vec<FieldChange> = all
                .into_iter()
                .filter(|change| !other_side_field(kind, &change.field))
                .collect();
            // An edit only to the party's other side belongs to that side's
            // history.
            if changed && mine.is_empty() {
                continue;
            }
            if role == Role::Cashier {
                let visible: Vec<FieldChange> = mine
                    .into_iter()
                    .filter(|change| !hidden_field_from_cashier(&change.field))
                    .collect();
                // An edit only to fields a cashier may not read is left out,
                // not shown as an edit with no changes.
                if changed && visible.is_empty() {
                    continue;
                }
                visible
            } else {
                mine
            }
        };
        activity.push(RecordActivity {
            id: row.try_get("id")?,
            occurred_at: row.try_get("occurred_at")?,
            actor: actor_id.map(|id| ActivityActor {
                name: actor_name.unwrap_or_else(|| "Former staff".to_owned()),
                id,
            }),
            action,
            property_id: if is_value {
                Some(row.try_get("entity_id")?)
            } else {
                None
            },
            property: if is_value { property } else { None },
            changes,
        });
    }
    Ok(activity)
}

/// The fields an edit changed, from the before and after it kept. An
/// action that kept only a before and after amount names its own field.
fn payload_changes(action: &str, payload: &Value) -> Vec<FieldChange> {
    let before = payload.get("before");
    let after = payload.get("after");
    match (before, after) {
        (Some(Value::Object(before)), Some(Value::Object(after))) => {
            let mut fields: Vec<&String> = before.keys().chain(after.keys()).collect();
            fields.sort();
            fields.dedup();
            fields
                .into_iter()
                .filter_map(|field| {
                    let was = before.get(field).cloned().unwrap_or(Value::Null);
                    let now = after.get(field).cloned().unwrap_or(Value::Null);
                    (was != now).then(|| FieldChange {
                        field: field.clone(),
                        before: was,
                        after: now,
                    })
                })
                .collect()
        }
        (Some(was), Some(now)) if was != now => vec![FieldChange {
            field: amount_field(action).unwrap_or(action).to_owned(),
            before: was.clone(),
            after: now.clone(),
        }],
        _ => Vec::new(),
    }
}

/// The field an amount edit names in its action, `variant.<field>.update`.
fn amount_field(action: &str) -> Option<&str> {
    action
        .strip_prefix("variant.")
        .and_then(|rest| rest.strip_suffix(".update"))
}

/// The actions about credit a cashier may not read: an override keeps the
/// customer's limit and what they owe.
const CASHIER_HIDDEN_ACTIONS: &[&str] = &["credit_limit.override"];

/// The kept fields holding credit or cost figures, by their exact key. The
/// reference cost is the cashier's to read, so it is not one of them.
const CASHIER_HIDDEN_FIELDS: &[&str] = &[
    "customer_credit_limit",
    "credit_limit",
    "open_exposure",
    "proposed_on_account",
    "average_cost",
    "current_cost",
    "unit_cost",
    "acquisition_cost",
    "transaction_unit_cost",
];

/// Credit and cost actions a cashier may not read about.
fn hidden_from_cashier(action: &str) -> bool {
    CASHIER_HIDDEN_ACTIONS.contains(&action)
        || amount_field(action).is_some_and(|field| CASHIER_HIDDEN_FIELDS.contains(&field))
}

/// Credit and cost fields a cashier may not read.
fn hidden_field_from_cashier(field: &str) -> bool {
    CASHIER_HIDDEN_FIELDS.contains(&field)
}

/// A party that is both a customer and a supplier keeps one history; each
/// side reads the shared fields and its own.
const CUSTOMER_SIDE_FIELDS: &[&str] = &[
    "is_customer",
    "customer_group_id",
    "customer_payment_terms_days",
    "customer_credit_limit",
];
const SUPPLIER_SIDE_FIELDS: &[&str] = &["is_supplier", "supplier_payment_terms_days"];

/// Whether a kept field belongs to the party's other side.
fn other_side_field(kind: RecordKind, field: &str) -> bool {
    match kind {
        RecordKind::Customer => SUPPLIER_SIDE_FIELDS.contains(&field),
        RecordKind::Supplier => CUSTOMER_SIDE_FIELDS.contains(&field),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn object_payloads_list_only_changed_fields() {
        let changes = payload_changes(
            "party.update",
            &json!({"before": {"name": "A", "phone": "1", "notes": ""},
                    "after": {"name": "B", "phone": "1", "notes": ""}}),
        );
        assert_eq!(
            changes,
            vec![FieldChange {
                field: "name".into(),
                before: json!("A"),
                after: json!("B")
            }]
        );
    }

    #[test]
    fn amount_payloads_name_their_field() {
        let changes = payload_changes(
            "variant.reference_cost.update",
            &json!({"before": "10.00", "after": "12.00"}),
        );
        assert_eq!(changes[0].field, "reference_cost");
        assert!(payload_changes("brand.update", &json!({})).is_empty());
    }

    #[test]
    fn cashiers_keep_the_reference_cost_but_no_credit_or_cost() {
        assert!(hidden_field_from_cashier("customer_credit_limit"));
        assert!(hidden_field_from_cashier("average_cost"));
        assert!(!hidden_field_from_cashier("reference_cost"));
        assert!(!hidden_field_from_cashier("phone"));
        assert!(hidden_from_cashier("credit_limit.override"));
        assert!(hidden_from_cashier("variant.average_cost.update"));
        assert!(!hidden_from_cashier("variant.reference_cost.update"));
    }

    #[test]
    fn cashier_hiding_matches_exact_keys_not_words_in_names() {
        // The shop's own names and unrelated keys that merely contain the
        // words stay readable.
        for field in [
            "Credit card",
            "Cost centre",
            "accredited",
            "costume_notes",
            "notes",
        ] {
            assert!(!hidden_field_from_cashier(field), "{field}");
        }
        for action in [
            "party_note.create",
            "sales_work.reserve",
            "credit_note.create",
        ] {
            assert!(!hidden_from_cashier(action), "{action}");
        }
    }

    #[test]
    fn each_side_of_a_party_reads_its_own_fields() {
        for field in ["supplier_payment_terms_days", "is_supplier"] {
            assert!(other_side_field(RecordKind::Customer, field));
            assert!(!other_side_field(RecordKind::Supplier, field));
        }
        for field in ["customer_credit_limit", "customer_group_id", "is_customer"] {
            assert!(other_side_field(RecordKind::Supplier, field));
            assert!(!other_side_field(RecordKind::Customer, field));
        }
        for kind in [RecordKind::Customer, RecordKind::Supplier] {
            assert!(!other_side_field(kind, "phone"));
            assert!(!other_side_field(kind, "display_name"));
        }
        assert!(!other_side_field(RecordKind::Device, "customer_group_id"));
    }
}

//! Saved database views (migrations 0103 and 0104): the views a person keeps
//! on a register follow them to any device, and people with `schema_manage`
//! can share views with the whole shop. A set is the whole ordered list of
//! views for one register, with a version. A save names the version it replaces (`null`
//! for a set not saved yet); a save over any other version is refused, so
//! one device never silently overwrites another's change. The server checks
//! each view's id, name and layout and keeps the rest of a view as the
//! screens sent it: filters and sorts in a view are applied by the screens,
//! not the server. Descriptive only; nothing financial reads them.
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, Row};

use crate::error::AppError;
use crate::ids::new_id;

/// At most this many views in one set.
pub const VIEW_SET_MAX_VIEWS: usize = 30;
/// At most this many bytes in one saved set, counted as the serialized JSON
/// of the views array.
pub const VIEW_SET_MAX_BYTES: usize = 256 * 1024;

const REGISTER_MAX_CHARS: usize = 120;
const VIEW_ID_MAX_CHARS: usize = 64;
const VIEW_NAME_MAX_CHARS: usize = 60;
const VIEW_LAYOUTS: [&str; 4] = ["table", "list", "board", "gallery"];

/// Whose a set of views is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ViewScope {
    /// The person's own views, seen by them alone.
    Personal,
    /// The views shared with everyone in the shop.
    Shared,
}

/// One register's saved views and the version a save must name.
#[derive(Debug, Serialize)]
pub struct ViewSet {
    pub views: Value,
    pub version: i64,
}

/// Every set one person sees, by register.
#[derive(Debug, Serialize)]
pub struct ViewSets {
    pub personal: BTreeMap<String, ViewSet>,
    pub shared: BTreeMap<String, ViewSet>,
    /// Whether this person may change the shared views.
    pub can_share: bool,
}

#[derive(Debug, Deserialize)]
pub struct ViewSetWrite {
    pub register: String,
    pub scope: ViewScope,
    /// The whole list in tab order. An empty list forgets the set.
    pub views: Value,
    /// The version this save replaces, or `null` when no set is saved yet.
    #[serde(default)]
    pub expected_version: Option<i64>,
}

/// The version the set has after a save; 0 once an empty list forgot it.
#[derive(Debug, Serialize)]
pub struct ViewSetSaved {
    pub version: i64,
}

pub async fn list_view_sets(
    pool: &PgPool,
    user_id: &str,
    can_share: bool,
) -> Result<ViewSets, AppError> {
    let rows = sqlx::query(
        "SELECT register, user_id, views, version
         FROM database_view_sets
         WHERE user_id = $1 OR user_id IS NULL",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    let mut sets = ViewSets {
        personal: BTreeMap::new(),
        shared: BTreeMap::new(),
        can_share,
    };
    for row in rows {
        let register: String = row.try_get("register")?;
        let owner: Option<String> = row.try_get("user_id")?;
        let set = ViewSet {
            views: row.try_get("views")?,
            version: row.try_get("version")?,
        };
        if owner.is_some() {
            sets.personal.insert(register, set);
        } else {
            sets.shared.insert(register, set);
        }
    }
    Ok(sets)
}

/// Saves (or, with an empty list, forgets) one set. Each branch is a single
/// statement that checks the version it replaces, so two devices saving at
/// once cannot both win: the later one is refused.
pub async fn save_view_set(
    pool: &PgPool,
    user_id: &str,
    write: ViewSetWrite,
) -> Result<ViewSetSaved, AppError> {
    validate_register(&write.register)?;
    let views = validate_views(&write.views)?;
    let owner = match write.scope {
        ViewScope::Personal => Some(user_id),
        ViewScope::Shared => None,
    };
    if views.is_empty() {
        let found = match write.expected_version {
            // Nothing was saved, so there is nothing to forget, unless
            // another device has saved a set since.
            None => {
                let exists: bool = sqlx::query_scalar(
                    "SELECT EXISTS (
                        SELECT 1 FROM database_view_sets
                        WHERE register = $1 AND user_id IS NOT DISTINCT FROM $2
                     )",
                )
                .bind(&write.register)
                .bind(owner)
                .fetch_one(pool)
                .await?;
                !exists
            }
            Some(expected) => {
                sqlx::query(
                    "DELETE FROM database_view_sets
                     WHERE register = $1 AND user_id IS NOT DISTINCT FROM $2
                       AND version = $3",
                )
                .bind(&write.register)
                .bind(owner)
                .bind(expected)
                .execute(pool)
                .await?
                .rows_affected()
                    == 1
            }
        };
        if !found {
            return Err(changed_elsewhere());
        }
        return Ok(ViewSetSaved { version: 0 });
    }
    let saved: Option<i64> = match write.expected_version {
        // A first save: refused when a set already exists under either
        // partial unique index.
        None => {
            sqlx::query_scalar(
                "INSERT INTO database_view_sets
                    (id, register, user_id, views, updated_by_user_id, version)
                 VALUES ($1, $2, $3, $4, $5, 1)
                 ON CONFLICT DO NOTHING
                 RETURNING version",
            )
            .bind(new_id())
            .bind(&write.register)
            .bind(owner)
            .bind(&write.views)
            .bind(user_id)
            .fetch_optional(pool)
            .await?
        }
        Some(expected) => {
            sqlx::query_scalar(
                "UPDATE database_view_sets
                 SET views = $3, version = version + 1,
                     updated_at = now(), updated_by_user_id = $4
                 WHERE register = $1 AND user_id IS NOT DISTINCT FROM $2
                   AND version = $5
                 RETURNING version",
            )
            .bind(&write.register)
            .bind(owner)
            .bind(&write.views)
            .bind(user_id)
            .bind(expected)
            .fetch_optional(pool)
            .await?
        }
    };
    let version = saved.ok_or_else(changed_elsewhere)?;
    Ok(ViewSetSaved { version })
}

fn changed_elsewhere() -> AppError {
    AppError::conflict("These views changed on another device. Reload to see them.")
}

fn validate_register(register: &str) -> Result<(), AppError> {
    let allowed = |c: char| {
        c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | ':' | '-')
    };
    let first_ok = register
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    if first_ok && register.len() <= REGISTER_MAX_CHARS && register.chars().all(allowed) {
        Ok(())
    } else {
        Err(AppError::validation("This list cannot keep views."))
    }
}

/// The views as a list, each with a usable id, name and layout.
fn validate_views(views: &Value) -> Result<&[Value], AppError> {
    let invalid = || AppError::validation("These views cannot be saved.");
    let list = views.as_array().ok_or_else(invalid)?;
    if list.len() > VIEW_SET_MAX_VIEWS {
        return Err(AppError::validation(format!(
            "A list keeps at most {VIEW_SET_MAX_VIEWS} views."
        )));
    }
    let mut ids: Vec<&str> = Vec::with_capacity(list.len());
    for view in list {
        let view = view.as_object().ok_or_else(invalid)?;
        let id = view.get("id").and_then(Value::as_str).ok_or_else(invalid)?;
        if id.is_empty() || id.chars().count() > VIEW_ID_MAX_CHARS || ids.contains(&id) {
            return Err(invalid());
        }
        ids.push(id);
        let name = view
            .get("name")
            .and_then(Value::as_str)
            .ok_or_else(invalid)?;
        if name.trim().is_empty() || name.chars().count() > VIEW_NAME_MAX_CHARS {
            return Err(AppError::validation(format!(
                "A view's name has 1 to {VIEW_NAME_MAX_CHARS} characters."
            )));
        }
        let layout = view
            .get("layout")
            .and_then(Value::as_str)
            .ok_or_else(invalid)?;
        if !VIEW_LAYOUTS.contains(&layout) {
            return Err(invalid());
        }
    }
    // Counts the stored JSON's size without building it; writing stops at
    // the first byte past the limit.
    let mut budget = ByteBudget(VIEW_SET_MAX_BYTES);
    if serde_json::to_writer(&mut budget, views).is_err() {
        return Err(AppError::validation(
            "These views hold too much to save. Remove a view or clear its row order.",
        ));
    }
    Ok(list.as_slice())
}

/// A writer that keeps nothing and fails once more than its budget of
/// bytes has been written.
struct ByteBudget(usize);

impl std::io::Write for ByteBudget {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(buf.len())
            .ok_or_else(|| std::io::Error::other("over the size limit"))?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn register_keys_are_plain_lowercase_names() {
        assert!(validate_register("kawave.customers.views.v1").is_ok());
        assert!(validate_register("").is_err());
        assert!(validate_register(".hidden").is_err());
        assert!(validate_register("Kawave.Customers").is_err());
        assert!(validate_register("a b").is_err());
        assert!(validate_register(&"a".repeat(121)).is_err());
    }

    #[test]
    fn views_need_an_id_a_name_and_a_layout() {
        let good = json!([{"id": "all", "name": "All", "layout": "table", "filters": []}]);
        assert_eq!(validate_views(&good).unwrap().len(), 1);
        assert!(validate_views(&json!([])).unwrap().is_empty());
        for bad in [
            json!({"id": "all"}),
            json!(["all"]),
            json!([{"id": "", "name": "All", "layout": "table"}]),
            json!([{"id": "all", "name": "  ", "layout": "table"}]),
            json!([{"id": "all", "name": "All", "layout": "calendar"}]),
            json!([
                {"id": "all", "name": "All", "layout": "table"},
                {"id": "all", "name": "Again", "layout": "list"}
            ]),
        ] {
            assert!(validate_views(&bad).is_err(), "{bad}");
        }
        let many: Vec<Value> = (0..=VIEW_SET_MAX_VIEWS)
            .map(|n| json!({"id": n.to_string(), "name": "View", "layout": "table"}))
            .collect();
        assert!(validate_views(&Value::Array(many)).is_err());
        let heavy = json!([{
            "id": "all", "name": "All", "layout": "table",
            "order": "x".repeat(VIEW_SET_MAX_BYTES)
        }]);
        assert!(validate_views(&heavy).is_err());
    }

    #[test]
    fn a_save_names_the_version_it_replaces_or_null_for_a_first_save() {
        let first: ViewSetWrite = serde_json::from_value(json!({
            "register": "kawave.customers.views.v1",
            "scope": "personal",
            "views": [],
            "expected_version": null
        }))
        .unwrap();
        assert_eq!(first.expected_version, None);
        assert_eq!(first.scope, ViewScope::Personal);
        let next: ViewSetWrite = serde_json::from_value(json!({
            "register": "kawave.customers.views.v1",
            "scope": "shared",
            "views": [],
            "expected_version": 3
        }))
        .unwrap();
        assert_eq!(next.expected_version, Some(3));
        assert!(
            serde_json::from_value::<ViewSetWrite>(json!({
                "register": "kawave.customers.views.v1",
                "scope": "everyone",
                "views": []
            }))
            .is_err()
        );
    }

    #[test]
    fn each_register_reads_back_with_its_views_and_version() {
        let mut personal = BTreeMap::new();
        personal.insert(
            "kawave.customers.views.v1".to_owned(),
            ViewSet {
                views: json!([{"id": "all", "name": "All", "layout": "table"}]),
                version: 2,
            },
        );
        let sets = ViewSets {
            personal,
            shared: BTreeMap::new(),
            can_share: false,
        };
        assert_eq!(
            serde_json::to_value(&sets).unwrap(),
            json!({
                "personal": {"kawave.customers.views.v1": {
                    "views": [{"id": "all", "name": "All", "layout": "table"}],
                    "version": 2
                }},
                "shared": {},
                "can_share": false
            })
        );
        assert_eq!(
            serde_json::to_value(ViewSetSaved { version: 0 }).unwrap(),
            json!({"version": 0})
        );
    }
}

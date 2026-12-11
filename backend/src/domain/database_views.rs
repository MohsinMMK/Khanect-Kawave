//! Saved database views (migrations 0103 and 0104): the views a person keeps
//! on a register follow them to any device, and people with `schema_manage`
//! can share views with the whole shop. A set is the whole ordered list of
//! views for one register, with a version. A save names the version it replaces (`null`
//! for a set not saved yet); a save over any other version is refused, so
//! one device never silently overwrites another's change. A version is
//! taken from the server's clock in microseconds (and is always past the
//! one it replaces), so a set that was forgotten and saved again starts past
//! every version it had before: a stale save naming one of them is refused. The server checks
//! each view's id, name and layout and keeps the rest of a view as the
//! screens sent it: filters and sorts in a view are applied by the screens,
//! not the server. A `dashboard` view (register `kawave.dashboards.v1`)
//! also keeps its cards, each checked for shape and place on the 12-column
//! grid. Descriptive only; nothing financial reads them.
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

/// At most this many sets for one person (and as many shared with the
/// shop): about three times the registers the screens have, so a person
/// never meets it, while a script cannot fill the table.
pub const VIEW_SETS_MAX_PER_OWNER: i64 = 200;

/// Registers of the purchasing workspace (purchases, their returns and
/// lines, purchase orders, reorder planning). A cashier never reads these
/// lists, so the views shared on them are not listed to a cashier either.
const PURCHASING_REGISTER_PREFIXES: [&str; 3] = [
    "kawave.purchases.",
    "kawave.purchase-orders.",
    "kawave.reorder-planning.",
];

const REGISTER_MAX_CHARS: usize = 120;
const VIEW_ID_MAX_CHARS: usize = 64;
const VIEW_NAME_MAX_CHARS: usize = 60;
const VIEW_LAYOUTS: [&str; 5] = ["table", "list", "board", "gallery", "dashboard"];

/// At most this many cards on one dashboard.
pub const DASHBOARD_MAX_CARDS: usize = 40;
/// Columns of the dashboard grid: a card's `x + w` never passes it.
pub const DASHBOARD_COLUMNS: u64 = 12;
/// The tallest card, in grid rows.
const DASHBOARD_MAX_HEIGHT: u64 = 12;
/// The lowest row a card may start on.
const DASHBOARD_MAX_ROW: u64 = 999;
const CARD_ID_MAX_CHARS: usize = 64;
const CARD_KIND_MAX_CHARS: usize = 48;
const CARD_PERIOD_MAX_CHARS: usize = 16;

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

/// Whether a register belongs to the purchasing workspace, which a cashier
/// cannot open.
pub fn is_purchasing_register(register: &str) -> bool {
    PURCHASING_REGISTER_PREFIXES
        .iter()
        .any(|prefix| register.starts_with(prefix))
}

/// Every set one person sees. `hide_purchasing` (a cashier) leaves out the
/// shared sets of purchasing registers; a person's own sets are always
/// theirs.
pub async fn list_view_sets(
    pool: &PgPool,
    user_id: &str,
    can_share: bool,
    hide_purchasing: bool,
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
        } else if hide_purchasing && is_purchasing_register(&register) {
            continue;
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
            None => !set_exists(pool, &write.register, owner).await?,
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
        // partial unique index (409), or when its owner already keeps the
        // most sets (400). First saves for one owner take a transaction
        // lock, so saves at once count and insert one after another and
        // never pass the limit together; the count, whether the set is
        // there and the insert come from one statement. The version is the
        // clock in microseconds, so a set forgotten and saved again starts
        // past any version an older reader of the forgotten set still names.
        None => {
            let lock_key = match owner {
                Some(person) => format!("database_view_sets:personal:{person}"),
                None => "database_view_sets:shared".to_string(),
            };
            let mut tx = pool.begin().await?;
            sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
                .bind(&lock_key)
                .execute(&mut *tx)
                .await?;
            let row = sqlx::query(
                "WITH held AS (
                     SELECT count(*) AS sets,
                            bool_or(register = $2::text) AS present
                     FROM database_view_sets
                     WHERE user_id IS NOT DISTINCT FROM $3::text
                 ),
                 inserted AS (
                     INSERT INTO database_view_sets
                         (id, register, user_id, views, updated_by_user_id, version)
                     SELECT $1::text, $2::text, $3::text, $4::jsonb, $5::text,
                            GREATEST(
                                1,
                                (extract(epoch FROM clock_timestamp()) * 1000000)::bigint
                            )
                     WHERE (SELECT sets FROM held) < $6::bigint
                     ON CONFLICT DO NOTHING
                     RETURNING version
                 )
                 SELECT (SELECT sets FROM held) AS sets,
                        COALESCE((SELECT present FROM held), false) AS present,
                        (SELECT version FROM inserted) AS version",
            )
            .bind(new_id())
            .bind(&write.register)
            .bind(owner)
            .bind(&write.views)
            .bind(user_id)
            .bind(VIEW_SETS_MAX_PER_OWNER)
            .fetch_one(&mut *tx)
            .await?;
            tx.commit().await?;
            let sets: i64 = row.try_get("sets")?;
            let present: bool = row.try_get("present")?;
            let inserted: Option<i64> = row.try_get("version")?;
            // A set already there is a change from another device (409);
            // only an owner at the limit with no such set is told so.
            if inserted.is_none() && !present && sets >= VIEW_SETS_MAX_PER_OWNER {
                return Err(too_many_sets());
            }
            inserted
        }
        Some(expected) => {
            sqlx::query_scalar(
                "UPDATE database_view_sets
                 SET views = $3,
                     version = GREATEST(
                         version + 1,
                         (extract(epoch FROM clock_timestamp()) * 1000000)::bigint
                     ),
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

async fn set_exists(pool: &PgPool, register: &str, owner: Option<&str>) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (
            SELECT 1 FROM database_view_sets
            WHERE register = $1 AND user_id IS NOT DISTINCT FROM $2
         )",
    )
    .bind(register)
    .bind(owner)
    .fetch_one(pool)
    .await?)
}

fn too_many_sets() -> AppError {
    AppError::validation(format!(
        "Views are kept on at most {VIEW_SETS_MAX_PER_OWNER} lists. Reset the views of a list you no longer use."
    ))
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
        if layout == "dashboard" {
            validate_cards(view.get("cards"))?;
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

/// A plain lowercase name: letters, figures, `_` and `-`, 1 to `max` long.
fn plain_name(value: Option<&Value>, max: usize) -> bool {
    value.and_then(Value::as_str).is_some_and(|text| {
        !text.is_empty()
            && text.chars().count() <= max
            && text
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '-'))
    })
}

/// A whole number from `min` to `max`.
fn grid_number(value: Option<&Value>, min: u64, max: u64) -> Option<u64> {
    value
        .and_then(Value::as_u64)
        .filter(|number| (min..=max).contains(number))
}

/// A dashboard's cards: a list (empty for a new dashboard) of
/// `{id, kind, w, h, x, y, period?}`, ids unique, each card inside the
/// 12-column grid. The screens decide what a kind shows; the server keeps
/// only its name.
fn validate_cards(cards: Option<&Value>) -> Result<(), AppError> {
    let invalid = || AppError::validation("This dashboard's cards cannot be saved.");
    let list = cards.and_then(Value::as_array).ok_or_else(invalid)?;
    if list.len() > DASHBOARD_MAX_CARDS {
        return Err(AppError::validation(format!(
            "A dashboard holds at most {DASHBOARD_MAX_CARDS} cards."
        )));
    }
    let mut ids: Vec<&str> = Vec::with_capacity(list.len());
    for card in list {
        let card = card.as_object().ok_or_else(invalid)?;
        if card.keys().any(|key| {
            !matches!(
                key.as_str(),
                "id" | "kind" | "w" | "h" | "x" | "y" | "period"
            )
        }) {
            return Err(invalid());
        }
        let id = card.get("id").and_then(Value::as_str).ok_or_else(invalid)?;
        if id.is_empty() || id.chars().count() > CARD_ID_MAX_CHARS || ids.contains(&id) {
            return Err(invalid());
        }
        ids.push(id);
        if !plain_name(card.get("kind"), CARD_KIND_MAX_CHARS) {
            return Err(invalid());
        }
        let w = grid_number(card.get("w"), 1, DASHBOARD_COLUMNS).ok_or_else(invalid)?;
        grid_number(card.get("h"), 1, DASHBOARD_MAX_HEIGHT).ok_or_else(invalid)?;
        let x = grid_number(card.get("x"), 0, DASHBOARD_COLUMNS - 1).ok_or_else(invalid)?;
        grid_number(card.get("y"), 0, DASHBOARD_MAX_ROW).ok_or_else(invalid)?;
        if x + w > DASHBOARD_COLUMNS {
            return Err(invalid());
        }
        match card.get("period") {
            None | Some(Value::Null) => {}
            period if plain_name(period, CARD_PERIOD_MAX_CHARS) => {}
            _ => return Err(invalid()),
        }
    }
    Ok(())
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
    fn purchasing_registers_are_named_by_their_workspace() {
        assert!(is_purchasing_register("kawave.purchases.views.v1"));
        assert!(is_purchasing_register(
            "kawave.purchases.bill-lines.views.v1"
        ));
        assert!(is_purchasing_register("kawave.purchase-orders.views.v1"));
        assert!(is_purchasing_register("kawave.reorder-planning.views.v1"));
        assert!(!is_purchasing_register("kawave.customers.views.v1"));
        assert!(!is_purchasing_register("kawave.suppliers.views.v1"));
        assert!(!is_purchasing_register("kawave.purchasesx.views.v1"));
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
    fn dashboards_keep_cards_inside_the_grid() {
        let card = |extra: Value| {
            let mut card =
                json!({"id": "c1", "kind": "sales_figure", "w": 3, "h": 2, "x": 0, "y": 0});
            for (key, value) in extra.as_object().unwrap() {
                card[key] = value.clone();
            }
            json!([{"id": "overview", "name": "Overview", "layout": "dashboard", "cards": [card]}])
        };
        assert!(validate_views(&card(json!({}))).is_ok());
        assert!(validate_views(&card(json!({"period": "12m", "x": 9}))).is_ok());
        assert!(validate_views(&card(json!({"period": null}))).is_ok());
        let empty = json!([{"id": "new", "name": "Untitled", "layout": "dashboard", "cards": []}]);
        assert!(validate_views(&empty).is_ok());
        for bad in [
            json!({"w": 0}),
            json!({"w": 13}),
            json!({"x": 10, "w": 3}),
            json!({"h": 0}),
            json!({"h": 13}),
            json!({"y": -1}),
            json!({"y": 1.5}),
            json!({"kind": "Sales Figure"}),
            json!({"kind": ""}),
            json!({"id": ""}),
            json!({"period": "Last 12 months"}),
            json!({"colour": "red"}),
        ] {
            assert!(validate_views(&card(bad.clone())).is_err(), "{bad}");
        }
        let no_cards = json!([{"id": "overview", "name": "Overview", "layout": "dashboard"}]);
        assert!(validate_views(&no_cards).is_err());
        let twice = json!([{"id": "o", "name": "O", "layout": "dashboard", "cards": [
            {"id": "c", "kind": "k", "w": 3, "h": 2, "x": 0, "y": 0},
            {"id": "c", "kind": "k", "w": 3, "h": 2, "x": 3, "y": 0}
        ]}]);
        assert!(validate_views(&twice).is_err());
        let many: Vec<Value> = (0..=DASHBOARD_MAX_CARDS)
            .map(|n| json!({"id": n.to_string(), "kind": "k", "w": 3, "h": 2, "x": 0, "y": n}))
            .collect();
        let crowded = json!([{"id": "o", "name": "O", "layout": "dashboard", "cards": many}]);
        assert!(validate_views(&crowded).is_err());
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

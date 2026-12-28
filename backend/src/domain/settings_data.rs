//! Settings › Data reads (owner decision 12 Dec 2026): the activity log over
//! `audit_events`, the history of item and customer imports over their
//! commit rows, and the trash of archived records that can come back. All
//! three only read what other workflows already wrote; nothing here changes
//! a record, and nothing financial reads them.
use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;
use sqlx::{PgPool, Row};

use crate::auth::extract::Role;
use crate::domain::custom_properties::hidden_property_ids;
use crate::error::AppError;

/// Events in one page of the activity log.
pub const ACTIVITY_PAGE_SIZE: i64 = 50;
/// The longest span of shop days the log counts at once.
const ACTIVITY_MAX_DAYS: i64 = 366;
/// Days counted when the request names no span.
const ACTIVITY_DEFAULT_DAYS: i64 = 30;
const ACTIVITY_QUERY_MAX_CHARS: usize = 100;
/// The newest imports listed.
const IMPORT_HISTORY_MAX: i64 = 100;
/// The most archived records of each kind listed.
const TRASH_MAX_PER_KIND: i64 = 200;

pub const ACTIVITY_CATEGORIES: [&str; 5] = ["sales", "stock", "money", "team", "settings"];

/// Which category an audit action belongs to, from the part before its
/// first dot. Anything not named is a setup change.
macro_rules! activity_category_sql {
    () => {
        "CASE
            WHEN split_part(a.action, '.', 1) IN (
                'document', 'sale', 'sales_work', 'quote', 'invoice_draft',
                'invoice_payment_reminder', 'invoice_share_link', 'pos_held_cart',
                'fulfillment', 'party', 'party_note', 'customer_group', 'stay',
                'kitchen_ticket', 'credit_limit', 'khanect'
            ) THEN 'sales'
            WHEN split_part(a.action, '.', 1) IN (
                'inventory_adjustment', 'inventory_transfer', 'inventory_location',
                'stocktake_session', 'purchase_order', 'product', 'product_image',
                'variant', 'variant_lot_settings', 'brand', 'service', 'catalog_category',
                'catalog_import_committed', 'recipe', 'device', 'reorder_policy',
                'item_pricing', 'price_group', 'promotion', 'option_group', 'warranty',
                'warranty_claim', 'lot'
            ) THEN 'stock'
            WHEN split_part(a.action, '.', 1) IN (
                'journal', 'period', 'credit_note', 'cash_session', 'expense', 'tip',
                'payment', 'receipt', 'allocation'
            ) THEN 'money'
            WHEN split_part(a.action, '.', 1) IN (
                'user', 'member', 'staff', 'invite', 'identity', 'team', 'person',
                'profile', 'security', 'setup', 'sign_in', 'step_up', 'job_permissions'
            ) THEN 'team'
            ELSE 'settings'
         END"
    };
}

#[derive(Debug, Default)]
pub struct ActivityFilter {
    pub category: Option<String>,
    pub person: Option<String>,
    pub q: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub cursor: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ActivityEvent {
    pub id: String,
    pub at: DateTime<Utc>,
    pub actor_name: Option<String>,
    pub category: String,
    pub action: String,
    pub summary: String,
    pub entity_kind: String,
    pub entity_id: String,
}

#[derive(Debug, Serialize)]
pub struct DayCount {
    pub date: NaiveDate,
    pub count: i64,
}

#[derive(Debug, Serialize)]
pub struct Person {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct ActivityLog {
    pub events: Vec<ActivityEvent>,
    pub day_counts: Vec<DayCount>,
    pub people: Vec<Person>,
    pub next_cursor: Option<String>,
}

fn unreadable() -> AppError {
    AppError::validation("This request could not be read. Reload and try again.")
}

fn shop_date(value: Option<&str>) -> Result<Option<NaiveDate>, AppError> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(None),
        Some(text) => NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .map(Some)
            .map_err(|_| AppError::validation("Choose dates as YYYY-MM-DD.")),
    }
}

/// A page cursor is `<microseconds since 1970>.<event id>` of the last event
/// on the page before.
pub(crate) fn parse_cursor(
    cursor: Option<&str>,
) -> Result<Option<(DateTime<Utc>, String)>, AppError> {
    let Some(cursor) = cursor.filter(|cursor| !cursor.is_empty()) else {
        return Ok(None);
    };
    let (micros, id) = cursor.split_once('.').ok_or_else(unreadable)?;
    let micros: i64 = micros.parse().map_err(|_| unreadable())?;
    let at = DateTime::<Utc>::from_timestamp_micros(micros).ok_or_else(unreadable)?;
    if id.is_empty() || id.len() > 128 {
        return Err(unreadable());
    }
    Ok(Some((at, id.to_owned())))
}

fn cursor_for(event: &ActivityEvent) -> String {
    format!("{}.{}", event.at.timestamp_micros(), event.id)
}

/// A plain sentence for an action. The screens may word known actions in
/// the reader's language from `action`; this is the fallback they show.
pub fn activity_summary(action: &str) -> String {
    let known = match action {
        "sale.post" | "document.post" => Some("Posted a document"),
        "document.correct" => Some("Corrected an invoice"),
        "sales_work.create" => Some("Started a quote or order"),
        "sales_work.issue" => Some("Sent a quote"),
        "quote.approve" => Some("Quote approved"),
        "quote.decline" => Some("Quote declined"),
        "quote.revise" => Some("Revised a quote"),
        "invoice_payment_reminder.create" => Some("Sent a payment reminder"),
        "invoice_share_link.create" => Some("Shared an invoice link"),
        "party.create" => Some("Added a customer or supplier"),
        "party.update" => Some("Changed a customer or supplier"),
        "party.archive" => Some("Moved a customer or supplier to the trash"),
        "party.restore" => Some("Restored a customer or supplier"),
        "party.import" => Some("Imported a customer or supplier"),
        "product.create" | "variant.create" => Some("Added an item"),
        "product.update" | "variant.update" => Some("Changed an item"),
        "catalog_import_committed" => Some("Imported items"),
        "inventory_adjustment.post" => Some("Adjusted stock"),
        "purchase_order.create" => Some("Started a purchase order"),
        "purchase_order.receive" => Some("Received a purchase order"),
        "period.close" => Some("Closed a period"),
        "journal.post" => Some("Posted a journal"),
        "credit_note.create" => Some("Issued a credit note"),
        "user.create" | "invite.create" | "team.invite" => Some("Invited a person"),
        "staff.permissions_update" => Some("Changed a person's permissions"),
        "job_permissions.update" => Some("Changed what each job can do"),
        "job_permissions.reset" => Some("Reset what each job can do"),
        "settings.patch" | "settings.update" => Some("Changed shop settings"),
        "custom_property.create" => Some("Added a custom field"),
        "custom_property.update" => Some("Changed a custom field"),
        "custom_property.archive" => Some("Moved a custom field to the trash"),
        "custom_property.restore" => Some("Restored a custom field"),
        "agent.create" => Some("Added an agent"),
        "agent.update" => Some("Changed an agent"),
        "agent.archive" => Some("Moved an agent to the trash"),
        "agent.restore" => Some("Restored an agent"),
        "agent_settings.update" => Some("Changed agent settings"),
        "ai_settings.update" => Some("Changed AI settings"),
        "ai_request.create" => Some("Asked to pay for AI questions"),
        "ai_request.cancel" => Some("Cancelled a request for AI questions"),
        "ai_key.save" => Some("Saved an AI key"),
        "ai_key.check" => Some("Checked the AI key"),
        "ai_key.remove" => Some("Removed the AI key"),
        "agent_chats.clear" => Some("Cleared every saved agent chat"),
        "integration_app.create" => Some("Added an app or API key"),
        "integration_app.update" => Some("Changed an app or API key"),
        "integration_app.new_secret" => Some("Made a new secret for an app or API key"),
        "integration_app.remove" => Some("Removed an app or API key"),
        "integration_app.allow" => Some("Allowed an app to connect"),
        "webhook.create" => Some("Added a webhook"),
        "webhook.update" => Some("Changed a webhook"),
        "webhook.turn_on" => Some("Turned on a webhook"),
        "webhook.turn_off" => Some("Turned off a webhook"),
        "webhook.new_secret" => Some("Made a new signing secret for a webhook"),
        "webhook.remove" => Some("Removed a webhook"),
        "incoming_hook.create" => Some("Added an incoming address"),
        "incoming_hook.update" => Some("Changed an incoming address"),
        "incoming_hook.turn_on" => Some("Turned on an incoming address"),
        "incoming_hook.turn_off" => Some("Turned off an incoming address"),
        "incoming_hook.new_address" => Some("Made a new incoming address"),
        "incoming_hook.remove" => Some("Removed an incoming address"),
        _ => None,
    };
    if let Some(known) = known {
        return known.to_owned();
    }
    let words = action.replace(['.', '_'], " ");
    let mut chars = words.trim().chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// One page of the shop's activity, newest first, with how many events fell
/// on each shop day of the span and the people to filter by. `from` and
/// `to` are shop dates (both included); without them the span is the last
/// 30 shop days for the counts and all time for the events.
pub async fn activity_log(pool: &PgPool, filter: ActivityFilter) -> Result<ActivityLog, AppError> {
    let category = filter
        .category
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if category.is_some_and(|value| !ACTIVITY_CATEGORIES.contains(&value)) {
        return Err(AppError::validation("Choose one of the categories."));
    }
    let person = filter
        .person
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let q = filter
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if q.is_some_and(|value| value.chars().count() > ACTIVITY_QUERY_MAX_CHARS) {
        return Err(AppError::validation(format!(
            "Search with at most {ACTIVITY_QUERY_MAX_CHARS} characters."
        )));
    }
    let pattern = q.map(|value| {
        let escaped = value
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        format!("%{escaped}%")
    });
    let from = shop_date(filter.from.as_deref())?;
    let to = shop_date(filter.to.as_deref())?;
    if let (Some(from), Some(to)) = (from, to) {
        if to < from {
            return Err(AppError::validation(
                "The end date is before the start date.",
            ));
        }
        if (to - from).num_days() >= ACTIVITY_MAX_DAYS {
            return Err(AppError::validation(format!(
                "Choose at most {ACTIVITY_MAX_DAYS} days."
            )));
        }
    }
    let cursor = parse_cursor(filter.cursor.as_deref())?;
    let rows = sqlx::query(concat!(
        "SELECT a.id, a.occurred_at, a.action, a.entity_type, a.entity_id,
                CASE WHEN u.id IS NULL THEN a.actor_snapshot ->> 'username'
                     ELSE ",
        crate::staff_name_sql!("u."),
        " END AS actor_name, ",
        activity_category_sql!(),
        " AS category
         FROM audit_events a
         LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE ($1::text IS NULL OR ",
        activity_category_sql!(),
        " = $1)
           AND ($2::text IS NULL OR a.actor_user_id = $2)
           AND ($3::text IS NULL OR a.action ILIKE $3 OR a.entity_id ILIKE $3
                OR u.username ILIKE $3
                OR (u.id IS NOT NULL AND ",
        crate::staff_name_sql!("u."),
        " ILIKE $3))
           AND ($4::date IS NULL
                OR a.occurred_at >= ($4::date)::timestamp AT TIME ZONE business_time_zone())
           AND ($5::date IS NULL
                OR a.occurred_at < ($5::date + 1)::timestamp AT TIME ZONE business_time_zone())
           AND ($6::timestamptz IS NULL OR (a.occurred_at, a.id) < ($6, $7::text))
         ORDER BY a.occurred_at DESC, a.id DESC
         LIMIT $8"
    ))
    .bind(category)
    .bind(person)
    .bind(&pattern)
    .bind(from)
    .bind(to)
    .bind(cursor.as_ref().map(|(at, _)| *at))
    .bind(cursor.as_ref().map(|(_, id)| id.as_str()))
    .bind(ACTIVITY_PAGE_SIZE + 1)
    .fetch_all(pool)
    .await?;
    let mut events = Vec::with_capacity(rows.len());
    for row in rows {
        let action: String = row.try_get("action")?;
        events.push(ActivityEvent {
            id: row.try_get("id")?,
            at: row.try_get("occurred_at")?,
            actor_name: row.try_get("actor_name")?,
            category: row.try_get("category")?,
            summary: activity_summary(&action),
            action,
            entity_kind: row.try_get("entity_type")?,
            entity_id: row.try_get("entity_id")?,
        });
    }
    let next_cursor = if events.len() as i64 > ACTIVITY_PAGE_SIZE {
        events.truncate(ACTIVITY_PAGE_SIZE as usize);
        events.last().map(cursor_for)
    } else {
        None
    };
    let day_rows: Vec<(NaiveDate, i64)> = sqlx::query_as(concat!(
        "WITH span AS (
            SELECT COALESCE($4::date, COALESCE($5::date, (now() AT TIME ZONE business_time_zone())::date) - ($6::int - 1)) AS first_day,
                   COALESCE($5::date, (now() AT TIME ZONE business_time_zone())::date) AS last_day
         )
         SELECT (a.occurred_at AT TIME ZONE business_time_zone())::date AS day, count(*)
         FROM audit_events a
         LEFT JOIN users u ON u.id = a.actor_user_id
         CROSS JOIN span
         WHERE a.occurred_at >= span.first_day::timestamp AT TIME ZONE business_time_zone()
           AND a.occurred_at < (span.last_day + 1)::timestamp AT TIME ZONE business_time_zone()
           AND ($1::text IS NULL OR ",
        activity_category_sql!(),
        " = $1)
           AND ($2::text IS NULL OR a.actor_user_id = $2)
           AND ($3::text IS NULL OR a.action ILIKE $3 OR a.entity_id ILIKE $3
                OR u.username ILIKE $3
                OR (u.id IS NOT NULL AND ",
        crate::staff_name_sql!("u."),
        " ILIKE $3))
         GROUP BY 1
         ORDER BY 1"
    ))
    .bind(category)
    .bind(person)
    .bind(&pattern)
    .bind(from)
    .bind(to)
    .bind(ACTIVITY_DEFAULT_DAYS as i32)
    .fetch_all(pool)
    .await?;
    let people: Vec<(String, String)> = sqlx::query_as(concat!(
        "SELECT u.id, ",
        crate::staff_name_sql!("u."),
        " AS name FROM users u ORDER BY 2, 1"
    ))
    .fetch_all(pool)
    .await?;
    Ok(ActivityLog {
        events,
        day_counts: day_rows
            .into_iter()
            .map(|(date, count)| DayCount { date, count })
            .collect(),
        people: people
            .into_iter()
            .map(|(id, name)| Person { id, name })
            .collect(),
        next_cursor,
    })
}

#[derive(Debug, Serialize)]
pub struct ImportRecord {
    pub id: String,
    /// `items`, `customers` or `suppliers`.
    pub kind: String,
    pub at: DateTime<Utc>,
    pub by_name: Option<String>,
    pub rows: i64,
    /// Always `done`: an import is kept only once all its rows went in.
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct ImportHistory {
    pub imports: Vec<ImportRecord>,
}

/// The newest item, customer and supplier imports. A customer import that
/// only added suppliers is listed as suppliers.
pub async fn import_history(pool: &PgPool) -> Result<ImportHistory, AppError> {
    let rows = sqlx::query(
        "SELECT * FROM (
            SELECT md5('catalog:' || c.actor_user_id || ':' || c.idempotency_key) AS id,
                   'items' AS kind, c.created_at AS at, c.actor_user_id,
                   COALESCE((c.result ->> 'imported_rows')::bigint, 0) AS rows
            FROM catalog_import_commits c
            UNION ALL
            SELECT md5('party:' || c.actor_user_id || ':' || c.idempotency_key),
                   CASE WHEN EXISTS (
                            SELECT 1 FROM audit_events a JOIN parties p ON p.id = a.entity_id
                            WHERE a.entity_type = 'party' AND a.action = 'party.import'
                              AND a.actor_user_id = c.actor_user_id
                              AND a.payload ->> 'import_key' = c.idempotency_key
                        ) AND NOT EXISTS (
                            SELECT 1 FROM audit_events a JOIN parties p ON p.id = a.entity_id
                            WHERE a.entity_type = 'party' AND a.action = 'party.import'
                              AND a.actor_user_id = c.actor_user_id
                              AND a.payload ->> 'import_key' = c.idempotency_key
                              AND p.is_customer
                        ) THEN 'suppliers' ELSE 'customers' END,
                   c.created_at, c.actor_user_id,
                   COALESCE((c.result ->> 'parties_created')::bigint, 0)
            FROM party_import_commits c
         ) i
         ORDER BY i.at DESC, i.id
         LIMIT $1",
    )
    .bind(IMPORT_HISTORY_MAX)
    .fetch_all(pool)
    .await?;
    let names = staff_names(pool).await?;
    let mut imports = Vec::with_capacity(rows.len());
    for row in rows {
        let actor: String = row.try_get("actor_user_id")?;
        imports.push(ImportRecord {
            id: row.try_get("id")?,
            kind: row.try_get("kind")?,
            at: row.try_get("at")?,
            by_name: names.get(&actor).cloned(),
            rows: row.try_get("rows")?,
            status: "done".to_owned(),
        });
    }
    Ok(ImportHistory { imports })
}

async fn staff_names(
    pool: &PgPool,
) -> Result<std::collections::BTreeMap<String, String>, AppError> {
    let rows: Vec<(String, String)> = sqlx::query_as(concat!(
        "SELECT u.id, ",
        crate::staff_name_sql!("u."),
        " FROM users u"
    ))
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().collect())
}

#[derive(Debug, Serialize)]
pub struct TrashItem {
    /// `customer`, `supplier`, `custom_field` or `agent`.
    pub kind: String,
    pub id: String,
    pub name: String,
    pub archived_at: Option<DateTime<Utc>>,
    pub archived_by_name: Option<String>,
    /// The `expected_version` a custom field's or agent's restore needs;
    /// `null` for customers and suppliers, whose restore takes no body.
    pub version: Option<i32>,
}

#[derive(Debug, Serialize)]
pub struct Trash {
    pub items: Vec<TrashItem>,
}

/// Archived records that can come back, newest first: customers and
/// suppliers (a party that is both is listed as a customer), custom fields
/// and agents. Posted documents are never archived, so never here. A custom
/// field hidden from this role is left out.
pub async fn trash(pool: &PgPool, role: Role) -> Result<Trash, AppError> {
    let hidden = hidden_property_ids(pool, role).await?;
    let rows = sqlx::query(
        "SELECT * FROM (
            (SELECT CASE WHEN p.is_customer THEN 'customer' ELSE 'supplier' END AS kind,
                    p.id, p.display_name AS name, archived.occurred_at AS archived_at,
                    archived.actor_user_id AS archived_by, NULL::integer AS version
             FROM parties p
             LEFT JOIN LATERAL (
                 SELECT a.occurred_at, a.actor_user_id FROM audit_events a
                 WHERE a.entity_type = 'party' AND a.entity_id = p.id
                   AND a.action = 'party.archive'
                 ORDER BY a.occurred_at DESC, a.id DESC LIMIT 1
             ) archived ON TRUE
             WHERE NOT p.is_active
             ORDER BY archived.occurred_at DESC NULLS LAST, p.id
             LIMIT $1)
            UNION ALL
            (SELECT 'custom_field', c.id, c.name, c.archived_at, c.archived_by_user_id, c.version
             FROM custom_properties c
             WHERE c.archived_at IS NOT NULL
             ORDER BY c.archived_at DESC, c.id
             LIMIT $1)
            UNION ALL
            (SELECT 'agent', g.id, g.name, g.archived_at, g.archived_by_user_id, g.version
             FROM agents g
             WHERE g.archived_at IS NOT NULL
             ORDER BY g.archived_at DESC, g.id
             LIMIT $1)
         ) t
         ORDER BY t.archived_at DESC NULLS LAST, t.kind, t.id",
    )
    .bind(TRASH_MAX_PER_KIND)
    .fetch_all(pool)
    .await?;
    let names = staff_names(pool).await?;
    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let kind: String = row.try_get("kind")?;
        let id: String = row.try_get("id")?;
        if kind == "custom_field" && hidden.contains(&id) {
            continue;
        }
        let by: Option<String> = row.try_get("archived_by")?;
        items.push(TrashItem {
            kind,
            id,
            name: row.try_get("name")?,
            archived_at: row.try_get("archived_at")?,
            archived_by_name: by.and_then(|by| names.get(&by).cloned()),
            version: row.try_get("version")?,
        });
    }
    Ok(Trash { items })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summaries_name_known_actions_and_word_the_rest() {
        assert_eq!(
            activity_summary("party.archive"),
            "Moved a customer or supplier to the trash"
        );
        assert_eq!(
            activity_summary("dining_table.create"),
            "Dining table create"
        );
        assert_eq!(activity_summary(""), "");
    }

    #[test]
    fn cursors_round_trip_and_bad_ones_are_refused() {
        let event = ActivityEvent {
            id: "evt-1".into(),
            at: DateTime::<Utc>::from_timestamp_micros(1_765_500_000_123_456).unwrap(),
            actor_name: None,
            category: "sales".into(),
            action: "sale.post".into(),
            summary: String::new(),
            entity_kind: "document".into(),
            entity_id: "d1".into(),
        };
        let cursor = cursor_for(&event);
        assert_eq!(
            parse_cursor(Some(&cursor)).unwrap(),
            Some((event.at, "evt-1".to_owned()))
        );
        assert_eq!(parse_cursor(None).unwrap(), None);
        for bad in ["x", "12", "abc.def", "1."] {
            assert!(parse_cursor(Some(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn dates_are_shop_days() {
        assert_eq!(
            shop_date(Some("2026-12-01")).unwrap(),
            NaiveDate::from_ymd_opt(2026, 12, 1)
        );
        assert_eq!(shop_date(Some(" ")).unwrap(), None);
        assert!(shop_date(Some("01/12/2026")).is_err());
    }
}

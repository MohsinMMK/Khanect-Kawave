//! Where a shop's events are sent and how each one went. Read and changed
//! through the shop's own connection, always naming the shop.
use axum::http::{HeaderName, HeaderValue};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::PgConnection;

use super::apps::checked_name;
use super::events::{self, Event};
use super::{Integrations, may_have_sql, signing};
use crate::error::AppError;

const MOST_ENDPOINTS: i64 = 30;
const MOST_HEADERS: usize = 5;
const OVERLAP: &str = "24 hours";
/// Deliveries the page shows for one address.
const SHOWN: i64 = 50;

/// An address as Settings shows it. Header values and the signing secret
/// are never read back.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub(crate) struct EndpointRow {
    pub(crate) endpoint_id: String,
    /// The connected app that asked for it, when one did.
    pub(crate) app_name: Option<String>,
    pub(crate) name: String,
    pub(crate) url: String,
    pub(crate) events: Vec<String>,
    pub(crate) header_names: Vec<String>,
    /// `on`, `off`, or `stopped` when Kawave stopped it.
    pub(crate) status: String,
    pub(crate) stopped_reason: Option<String>,
    pub(crate) failing_since: Option<DateTime<Utc>>,
    pub(crate) last_success_at: Option<DateTime<Utc>>,
    pub(crate) previous_ends_at: Option<DateTime<Utc>>,
    pub(crate) created_at: DateTime<Utc>,
}

const COLUMNS: &str = "e.endpoint_id,
    (SELECT a.name FROM kawave_control.integration_apps a WHERE a.app_id = e.app_id) AS app_name,
    e.name, e.url, e.events, e.header_names, e.status, e.stopped_reason, e.failing_since,
    e.last_success_at,
    CASE WHEN e.previous_ends_at > clock_timestamp() THEN e.previous_ends_at END
        AS previous_ends_at,
    e.created_at";

/// A fixed header to send. A missing value keeps the one saved before.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct HeaderWrite {
    name: String,
    value: Option<String>,
}

pub(crate) struct NewEndpoint {
    pub(crate) name: String,
    pub(crate) url: String,
    pub(crate) events: Vec<Event>,
    pub(crate) headers: Vec<HeaderWrite>,
}

fn gone() -> AppError {
    AppError::not_found("This webhook was not found. It may have been removed.")
}

fn names(events: &[Event]) -> Vec<&'static str> {
    events.iter().map(|event| event.as_str()).collect()
}

/// Headers the request itself decides, or that change where it goes.
fn kept_for_kawave(name: &str) -> bool {
    matches!(
        name,
        "host"
            | "content-length"
            | "content-type"
            | "content-encoding"
            | "transfer-encoding"
            | "connection"
            | "upgrade"
            | "te"
            | "trailer"
            | "expect"
            | "keep-alive"
            | "user-agent"
            | "accept-encoding"
            | "proxy-authorization"
            | "proxy-connection"
            | "forwarded"
    ) || name.starts_with("webhook-")
        || name.starts_with("x-forwarded-")
}

type Header = (String, String);

/// The headers to send, with kept values filled in from `saved`.
fn checked_headers(wanted: &[HeaderWrite], saved: &[Header]) -> Result<Vec<Header>, AppError> {
    if wanted.len() > MOST_HEADERS {
        return Err(AppError::validation("Add 5 headers or fewer."));
    }
    let mut headers: Vec<Header> = Vec::new();
    for header in wanted {
        let name = header.name.trim();
        let parsed = HeaderName::from_bytes(name.as_bytes())
            .ok()
            .filter(|name| name.as_str().len() <= 100)
            .ok_or_else(|| {
                AppError::validation("A header name can have letters, numbers and dashes only.")
            })?;
        let lower = parsed.as_str();
        if kept_for_kawave(lower) {
            return Err(AppError::validation(format!(
                "The header {name} is set by Kawave. Choose another."
            )));
        }
        if headers
            .iter()
            .any(|(known, _)| known.eq_ignore_ascii_case(lower))
        {
            return Err(AppError::validation(format!(
                "The header {name} is there twice."
            )));
        }
        let value = match &header.value {
            Some(value) => value.trim().to_string(),
            None => saved
                .iter()
                .find(|(known, _)| known.eq_ignore_ascii_case(lower))
                .map(|(_, value)| value.clone())
                .ok_or_else(|| {
                    AppError::validation(format!("Enter a value for the header {name}."))
                })?,
        };
        if value.is_empty() || value.len() > 2000 || HeaderValue::from_str(&value).is_err() {
            return Err(AppError::validation(format!(
                "The value of the header {name} is empty, too long or has a character it cannot have."
            )));
        }
        headers.push((name.to_string(), value));
    }
    Ok(headers)
}

fn secret_of(endpoint_id: &str) -> String {
    format!("{endpoint_id}:secret")
}

fn headers_of(endpoint_id: &str) -> String {
    format!("{endpoint_id}:headers")
}

fn seal_headers(
    held: &Integrations,
    business_id: &str,
    endpoint_id: &str,
    headers: &[Header],
) -> Result<Option<String>, AppError> {
    if headers.is_empty() {
        return Ok(None);
    }
    let text = serde_json::to_string(headers).map_err(|_| AppError::internal())?;
    held.seal(business_id, &headers_of(endpoint_id), &text)
        .map(Some)
}

/// What one try needs besides the body: opened only while sending.
pub(crate) struct Opened {
    pub(crate) secrets: Vec<String>,
    pub(crate) headers: Vec<Header>,
}

pub(crate) fn open(
    held: &Integrations,
    business_id: &str,
    endpoint_id: &str,
    sealed_secret: &str,
    sealed_previous: Option<&str>,
    sealed_headers: Option<&str>,
) -> Result<Opened, AppError> {
    let record = secret_of(endpoint_id);
    let mut secrets = vec![held.open(business_id, &record, sealed_secret)?];
    if let Some(sealed) = sealed_previous {
        secrets.push(held.open(business_id, &record, sealed)?);
    }
    Ok(Opened {
        secrets,
        headers: open_headers(held, business_id, endpoint_id, sealed_headers)?,
    })
}

fn open_headers(
    held: &Integrations,
    business_id: &str,
    endpoint_id: &str,
    sealed: Option<&str>,
) -> Result<Vec<Header>, AppError> {
    let Some(sealed) = sealed else {
        return Ok(Vec::new());
    };
    let text = held.open(business_id, &headers_of(endpoint_id), sealed)?;
    serde_json::from_str(&text).map_err(|_| AppError::internal())
}

pub(crate) async fn list(
    conn: &mut PgConnection,
    business_id: &str,
    app_id: Option<&str>,
) -> Result<Vec<EndpointRow>, AppError> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLUMNS} FROM kawave_control.webhook_endpoints e
          WHERE e.business_id = $1 AND ($2::text IS NULL OR e.app_id = $2)
          ORDER BY e.created_at DESC, e.endpoint_id"
    )))
    .bind(business_id)
    .bind(app_id)
    .fetch_all(conn)
    .await?)
}

pub(crate) async fn read(
    conn: &mut PgConnection,
    business_id: &str,
    endpoint_id: &str,
) -> Result<EndpointRow, AppError> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLUMNS} FROM kawave_control.webhook_endpoints e
          WHERE e.business_id = $1 AND e.endpoint_id = $2"
    )))
    .bind(business_id)
    .bind(endpoint_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(gone)
}

/// Who adds an address: the owner, or an app with `webhooks.manage`.
pub(crate) enum By<'a> {
    Owner(&'a str),
    App { id: &'a str, name: &'a str },
}

async fn audit(
    conn: &mut PgConnection,
    by: &By<'_>,
    action: &str,
    endpoint_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    let user = match by {
        By::Owner(user) => Some(*user),
        By::App { id, name } => {
            crate::domain::party::name_the_app(conn, id, name).await?;
            None
        }
    };
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'webhook', $4, $5)",
    )
    .bind(crate::ids::new_id())
    .bind(user)
    .bind(action)
    .bind(endpoint_id)
    .bind(payload)
    .execute(conn)
    .await?;
    Ok(())
}

/// The host alone: an address may carry the receiver's own secret.
fn host(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_default()
}

/// Add an address. Its signing secret is in the answer and nowhere else.
pub(crate) async fn create(
    conn: &mut PgConnection,
    held: &Integrations,
    business_id: &str,
    by: By<'_>,
    new: &NewEndpoint,
) -> Result<(EndpointRow, String), AppError> {
    let name = checked_name(&new.name)?;
    let url = held.reach().checked(&new.url)?;
    let headers = checked_headers(&new.headers, &[])?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('integration-webhooks:' || $1))")
        .bind(business_id)
        .execute(&mut *conn)
        .await?;
    let live: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.webhook_endpoints WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_one(&mut *conn)
    .await?;
    if live >= MOST_ENDPOINTS {
        return Err(AppError::conflict(
            "This shop has 30 webhooks, the most there can be. Remove one you no longer use.",
        ));
    }
    let endpoint_id = format!("whk_{}", uuid::Uuid::new_v4().simple());
    let secret = signing::new_secret();
    let (app_id, user_id) = match &by {
        By::Owner(user) => (None, *user),
        By::App { id, .. } => (Some(*id), *id),
    };
    sqlx::query(
        "INSERT INTO kawave_control.webhook_endpoints
             (endpoint_id, business_id, app_id, name, url, events, sealed_secret, sealed_headers,
              header_names, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(&endpoint_id)
    .bind(business_id)
    .bind(app_id)
    .bind(&name)
    .bind(url.as_str())
    .bind(names(&new.events))
    .bind(held.seal(business_id, &secret_of(&endpoint_id), &secret)?)
    .bind(seal_headers(held, business_id, &endpoint_id, &headers)?)
    .bind(headers.iter().map(|(name, _)| name).collect::<Vec<_>>())
    .bind(user_id)
    .execute(&mut *conn)
    .await?;
    audit(
        conn,
        &by,
        "webhook.create",
        &endpoint_id,
        json!({ "name": name, "host": host(url.as_str()), "events": names(&new.events) }),
    )
    .await?;
    Ok((read(conn, business_id, &endpoint_id).await?, secret))
}

/// What the owner changed. A missing part stays as it is.
pub(crate) struct Change {
    pub(crate) name: String,
    pub(crate) url: String,
    pub(crate) events: Vec<Event>,
    pub(crate) headers: Option<Vec<HeaderWrite>>,
}

impl Change {
    /// Whether it sends more than before, or somewhere else.
    pub(crate) fn gives_more(&self, before: &EndpointRow) -> bool {
        self.url.trim() != before.url
            || self.headers.is_some()
            || self
                .events
                .iter()
                .any(|event| !before.events.iter().any(|known| known == event.as_str()))
    }
}

pub(crate) async fn lock(
    conn: &mut PgConnection,
    business_id: &str,
    endpoint_id: &str,
) -> Result<EndpointRow, AppError> {
    sqlx::query(
        "SELECT 1 FROM kawave_control.webhook_endpoints
          WHERE business_id = $1 AND endpoint_id = $2 FOR UPDATE",
    )
    .bind(business_id)
    .bind(endpoint_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(gone)?;
    read(conn, business_id, endpoint_id).await
}

pub(crate) async fn update(
    conn: &mut PgConnection,
    held: &Integrations,
    business_id: &str,
    user_id: &str,
    before: &EndpointRow,
    change: &Change,
) -> Result<EndpointRow, AppError> {
    let endpoint_id = before.endpoint_id.as_str();
    let name = checked_name(&change.name)?;
    let url = held.reach().checked(&change.url)?;
    sqlx::query(
        "UPDATE kawave_control.webhook_endpoints
            SET name = $3, url = $4, events = $5, updated_at = clock_timestamp()
          WHERE business_id = $1 AND endpoint_id = $2",
    )
    .bind(business_id)
    .bind(endpoint_id)
    .bind(&name)
    .bind(url.as_str())
    .bind(names(&change.events))
    .execute(&mut *conn)
    .await?;
    if let Some(wanted) = &change.headers {
        let sealed: Option<String> = sqlx::query_scalar(
            "SELECT sealed_headers FROM kawave_control.webhook_endpoints
              WHERE business_id = $1 AND endpoint_id = $2",
        )
        .bind(business_id)
        .bind(endpoint_id)
        .fetch_one(&mut *conn)
        .await?;
        let saved = open_headers(held, business_id, endpoint_id, sealed.as_deref())?;
        let headers = checked_headers(wanted, &saved)?;
        sqlx::query(
            "UPDATE kawave_control.webhook_endpoints SET sealed_headers = $3, header_names = $4
              WHERE business_id = $1 AND endpoint_id = $2",
        )
        .bind(business_id)
        .bind(endpoint_id)
        .bind(seal_headers(held, business_id, endpoint_id, &headers)?)
        .bind(headers.iter().map(|(name, _)| name).collect::<Vec<_>>())
        .execute(&mut *conn)
        .await?;
    }
    audit(
        conn,
        &By::Owner(user_id),
        "webhook.update",
        endpoint_id,
        json!({
            "before": { "name": before.name, "host": host(&before.url), "events": before.events },
            "after": { "name": name, "host": host(url.as_str()), "events": names(&change.events) },
        }),
    )
    .await?;
    read(conn, business_id, endpoint_id).await
}

/// Turn an address on or off. Either way what was still waiting is dropped:
/// turning it on again next month must not send this month's news.
pub(crate) async fn switch(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    endpoint_id: &str,
    on: bool,
) -> Result<EndpointRow, AppError> {
    let before = lock(conn, business_id, endpoint_id).await?;
    if (before.status == "on") == on {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE kawave_control.webhook_endpoints
            SET status = $3, stopped_reason = NULL, failing_since = NULL,
                updated_at = clock_timestamp()
          WHERE business_id = $1 AND endpoint_id = $2",
    )
    .bind(business_id)
    .bind(endpoint_id)
    .bind(if on { "on" } else { "off" })
    .execute(&mut *conn)
    .await?;
    drop_waiting(conn, endpoint_id, "turned_off").await?;
    audit(
        conn,
        &By::Owner(user_id),
        if on {
            "webhook.turn_on"
        } else {
            "webhook.turn_off"
        },
        endpoint_id,
        json!({ "name": before.name }),
    )
    .await?;
    read(conn, business_id, endpoint_id).await
}

/// End what waits for an address, and what a server that stopped left behind.
pub(crate) async fn drop_waiting(
    conn: &mut PgConnection,
    endpoint_id: &str,
    problem: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.webhook_deliveries
            SET status = 'failed', problem = $2, leased_until = NULL, leased_by = NULL
          WHERE endpoint_id = $1
            AND (status = 'waiting'
                 OR (status = 'sending' AND leased_until <= clock_timestamp()))",
    )
    .bind(endpoint_id)
    .bind(problem)
    .execute(conn)
    .await?;
    Ok(())
}

/// End what waits for an app's address and the app may no longer read: at
/// once when its access changes, and from time to time for one that expired.
pub(crate) async fn end_unreadable(
    conn: &mut PgConnection,
    app_id: Option<&str>,
) -> Result<(), AppError> {
    sqlx::query(concat!(
        "UPDATE kawave_control.webhook_deliveries d
            SET status = 'failed', problem = 'no_access'
           FROM kawave_control.webhook_endpoints e, kawave_control.integration_events v
          WHERE d.status = 'waiting' AND e.endpoint_id = d.endpoint_id
            AND v.event_id = d.event_id AND ($1::text IS NULL OR e.app_id = $1) AND NOT ",
        may_have_sql!("v.event_type", "$2")
    ))
    .bind(app_id)
    .bind(Event::opening())
    .execute(conn)
    .await?;
    Ok(())
}

/// A new signing secret. The earlier one signs as well for a day when the
/// owner needs time to change it at the receiver.
pub(crate) async fn replace_secret(
    conn: &mut PgConnection,
    held: &Integrations,
    business_id: &str,
    user_id: &str,
    endpoint_id: &str,
    keep_earlier: bool,
) -> Result<(EndpointRow, String), AppError> {
    lock(conn, business_id, endpoint_id).await?;
    let secret = signing::new_secret();
    sqlx::query(
        "UPDATE kawave_control.webhook_endpoints
            SET sealed_previous = CASE WHEN $4 THEN sealed_secret END,
                previous_ends_at = CASE WHEN $4 THEN clock_timestamp() + $5::text::interval END,
                sealed_secret = $3, updated_at = clock_timestamp()
          WHERE business_id = $1 AND endpoint_id = $2",
    )
    .bind(business_id)
    .bind(endpoint_id)
    .bind(held.seal(business_id, &secret_of(endpoint_id), &secret)?)
    .bind(keep_earlier)
    .bind(OVERLAP)
    .execute(&mut *conn)
    .await?;
    audit(
        conn,
        &By::Owner(user_id),
        "webhook.new_secret",
        endpoint_id,
        json!({ "keep_earlier": keep_earlier }),
    )
    .await?;
    Ok((read(conn, business_id, endpoint_id).await?, secret))
}

/// Remove an address and its history. An app removes only its own.
pub(crate) async fn remove(
    conn: &mut PgConnection,
    business_id: &str,
    by: By<'_>,
    endpoint_id: &str,
) -> Result<(), AppError> {
    let app_id = match &by {
        By::Owner(_) => None,
        By::App { id, .. } => Some(*id),
    };
    let name: Option<String> = sqlx::query_scalar(
        "DELETE FROM kawave_control.webhook_endpoints
          WHERE business_id = $1 AND endpoint_id = $2 AND ($3::text IS NULL OR app_id = $3)
          RETURNING name",
    )
    .bind(business_id)
    .bind(endpoint_id)
    .bind(app_id)
    .fetch_optional(&mut *conn)
    .await?;
    let name = name.ok_or_else(gone)?;
    audit(
        conn,
        &by,
        "webhook.remove",
        endpoint_id,
        json!({ "name": name }),
    )
    .await
}

// ---- deliveries ----

#[derive(Debug, Serialize, sqlx::FromRow)]
pub(crate) struct DeliveryRow {
    delivery_id: String,
    event_id: String,
    event_type: String,
    /// `waiting`, `sending`, `sent` or `failed`.
    status: String,
    attempts: i32,
    next_try_at: Option<DateTime<Utc>>,
    last_tried_at: Option<DateTime<Utc>>,
    response_status: Option<i32>,
    problem: Option<String>,
    duration_ms: Option<i32>,
    created_at: DateTime<Utc>,
}

const DELIVERY_COLUMNS: &str = "d.delivery_id, d.event_id, v.event_type, d.status, d.attempts,
    CASE WHEN d.status = 'waiting' THEN d.next_try_at END AS next_try_at,
    d.last_tried_at, d.response_status, d.problem, d.duration_ms, d.created_at";

pub(crate) async fn deliveries(
    conn: &mut PgConnection,
    business_id: &str,
    endpoint_id: &str,
) -> Result<Vec<DeliveryRow>, AppError> {
    read(conn, business_id, endpoint_id).await?;
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {DELIVERY_COLUMNS} FROM kawave_control.webhook_deliveries d
           JOIN kawave_control.integration_events v ON v.event_id = d.event_id
          WHERE d.business_id = $1 AND d.endpoint_id = $2
          ORDER BY d.created_at DESC, d.delivery_id LIMIT {SHOWN}"
    )))
    .bind(business_id)
    .bind(endpoint_id)
    .fetch_all(conn)
    .await?)
}

/// One delivery with what was sent and how the receiver answered.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub(crate) struct DeliveryDetail {
    #[serde(flatten)]
    #[sqlx(flatten)]
    row: DeliveryRow,
    body: Option<String>,
    response_text: Option<String>,
}

pub(crate) async fn delivery(
    conn: &mut PgConnection,
    business_id: &str,
    delivery_id: &str,
) -> Result<DeliveryDetail, AppError> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {DELIVERY_COLUMNS}, v.body, d.response_text
           FROM kawave_control.webhook_deliveries d
           JOIN kawave_control.integration_events v ON v.event_id = d.event_id
          WHERE d.business_id = $1 AND d.delivery_id = $2"
    )))
    .bind(business_id)
    .bind(delivery_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(|| AppError::not_found("This delivery was not found. It may be too old."))
}

fn needs_on(status: &str) -> Result<(), AppError> {
    if status == "on" {
        return Ok(());
    }
    Err(AppError::conflict("Turn this webhook on first."))
}

/// Send one again now, the same bytes under the same id.
pub(crate) async fn send_again(
    conn: &mut PgConnection,
    business_id: &str,
    delivery_id: &str,
) -> Result<DeliveryDetail, AppError> {
    let (status, readable): (String, bool) = sqlx::query_as(concat!(
        "SELECT e.status, ",
        may_have_sql!("v.event_type", "$3"),
        " FROM kawave_control.webhook_deliveries d
           JOIN kawave_control.webhook_endpoints e ON e.endpoint_id = d.endpoint_id
           JOIN kawave_control.integration_events v ON v.event_id = d.event_id
          WHERE d.business_id = $1 AND d.delivery_id = $2"
    ))
    .bind(business_id)
    .bind(delivery_id)
    .bind(Event::opening())
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| AppError::not_found("This delivery was not found. It may be too old."))?;
    needs_on(&status)?;
    if !readable {
        return Err(AppError::conflict("The app may no longer read this."));
    }
    sqlx::query(
        "UPDATE kawave_control.webhook_deliveries
            SET status = 'waiting', next_try_at = clock_timestamp(), problem = NULL
          WHERE business_id = $1 AND delivery_id = $2 AND status <> 'sending'",
    )
    .bind(business_id)
    .bind(delivery_id)
    .execute(&mut *conn)
    .await?;
    delivery(conn, business_id, delivery_id).await
}

/// Send a made-up event to one address now.
pub(crate) async fn send_test(
    conn: &mut PgConnection,
    business_id: &str,
    endpoint_id: &str,
    event: Option<Event>,
) -> Result<DeliveryDetail, AppError> {
    let endpoint = read(conn, business_id, endpoint_id).await?;
    needs_on(&endpoint.status)?;
    let event = event
        .or_else(|| endpoint.events.first().and_then(|name| Event::parse(name)))
        .ok_or_else(|| AppError::validation("Choose events from the list."))?;
    let (shop_name, currency): (String, String) =
        sqlx::query_as("SELECT shop_name, business_currency() FROM shop_settings WHERE id = 1")
            .fetch_one(&mut *conn)
            .await?;
    let event_id = format!("evt_test_{}", uuid::Uuid::new_v4().simple());
    let now = Utc::now();
    let shop = events::Shop {
        id: business_id,
        name: &shop_name,
    };
    let body = events::sample(event, &event_id, shop, &currency, now)?;
    sqlx::query(
        "INSERT INTO kawave_control.integration_events
             (event_id, business_id, event_type, record_id, endpoint_id, occurred_at, body, state)
         VALUES ($1, $2, $3, 'test', $4, $5, $6, 'ready')",
    )
    .bind(&event_id)
    .bind(business_id)
    .bind(event.as_str())
    .bind(endpoint_id)
    .bind(now)
    .bind(body)
    .execute(&mut *conn)
    .await?;
    let delivery_id = new_delivery_id();
    sqlx::query(
        "INSERT INTO kawave_control.webhook_deliveries
             (delivery_id, event_id, endpoint_id, business_id) VALUES ($1, $2, $3, $4)",
    )
    .bind(&delivery_id)
    .bind(&event_id)
    .bind(endpoint_id)
    .bind(business_id)
    .execute(&mut *conn)
    .await?;
    delivery(conn, business_id, &delivery_id).await
}

pub(crate) fn new_delivery_id() -> String {
    format!("dlv_{}", uuid::Uuid::new_v4().simple())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(name: &str, value: Option<&str>) -> HeaderWrite {
        HeaderWrite {
            name: name.into(),
            value: value.map(str::to_string),
        }
    }

    #[test]
    fn headers_are_checked_and_kept_values_stay() {
        let saved = vec![("X-Make-ApiKey".to_string(), "old".to_string())];
        let headers = checked_headers(
            &[
                header("x-make-apikey", None),
                header("Authorization", Some(" Bearer abc ")),
            ],
            &saved,
        )
        .unwrap();
        assert_eq!(headers[0], ("x-make-apikey".into(), "old".into()));
        assert_eq!(headers[1], ("Authorization".into(), "Bearer abc".into()));
        for wrong in [
            header("Host", Some("x")),
            header("webhook-id", Some("x")),
            header("X-Forwarded-For", Some("x")),
            header("Content-Type", Some("x")),
            header("bad name", Some("x")),
            header("", Some("x")),
            header("X-New", None),
            header("X-New", Some("")),
            header("X-New", Some("a\r\nb: c")),
        ] {
            assert!(checked_headers(&[wrong], &saved).is_err());
        }
        let twice = [header("X-A", Some("1")), header("x-a", Some("2"))];
        assert!(checked_headers(&twice, &saved).is_err());
        let many: Vec<_> = (0..6)
            .map(|n| header(&format!("X-{n}"), Some("1")))
            .collect();
        assert!(checked_headers(&many, &saved).is_err());
    }
}

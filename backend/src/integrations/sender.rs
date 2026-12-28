//! Sends a shop's events to its addresses (`docs/specs/integrations.md`,
//! Outgoing webhooks). Two loops: one writes each event's body from the
//! shop's records, the other sends. Neither holds a database connection
//! while a receiver answers. A stopped server loses nothing: what it was
//! sending is claimed again when the lease ends, so a receiver may get the
//! same event twice, always under the same `webhook-id`.
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, RETRY_AFTER};
use sqlx::PgPool;
use tokio::task::JoinSet;

use super::address::{self, NotPublic};
use super::events::{self, Event, Waiting};
use super::{Integrations, may_have_sql, shop_open_sql, signing, webhooks};
use crate::error::AppError;
use crate::tenancy::SweepPool;
use crate::{AppState, DatabaseState};

/// Read by receivers; it names no address, which some take for a robot's.
const USER_AGENT: &str = "Kawave/1.0 (events; v1)";
/// Sent at once: overall, to one shop's receivers and to one address, so a
/// slow receiver holds up nobody else.
const AT_ONCE: usize = 12;
const AT_ONCE_FOR_A_SHOP: i64 = 4;
const AT_ONCE_TO_AN_ADDRESS: i64 = 2;
/// Longer than any try can take (`outbound::WEBHOOK_TIMEOUT`).
const LEASE_SECONDS: i32 = 60;
/// Waits after each failed try; the tenth failure is the last.
const WAITS: [i64; 9] = [5, 300, 1800, 7200, 18000, 36000, 50400, 72000, 86400];
const LONGEST_WAIT: i64 = 86400;
const STOP_AFTER_DAYS: i32 = 5;
const ANSWER_KEPT: usize = 4096;
/// Events of one shop written in one turn, so every shop gets one.
const EVENTS_A_TURN: i64 = 50;
/// An event whose record cannot be read is tried this often, further and
/// further apart, then given up.
const READS: i32 = 10;
const IDLE: Duration = Duration::from_secs(2);
const TIDY_EVERY: Duration = Duration::from_secs(3600);

/// Run until the server stops.
pub(crate) async fn run(state: AppState) {
    if !matches!(&state.control, DatabaseState::Configured(_)) {
        return;
    }
    tokio::join!(write_loop(&state), send_loop(&state));
}

async fn write_loop(state: &AppState) {
    let mut tidied: Option<Instant> = None;
    loop {
        if state.integrations.can_seal()
            && let Err(error) = write_bodies(state).await
        {
            tracing::warn!(code = error.code, "events were not prepared");
        }
        if tidied.is_none_or(|at| at.elapsed() >= TIDY_EVERY) {
            tidied = Some(Instant::now());
            if let Err(error) = tidy(state).await {
                tracing::warn!(code = error.code, "old integration rows were not removed");
            }
        }
        tokio::time::sleep(IDLE).await;
    }
}

async fn send_loop(state: &AppState) {
    if !state.integrations.can_seal() {
        return;
    }
    let sender = match Sender::new(&state.integrations) {
        Ok(sender) => sender,
        Err(error) => {
            tracing::error!(%error, "webhooks cannot be sent");
            return;
        }
    };
    let mut sending = JoinSet::new();
    loop {
        match sender.claim(state, AT_ONCE - sending.len()).await {
            Ok(claimed) => {
                for one in claimed {
                    let (sender, state) = (sender.clone(), state.clone());
                    sending.spawn(async move { sender.deliver(&state, one).await });
                }
            }
            Err(error) => tracing::warn!(code = error.code, "webhooks were not claimed"),
        }
        tokio::select! {
            () = tokio::time::sleep(IDLE) => {}
            Some(_) = sending.join_next(), if !sending.is_empty() => {}
        }
    }
}

// ---- bodies ----

/// Write the body of every new event of open shops and queue its
/// deliveries. Returns how many events were settled.
pub(crate) async fn write_bodies(state: &AppState) -> Result<usize, AppError> {
    let control = crate::db::require_pool(&state.control)?;
    let shops: Vec<(String, Option<String>)> = sqlx::query_as(concat!(
        "SELECT v.business_id, b.schema_name
           FROM (SELECT business_id, min(created_at) AS first
                   FROM kawave_control.integration_events
                  WHERE state = 'new'
                    AND (tries = 0
                         OR created_at + make_interval(mins => tries * tries) < clock_timestamp())
                  GROUP BY business_id) v
           LEFT JOIN kawave_control.businesses b ON b.business_id = v.business_id
          WHERE (",
        shop_open_sql!("v.business_id"),
        ") AND b.suspended_at IS NULL
          ORDER BY v.first LIMIT 50"
    ))
    .fetch_all(control)
    .await?;
    let mut settled = 0;
    for (business_id, schema) in shops {
        // One shop's trouble never holds up the others.
        match write_shop(state, control, &business_id, schema.as_deref()).await {
            Ok(done) => settled += done,
            Err(error) => {
                tracing::warn!(
                    business_id,
                    code = error.code,
                    "a shop's events were not read"
                );
            }
        }
    }
    Ok(settled)
}

async fn write_shop(
    state: &AppState,
    control: &PgPool,
    business_id: &str,
    schema: Option<&str>,
) -> Result<usize, AppError> {
    let Some(schema) = schema else {
        let pool = crate::db::require_pool(&state.database)?;
        return write_events(control, pool, business_id).await;
    };
    let base = state
        .connect_options
        .as_ref()
        .ok_or_else(AppError::internal)?;
    let shop = SweepPool::open(&state.tenants, base, business_id, schema).await?;
    let done = write_events(control, shop.pool(), business_id).await;
    shop.finish().await;
    done
}

async fn write_events(
    control: &PgPool,
    pool: &PgPool,
    business_id: &str,
) -> Result<usize, AppError> {
    let waiting: Vec<Waiting> = sqlx::query_as(
        "SELECT event_id, event_type, record_id, record_part, app_id, occurred_at
           FROM kawave_control.integration_events
          WHERE business_id = $1 AND state = 'new'
            AND (tries = 0
                 OR created_at + make_interval(mins => tries * tries) < clock_timestamp())
          ORDER BY created_at LIMIT $2",
    )
    .bind(business_id)
    .bind(EVENTS_A_TURN)
    .fetch_all(control)
    .await?;
    let shop_name: String = sqlx::query_scalar("SELECT shop_name FROM shop_settings WHERE id = 1")
        .fetch_one(pool)
        .await?;
    let book = crate::money::load_book(pool).await?;
    let shop = events::Shop {
        id: business_id,
        name: &shop_name,
    };
    let mut settled = 0;
    for event in &waiting {
        let body = crate::money::with_book(book, events::body(pool, shop, event)).await;
        match body {
            Ok(body) => {
                queue(control, business_id, event, &body).await?;
                settled += 1;
            }
            // Nothing to announce: a supplier's profile, or an item that is
            // not sold on its own.
            Err(error) if error.status == axum::http::StatusCode::NOT_FOUND => {
                sqlx::query(
                    "UPDATE kawave_control.integration_events SET state = 'dropped'
                      WHERE event_id = $1 AND state = 'new'",
                )
                .bind(&event.event_id)
                .execute(control)
                .await?;
                settled += 1;
            }
            Err(error) => {
                tracing::warn!(
                    business_id,
                    event = event.event_type,
                    code = error.code,
                    "an event's record could not be read"
                );
                sqlx::query(
                    "UPDATE kawave_control.integration_events
                        SET tries = tries + 1,
                            state = CASE WHEN tries + 1 >= $2 THEN 'dropped' ELSE state END
                      WHERE event_id = $1 AND state = 'new'",
                )
                .bind(&event.event_id)
                .bind(READS)
                .execute(control)
                .await?;
            }
        }
    }
    Ok(settled)
}

/// Keep the body and one delivery for each address that may have it, at
/// once. What an app subscribed to ends with the app's own access.
async fn queue(
    control: &PgPool,
    business_id: &str,
    waiting: &Waiting,
    body: &str,
) -> Result<(), AppError> {
    sqlx::query(concat!(
        "WITH written AS (
             UPDATE kawave_control.integration_events SET body = $3, state = 'ready'
              WHERE event_id = $1 AND state = 'new' RETURNING event_id, event_type)
         INSERT INTO kawave_control.webhook_deliveries
             (delivery_id, event_id, endpoint_id, business_id)
         SELECT 'dlv_' || replace(gen_random_uuid()::text, '-', ''), w.event_id, e.endpoint_id, $2
           FROM written w
           JOIN kawave_control.webhook_endpoints e
             ON e.business_id = $2 AND e.status = 'on' AND w.event_type = ANY (e.events)
          WHERE ",
        may_have_sql!("w.event_type", "$4")
    ))
    .bind(&waiting.event_id)
    .bind(business_id)
    .bind(body)
    .bind(Event::opening())
    .execute(control)
    .await?;
    Ok(())
}

// ---- sending ----

#[derive(sqlx::FromRow)]
pub(crate) struct Claimed {
    delivery_id: String,
    endpoint_id: String,
    business_id: String,
    event_id: String,
    is_test: bool,
    url: String,
    sealed_secret: String,
    sealed_previous: Option<String>,
    sealed_headers: Option<String>,
    body: String,
    attempts: i32,
    claim_version: i32,
}

/// How one try went.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct Outcome {
    status: Option<u16>,
    problem: Option<&'static str>,
    answer: Option<String>,
    retry_after: Option<i64>,
}

impl Outcome {
    fn failed(problem: &'static str) -> Self {
        Self {
            problem: Some(problem),
            ..Self::default()
        }
    }
}

#[derive(Clone)]
pub(crate) struct Sender {
    client: reqwest::Client,
    /// This run of the server, so a later one never settles its claims.
    name: String,
}

impl Sender {
    pub(crate) fn new(held: &Integrations) -> reqwest::Result<Self> {
        let https_only = held.reach().test_receiver.is_none();
        Ok(Self {
            client: crate::outbound::webhook_client(address::resolver(), https_only)?,
            name: uuid::Uuid::new_v4().to_string(),
        })
    }

    /// Take up to `free` deliveries that are due, the shops in turn. An app's
    /// address gets only what the app may read now, whatever queued it.
    pub(crate) async fn claim(
        &self,
        state: &AppState,
        free: usize,
    ) -> Result<Vec<Claimed>, AppError> {
        if free == 0 {
            return Ok(Vec::new());
        }
        let control = crate::db::require_pool(&state.control)?;
        Ok(sqlx::query_as(concat!(
            "WITH open AS (
                 SELECT d.delivery_id, d.endpoint_id, d.business_id, d.next_try_at,
                        e.failing_since IS NOT NULL AS failing,
                        d.status = 'sending' AND d.leased_until > clock_timestamp() AS busy
                   FROM kawave_control.webhook_deliveries d
                   JOIN kawave_control.webhook_endpoints e
                     ON e.endpoint_id = d.endpoint_id AND e.status = 'on'
                   JOIN kawave_control.integration_events v ON v.event_id = d.event_id
                   LEFT JOIN kawave_control.businesses b ON b.business_id = d.business_id
                  WHERE ",
            may_have_sql!("v.event_type", "$6"),
            " AND d.status IN ('waiting', 'sending') AND d.next_try_at <= clock_timestamp()
                    AND (",
            shop_open_sql!("d.business_id"),
            ") AND b.suspended_at IS NULL),
             placed AS (
                 SELECT *, row_number() OVER (PARTITION BY endpoint_id
                                              ORDER BY busy DESC, next_try_at, delivery_id) AS here
                   FROM open),
             -- Each address of a shop in turn, and below each shop in turn,
             -- those that answer first, so a long queue or a dead receiver
             -- leaves room for the others.
             turns AS (
                 SELECT *, row_number() OVER (PARTITION BY business_id
                                              ORDER BY busy DESC, here, failing,
                                                       next_try_at, delivery_id) AS in_shop
                   FROM placed WHERE here <= $1),
             due AS (
                 SELECT d.delivery_id
                   FROM turns p
                   JOIN kawave_control.webhook_deliveries d ON d.delivery_id = p.delivery_id
                  WHERE NOT p.busy AND p.in_shop <= $2
                    -- Asked again of the locked row: it may have ended since.
                    AND (d.status = 'waiting'
                         OR (d.status = 'sending' AND d.leased_until <= clock_timestamp()))
                  ORDER BY p.in_shop, p.failing, p.next_try_at LIMIT $3
                  FOR UPDATE OF d SKIP LOCKED)
             UPDATE kawave_control.webhook_deliveries d
                SET status = 'sending', leased_by = $4, claim_version = d.claim_version + 1,
                    leased_until = clock_timestamp() + make_interval(secs => $5)
               FROM due, kawave_control.webhook_endpoints e, kawave_control.integration_events v
              WHERE d.delivery_id = due.delivery_id AND e.endpoint_id = d.endpoint_id
                AND v.event_id = d.event_id AND v.body IS NOT NULL
             RETURNING d.delivery_id, d.endpoint_id, d.business_id, d.event_id,
                       v.endpoint_id IS NOT NULL AS is_test, e.url, e.sealed_secret,
                       CASE WHEN e.previous_ends_at > clock_timestamp()
                            THEN e.sealed_previous END AS sealed_previous,
                       e.sealed_headers, v.body, d.attempts, d.claim_version"
        ))
        .bind(AT_ONCE_TO_AN_ADDRESS)
        .bind(AT_ONCE_FOR_A_SHOP)
        .bind(i64::try_from(free).unwrap_or(1))
        .bind(&self.name)
        .bind(f64::from(LEASE_SECONDS))
        .bind(Event::opening())
        .fetch_all(control)
        .await?)
    }

    pub(crate) async fn deliver(&self, state: &AppState, one: Claimed) {
        let started = Instant::now();
        let outcome = self.attempt(&state.integrations, &one).await;
        let took = i32::try_from(started.elapsed().as_millis()).unwrap_or(i32::MAX);
        if let Err(error) = self.record(state, &one, &outcome, took).await {
            // The lease ends by itself and the delivery is tried again.
            tracing::warn!(code = error.code, "a delivery's result was not kept");
        }
    }

    async fn attempt(&self, held: &Integrations, one: &Claimed) -> Outcome {
        let Ok(url) = held.reach().checked(&one.url) else {
            return Outcome::failed("not_public");
        };
        let opened = webhooks::open(
            held,
            &one.business_id,
            &one.endpoint_id,
            &one.sealed_secret,
            one.sealed_previous.as_deref(),
            one.sealed_headers.as_deref(),
        );
        let Ok(opened) = opened else {
            return Outcome::failed("secret");
        };
        let at = Utc::now().timestamp();
        let Some(signature) =
            signing::signature(&opened.secrets, &one.event_id, at, one.body.as_bytes())
        else {
            return Outcome::failed("secret");
        };
        let mut headers = HeaderMap::new();
        for (name, value) in &opened.headers {
            if let (Ok(name), Ok(mut value)) = (
                HeaderName::from_bytes(name.as_bytes()),
                HeaderValue::from_str(value),
            ) {
                value.set_sensitive(true);
                headers.insert(name, value);
            }
        }
        let sent = self
            .client
            .post(url)
            .headers(headers)
            .header("content-type", "application/json")
            .header("user-agent", USER_AGENT)
            .header("webhook-id", &one.event_id)
            .header("webhook-timestamp", at)
            .header("webhook-signature", signature)
            .body(one.body.clone())
            .send()
            .await;
        match sent {
            Ok(response) => answered(response).await,
            Err(error) => Outcome::failed(unanswered(&error)),
        }
    }

    async fn record(
        &self,
        state: &AppState,
        one: &Claimed,
        outcome: &Outcome,
        took: i32,
    ) -> Result<(), AppError> {
        let control = crate::db::require_pool(&state.control)?;
        let attempts = one.attempts + 1;
        let mut tx = control.begin().await?;
        // The address before the delivery, in the order its removal takes them.
        let on: Option<bool> = sqlx::query_scalar(
            "SELECT status = 'on' FROM kawave_control.webhook_endpoints
              WHERE endpoint_id = $1 FOR NO KEY UPDATE",
        )
        .bind(&one.endpoint_id)
        .fetch_optional(&mut *tx)
        .await?;
        // Turned off or stopped while this was on its way: there is no next try.
        let wait = if one.is_test || on != Some(true) {
            None
        } else {
            next_wait(attempts, outcome.retry_after)
        };
        let status = match (outcome.problem, wait) {
            (None, _) => "sent",
            (Some("gone"), _) | (Some(_), None) => "failed",
            (Some(_), Some(_)) => "waiting",
        };
        let kept = sqlx::query(
            "UPDATE kawave_control.webhook_deliveries
                SET status = $4, attempts = $5, response_status = $6, problem = $7,
                    response_text = $8, duration_ms = $9, last_tried_at = clock_timestamp(),
                    next_try_at = clock_timestamp() + make_interval(secs => $10),
                    leased_until = NULL, leased_by = NULL
              WHERE delivery_id = $1 AND leased_by = $2 AND claim_version = $3
                AND status = 'sending'",
        )
        .bind(&one.delivery_id)
        .bind(&self.name)
        .bind(one.claim_version)
        .bind(status)
        .bind(attempts)
        .bind(outcome.status.map(i32::from))
        .bind(outcome.problem)
        .bind(&outcome.answer)
        .bind(took)
        .bind(wait.unwrap_or_default() as f64)
        .execute(&mut *tx)
        .await?;
        // A later run of the server took it over, or the address is gone.
        if kept.rows_affected() == 0 {
            return Ok(());
        }
        if outcome.problem.is_none() {
            sqlx::query(
                "UPDATE kawave_control.webhook_endpoints
                    SET last_success_at = clock_timestamp(), failing_since = NULL
                  WHERE endpoint_id = $1",
            )
            .bind(&one.endpoint_id)
            .execute(&mut *tx)
            .await?;
        } else if !one.is_test {
            self.note_failure(state, &mut tx, one, outcome).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// `410` stops an address at once: its owner turned it off over there.
    /// Days of nothing but failures stop it too, and the owners are told.
    async fn note_failure(
        &self,
        state: &AppState,
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        one: &Claimed,
        outcome: &Outcome,
    ) -> Result<(), AppError> {
        let gone = outcome.problem == Some("gone");
        let stopped: Option<(String, bool)> = sqlx::query_as(
            "UPDATE kawave_control.webhook_endpoints
                SET failing_since = COALESCE(failing_since, clock_timestamp()),
                    status = CASE WHEN $2 OR failing_since
                                  < clock_timestamp() - make_interval(days => $3)
                             THEN 'stopped' ELSE status END,
                    stopped_reason = CASE WHEN $2 THEN 'gone'
                                          WHEN failing_since
                                               < clock_timestamp() - make_interval(days => $3)
                                          THEN 'failing' END
              WHERE endpoint_id = $1 AND status = 'on'
              RETURNING name, status = 'stopped'",
        )
        .bind(&one.endpoint_id)
        .bind(gone)
        .bind(STOP_AFTER_DAYS)
        .fetch_optional(&mut **tx)
        .await?;
        let Some((name, true)) = stopped else {
            return Ok(());
        };
        webhooks::drop_waiting(tx, &one.endpoint_id, "stopped").await?;
        tracing::info!(business_id = one.business_id, gone, "a webhook was stopped");
        if gone {
            return Ok(());
        }
        tell_owners(state, tx, one, &name).await
    }
}

async fn tell_owners(
    state: &AppState,
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    one: &Claimed,
    name: &str,
) -> Result<(), AppError> {
    use crate::auth::console::{mail, shop_actions::owner_emails_tx};
    let Some(context) = state.lifecycle.resolve_console_mail() else {
        return Ok(());
    };
    let shop: Option<String> = sqlx::query_scalar(
        "SELECT display_name FROM kawave_control.businesses WHERE business_id = $1",
    )
    .bind(&one.business_id)
    .fetch_optional(&mut **tx)
    .await?;
    let shop = mail::plain(shop.as_deref().unwrap_or("your shop"));
    let name = mail::plain(name);
    let url = format!(
        "{}/settings/integrations",
        context.app_url.trim_end_matches('/')
    );
    for owner in owner_emails_tx(tx, &one.business_id).await? {
        let once = crate::domain::ledger::hash_payload(&serde_json::json!([
            one.delivery_id,
            one.claim_version,
            owner
        ]));
        mail::queue_tx(
            tx,
            &context,
            &owner,
            format!("Kawave stopped the webhook {name}"),
            &[
                format!(
                    "The webhook {name} of {shop} did not accept anything for \
                     {STOP_AFTER_DAYS} days, so Kawave stopped it."
                ),
                "Nothing in the shop changed. When the other application works again, turn \
                 the webhook on in Settings. Events from the time it was off are not sent."
                    .to_string(),
            ],
            Some(("Open Integrations", &url)),
            format!("webhook-{once}"),
            "webhook_stopped",
            24 * 3,
        )
        .await?;
    }
    Ok(())
}

/// Seconds until the next try after `attempts` failures, a little spread so
/// many never return together. None: that was the last.
fn next_wait(attempts: i32, retry_after: Option<i64>) -> Option<i64> {
    let wait = *WAITS.get(usize::try_from(attempts - 1).ok()?)?;
    let spread = i64::from(rand::random::<u32>()) % (wait / 10 + 1);
    Some(
        (wait + spread)
            .max(retry_after.unwrap_or_default())
            .min(LONGEST_WAIT + LONGEST_WAIT / 10),
    )
}

fn retry_after(headers: &HeaderMap, now: DateTime<Utc>) -> Option<i64> {
    let value = headers.get(RETRY_AFTER)?.to_str().ok()?.trim();
    let seconds = value.parse::<i64>().ok().or_else(|| {
        DateTime::parse_from_rfc2822(value)
            .ok()
            .map(|at| (at.with_timezone(&Utc) - now).num_seconds())
    })?;
    Some(seconds.clamp(0, LONGEST_WAIT))
}

fn problem_of(status: u16) -> Option<&'static str> {
    match status {
        200..=299 => None,
        300..=399 => Some("redirect"),
        410 => Some("gone"),
        _ => Some("refused"),
    }
}

async fn answered(mut response: reqwest::Response) -> Outcome {
    let status = response.status().as_u16();
    let retry_after = retry_after(response.headers(), Utc::now());
    let mut kept: Vec<u8> = Vec::new();
    // The status already decided; an answer that breaks off changes nothing.
    while kept.len() < ANSWER_KEPT
        && let Ok(Some(chunk)) = response.chunk().await
    {
        let room = ANSWER_KEPT - kept.len();
        kept.extend_from_slice(&chunk[..chunk.len().min(room)]);
    }
    let answer = String::from_utf8_lossy(&kept).replace('\0', "");
    Outcome {
        status: Some(status),
        problem: problem_of(status),
        answer: (!answer.trim().is_empty()).then_some(answer),
        retry_after,
    }
}

/// Why there was no answer, for the owner to act on.
fn unanswered(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "timeout"
    } else {
        cause_of(error)
    }
}

fn cause_of(error: &(dyn std::error::Error + 'static)) -> &'static str {
    let mut cause = Some(error);
    while let Some(one) = cause {
        if one.is::<NotPublic>() {
            return "not_public";
        }
        if one.is::<rustls::Error>() {
            return "certificate";
        }
        // An I/O error keeps its cause inside, not as its source, and one may
        // hold another.
        cause = match one
            .downcast_ref::<std::io::Error>()
            .and_then(std::io::Error::get_ref)
        {
            Some(inside) => Some(inside),
            None => one.source(),
        };
    }
    "no_answer"
}

// ---- keeping the tables small ----

async fn tidy(state: &AppState) -> Result<(), AppError> {
    let control = crate::db::require_pool(&state.control)?;
    let rules = [
        (
            "integration_events",
            "created_at < clock_timestamp() - interval '30 days'",
        ),
        (
            "incoming_events",
            "received_at < clock_timestamp() - interval '30 days'",
        ),
        (
            "integration_requests",
            "created_at < clock_timestamp() - interval '7 days'",
        ),
        // Kept a while past its end, so a reused one is still recognised.
        (
            "integration_tokens",
            "expires_at < clock_timestamp() - interval '7 days'",
        ),
        ("integration_secrets", "ends_at < clock_timestamp()"),
    ];
    for (table, old) in rules {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "DELETE FROM kawave_control.{table} WHERE {old}"
        )))
        .execute(control)
        .await?;
    }
    webhooks::end_unreadable(&mut *control.acquire().await?, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tries_are_spread_over_three_days_and_end() {
        let mut total = 0;
        for attempts in 1..=9 {
            let wait = next_wait(attempts, None).unwrap();
            let base = WAITS[usize::try_from(attempts).unwrap() - 1];
            assert!(
                (base..=base + base / 10).contains(&wait),
                "{attempts}: {wait}"
            );
            total += base;
        }
        assert_eq!(total, 272_105);
        assert_eq!(next_wait(10, None), None);
        assert_eq!(next_wait(11, Some(5)), None);
        assert_eq!(next_wait(1, Some(120)), Some(120));
        assert!(next_wait(1, Some(LONGEST_WAIT * 9)).unwrap() <= LONGEST_WAIT + LONGEST_WAIT / 10);
    }

    #[test]
    fn a_receiver_may_ask_for_time() {
        let now = DateTime::parse_from_rfc3339("2026-12-28T10:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let ask = |value: &str| {
            let mut headers = HeaderMap::new();
            headers.insert(RETRY_AFTER, HeaderValue::from_str(value).unwrap());
            retry_after(&headers, now)
        };
        assert_eq!(ask("120"), Some(120));
        assert_eq!(ask("999999999"), Some(LONGEST_WAIT));
        assert_eq!(ask("-5"), Some(0));
        assert_eq!(ask("Mon, 28 Dec 2026 10:01:00 GMT"), Some(60));
        assert_eq!(ask("soon"), None);
        assert_eq!(retry_after(&HeaderMap::new(), now), None);
    }

    #[test]
    fn a_bad_certificate_is_named_however_deep_it_is() {
        use std::io::{Error, ErrorKind};
        let expired = rustls::Error::InvalidCertificate(rustls::CertificateError::Expired);
        let deep = Error::other(Error::new(ErrorKind::InvalidData, expired));
        assert_eq!(cause_of(&deep), "certificate");
        assert_eq!(cause_of(&Error::other(NotPublic)), "not_public");
        assert_eq!(
            cause_of(&Error::from(ErrorKind::ConnectionRefused)),
            "no_answer"
        );
    }

    #[test]
    fn only_a_2xx_answer_is_a_success() {
        assert_eq!(problem_of(200), None);
        assert_eq!(problem_of(204), None);
        assert_eq!(problem_of(302), Some("redirect"));
        assert_eq!(problem_of(404), Some("refused"));
        assert_eq!(problem_of(410), Some("gone"));
        assert_eq!(problem_of(500), Some("refused"));
    }
}

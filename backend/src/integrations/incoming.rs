//! Webhooks other applications send to a shop: one secret address for each
//! sender, a check over the exact bytes, and what arrived for 30 days. They
//! change nothing in the shop by themselves.
use std::time::Instant;

use aws_lc_rs::hmac;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, RawQuery, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::{DateTime, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgConnection;
use subtle::ConstantTimeEq;

use super::apps::checked_name;
use super::caller::Refused;
use super::credentials::{Fresh, Kind, kind_of};
use super::records::{Page, Span};
use super::{Integrations, signing};
use crate::AppState;
use crate::auth::extract::ClientIp;
use crate::auth::rate_limit::address_bucket;
use crate::auth::session::hash_token;
use crate::error::AppError;

pub(crate) const PATH: &str = "/api/hooks/in";
const MAX_BODY_BYTES: usize = 256 * 1024;
const MOST_ADDRESSES: i64 = 10;
/// What one address keeps, whichever is reached first.
const MOST_KEPT: i64 = 1_000;
const MOST_KEPT_BYTES: i64 = 20 * 1024 * 1024;
/// Newest events on the owner's screen.
const SHOWN: i64 = 50;

// ---- how a sender proves itself ----

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CheckKind {
    /// Standard Webhooks: Resend, Svix and others.
    Standard,
    Stripe,
    /// HMAC-SHA256 of the body in a header: GitHub, Shopify, WooCommerce,
    /// Typeform, Meta.
    SignedBody,
    /// A key in a header.
    Header,
    /// Knowing the address is enough.
    Address,
}

impl CheckKind {
    const ALL: [Self; 5] = [
        Self::Standard,
        Self::Stripe,
        Self::SignedBody,
        Self::Header,
        Self::Address,
    ];

    const fn as_str(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::Stripe => "stripe",
            Self::SignedBody => "signed_body",
            Self::Header => "header",
            Self::Address => "address",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == value)
    }
}

/// The owner's choice, as it is sent and saved.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Check {
    kind: String,
    header: Option<String>,
    encoding: Option<String>,
}

impl Check {
    /// The choice with only the parts its kind uses.
    pub(crate) fn checked(self) -> Result<Self, AppError> {
        let kind = CheckKind::parse(&self.kind)
            .ok_or_else(|| AppError::validation("Choose how the sender proves itself."))?;
        let header = matches!(kind, CheckKind::SignedBody | CheckKind::Header)
            .then(|| {
                let name = self.header.unwrap_or_default().trim().to_ascii_lowercase();
                (name.len() <= 100)
                    .then(|| header::HeaderName::try_from(name).ok())
                    .flatten()
                    .map(|name| name.to_string())
                    .ok_or_else(|| {
                        AppError::validation("Enter the name of the header the sender uses.")
                    })
            })
            .transpose()?;
        let encoding = (kind == CheckKind::SignedBody)
            .then(|| {
                self.encoding
                    .filter(|value| matches!(value.as_str(), "hex" | "base64"))
                    .ok_or_else(|| {
                        AppError::validation("Choose how the signature is written: hex or base64.")
                    })
            })
            .transpose()?;
        Ok(Self {
            kind: kind.as_str().to_string(),
            header,
            encoding,
        })
    }

    fn checked_secret(&self, secret: &str) -> Result<String, AppError> {
        let secret = secret.trim();
        let usable = (1..=500).contains(&secret.len())
            && !secret.chars().any(char::is_control)
            && (self.kind != CheckKind::Standard.as_str() || signing::key_of(secret).is_some());
        usable.then(|| secret.to_string()).ok_or_else(|| {
            AppError::validation("Paste the whole signing secret or key the sender shows.")
        })
    }
}

/// Why a request was not believed, for the owner to put right.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Doubt {
    NoSecret,
    NoSignature,
    WrongSignature,
    WrongTime,
    NotText,
}

impl Doubt {
    const fn as_str(self) -> &'static str {
        match self {
            Self::NoSecret => "no_secret",
            Self::NoSignature => "no_signature",
            Self::WrongSignature => "wrong_signature",
            Self::WrongTime => "wrong_time",
            Self::NotText => "not_text",
        }
    }
}

fn text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)?
        .to_str()
        .ok()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn first<'a>(headers: &'a HeaderMap, names: &[&str]) -> Option<&'a str> {
    names.iter().find_map(|name| text(headers, name))
}

fn in_time(timestamp: &str, now: i64) -> Result<i64, Doubt> {
    let sent: i64 = timestamp.parse().map_err(|_| Doubt::NoSignature)?;
    (sent.abs_diff(now) <= signing::TOLERANCE_SECONDS.unsigned_abs())
        .then_some(sent)
        .ok_or(Doubt::WrongTime)
}

fn same(sent: &str, kept: &str) -> bool {
    sent.as_bytes().ct_eq(kept.as_bytes()).into()
}

/// The id a Standard Webhooks sender gave a request it really signed.
pub(super) fn standard(
    secret: &str,
    headers: &HeaderMap,
    body: &[u8],
    now: i64,
) -> Result<String, Doubt> {
    let part = |name: &str| {
        first(
            headers,
            &[&format!("webhook-{name}"), &format!("svix-{name}")],
        )
        .ok_or(Doubt::NoSignature)
    };
    let (id, signatures) = (part("id")?, part("signature")?);
    let sent = in_time(part("timestamp")?, now)?;
    let key = signing::key_of(secret).ok_or(Doubt::WrongSignature)?;
    let key = hmac::Key::new(hmac::HMAC_SHA256, &key);
    let content = signing::signed_content(id, sent, body);
    signatures
        .split_whitespace()
        .filter_map(|one| STANDARD.decode(one.strip_prefix("v1,")?).ok())
        .any(|tag| hmac::verify(&key, &content, &tag).is_ok())
        .then(|| id.to_string())
        .ok_or(Doubt::WrongSignature)
}

/// `t=<seconds>,v1=<hex>`, with other parts in any order and number.
/// <https://docs.stripe.com/webhooks#verify-manually>
fn stripe(secret: &str, headers: &HeaderMap, body: &[u8], now: i64) -> Result<(), Doubt> {
    let sent = text(headers, "stripe-signature").ok_or(Doubt::NoSignature)?;
    let parts = || {
        sent.split(',')
            .filter_map(|part| part.trim().split_once('='))
    };
    let time = parts()
        .find_map(|(name, value)| (name == "t").then_some(value))
        .ok_or(Doubt::NoSignature)?;
    in_time(time, now)?;
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let mut content = format!("{time}.").into_bytes();
    content.extend_from_slice(body);
    parts()
        .filter(|(name, _)| *name == "v1")
        .filter_map(|(_, value)| unhex(value))
        .any(|tag| hmac::verify(&key, &content, &tag).is_ok())
        .then_some(())
        .ok_or(Doubt::WrongSignature)
}

fn unhex(value: &str) -> Option<Vec<u8>> {
    if !value.len().is_multiple_of(2) || !value.is_ascii() {
        return None;
    }
    (0..value.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&value[at..at + 2], 16).ok())
        .collect()
}

fn signed_body(secret: &str, sent: &str, encoding: &str, body: &[u8]) -> Result<(), Doubt> {
    let sent = sent.strip_prefix("sha256=").unwrap_or(sent);
    let tag = match encoding {
        "hex" => unhex(sent),
        _ => STANDARD.decode(sent).ok(),
    }
    .ok_or(Doubt::WrongSignature)?;
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    hmac::verify(&key, body, &tag).map_err(|_| Doubt::WrongSignature)
}

/// The key as it was typed, or with the scheme the sender put before it.
fn header_key(secret: &str, name: &str, sent: &str) -> Result<(), Doubt> {
    let scheme = (name == "authorization")
        .then(|| sent.split_once(' '))
        .flatten();
    let matches = same(sent, secret)
        || scheme.is_some_and(|(scheme, rest)| {
            (scheme.eq_ignore_ascii_case("bearer") && same(rest.trim(), secret))
                || (scheme.eq_ignore_ascii_case("basic")
                    && same(rest.trim(), &STANDARD.encode(secret)))
        });
    matches.then_some(()).ok_or(Doubt::WrongSignature)
}

/// What names one event of this sender, so a repeat is stored once. `None`:
/// the sender names none and nothing proves a repeat, so each one is kept.
fn believed(
    check: &Check,
    secret: Option<&str>,
    headers: &HeaderMap,
    body: &[u8],
    now: i64,
) -> Result<Option<String>, Doubt> {
    let kind = CheckKind::parse(&check.kind).ok_or(Doubt::NoSecret)?;
    let named = || first(headers, &["webhook-id", "svix-id", "idempotency-key"]);
    if kind == CheckKind::Address {
        return Ok(named().map(str::to_string));
    }
    let secret = secret.ok_or(Doubt::NoSecret)?;
    let sent = || text(headers, check.header.as_deref()?);
    match kind {
        CheckKind::Standard => standard(secret, headers, body, now).map(Some),
        // Signed whole, so only the bytes themselves can name it: an id in
        // an unsigned header could be changed to store a copy again.
        CheckKind::Stripe => {
            stripe(secret, headers, body, now)?;
            Ok(Some(body_hash(body)))
        }
        CheckKind::SignedBody => {
            let encoding = check.encoding.as_deref().unwrap_or("hex");
            signed_body(secret, sent().ok_or(Doubt::NoSignature)?, encoding, body)?;
            // Shopify sends one body as `orders/create` and as `orders/paid`:
            // two events, told apart by the topic alone.
            let event = [topic(headers).unwrap_or_default().as_bytes(), b"\n", body].concat();
            Ok(Some(body_hash(&event)))
        }
        CheckKind::Header => {
            let name = check.header.as_deref().unwrap_or_default();
            header_key(secret, name, sent().ok_or(Doubt::NoSignature)?)?;
            Ok(named().map(str::to_string))
        }
        CheckKind::Address => Ok(None),
    }
}

fn body_hash(body: &[u8]) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(body);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// What GitHub, Shopify and WooCommerce call an event: beside the body, not
/// in it.
fn topic(headers: &HeaderMap) -> Option<&str> {
    first(
        headers,
        &["x-github-event", "x-shopify-topic", "x-wc-webhook-topic"],
    )
}

/// What the sender calls this event.
fn type_of(headers: &HeaderMap, body: &str) -> Option<String> {
    topic(headers)
        .map(str::to_string)
        .or_else(|| {
            let sent: Value = serde_json::from_str(body).ok()?;
            ["type", "event", "event_type"]
                .iter()
                .find_map(|name| Some(sent.get(name)?.as_str()?.trim().to_string()))
        })
        .map(|name| name.chars().filter(|c| !c.is_control()).take(100).collect())
        .filter(|name: &String| !name.is_empty())
}

/// WooCommerce asks unsigned, before its first event, whether anybody is
/// there and turns the webhook down when the answer is not a yes.
fn only_asks(body: &[u8]) -> bool {
    body.strip_prefix(b"webhook_id=")
        .is_some_and(|id| (1..=20).contains(&id.len()) && id.iter().all(u8::is_ascii_digit))
}

// ---- receiving ----

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(&format!("{PATH}/{{address}}"), get(greet).post(receive))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

/// The path without the secret an incoming address holds, for the logs.
pub(crate) fn path_for_logs(path: &str) -> &str {
    if path.starts_with(PATH) { PATH } else { path }
}

#[derive(sqlx::FromRow)]
struct Hook {
    hook_id: String,
    business_id: String,
    check_kind: String,
    check_header: Option<String>,
    check_encoding: Option<String>,
    sealed_secret: Option<String>,
    shop_open: bool,
    paused: bool,
}

/// The address this text is, counted against its minute.
async fn find(state: &AppState, address: &str, from: ClientIp) -> Result<Hook, Refused> {
    let held = &state.integrations;
    let now = Instant::now();
    let hook = if kind_of(address) == Some(Kind::IncomingAddress) {
        sqlx::query_as::<_, Hook>(concat!(
            "SELECT h.hook_id, h.business_id, h.check_kind, h.check_header, h.check_encoding,
                    h.sealed_secret, ",
            super::shop_open_sql!("h.business_id"),
            " AS shop_open, b.suspended_at IS NOT NULL AS paused
               FROM kawave_control.incoming_hooks h
               LEFT JOIN kawave_control.businesses b ON b.business_id = h.business_id
              WHERE h.address_hash = $1 AND h.status = 'on'"
        ))
        .bind(hash_token(address))
        .fetch_optional(crate::db::require_pool(&state.control)?)
        .await?
        .filter(|hook| hook.shop_open)
    } else {
        None
    };
    let Some(hook) = hook else {
        // Only a wrong address is slowed: big senders post for everybody from
        // the same few network addresses.
        held.refusals
            .count(&address_bucket(from.0), now)
            .map_err(Refused::slow_down)?;
        return Err(AppError::not_found("This address is wrong or no longer works.").into());
    };
    if hook.paused {
        return Err(AppError::shop_suspended().into());
    }
    held.arrivals
        .count(&hook.hook_id, now)
        .map_err(Refused::slow_down)?;
    Ok(hook)
}

/// Some senders look at an address before they use it. Meta's also wants its
/// own number back.
async fn greet(
    State(state): State<AppState>,
    from: ClientIp,
    Path(address): Path<String>,
    RawQuery(query): RawQuery,
) -> Result<Response, Refused> {
    find(&state, &address, from).await?;
    let challenge = url::form_urlencoded::parse(query.unwrap_or_default().as_bytes())
        .find(|(name, _)| name == "hub.challenge")
        .map(|(_, value)| value.into_owned())
        .filter(|value| value.len() <= 200 && value.bytes().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_default();
    Ok(([(header::CACHE_CONTROL, "no-store")], challenge).into_response())
}

fn received() -> Response {
    axum::Json(json!({ "received": true })).into_response()
}

async fn receive(
    State(state): State<AppState>,
    from: ClientIp,
    Path(address): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, Refused> {
    let hook = find(&state, &address, from).await?;
    let settings = crate::auth::console::settings::current(&state).await;
    if settings.in_maintenance(Utc::now()) {
        return Err(crate::auth::console::settings::under_maintenance().into());
    }
    if hook.check_kind == CheckKind::SignedBody.as_str() && only_asks(&body) {
        return Ok(received());
    }
    let secret = hook
        .sealed_secret
        .as_deref()
        .map(|sealed| {
            let record = secret_of(&hook.hook_id);
            state.integrations.open(&hook.business_id, &record, sealed)
        })
        .transpose()?;
    let check = Check {
        kind: hook.check_kind,
        header: hook.check_header,
        encoding: hook.check_encoding,
    };
    let now = Utc::now().timestamp();
    let checked = believed(&check, secret.as_deref(), &headers, &body, now).and_then(|event| {
        std::str::from_utf8(&body)
            .ok()
            .filter(|body| !body.contains('\0'))
            .map(|body| (event, body))
            .ok_or(Doubt::NotText)
    });
    let control = crate::db::require_pool(&state.control)?;
    let (event, body) = match checked {
        Ok(checked) => checked,
        Err(doubt) => {
            sqlx::query(
                "UPDATE kawave_control.incoming_hooks
                    SET refused_count = refused_count + 1, last_refused_for = $2,
                        last_refused_at = clock_timestamp()
                  WHERE hook_id = $1",
            )
            .bind(&hook.hook_id)
            .bind(doubt.as_str())
            .execute(control)
            .await?;
            return Err(not_believed(doubt).into());
        }
    };
    let incoming_id = format!("inc_{}", uuid::Uuid::new_v4().simple());
    // An id longer than any real one is kept by its hash.
    let event = match event {
        Some(id) if id.len() > 200 => body_hash(id.as_bytes()),
        Some(id) => id,
        None => incoming_id.clone(),
    };
    let mut tx = control.begin().await?;
    // First, so an address removed meanwhile takes nothing and two events at
    // once never both think they are the last to be kept.
    let there = sqlx::query(
        "UPDATE kawave_control.incoming_hooks SET last_received_at = clock_timestamp()
          WHERE hook_id = $1",
    )
    .bind(&hook.hook_id)
    .execute(&mut *tx)
    .await?;
    if there.rows_affected() == 0 {
        return Err(AppError::not_found("This address is wrong or no longer works.").into());
    }
    let stored = sqlx::query(
        "INSERT INTO kawave_control.incoming_events
             (incoming_id, hook_id, business_id, sender_event_id, event_type, content_type, body)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (hook_id, sender_event_id) DO NOTHING",
    )
    .bind(&incoming_id)
    .bind(&hook.hook_id)
    .bind(&hook.business_id)
    .bind(event)
    .bind(type_of(&headers, body))
    .bind(
        text(&headers, "content-type")
            .unwrap_or_default()
            .chars()
            .take(100)
            .collect::<String>(),
    )
    .bind(body)
    .execute(&mut *tx)
    .await?;
    if stored.rows_affected() > 0 {
        sqlx::query(
            "DELETE FROM kawave_control.incoming_events WHERE incoming_id IN (
                 SELECT incoming_id FROM (
                     SELECT incoming_id,
                            row_number() OVER newest AS place,
                            sum(octet_length(body)) OVER newest AS bytes
                       FROM kawave_control.incoming_events WHERE hook_id = $1
                     WINDOW newest AS (ORDER BY received_at DESC, incoming_id DESC)) kept
                  WHERE place > $2 OR bytes > $3)",
        )
        .bind(&hook.hook_id)
        .bind(MOST_KEPT)
        .bind(MOST_KEPT_BYTES)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(received())
}

fn not_believed(doubt: Doubt) -> AppError {
    let (status, message) = match doubt {
        Doubt::NoSecret => (
            StatusCode::UNAUTHORIZED,
            "The signing secret is not saved in Kawave yet.",
        ),
        Doubt::NoSignature => (
            StatusCode::UNAUTHORIZED,
            "The signature or key is missing or not in the expected form.",
        ),
        Doubt::WrongSignature => (
            StatusCode::UNAUTHORIZED,
            "The signature or key does not match.",
        ),
        Doubt::WrongTime => (
            StatusCode::UNAUTHORIZED,
            "The time in the signature is more than 5 minutes off.",
        ),
        Doubt::NotText => (StatusCode::BAD_REQUEST, "The body is not text."),
    };
    AppError::new(status, "integration_not_believed", message)
}

// ---- the owner's side ----

/// An incoming address as the owner sees it: never the address or its secret.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub(crate) struct HookRow {
    pub(crate) hook_id: String,
    pub(crate) name: String,
    pub(crate) address_last4: String,
    pub(crate) check_kind: String,
    pub(crate) check_header: Option<String>,
    pub(crate) check_encoding: Option<String>,
    /// Whether what the check needs is saved.
    pub(crate) ready: bool,
    pub(crate) status: String,
    pub(crate) last_received_at: Option<DateTime<Utc>>,
    pub(crate) refused_count: i32,
    pub(crate) last_refused_at: Option<DateTime<Utc>>,
    pub(crate) last_refused_for: Option<String>,
    pub(crate) created_at: DateTime<Utc>,
}

impl HookRow {
    /// Whether this choice changes what is believed, which needs proof.
    pub(crate) fn believes_other(&self, check: &Check, secret: Option<&str>) -> bool {
        secret.is_some()
            || self.check_kind != check.kind
            || self.check_header != check.header
            || self.check_encoding != check.encoding
    }
}

const COLUMNS: &str = "hook_id, name, address_last4, check_kind, check_header, check_encoding,
    (check_kind = 'address' OR sealed_secret IS NOT NULL) AS ready, status, last_received_at,
    refused_count, last_refused_at, last_refused_for, created_at";

fn gone() -> AppError {
    AppError::not_found("This incoming address was not found.")
}

fn secret_of(hook_id: &str) -> String {
    format!("{hook_id}:secret")
}

pub(crate) async fn list(
    conn: &mut PgConnection,
    business_id: &str,
) -> Result<Vec<HookRow>, AppError> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLUMNS} FROM kawave_control.incoming_hooks
          WHERE business_id = $1 ORDER BY created_at, hook_id"
    )))
    .bind(business_id)
    .fetch_all(conn)
    .await?)
}

/// One address, held until the end of the transaction.
pub(crate) async fn lock(
    conn: &mut PgConnection,
    business_id: &str,
    hook_id: &str,
) -> Result<HookRow, AppError> {
    sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {COLUMNS} FROM kawave_control.incoming_hooks
          WHERE business_id = $1 AND hook_id = $2 FOR UPDATE"
    )))
    .bind(business_id)
    .bind(hook_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(gone)
}

async fn audit(
    conn: &mut PgConnection,
    user_id: &str,
    action: &str,
    hook_id: &str,
    payload: Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, 'incoming_hook', $4, $5)",
    )
    .bind(crate::ids::new_id())
    .bind(user_id)
    .bind(action)
    .bind(hook_id)
    .bind(payload)
    .execute(conn)
    .await?;
    Ok(())
}

/// What the owner chose for an address. The secret may come later: most
/// senders show theirs only once they know the address.
pub(crate) struct Wanted {
    pub(crate) name: String,
    pub(crate) check: Check,
    pub(crate) secret: Option<String>,
}

impl Wanted {
    fn sealed(
        &self,
        held: &Integrations,
        business_id: &str,
        hook_id: &str,
    ) -> Result<Option<String>, AppError> {
        self.secret
            .as_deref()
            .filter(|_| self.check.kind != CheckKind::Address.as_str())
            .map(|secret| {
                let secret = self.check.checked_secret(secret)?;
                held.seal(business_id, &secret_of(hook_id), &secret)
            })
            .transpose()
    }
}

/// The address is in the answer and nowhere else.
pub(crate) async fn create(
    conn: &mut PgConnection,
    held: &Integrations,
    business_id: &str,
    user_id: &str,
    wanted: &Wanted,
) -> Result<(HookRow, String), AppError> {
    // An address that could never keep a secret would refuse everything.
    held.sealing_key()?;
    let name = checked_name(&wanted.name)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('integration-incoming:' || $1))")
        .bind(business_id)
        .execute(&mut *conn)
        .await?;
    let live: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM kawave_control.incoming_hooks WHERE business_id = $1",
    )
    .bind(business_id)
    .fetch_one(&mut *conn)
    .await?;
    if live >= MOST_ADDRESSES {
        return Err(AppError::conflict(
            "This shop has 10 incoming addresses, the most there can be. Remove one you no longer use.",
        ));
    }
    let hook_id = format!("inh_{}", uuid::Uuid::new_v4().simple());
    let address = Fresh::new(Kind::IncomingAddress);
    sqlx::query(
        "INSERT INTO kawave_control.incoming_hooks
             (hook_id, business_id, name, address_hash, address_last4, check_kind, check_header,
              check_encoding, sealed_secret, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(&hook_id)
    .bind(business_id)
    .bind(&name)
    .bind(address.hash())
    .bind(address.last4())
    .bind(&wanted.check.kind)
    .bind(&wanted.check.header)
    .bind(&wanted.check.encoding)
    .bind(wanted.sealed(held, business_id, &hook_id)?)
    .bind(user_id)
    .execute(&mut *conn)
    .await?;
    audit(
        conn,
        user_id,
        "incoming_hook.create",
        &hook_id,
        json!({ "name": name, "check": wanted.check.kind }),
    )
    .await?;
    Ok((
        lock(conn, business_id, &hook_id).await?,
        whole(held, &address),
    ))
}

fn whole(held: &Integrations, address: &Fresh) -> String {
    format!("{}{PATH}/{}", held.origin(), address.expose())
}

/// A secret left out stays, unless the check it was for has changed.
pub(crate) async fn update(
    conn: &mut PgConnection,
    held: &Integrations,
    business_id: &str,
    user_id: &str,
    before: &HookRow,
    wanted: &Wanted,
) -> Result<HookRow, AppError> {
    let name = checked_name(&wanted.name)?;
    let sealed = wanted.sealed(held, business_id, &before.hook_id)?;
    let other_check = before.check_kind != wanted.check.kind;
    sqlx::query(
        "UPDATE kawave_control.incoming_hooks
            SET name = $3, check_kind = $4, check_header = $5, check_encoding = $6,
                sealed_secret = COALESCE($7, CASE WHEN $8 THEN NULL ELSE sealed_secret END),
                refused_count = CASE WHEN $9 THEN 0 ELSE refused_count END,
                last_refused_at = CASE WHEN $9 THEN NULL ELSE last_refused_at END,
                last_refused_for = CASE WHEN $9 THEN NULL ELSE last_refused_for END,
                updated_at = clock_timestamp()
          WHERE business_id = $1 AND hook_id = $2",
    )
    .bind(business_id)
    .bind(&before.hook_id)
    .bind(&name)
    .bind(&wanted.check.kind)
    .bind(&wanted.check.header)
    .bind(&wanted.check.encoding)
    .bind(sealed)
    .bind(other_check)
    .bind(before.believes_other(&wanted.check, wanted.secret.as_deref()))
    .execute(&mut *conn)
    .await?;
    audit(
        conn,
        user_id,
        "incoming_hook.update",
        &before.hook_id,
        json!({ "name": name, "check": wanted.check.kind }),
    )
    .await?;
    lock(conn, business_id, &before.hook_id).await
}

pub(crate) async fn switch(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    hook_id: &str,
    on: bool,
) -> Result<HookRow, AppError> {
    let before = lock(conn, business_id, hook_id).await?;
    if (before.status == "on") == on {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE kawave_control.incoming_hooks
            SET status = $2, updated_at = clock_timestamp() WHERE hook_id = $1",
    )
    .bind(hook_id)
    .bind(if on { "on" } else { "off" })
    .execute(&mut *conn)
    .await?;
    let action = if on {
        "incoming_hook.turn_on"
    } else {
        "incoming_hook.turn_off"
    };
    audit(
        conn,
        user_id,
        action,
        hook_id,
        json!({ "name": before.name }),
    )
    .await?;
    lock(conn, business_id, hook_id).await
}

/// A new address; the earlier one stops at once.
pub(crate) async fn replace_address(
    conn: &mut PgConnection,
    held: &Integrations,
    business_id: &str,
    user_id: &str,
    hook_id: &str,
) -> Result<(HookRow, String), AppError> {
    let before = lock(conn, business_id, hook_id).await?;
    let address = Fresh::new(Kind::IncomingAddress);
    sqlx::query(
        "UPDATE kawave_control.incoming_hooks
            SET address_hash = $2, address_last4 = $3, updated_at = clock_timestamp()
          WHERE hook_id = $1",
    )
    .bind(hook_id)
    .bind(address.hash())
    .bind(address.last4())
    .execute(&mut *conn)
    .await?;
    audit(
        conn,
        user_id,
        "incoming_hook.new_address",
        hook_id,
        json!({ "name": before.name }),
    )
    .await?;
    Ok((
        lock(conn, business_id, hook_id).await?,
        whole(held, &address),
    ))
}

pub(crate) async fn remove(
    conn: &mut PgConnection,
    business_id: &str,
    user_id: &str,
    hook_id: &str,
) -> Result<(), AppError> {
    let before = lock(conn, business_id, hook_id).await?;
    sqlx::query("DELETE FROM kawave_control.incoming_hooks WHERE hook_id = $1")
        .bind(hook_id)
        .execute(&mut *conn)
        .await?;
    audit(
        conn,
        user_id,
        "incoming_hook.remove",
        hook_id,
        json!({ "name": before.name }),
    )
    .await
}

// ---- what arrived ----

/// An event another application sent, without its body.
#[derive(Debug, Serialize, JsonSchema, sqlx::FromRow)]
pub(crate) struct IncomingEvent {
    pub(crate) id: String,
    /// The incoming address it came to.
    pub(crate) address_id: String,
    pub(crate) address_name: String,
    /// What the sender calls it, when it says.
    #[serde(rename = "type")]
    pub(crate) event_type: Option<String>,
    pub(crate) received_at: DateTime<Utc>,
}

/// An event with what was sent.
#[derive(Debug, Serialize, JsonSchema)]
pub(crate) struct IncomingEventBody {
    #[serde(flatten)]
    pub(crate) event: IncomingEvent,
    pub(crate) content_type: String,
    /// The JSON that was sent, or its text when it is something else.
    pub(crate) body: Value,
}

const EVENT_COLUMNS: &str = "v.incoming_id AS id, v.hook_id AS address_id,
    h.name AS address_name, v.event_type, v.received_at";

/// The newest events, of one address or of all.
pub(crate) async fn events(
    conn: &mut PgConnection,
    business_id: &str,
    hook_id: Option<&str>,
    span: &Span,
) -> Result<Page<IncomingEvent>, AppError> {
    let mut rows: Vec<IncomingEvent> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {EVENT_COLUMNS} FROM kawave_control.incoming_events v
           JOIN kawave_control.incoming_hooks h ON h.hook_id = v.hook_id
          WHERE v.business_id = $1 AND ($2::text IS NULL OR v.hook_id = $2)
          ORDER BY v.received_at DESC, v.incoming_id DESC OFFSET $3 LIMIT $4"
    )))
    .bind(business_id)
    .bind(hook_id)
    .bind(span.offset)
    .bind(span.limit + 1)
    .fetch_all(conn)
    .await?;
    let has_more = i64::try_from(rows.len()).is_ok_and(|found| found > span.limit);
    rows.truncate(usize::try_from(span.limit).unwrap_or(usize::MAX));
    Ok(Page { rows, has_more })
}

pub(crate) async fn newest(
    conn: &mut PgConnection,
    business_id: &str,
    hook_id: &str,
) -> Result<Vec<IncomingEvent>, AppError> {
    let span = Span {
        limit: SHOWN,
        ..Span::default()
    };
    Ok(events(conn, business_id, Some(hook_id), &span).await?.rows)
}

pub(crate) async fn event(
    conn: &mut PgConnection,
    business_id: &str,
    incoming_id: &str,
) -> Result<IncomingEventBody, AppError> {
    #[derive(sqlx::FromRow)]
    struct Row {
        #[sqlx(flatten)]
        event: IncomingEvent,
        content_type: String,
        body: String,
    }
    let row: Row = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT {EVENT_COLUMNS}, v.content_type, v.body
           FROM kawave_control.incoming_events v
           JOIN kawave_control.incoming_hooks h ON h.hook_id = v.hook_id
          WHERE v.business_id = $1 AND v.incoming_id = $2"
    )))
    .bind(business_id)
    .bind(incoming_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(|| AppError::not_found("This event was not found. Events are kept for 30 days."))?;
    Ok(IncomingEventBody {
        event: row.event,
        content_type: row.content_type,
        body: serde_json::from_str(&row.body).unwrap_or(Value::String(row.body)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        pairs
            .iter()
            .map(|(name, value)| {
                (
                    header::HeaderName::from_static(name),
                    value.parse().unwrap(),
                )
            })
            .collect()
    }

    fn check(kind: &str, header: Option<&str>, encoding: Option<&str>) -> Check {
        Check {
            kind: kind.into(),
            header: header.map(str::to_string),
            encoding: encoding.map(str::to_string),
        }
        .checked()
        .unwrap()
    }

    fn doubt(
        check: &Check,
        secret: Option<&str>,
        sent: &HeaderMap,
        body: &[u8],
        now: i64,
    ) -> Option<Doubt> {
        believed(check, secret, sent, body, now).err()
    }

    /// Svix's published vector, under both header names senders use.
    #[test]
    fn standard_webhooks_are_checked_whole_and_in_time() {
        let secret = Some("whsec_plJ3nmyCDGBKInavdOK15jsl");
        let body = br#"{"event_type":"ping","data":{"success":true}}"#;
        let standard = check("standard", None, None);
        let at = 1_731_705_121;
        let signed = "v2,x v1,AAAA v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=";
        for names in [
            ["webhook-id", "webhook-timestamp", "webhook-signature"],
            ["svix-id", "svix-timestamp", "svix-signature"],
        ] {
            let sent = headers(&[
                (names[0], "msg_loFOjxBNrRLzqYUf"),
                (names[1], "1731705121"),
                (names[2], signed),
            ]);
            assert_eq!(
                believed(&standard, secret, &sent, body, at + 300),
                Ok(Some("msg_loFOjxBNrRLzqYUf".to_string()))
            );
            let refused = |secret, body: &[u8], now| doubt(&standard, secret, &sent, body, now);
            assert_eq!(refused(secret, body, at + 301), Some(Doubt::WrongTime));
            assert_eq!(refused(secret, body, at - 301), Some(Doubt::WrongTime));
            assert_eq!(refused(secret, b"{}", at), Some(Doubt::WrongSignature));
            assert_eq!(
                refused(Some("whsec_AAAA"), body, at),
                Some(Doubt::WrongSignature)
            );
            assert_eq!(refused(None, body, at), Some(Doubt::NoSecret));
        }
        assert_eq!(
            doubt(&standard, secret, &HeaderMap::new(), body, at),
            Some(Doubt::NoSignature)
        );
    }

    /// Computed apart with OpenSSL for this key, time and body.
    #[test]
    fn stripe_signatures_are_read_in_any_order() {
        let at = 1_700_000_000;
        let good = "c89214b5b5da833daed6f0b8c5bb6bd58cea9022bd80ccc78230f3942d632925";
        let kind = check("stripe", None, None);
        let body = br#"{"id":"evt_1"}"#;
        let sent = |value: &str| headers(&[("stripe-signature", value)]);
        let zero = "0".repeat(64);
        for value in [
            format!("t=1700000000,v1={good}"),
            format!("v0=ab,v1={zero},v1={good},t=1700000000,extra"),
        ] {
            assert!(believed(&kind, Some("whsec_test"), &sent(&value), body, at).is_ok());
        }
        for (value, now, why) in [
            (
                format!("t=1700000000,v1={good}"),
                at + 301,
                Doubt::WrongTime,
            ),
            (format!("t=1700000001,v1={good}"), at, Doubt::WrongSignature),
            (format!("t=1700000000,v0={good}"), at, Doubt::WrongSignature),
            (format!("v1={good}"), at, Doubt::NoSignature),
        ] {
            let found = doubt(&kind, Some("whsec_test"), &sent(&value), body, now);
            assert_eq!(found, Some(why), "{value}");
        }
    }

    /// GitHub's published example, and the same bytes the way Shopify and
    /// Typeform write them.
    #[test]
    fn a_signed_body_is_read_in_each_senders_writing() {
        let secret = Some("It's a Secret to Everybody");
        let hex = "757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
        let base64 = STANDARD.encode(unhex(hex).unwrap());
        for (header, encoding, value) in [
            ("x-hub-signature-256", "hex", format!("sha256={hex}")),
            ("x-shopify-hmac-sha256", "base64", base64.clone()),
            ("typeform-signature", "base64", format!("sha256={base64}")),
        ] {
            let kind = check("signed_body", Some(header), Some(encoding));
            let sent = headers(&[(header, &value)]);
            let event = believed(&kind, secret, &sent, b"Hello, World!", 0).unwrap();
            assert!(event.is_some());
            let about = |topic: &str| {
                let sent = headers(&[(header, &value), ("x-shopify-topic", topic)]);
                believed(&kind, secret, &sent, b"Hello, World!", 0).unwrap()
            };
            assert_eq!(about("orders/paid"), about("orders/paid"));
            assert_ne!(about("orders/paid"), about("orders/create"));
            assert_eq!(
                doubt(&kind, secret, &sent, b"Hello, World", 0),
                Some(Doubt::WrongSignature)
            );
            assert_eq!(
                doubt(&kind, secret, &HeaderMap::new(), b"", 0),
                Some(Doubt::NoSignature)
            );
        }
        assert_eq!(unhex("é0"), None);
        assert_eq!(unhex("abc"), None);
    }

    #[test]
    fn a_header_key_is_taken_with_or_without_its_scheme() {
        let kind = check("header", Some(" Authorization "), Some("hex"));
        assert_eq!(kind.encoding, None);
        let basic = format!("Basic {}", STANDARD.encode("shop:pass"));
        for (secret, sent, right) in [
            ("shop:pass", "Bearer shop:pass", true),
            ("shop:pass", basic.as_str(), true),
            ("Token abc", "Token abc", true),
            ("shop:pass", "Bearer shop:past", false),
            ("shop:pass", "Token shop:pass", false),
        ] {
            let sent = headers(&[("authorization", sent)]);
            let found = believed(&kind, Some(secret), &sent, b"", 0);
            assert_eq!(found.is_ok(), right, "{secret}");
        }
        let other = check("header", Some("X-Key"), None);
        let sent = headers(&[("x-key", "Bearer k"), ("webhook-id", "7")]);
        assert_eq!(
            doubt(&other, Some("k"), &sent, b"", 0),
            Some(Doubt::WrongSignature)
        );
        assert_eq!(
            believed(&other, Some("Bearer k"), &sent, b"", 0),
            Ok(Some("7".to_string()))
        );
        let open = check("address", None, None);
        assert_eq!(believed(&open, None, &HeaderMap::new(), b"", 0), Ok(None));
    }

    #[test]
    fn an_event_is_named_the_way_its_sender_does() {
        let none = HeaderMap::new();
        let github = headers(&[("x-github-event", "push")]);
        assert_eq!(type_of(&github, "{}").as_deref(), Some("push"));
        assert_eq!(
            type_of(&none, r#"{"type":"invoice.paid"}"#).as_deref(),
            Some("invoice.paid")
        );
        assert_eq!(type_of(&none, r#"{"type":3,"event":" "}"#), None);
        assert_eq!(type_of(&none, "a=1"), None);
        assert!(only_asks(b"webhook_id=12"));
        assert!(!only_asks(b"webhook_id=12&total=5"));
        assert!(!only_asks(b"webhook_id="));
        assert_eq!(path_for_logs("/api/hooks/in/kwv_in_x"), PATH);
        assert_eq!(path_for_logs("/api/sales"), "/api/sales");
    }
}

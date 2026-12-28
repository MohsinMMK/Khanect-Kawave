//! The one way an outside app reaches a shop. It is not a session: no
//! cookie, no person, no job, only the access the owner chose for the app.
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::Engine;
use chrono::{DateTime, Utc};
use sqlx::PgPool;

use super::Scope;
use super::credentials::{Kind, kind_of};
use crate::AppState;
use crate::auth::extract::ClientIp;
use crate::auth::session::hash_token;
use crate::error::AppError;
use crate::tenancy::{LEGACY_BUSINESS_ID, RegisteredBusinessLease, resolve_registered_business};

/// How long an app is trusted without asking the database again. Removing it
/// in Settings forgets it at once; this bounds everything else.
const KNOWN_FOR: Duration = Duration::from_secs(15);

/// The access a route needs, put on it where it is registered. A route
/// without one refuses everybody.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Needs(pub(crate) Option<Scope>);

/// An app whose key, secret or token was right.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct KnownApp {
    pub(crate) app_id: String,
    pub(crate) business_id: String,
    pub(crate) name: String,
    pub(crate) scopes: Vec<Scope>,
    pub(crate) ends_at: Option<DateTime<Utc>>,
}

impl KnownApp {
    pub(crate) fn may(&self, needed: Scope) -> bool {
        self.scopes.iter().any(|scope| scope.opens(needed))
    }
}

/// Apps seen in the last few seconds, by the hash of what they sent.
#[derive(Debug, Default)]
pub(crate) struct KnownApps {
    apps: Mutex<HashMap<String, (Instant, Arc<KnownApp>)>>,
}

impl KnownApps {
    fn get(&self, hash: &str, now: Instant) -> Option<Arc<KnownApp>> {
        let apps = self.apps.lock().unwrap_or_else(PoisonError::into_inner);
        apps.get(hash)
            .filter(|(seen, _)| now.saturating_duration_since(*seen) < KNOWN_FOR)
            .map(|(_, app)| app.clone())
    }

    fn put(&self, hash: String, app: Arc<KnownApp>, now: Instant) {
        let mut apps = self.apps.lock().unwrap_or_else(PoisonError::into_inner);
        apps.retain(|_, (seen, _)| now.saturating_duration_since(*seen) < KNOWN_FOR);
        apps.insert(hash, (now, app));
    }

    pub(crate) fn forget_app(&self, app_id: &str) {
        self.forget(|app| app.app_id == app_id);
    }

    pub(crate) fn forget_shop(&self, business_id: &str) {
        self.forget(|app| app.business_id == business_id);
    }

    fn forget(&self, matches: impl Fn(&KnownApp) -> bool) {
        let mut apps = self.apps.lock().unwrap_or_else(PoisonError::into_inner);
        apps.retain(|_, (_, app)| !matches(app));
    }
}

/// Why a request from outside was refused, with the headers its sender reads.
#[derive(Debug)]
pub(crate) struct Refused {
    error: AppError,
    retry_after: Option<u64>,
}

impl From<AppError> for Refused {
    fn from(error: AppError) -> Self {
        Self {
            error,
            retry_after: None,
        }
    }
}

impl From<sqlx::Error> for Refused {
    fn from(error: sqlx::Error) -> Self {
        AppError::from(error).into()
    }
}

impl Refused {
    pub(crate) fn slow_down(seconds: u64) -> Self {
        Self {
            error: AppError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limited",
                "Too many requests. Wait for the time in Retry-After, then try again.",
            ),
            retry_after: Some(seconds),
        }
    }
}

impl IntoResponse for Refused {
    fn into_response(self) -> Response {
        let status = self.error.status;
        let mut response = self.error.into_response();
        let headers = response.headers_mut();
        if status == StatusCode::UNAUTHORIZED {
            headers.insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        }
        if let Some(seconds) = self.retry_after {
            headers.insert(header::RETRY_AFTER, seconds.into());
        }
        response
    }
}

fn not_let_in() -> AppError {
    AppError::new(
        StatusCode::UNAUTHORIZED,
        "unauthenticated",
        "This key is missing, wrong or no longer works. Send it as Authorization: Bearer.",
    )
}

pub(crate) fn lacks(needed: Scope) -> AppError {
    let mut error = AppError::new(
        StatusCode::FORBIDDEN,
        "insufficient_access",
        "This app is not allowed to do this. The shop's owner can change its access.",
    );
    error.details = Some(serde_json::json!({ "needs": needed.as_str() }));
    error
}

/// What the app sent: a bearer token, `X-API-Key`, or the key as the user
/// name of a Basic sign-in (some tools offer nothing else). Never read from
/// the address, which logs keep.
fn presented(headers: &HeaderMap) -> Option<String> {
    let text = |name: &str| {
        headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .filter(|value| !value.is_empty())
    };
    if let Some(value) = text("authorization") {
        let (scheme, rest) = value.split_once(' ')?;
        if scheme.eq_ignore_ascii_case("bearer") {
            return Some(rest.trim().to_string());
        }
        if scheme.eq_ignore_ascii_case("basic") {
            let plain = base64::engine::general_purpose::STANDARD
                .decode(rest.trim())
                .ok()
                .and_then(|bytes| String::from_utf8(bytes).ok())?;
            let (user, password) = plain.split_once(':').unwrap_or((&plain, ""));
            let key = if user.starts_with("kwv_") {
                user
            } else {
                password
            };
            return Some(key.trim().to_string());
        }
        return None;
    }
    text("x-api-key").map(str::to_string)
}

#[derive(sqlx::FromRow)]
struct Found {
    app_id: String,
    business_id: String,
    name: String,
    scopes: Vec<String>,
    ends_at: Option<DateTime<Utc>>,
    use_noted: bool,
    shop_open: bool,
    paused: bool,
}

/// The app behind a key or access token. The shop must be open in the
/// Console's list; the original shop has no row there and is always open.
async fn look_up(control: &PgPool, kind: Kind, hash: &str) -> Result<KnownApp, AppError> {
    let holder = match kind {
        Kind::Key => {
            "SELECT s.app_id, s.ends_at, a.scopes
               FROM kawave_control.integration_secrets s
               JOIN kawave_control.integration_apps a ON a.app_id = s.app_id AND a.kind = 'key'
              WHERE s.secret_hash = $1"
        }
        Kind::AccessToken => {
            "SELECT app_id, expires_at AS ends_at, scopes FROM kawave_control.integration_tokens
              WHERE token_hash = $1 AND kind = 'access' AND revoked_at IS NULL"
        }
        _ => return Err(not_let_in()),
    };
    let found: Option<Found> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT a.app_id, a.business_id, a.name, held.scopes,
                LEAST(held.ends_at, a.expires_at) AS ends_at,
                COALESCE(a.last_used_at > clock_timestamp() - interval '5 minutes', false)
                    AS use_noted,
                (b.business_id IS NULL AND a.business_id = $2)
                    OR COALESCE(b.status = 'ready' AND b.access_status = 'approved', false)
                    AS shop_open,
                b.suspended_at IS NOT NULL AS paused
           FROM ({holder}) held
           JOIN kawave_control.integration_apps a ON a.app_id = held.app_id
           LEFT JOIN kawave_control.businesses b ON b.business_id = a.business_id
          WHERE a.revoked_at IS NULL"
    )))
    .bind(hash)
    .bind(LEGACY_BUSINESS_ID)
    .fetch_optional(control)
    .await?;
    let found = found.ok_or_else(not_let_in)?;
    if found.ends_at.is_some_and(|ends| ends <= Utc::now()) || !found.shop_open {
        return Err(not_let_in());
    }
    if found.paused {
        return Err(AppError::shop_suspended());
    }
    if !found.use_noted {
        sqlx::query(
            "UPDATE kawave_control.integration_apps SET last_used_at = clock_timestamp()
              WHERE app_id = $1",
        )
        .bind(&found.app_id)
        .execute(control)
        .await?;
    }
    Ok(KnownApp {
        app_id: found.app_id,
        business_id: found.business_id,
        name: found.name,
        scopes: found
            .scopes
            .iter()
            .filter_map(|scope| Scope::parse(scope))
            .collect(),
        ends_at: found.ends_at,
    })
}

/// The app that sent these headers, counted against its minute.
pub(crate) async fn recognise(
    state: &AppState,
    headers: &HeaderMap,
    from: &str,
) -> Result<Arc<KnownApp>, Refused> {
    let held = &state.integrations;
    let now = Instant::now();
    if let Some(seconds) = held.refusals.full(from, now) {
        return Err(Refused::slow_down(seconds));
    }
    let refuse = |error: AppError| {
        if error.status == StatusCode::UNAUTHORIZED {
            let _ = held.refusals.count(from, now);
        }
        Refused::from(error)
    };
    let sent = presented(headers).ok_or_else(not_let_in)?;
    let kind = kind_of(&sent).ok_or_else(|| refuse(not_let_in()))?;
    let hash = hash_token(&sent);
    let app = match held.known.get(&hash, now) {
        Some(app) => app,
        None => {
            let control = crate::db::require_pool(&state.control)?;
            let app = Arc::new(look_up(control, kind, &hash).await.map_err(refuse)?);
            held.known.put(hash, app.clone(), now);
            app
        }
    };
    if app.ends_at.is_some_and(|ends| ends <= Utc::now()) {
        return Err(refuse(not_let_in()));
    }
    held.requests
        .count(&app.app_id, now)
        .map_err(Refused::slow_down)?;
    Ok(app)
}

/// An outside app let in to one shop for one request.
pub(crate) struct ApiCaller {
    pub(crate) app: Arc<KnownApp>,
    lease: RegisteredBusinessLease,
}

impl ApiCaller {
    pub(crate) fn pool(&self) -> &PgPool {
        self.lease.pool()
    }

    pub(crate) fn lease(&self) -> &RegisteredBusinessLease {
        &self.lease
    }

    /// Bind a recognised app to its shop; changes wait during maintenance.
    pub(crate) async fn enter(
        state: &AppState,
        app: Arc<KnownApp>,
        changes: bool,
    ) -> Result<Self, AppError> {
        if changes {
            let settings = crate::auth::console::settings::current(state).await;
            if settings.in_maintenance(Utc::now()) {
                return Err(crate::auth::console::settings::under_maintenance());
            }
        }
        let lease = resolve_registered_business(state, &app.business_id).await?;
        Ok(Self { app, lease })
    }
}

impl FromRequestParts<AppState> for ApiCaller {
    type Rejection = Refused;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let Some(Needs(needed)) = parts.extensions.get::<Needs>().copied() else {
            tracing::error!(path = parts.uri.path(), "a public route names no access");
            return Err(AppError::internal().into());
        };
        let from = network_address(parts, state).await;
        let app = recognise(state, &parts.headers, &from).await?;
        if let Some(needed) = needed
            && !app.may(needed)
        {
            return Err(lacks(needed).into());
        }
        let changes = !matches!(parts.method, Method::GET | Method::HEAD);
        Ok(Self::enter(state, app, changes).await?)
    }
}

/// Who refused keys are counted against.
pub(crate) async fn network_address(parts: &mut Parts, state: &AppState) -> String {
    let Ok(ClientIp(ip)) = ClientIp::from_request_parts(parts, state).await;
    ip.map(|ip| ip.to_string()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sent(name: &'static str, value: &str) -> Option<String> {
        let mut headers = HeaderMap::new();
        headers.insert(name, HeaderValue::from_str(value).unwrap());
        presented(&headers)
    }

    #[test]
    fn a_key_is_read_from_the_places_tools_put_it() {
        let basic = |plain: &str| {
            format!(
                "Basic {}",
                base64::engine::general_purpose::STANDARD.encode(plain)
            )
        };
        let key = Some("kwv_key_1".to_string());
        assert_eq!(sent("authorization", "Bearer kwv_key_1"), key);
        assert_eq!(sent("authorization", "bearer  kwv_key_1 "), key);
        assert_eq!(sent("x-api-key", "kwv_key_1"), key);
        assert_eq!(sent("authorization", &basic("kwv_key_1:")), key);
        assert_eq!(sent("authorization", &basic("api:kwv_key_1")), key);
        assert_eq!(sent("authorization", "Digest x"), None);
        assert_eq!(sent("authorization", "kwv_key_1"), None);
        assert_eq!(presented(&HeaderMap::new()), None);
    }

    #[test]
    fn a_removed_app_is_forgotten_at_once() {
        let known = KnownApps::default();
        let now = Instant::now();
        let app = |id: &str, shop: &str| {
            Arc::new(KnownApp {
                app_id: id.into(),
                business_id: shop.into(),
                name: "n8n".into(),
                scopes: vec![Scope::SalesRead],
                ends_at: None,
            })
        };
        known.put("one".into(), app("a", "shop"), now);
        known.put("two".into(), app("b", "shop"), now);
        known.forget_app("a");
        assert!(known.get("one", now).is_none());
        assert!(known.get("two", now).is_some());
        assert!(known.get("two", now + KNOWN_FOR).is_none());
        known.forget_shop("shop");
        assert!(known.get("two", now).is_none());
    }
}

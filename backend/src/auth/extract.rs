use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum_extra::extract::CookieJar;
use serde::Serialize;
use sqlx::PgPool;

use crate::AppState;
use crate::auth::session::{
    CSRF_COOKIE, SESSION_COOKIE, hash_token, is_managed_session_token, tokens_match,
};
use crate::db::require_pool;
use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Owner,
    Accountant,
    Cashier,
}

impl Role {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "owner" => Ok(Self::Owner),
            "accountant" => Ok(Self::Accountant),
            "cashier" => Ok(Self::Cashier),
            _ => Err(AppError::internal()),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Accountant => "accountant",
            Self::Cashier => "cashier",
        }
    }
}

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub id: String,
    pub username: String,
    pub role: Role,
    /// The person's work on top of their role (`users.job`).
    pub job: crate::auth::job::Job,
    pub session_id: String,
    pub csrf_token: String,
    /// Canonical identity for managed sessions; `None` for legacy sessions.
    /// C1 session controls (list/revoke/switch/password-change) key off this,
    /// never off client-supplied ids.
    pub identity_id: Option<String>,
    /// Current managed business; `None` for legacy sessions.
    pub business_id: Option<String>,
    /// Lane A tenant binding. Legacy sessions carry the public-schema pool;
    /// managed sessions carry the schema-pinned pool resolved from the
    /// control-plane directory. Never a global default: missing context is
    /// represented by failing before an `AuthUser` exists.
    pub tenant: crate::tenancy::TenantSelection,
    /// Per-person permission adjustments loaded with the session read
    /// (migration 0083). Owners ignore them; see `Capability::effective`.
    pub permission_overrides: Vec<crate::auth::capabilities::PermissionOverride>,
    /// A managed account that signed up with Google and has not created its
    /// first password yet. `AuthUser` refuses it (`password_required`); only
    /// the routes that let the person finish take `AllowPasswordPending`.
    pub password_pending: bool,
    /// The current business was started by signup and is waiting for the
    /// product owner's approval (control migration 0011). `AuthUser`
    /// refuses it (`access_pending`); only setup, the access-code routes,
    /// the person's shops (list, start, switch) and their own account
    /// security take `AllowAccessPending`.
    pub access_pending: bool,
}

impl AuthUser {
    /// Effective permission: the job's default adjusted by this person's stored
    /// adjustments. Never widens role-based visibility (cost, profit and
    /// document-kind redaction still key off `role`).
    pub fn can(&self, capability: crate::auth::capabilities::Capability) -> bool {
        capability.effective(self.job, &self.permission_overrides)
    }

    /// Effective capability list for `/api/auth/me`, login and switch.
    pub fn capabilities(&self) -> Vec<crate::auth::capabilities::Capability> {
        crate::auth::capabilities::Capability::effective_for(self.job, &self.permission_overrides)
    }

    pub fn require_capability(
        &self,
        capability: crate::auth::capabilities::Capability,
    ) -> Result<(), AppError> {
        if self.can(capability) {
            Ok(())
        } else {
            Err(AppError::forbidden())
        }
    }

    /// Authenticated business pool for every business handler (media,
    /// imports/exports, reports, readiness included). Legacy sessions use
    /// the legacy pool; managed sessions use their pinned tenant pool.
    /// Fails closed (401/503), never falls back to another business.
    pub fn tenant_pool(&self, state: &AppState) -> Result<PgPool, AppError> {
        match &self.tenant {
            crate::tenancy::TenantSelection::Legacy => require_pool(&state.database).cloned(),
            crate::tenancy::TenantSelection::Managed(context) => Ok(context.pool.clone()),
        }
    }

    /// Kitchen and Housekeeping are refused everywhere a role is asked for:
    /// they reach only the routes that name a capability they hold, and the signed-in routes
    /// every page needs.
    pub fn require_role(&self, allowed: &[Role]) -> Result<(), AppError> {
        if self.job.only().is_none() && allowed.contains(&self.role) {
            Ok(())
        } else {
            Err(AppError::forbidden())
        }
    }
}

/// (session, csrf, user, username, role, touch_due, device_unknown, override
/// keys, allowed, book currency, money scale, job).
type LegacySessionRow = (
    String,
    String,
    String,
    String,
    String,
    bool,
    bool,
    Vec<String>,
    Vec<bool>,
    String,
    i32,
    Option<String>,
);

/// The request's browser for naming a sign-in in Settings › Security: the
/// User-Agent header, trimmed and cut to 512 characters, or none when it is
/// absent or carries control characters. Never used for authorization.
pub fn session_device(headers: &axum::http::HeaderMap) -> Option<String> {
    let raw = headers
        .get(axum::http::header::USER_AGENT)?
        .to_str()
        .ok()?
        .trim();
    if raw.is_empty() || raw.chars().any(char::is_control) {
        return None;
    }
    Some(
        raw.chars()
            .take(512)
            .collect::<String>()
            .trim_end()
            .to_string(),
    )
}

struct SessionRow {
    session_id: String,
    csrf_token: String,
    user_id: String,
    username: String,
    role: String,
    job: Option<String>,
}

pub async fn load_user_from_cookie(
    pool: &PgPool,
    jar: &CookieJar,
    device: Option<&str>,
) -> Result<AuthUser, AppError> {
    let token = jar
        .get(SESSION_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(AppError::unauthenticated)?;
    let token_hash = hash_token(&token);
    let row = sqlx::query_as::<_, LegacySessionRow>(
        "SELECT s.id, s.csrf_token, u.id, u.username, u.role,
                (s.last_seen_at <= now() - interval '1 minute') AS touch_due,
                (s.user_agent IS NULL) AS device_unknown,
                ARRAY(SELECT o.permission FROM staff_permission_adjustments o
                      WHERE o.user_id = u.id ORDER BY o.permission) AS override_keys,
                ARRAY(SELECT o.allowed FROM staff_permission_adjustments o
                      WHERE o.user_id = u.id ORDER BY o.permission) AS override_allowed,
                business_currency(), business_money_scale(), u.job
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1
           AND s.revoked_at IS NULL
           AND s.expires_at > now()
           AND u.is_active = TRUE",
    )
    .bind(token_hash)
    .fetch_optional(pool)
    .await?
    .ok_or_else(AppError::unauthenticated)?;
    let touch_due = row.5;
    let record_device = row.6 && device.is_some();
    let permission_overrides = crate::auth::capabilities::parse_overrides(row.7, row.8);
    crate::money::set_book(crate::money::Book::new(&row.9, row.10));
    let session = SessionRow {
        session_id: row.0,
        csrf_token: row.1,
        user_id: row.2,
        username: row.3,
        role: row.4,
        job: row.11,
    };
    // One write a minute, plus the first request that names the browser.
    // The lookup above already decided, on the database clock.
    if touch_due || record_device {
        sqlx::query(
            "UPDATE sessions
             SET last_seen_at = CASE WHEN last_seen_at <= now() - interval '1 minute'
                                     THEN now() ELSE last_seen_at END,
                 user_agent = COALESCE(user_agent, $2)
             WHERE id = $1",
        )
        .bind(&session.session_id)
        .bind(device)
        .execute(pool)
        .await?;
    }
    let role = Role::parse(&session.role)?;
    Ok(AuthUser {
        id: session.user_id,
        username: session.username,
        role,
        job: crate::auth::job::Job::stored(role, session.job.as_deref()),
        session_id: session.session_id,
        csrf_token: session.csrf_token,
        identity_id: None,
        business_id: None,
        tenant: crate::tenancy::TenantSelection::Legacy,
        permission_overrides,
        password_pending: false,
        access_pending: false,
    })
}

pub fn require_csrf(
    jar: &CookieJar,
    headers: &axum::http::HeaderMap,
    user: &AuthUser,
) -> Result<(), AppError> {
    let header = headers
        .get("x-csrf-token")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let cookie = jar.get(CSRF_COOKIE).map(|c| c.value()).unwrap_or("");
    if header.is_empty()
        || cookie.is_empty()
        || !tokens_match(header, cookie)
        || !tokens_match(header, &user.csrf_token)
    {
        return Err(AppError::csrf());
    }
    Ok(())
}

pub struct ClientIp(pub Option<IpAddr>);

/// Client address for pre-auth throttles. The TCP peer by default. Only when
/// the operator opted in (`trust_loopback_proxy`) AND the peer is loopback is
/// the right-most `X-Forwarded-For` entry used: the entry the local reverse
/// proxy sets itself, replacing whatever the client sent. An absent or unparseable header falls back to the peer.
pub fn resolve_client_ip(
    peer: Option<IpAddr>,
    headers: &axum::http::HeaderMap,
    trust_loopback_proxy: bool,
) -> Option<IpAddr> {
    let peer_ip = peer?;
    if !trust_loopback_proxy || !peer_ip.is_loopback() {
        return Some(peer_ip);
    }
    let forwarded = headers
        .get_all("x-forwarded-for")
        .iter()
        .next_back()
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.rsplit(',').next())
        .and_then(|entry| entry.trim().parse::<IpAddr>().ok());
    Some(forwarded.unwrap_or(peer_ip))
}

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|info| info.0.ip());
        Ok(ClientIp(resolve_client_ip(
            peer,
            &parts.headers,
            state.trust_loopback_proxy,
        )))
    }
}

/// The first password is required on the server, not only by the app's
/// route guards (`docs/specs/platform.md`, Google-only accounts).
fn password_required() -> AppError {
    AppError::new(
        axum::http::StatusCode::FORBIDDEN,
        "password_required",
        "Create a password to continue.",
    )
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = authenticate(parts, state).await?;
        if user.password_pending {
            return Err(password_required());
        }
        if user.access_pending {
            return Err(access_pending());
        }
        Ok(user)
    }
}

/// A shop waiting for approval is held on the server too
/// (`docs/specs/platform.md`, Shop access).
fn access_pending() -> AppError {
    AppError::new(
        axum::http::StatusCode::FORBIDDEN,
        "access_pending",
        "Your shop is waiting for access.",
    )
}

/// A signed-in person whose shop may still be waiting for approval. Taken
/// by shop setup, the access-code route, the person's shops (list, start,
/// switch) and their own account security (sessions, password, Google link); the
/// first password is still required.
pub struct AllowAccessPending(pub AuthUser);

impl FromRequestParts<AppState> for AllowAccessPending {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = authenticate(parts, state).await?;
        if user.password_pending {
            return Err(password_required());
        }
        Ok(Self(user))
    }
}

/// A signed-in person who may still owe their first password (and whose
/// shop may still be waiting). Only the routes that let them finish take
/// it: `/me`, sign-out, Google confirm and password-set.
pub struct AllowPasswordPending(pub AuthUser);

impl FromRequestParts<AppState> for AllowPasswordPending {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        Ok(Self(authenticate(parts, state).await?))
    }
}

async fn authenticate(parts: &Parts, state: &AppState) -> Result<AuthUser, AppError> {
    let pool = require_pool(&state.database)?;
    let jar = CookieJar::from_headers(&parts.headers);
    let device = session_device(&parts.headers);
    // A token issued with the managed prefix can never be a legacy session
    // (legacy tokens are plain base64url), so it goes straight to the managed
    // directory and spends nothing on the legacy pool. Unprefixed tokens keep
    // the original order: legacy policy stays separately authorized, so
    // pre-tenancy sessions resolve against the legacy pool first. Only an
    // authentication miss (unknown token) falls through to the managed
    // directory, which still serves managed sessions issued before the
    // prefix; legacy infra errors (DB outage, saturation) propagate with
    // their own status instead of masking as 401.
    let managed_token = jar
        .get(SESSION_COOKIE)
        .is_some_and(|cookie| is_managed_session_token(cookie.value()));
    let user = if managed_token {
        load_managed_user(state, &jar, device.as_deref()).await?
    } else {
        match load_user_from_cookie(pool, &jar, device.as_deref()).await {
            Ok(user) => user,
            Err(error) if error.is_auth_failure() => {
                load_managed_user(state, &jar, device.as_deref()).await?
            }
            Err(error) => return Err(error),
        }
    };
    crate::auth::business_context::BusinessContext::from_user(&user)?
        .require_expected(&parts.headers)?;
    if !matches!(
        parts.method,
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) {
        require_csrf(&jar, &parts.headers, &user)?;
        refuse_during_maintenance(parts, state).await?;
    }
    Ok(user)
}

/// During a Console maintenance window, staff changes are refused. Reading,
/// signing out, switching shop, securing the account (password, two-step,
/// sessions, Google sign-in), dismissing notices, writing to support and downloading the
/// shop's records still work. Creating a shop, accepting an invitation and
/// profile changes wait until it ends.
async fn refuse_during_maintenance(parts: &Parts, state: &AppState) -> Result<(), AppError> {
    if open_during_maintenance(parts.uri.path()) {
        return Ok(());
    }
    let settings = crate::auth::console::settings::current(state).await;
    if settings.in_maintenance(chrono::Utc::now()) {
        return Err(crate::auth::console::settings::under_maintenance());
    }
    Ok(())
}

fn open_during_maintenance(path: &str) -> bool {
    matches!(
        path,
        "/api/auth/logout"
            | "/api/auth/switch"
            | "/api/auth/password-change"
            | "/api/auth/password-set"
            | "/api/auth/google/confirm"
            | "/api/auth/google/unlink"
            | "/api/shop-data/export"
    ) || path.starts_with("/api/auth/sessions")
        || path.starts_with("/api/auth/two-factor")
        || path.starts_with("/api/announcements")
        || path.starts_with("/api/support/")
}

/// Resolve a managed (control-plane directory) session into an `AuthUser`
/// bound to a lease-pinned tenant pool. Fails closed when control is
/// unconfigured, the token is unknown, or any authority check fails.
/// Control infra errors (DB outage, saturation) propagate as 503/500;
/// unknown/invalid tokens stay 401 and never select a business.
async fn load_managed_user(
    state: &AppState,
    jar: &CookieJar,
    device: Option<&str>,
) -> Result<AuthUser, AppError> {
    let token = jar
        .get(SESSION_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(AppError::unauthenticated)?;
    let token_hash = hash_token(&token);
    let control = require_pool(&state.control)?;
    // Business + schema come from the directory row, never from the client,
    // so pool construction never trusts client input. The same read carries
    // everything the authority checks need: one control round trip.
    let dir = crate::tenancy::load_managed_directory(control, &token_hash, device)
        .await?
        .ok_or_else(AppError::unauthenticated)?;
    crate::tenancy::validate_tenant_schema(&dir.schema_name)?;
    let base = state
        .connect_options
        .as_ref()
        .ok_or_else(AppError::unauthenticated)?;
    // A business that is not ready yet is unavailable, not unauthenticated.
    if dir.business_status != "ready" {
        return Err(AppError::unavailable());
    }
    // Suspending revokes the shop's sessions; this catches any request that
    // read its session just before.
    if dir.suspended {
        return Err(AppError::shop_suspended());
    }
    // Lease-pinned pool for the directory-owned business. The lease lives
    // in the returned context, so eviction cannot close it mid-request.
    let lease = state
        .tenants
        .acquire_ready(base, &dir.business_id, &dir.schema_name)
        .await?;
    let (meta, domain_role, actor) =
        crate::tenancy::verify_managed_session(control, &lease, &dir, device).await?;
    let permission_overrides =
        crate::auth::capabilities::parse_overrides(actor.override_keys, actor.override_allowed);
    // CSRF token authority is the directory row read above, with whether the
    // identity still owes its first password and whether the business is
    // still waiting for access.
    let password_pending = dir.password_pending.ok_or_else(AppError::unauthenticated)?;
    let (actor_id, username) = (actor.user_id, actor.username);
    let (csrf, access_pending) = (dir.csrf_token, dir.access_pending);
    let session_id = meta.session_id.clone();
    let managed_identity = meta.identity_id.clone();
    let managed_business = meta.business_id.clone();
    let context =
        crate::tenancy::TenantContext::from_lease(lease).with_session(meta, control.clone());
    let role = Role::parse(domain_role.domain_alias())?;
    Ok(AuthUser {
        id: actor_id,
        username,
        role,
        job: crate::auth::job::Job::stored(role, actor.job.as_deref()),
        session_id,
        csrf_token: csrf,
        identity_id: Some(managed_identity),
        business_id: Some(managed_business),
        tenant: crate::tenancy::TenantSelection::Managed(Box::new(context)),
        permission_overrides,
        password_pending,
        access_pending,
    })
}

#[cfg(test)]
mod client_ip_tests {
    use super::resolve_client_ip;
    use axum::http::{HeaderMap, HeaderValue};
    use std::net::IpAddr;

    fn ip(raw: &str) -> IpAddr {
        raw.parse().expect("ip")
    }

    fn forwarded(values: &[&str]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for value in values {
            headers.append(
                "x-forwarded-for",
                HeaderValue::from_str(value).expect("header"),
            );
        }
        headers
    }

    #[test]
    fn default_off_ignores_forwarded_for() {
        let headers = forwarded(&["203.0.113.9"]);
        assert_eq!(
            resolve_client_ip(Some(ip("127.0.0.1")), &headers, false),
            Some(ip("127.0.0.1"))
        );
    }

    #[test]
    fn trusted_loopback_uses_rightmost_entry() {
        let headers = forwarded(&["198.51.100.1, 203.0.113.9"]);
        assert_eq!(
            resolve_client_ip(Some(ip("127.0.0.1")), &headers, true),
            Some(ip("203.0.113.9"))
        );
        let split = forwarded(&["198.51.100.1", "2001:db8::7"]);
        assert_eq!(
            resolve_client_ip(Some(ip("::1")), &split, true),
            Some(ip("2001:db8::7"))
        );
    }

    #[test]
    fn non_loopback_peer_is_never_trusted() {
        let headers = forwarded(&["203.0.113.9"]);
        assert_eq!(
            resolve_client_ip(Some(ip("192.0.2.4")), &headers, true),
            Some(ip("192.0.2.4"))
        );
    }

    #[test]
    fn missing_or_bad_header_falls_back_to_peer() {
        assert_eq!(
            resolve_client_ip(Some(ip("127.0.0.1")), &HeaderMap::new(), true),
            Some(ip("127.0.0.1"))
        );
        let bad = forwarded(&["not-an-ip"]);
        assert_eq!(
            resolve_client_ip(Some(ip("127.0.0.1")), &bad, true),
            Some(ip("127.0.0.1"))
        );
        assert_eq!(
            resolve_client_ip(None, &forwarded(&["203.0.113.9"]), true),
            None
        );
    }
}

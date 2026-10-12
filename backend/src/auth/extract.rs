use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum_extra::extract::CookieJar;
use serde::Serialize;
use sqlx::PgPool;

use crate::AppState;
use crate::auth::session::{CSRF_COOKIE, SESSION_COOKIE, hash_token, tokens_match};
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
}

impl AuthUser {
    /// Effective permission: role default adjusted by this person's stored
    /// adjustments. Never widens role-based visibility (cost, profit and
    /// document-kind redaction still key off `role`).
    pub fn can(&self, capability: crate::auth::capabilities::Capability) -> bool {
        capability.effective(self.role, &self.permission_overrides)
    }

    /// Effective capability list for `/api/auth/me`, login and switch.
    pub fn capabilities(&self) -> Vec<crate::auth::capabilities::Capability> {
        crate::auth::capabilities::Capability::effective_for(self.role, &self.permission_overrides)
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

    /// Tenant schema for audit/projection scoping. `None` = legacy public.
    /// Lane C/D hook (business switching, actor attribution): retained as
    /// specified interface, hence the narrow allow until lanes consume it.
    #[allow(dead_code)]
    pub fn tenant_schema(&self) -> Option<&str> {
        match &self.tenant {
            crate::tenancy::TenantSelection::Legacy => None,
            crate::tenancy::TenantSelection::Managed(context) => Some(&context.schema),
        }
    }
    pub fn require_role(&self, allowed: &[Role]) -> Result<(), AppError> {
        if allowed.contains(&self.role) {
            Ok(())
        } else {
            Err(AppError::forbidden())
        }
    }
}

/// (session, csrf, user, username, role, touch_due, override keys, allowed).
type LegacySessionRow = (
    String,
    String,
    String,
    String,
    String,
    bool,
    Vec<String>,
    Vec<bool>,
);

struct SessionRow {
    session_id: String,
    csrf_token: String,
    user_id: String,
    username: String,
    role: String,
}

pub async fn load_user_from_cookie(pool: &PgPool, jar: &CookieJar) -> Result<AuthUser, AppError> {
    let token = jar
        .get(SESSION_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(AppError::unauthenticated)?;
    let token_hash = hash_token(&token);
    let row = sqlx::query_as::<_, LegacySessionRow>(
        "SELECT s.id, s.csrf_token, u.id, u.username, u.role,
                (s.last_seen_at <= now() - interval '1 minute') AS touch_due,
                ARRAY(SELECT o.permission FROM staff_permission_overrides o
                      WHERE o.user_id = u.id ORDER BY o.permission) AS override_keys,
                ARRAY(SELECT o.allowed FROM staff_permission_overrides o
                      WHERE o.user_id = u.id ORDER BY o.permission) AS override_allowed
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
    let permission_overrides = crate::auth::capabilities::parse_overrides(row.6, row.7);
    let session = SessionRow {
        session_id: row.0,
        csrf_token: row.1,
        user_id: row.2,
        username: row.3,
        role: row.4,
    };
    // One write a minute. The lookup above already decided, on the database clock.
    if touch_due {
        sqlx::query(
            "UPDATE sessions SET last_seen_at = now()
             WHERE id = $1
               AND last_seen_at <= now() - interval '1 minute'",
        )
        .bind(&session.session_id)
        .execute(pool)
        .await?;
    }
    Ok(AuthUser {
        id: session.user_id,
        username: session.username,
        role: Role::parse(&session.role)?,
        session_id: session.session_id,
        csrf_token: session.csrf_token,
        identity_id: None,
        business_id: None,
        tenant: crate::tenancy::TenantSelection::Legacy,
        permission_overrides,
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
/// the right-most `X-Forwarded-For` entry used: that entry is the address the
/// local reverse proxy itself observed, so a client cannot choose it. An
/// absent or unparseable header falls back to the peer.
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

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let pool = require_pool(&state.database)?;
        let jar = CookieJar::from_headers(&parts.headers);
        // Legacy policy stays separately authorized: pre-tenancy sessions
        // resolve against the legacy pool first and keep legacy semantics.
        // Only an authentication miss (unknown token) falls through to the
        // managed directory; legacy infra errors (DB outage, saturation)
        // propagate with their own status instead of masking as 401.
        let user = match load_user_from_cookie(pool, &jar).await {
            Ok(user) => user,
            Err(error) if error.is_auth_failure() => load_managed_user(state, &jar).await?,
            Err(error) => return Err(error),
        };
        crate::auth::business_context::BusinessContext::from_user(&user)?
            .require_expected(&parts.headers)?;
        if !matches!(
            parts.method,
            axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
        ) {
            require_csrf(&jar, &parts.headers, &user)?;
        }
        Ok(user)
    }
}

/// Resolve a managed (control-plane directory) session into an `AuthUser`
/// bound to a lease-pinned tenant pool. Fails closed when control is
/// unconfigured, the token is unknown, or any authority check fails.
/// Control infra errors (DB outage, saturation) propagate as 503/500;
/// unknown/invalid tokens stay 401 and never select a business.
async fn load_managed_user(state: &AppState, jar: &CookieJar) -> Result<AuthUser, AppError> {
    let token = jar
        .get(SESSION_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(AppError::unauthenticated)?;
    let token_hash = hash_token(&token);
    let control = require_pool(&state.control)?;
    // Business + schema come from the directory row, never from the client.
    // A lightweight probe finds the owning business before opening the
    // pinned pool, so pool construction never trusts client input.
    let dir: Option<(String, String)> = sqlx::query_as(
        "SELECT s.business_id, b.schema_name
         FROM kawave_control.sessions s
         JOIN kawave_control.businesses b ON b.business_id = s.business_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()",
    )
    .bind(&token_hash)
    .fetch_optional(control)
    .await?;
    let Some((business_id, schema)) = dir else {
        return Err(AppError::unauthenticated());
    };
    crate::tenancy::validate_tenant_schema(&schema)?;
    let base: sqlx::postgres::PgConnectOptions = state
        .database_url
        .as_deref()
        .and_then(|url| url.parse().ok())
        .ok_or_else(AppError::unauthenticated)?;
    // Lease-pinned pool for the directory-owned business. The lease lives
    // in the returned context, so eviction cannot close it mid-request.
    let lease = state.tenants.acquire(control, &base, &business_id).await?;
    let (meta, _role) = crate::tenancy::load_managed_session(control, &lease, &token_hash).await?;
    let domain_role = crate::tenancy::CanonicalRole::parse(meta.canonical_role.as_str())?;
    // Actor display identity and per-person permission adjustments come
    // from the local projection row.
    let actor: Option<(String, String, Vec<String>, Vec<bool>)> = sqlx::query_as(
        "SELECT u.id, u.username,
                ARRAY(SELECT o.permission FROM staff_permission_overrides o
                      WHERE o.user_id = u.id ORDER BY o.permission),
                ARRAY(SELECT o.allowed FROM staff_permission_overrides o
                      WHERE o.user_id = u.id ORDER BY o.permission)
         FROM users u WHERE u.id = $1",
    )
    .bind(&meta.actor_user_id)
    .fetch_optional(lease.pool())
    .await?;
    let Some((actor_id, username, override_keys, override_allowed)) = actor else {
        return Err(AppError::unauthenticated());
    };
    let permission_overrides =
        crate::auth::capabilities::parse_overrides(override_keys, override_allowed);
    // CSRF token authority is the directory row (already rechecked inside
    // load_managed_session); reload it for the response binding.
    let csrf: Option<String> =
        sqlx::query_scalar("SELECT csrf_token FROM kawave_control.sessions WHERE token_hash = $1")
            .bind(&token_hash)
            .fetch_optional(control)
            .await?;
    let session_id = meta.session_id.clone();
    let managed_identity = meta.identity_id.clone();
    let managed_business = meta.business_id.clone();
    let context = crate::tenancy::TenantContext::from_lease(lease).with_session(meta);
    Ok(AuthUser {
        id: actor_id,
        username,
        role: Role::parse(domain_role.domain_alias())?,
        session_id,
        csrf_token: csrf.ok_or_else(AppError::unauthenticated)?,
        identity_id: Some(managed_identity),
        business_id: Some(managed_business),
        tenant: crate::tenancy::TenantSelection::Managed(Box::new(context)),
        permission_overrides,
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

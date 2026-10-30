//! Console sessions (`docs/specs/platform.md`, Approved Console contract,
//! Sign-in and sessions). Their own table and cookies, apart from shop
//! sessions in both directions:
//!
//! - the session cookie's path is `/api/console`, so a browser never sends
//!   it to a shop route, which therefore sees no shop session (`401`);
//! - the extractors here read only the Console cookies, so a shop session
//!   sent to a Console route counts as none (`404`).
//!
//! A session lasts at most 12 hours and ends after 30 minutes with no
//! request: the lookup that finds it idle revokes it. Writes need the
//! Console CSRF token. Without the Console key the Console is off and every
//! route answers as if signed out.

use std::net::IpAddr;

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum_extra::extract::CookieJar;
use axum_extra::extract::cookie::{Cookie, SameSite};
use chrono::{DateTime, Utc};
use sqlx::{PgPool, Postgres, Transaction};

use crate::AppState;
use crate::auth::extract::{resolve_client_ip, session_device};
use crate::auth::session::{hash_token, random_token, tokens_match};
use crate::db::require_pool;
use crate::error::AppError;

pub const SESSION_COOKIE: &str = "khanect_console_session";
pub const CSRF_COOKIE: &str = "khanect_console_csrf";
/// The session cookie goes to Console API routes only.
const SESSION_COOKIE_PATH: &str = "/api/console";
pub const SESSION_HOURS: i64 = 12;
pub const IDLE_MINUTES: i64 = 30;
/// How long a code entered on this session counts for "code again" actions.
pub const STEP_UP_MINUTES: i64 = 10;

/// Every Console route without a valid Console session.
pub fn hidden() -> AppError {
    AppError::not_found("Not found.")
}

/// A "code again" action on a session with no recent code.
pub fn step_up_required() -> AppError {
    AppError::new(
        axum::http::StatusCode::FORBIDDEN,
        "step_up_required",
        "Enter the code from your authenticator app to continue.",
    )
}

/// The signed-in operator, read from the control plane by session.
#[derive(Debug, Clone)]
pub struct Operator {
    pub operator_id: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub locale: String,
    pub time_zone: String,
    pub theme: String,
}

/// A live Console session and the request facts every audit row records.
#[derive(Debug, Clone)]
pub struct ConsoleSession {
    pub operator: Operator,
    pub session_id: String,
    pub csrf_token: String,
    pub credential_version: i32,
    pub expires_at: DateTime<Utc>,
    pub stepped_up_at: Option<DateTime<Utc>>,
    /// The Console key, present because the Console is on.
    pub key: [u8; 32],
    pub device: Option<String>,
    pub ip: Option<IpAddr>,
    /// Fingerprint of this request's JSON body and path
    /// (`RequestFingerprint`), when it is a Console write. An idempotent
    /// replay with the same key must carry the same fingerprint.
    pub request_hash: Option<String>,
}

/// SHA-256 of a Console write's method, path and JSON body, set by the
/// body-reading middleware in `crate::http` and read into
/// `ConsoleSession::request_hash`. Same key with another body is refused
/// (`409 idempotency_mismatch`) instead of replaying the first answer.
#[derive(Debug, Clone)]
pub struct RequestFingerprint(pub String);

impl RequestFingerprint {
    pub fn of(method: &str, path: &str, body: &[u8]) -> Self {
        use sha2::{Digest, Sha256};
        let mut digest = Sha256::new();
        digest.update(method.as_bytes());
        digest.update(b"\n");
        digest.update(path.as_bytes());
        digest.update(b"\n");
        digest.update(body);
        Self(hex::encode(digest.finalize()))
    }
}

impl ConsoleSession {
    /// Whether a code was entered on this session in the last 10 minutes,
    /// on the clock of the request that read it.
    pub fn stepped_up(&self) -> bool {
        self.stepped_up_until()
            .is_some_and(|until| until > Utc::now())
    }

    pub fn stepped_up_until(&self) -> Option<DateTime<Utc>> {
        self.stepped_up_at
            .map(|at| at + chrono::Duration::minutes(STEP_UP_MINUTES))
    }
}

type SessionRow = (
    String,
    String,
    String,
    i32,
    DateTime<Utc>,
    Option<DateTime<Utc>>,
    bool,
    bool,
    String,
    String,
    String,
    String,
    String,
    String,
);

/// The request's client address, as for shop routes.
fn client_ip(parts: &Parts, state: &AppState) -> Option<IpAddr> {
    let peer = parts
        .extensions
        .get::<ConnectInfo<std::net::SocketAddr>>()
        .map(|info| info.0.ip());
    resolve_client_ip(peer, &parts.headers, state.trust_loopback_proxy)
}

/// Find the live session for the request's Console cookie. `None` when the
/// Console is off, there is no cookie, or the session is unknown, revoked,
/// expired, idle, at an older credential version or its operator is not
/// active. An idle session is revoked here. Database errors propagate.
async fn lookup(parts: &Parts, state: &AppState) -> Result<Option<ConsoleSession>, AppError> {
    let Some(key) = state.lifecycle.console_key else {
        return Ok(None);
    };
    let jar = CookieJar::from_headers(&parts.headers);
    let Some(token) = jar
        .get(SESSION_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| !value.is_empty())
    else {
        return Ok(None);
    };
    let control = require_pool(&state.control)?;
    let row: Option<SessionRow> = sqlx::query_as(
        "SELECT s.session_id, s.csrf_token, s.operator_id, s.credential_version,
                s.expires_at, s.stepped_up_at,
                (s.last_seen_at <= now() - interval '1 minute') AS touch_due,
                (s.last_seen_at <= now() - make_interval(mins => $2)) AS idle,
                o.email_normalized, o.display_name, o.role, o.locale, o.time_zone, o.theme
         FROM kawave_control.console_sessions s
         JOIN kawave_control.console_operators o ON o.operator_id = s.operator_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
           AND s.credential_version = o.credential_version AND o.status = 'active'",
    )
    .bind(hash_token(&token))
    .bind(IDLE_MINUTES as i32)
    .fetch_optional(control)
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let (
        session_id,
        csrf_token,
        operator_id,
        credential_version,
        expires_at,
        stepped_up_at,
        touch_due,
        idle,
        email,
        display_name,
        role,
        locale,
        time_zone,
        theme,
    ) = row;
    if idle {
        revoke(control, &session_id, "idle").await?;
        return Ok(None);
    }
    if touch_due {
        sqlx::query(
            "UPDATE kawave_control.console_sessions SET last_seen_at = now()
             WHERE session_id = $1 AND revoked_at IS NULL",
        )
        .bind(&session_id)
        .execute(control)
        .await?;
    }
    Ok(Some(ConsoleSession {
        operator: Operator {
            operator_id,
            email,
            display_name,
            role,
            locale,
            time_zone,
            theme,
        },
        session_id,
        csrf_token,
        credential_version,
        expires_at,
        stepped_up_at,
        key,
        device: session_device(&parts.headers),
        ip: client_ip(parts, state),
        request_hash: parts
            .extensions
            .get::<RequestFingerprint>()
            .map(|fingerprint| fingerprint.0.clone()),
    }))
}

/// Writes need the CSRF header to match both the CSRF cookie and the
/// session's stored token.
fn require_csrf(parts: &Parts, session: &ConsoleSession) -> Result<(), AppError> {
    if matches!(
        parts.method,
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) {
        return Ok(());
    }
    let jar = CookieJar::from_headers(&parts.headers);
    let header = parts
        .headers
        .get("x-csrf-token")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let cookie = jar.get(CSRF_COOKIE).map(|c| c.value()).unwrap_or("");
    if header.is_empty()
        || cookie.is_empty()
        || !tokens_match(header, cookie)
        || !tokens_match(header, &session.csrf_token)
    {
        return Err(AppError::csrf());
    }
    Ok(())
}

impl FromRequestParts<AppState> for ConsoleSession {
    type Rejection = AppError;

    /// `404 not_found` without a valid Console session; `403` for a write
    /// without the CSRF token.
    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let session = lookup(parts, state).await?.ok_or_else(hidden)?;
        require_csrf(parts, &session)?;
        Ok(session)
    }
}

/// A Console session if there is one: `me` (which answers `401` without)
/// and sign-out (which clears the cookies either way).
pub struct MaybeConsoleSession(pub Option<ConsoleSession>);

impl FromRequestParts<AppState> for MaybeConsoleSession {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let session = lookup(parts, state).await?;
        if let Some(session) = &session {
            require_csrf(parts, session)?;
        }
        Ok(Self(session))
    }
}

/// The Console key, for the public sign-in and setup routes: `404` while
/// the Console is off.
pub fn console_key(state: &AppState) -> Result<[u8; 32], AppError> {
    state.lifecycle.console_key.ok_or_else(hidden)
}

/// Request facts for routes that run before a session exists.
#[derive(Debug, Clone)]
pub struct RequestFacts {
    pub device: Option<String>,
    pub ip: Option<IpAddr>,
}

impl FromRequestParts<AppState> for RequestFacts {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        Ok(Self {
            device: session_device(&parts.headers),
            ip: client_ip(parts, state),
        })
    }
}

/// Serialize every credential change of one operator.
pub async fn lock_operator_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
) -> Result<(), AppError> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("console-operator:{operator_id}"))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

/// Console changes a Support operator may make: notes, emailing a person a
/// reset or setup link, unlocking and signing a person out, resending or
/// cancelling an invitation, a test email and marking a support request
/// done. A Viewer makes none; a Super
/// admin makes every change. An operator's own profile and security are not
/// Console changes and are open to every role.
const SUPPORT_ACTIONS: &[&str] = &[
    "shop.note",
    "shop.note_pin",
    "person.reset_password",
    "person.resend_setup",
    "person.unlock",
    "person.sign_out",
    "invite.resend",
    "invite.revoke",
    "email.test",
    "support.done",
];

/// Whether an operator with `role` may make the Console change `action`.
pub fn role_may(role: &str, action: &str) -> bool {
    match role {
        "super_admin" => true,
        "support" => SUPPORT_ACTIONS.contains(&action),
        _ => false,
    }
}

/// `403` unless `role` may make `action`.
pub fn require_role(role: &str, action: &str) -> Result<(), AppError> {
    if role_may(role, action) {
        Ok(())
    } else {
        Err(AppError::forbidden())
    }
}

/// Under the operator lock, check the session is still live at the version
/// it was read at and the operator still active; with `step_up`, that a code
/// was entered on it in the last 10 minutes. `404` when the session ended in
/// the meantime, like any request without one. Returns the operator's role
/// as it is now, for the role check of a change.
pub async fn recheck_tx(
    tx: &mut Transaction<'_, Postgres>,
    session: &ConsoleSession,
    step_up: bool,
) -> Result<String, AppError> {
    lock_operator_tx(tx, &session.operator.operator_id).await?;
    let live: Option<(bool, String)> = sqlx::query_as(
        "SELECT COALESCE(s.stepped_up_at > now() - make_interval(mins => $3), FALSE), o.role
         FROM kawave_control.console_sessions s
         JOIN kawave_control.console_operators o ON o.operator_id = s.operator_id
         WHERE s.session_id = $1 AND s.operator_id = $2
           AND s.revoked_at IS NULL AND s.expires_at > now()
           AND s.credential_version = o.credential_version AND o.credential_version = $4
           AND o.status = 'active'",
    )
    .bind(&session.session_id)
    .bind(&session.operator.operator_id)
    .bind(STEP_UP_MINUTES as i32)
    .bind(session.credential_version)
    .fetch_optional(&mut **tx)
    .await?;
    match live {
        None => Err(hidden()),
        Some((false, _)) if step_up => Err(step_up_required()),
        Some((_, role)) => Ok(role),
    }
}

/// A new session: the raw token goes in the cookie and only its hash is
/// stored.
#[derive(Debug)]
pub struct NewConsoleSession {
    pub session_id: String,
    pub raw_token: String,
    pub csrf_token: String,
}

/// Insert a session that is stepped up from the start (the sign-in just
/// took a code). The caller holds the operator lock and has rechecked it.
pub async fn issue_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
    credential_version: i32,
    device: Option<&str>,
    ip: Option<IpAddr>,
) -> Result<NewConsoleSession, AppError> {
    let session = NewConsoleSession {
        session_id: crate::ids::new_id(),
        raw_token: random_token(),
        csrf_token: random_token(),
    };
    sqlx::query(
        "INSERT INTO kawave_control.console_sessions
             (session_id, token_hash, csrf_token, operator_id, credential_version,
              expires_at, stepped_up_at, device_name, client_ip)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6), now(), $7,
                 $8::text::inet)",
    )
    .bind(&session.session_id)
    .bind(hash_token(&session.raw_token))
    .bind(&session.csrf_token)
    .bind(operator_id)
    .bind(credential_version)
    .bind(SESSION_HOURS as i32)
    .bind(device)
    .bind(ip.map(|ip| ip.to_string()))
    .execute(&mut **tx)
    .await?;
    Ok(session)
}

/// End one session. Ending an ended session changes nothing.
pub async fn revoke(pool: &PgPool, session_id: &str, reason: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE kawave_control.console_sessions SET revoked_at = now(), revoked_reason = $2
         WHERE session_id = $1 AND revoked_at IS NULL",
    )
    .bind(session_id)
    .bind(reason)
    .execute(pool)
    .await?;
    Ok(())
}

/// End every live session of an operator, except `keep` when given.
/// Returns how many ended.
pub async fn revoke_all_tx(
    tx: &mut Transaction<'_, Postgres>,
    operator_id: &str,
    reason: &str,
    keep: Option<&str>,
) -> Result<u64, AppError> {
    let done = sqlx::query(
        "UPDATE kawave_control.console_sessions SET revoked_at = now(), revoked_reason = $2
         WHERE operator_id = $1 AND revoked_at IS NULL
           AND ($3::text IS NULL OR session_id <> $3)",
    )
    .bind(operator_id)
    .bind(reason)
    .bind(keep)
    .execute(&mut **tx)
    .await?;
    Ok(done.rows_affected())
}

fn build_cookie(
    name: &'static str,
    value: &str,
    path: &'static str,
    max_age: i64,
    secure: bool,
    http_only: bool,
) -> Cookie<'static> {
    Cookie::build((name, value.to_string()))
        .path(path)
        .same_site(SameSite::Strict)
        .http_only(http_only)
        .secure(secure)
        .max_age(time::Duration::seconds(max_age))
        .build()
}

/// Set both Console cookies for a new session.
pub fn with_cookies(jar: CookieJar, session: &NewConsoleSession, secure: bool) -> CookieJar {
    let max_age = SESSION_HOURS * 3600;
    jar.add(build_cookie(
        SESSION_COOKIE,
        &session.raw_token,
        SESSION_COOKIE_PATH,
        max_age,
        secure,
        true,
    ))
    .add(build_cookie(
        CSRF_COOKIE,
        &session.csrf_token,
        "/",
        max_age,
        secure,
        false,
    ))
}

/// Clear both Console cookies. The shop cookies are left alone.
pub fn without_cookies(jar: CookieJar, secure: bool) -> CookieJar {
    jar.add(build_cookie(
        SESSION_COOKIE,
        "",
        SESSION_COOKIE_PATH,
        0,
        secure,
        true,
    ))
    .add(build_cookie(CSRF_COOKIE, "", "/", 0, secure, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn console_cookies_stay_on_console_routes_and_never_reuse_shop_names() {
        let jar = with_cookies(
            CookieJar::new(),
            &NewConsoleSession {
                session_id: "s".into(),
                raw_token: "token".into(),
                csrf_token: "csrf".into(),
            },
            true,
        );
        let session = jar.get(SESSION_COOKIE).expect("session cookie");
        assert_eq!(session.path(), Some("/api/console"));
        assert_eq!(session.same_site(), Some(SameSite::Strict));
        assert_eq!(session.http_only(), Some(true));
        assert_eq!(session.secure(), Some(true));
        let csrf = jar.get(CSRF_COOKIE).expect("csrf cookie");
        assert_eq!(csrf.path(), Some("/"));
        assert_eq!(csrf.http_only(), Some(false));
        assert_ne!(SESSION_COOKIE, crate::auth::session::SESSION_COOKIE);
        assert_ne!(CSRF_COOKIE, crate::auth::session::CSRF_COOKIE);
    }
}

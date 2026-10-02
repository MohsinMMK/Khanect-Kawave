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
}

impl AuthUser {
    pub fn require_role(&self, allowed: &[Role]) -> Result<(), AppError> {
        if allowed.contains(&self.role) {
            Ok(())
        } else {
            Err(AppError::forbidden())
        }
    }
}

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
    let row = sqlx::query_as::<_, (String, String, String, String, String, bool)>(
        "SELECT s.id, s.csrf_token, u.id, u.username, u.role,
                (s.last_seen_at <= now() - interval '1 minute') AS touch_due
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

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        _state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        Ok(ClientIp(
            parts
                .extensions
                .get::<ConnectInfo<SocketAddr>>()
                .map(|info| info.0.ip()),
        ))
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
        let user = load_user_from_cookie(pool, &jar).await?;
        if !matches!(
            parts.method,
            axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
        ) {
            require_csrf(&jar, &parts.headers, &user)?;
        }
        Ok(user)
    }
}

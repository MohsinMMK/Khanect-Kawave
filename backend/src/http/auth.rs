use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum_extra::extract::CookieJar;
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::extract::{AuthUser, ClientIp};
use crate::auth::password::verify_password_or_dummy;
use crate::auth::rate_limit::{
    check_login_allowed, clear_login_failures, record_login_failure, throttle_key,
};
use crate::auth::session::{
    clear_session_cookies, create_session, csrf_cookie, revoke_session, session_cookie,
};
use crate::db::require_pool;
use crate::domain::users::find_user_by_username;
use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub id: String,
    pub username: String,
    pub role: crate::auth::extract::Role,
}

pub async fn login(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Json(body): Json<LoginRequest>,
) -> Result<Response, AppError> {
    let pool = require_pool(&state.database)?;
    let username = body.username.trim();
    if username.is_empty() || body.password.is_empty() {
        return Err(AppError::validation("username and password are required"));
    }
    let key = throttle_key(ip, username);
    check_login_allowed(pool, &key).await?;

    let found = find_user_by_username(pool, username).await?;
    let (user, hash) = match &found {
        Some((user, hash)) if user.is_active => (Some(user), Some(hash.as_str())),
        _ => (None, None),
    };
    let ok = verify_password_or_dummy(&body.password, hash);
    if !ok {
        tracing::info!(username, "login failed");
        record_login_failure(pool, &key).await?;
        return Err(AppError::unauthenticated());
    }
    let user = user.ok_or_else(AppError::unauthenticated)?;
    let stored_hash = hash.ok_or_else(AppError::unauthenticated)?;
    clear_login_failures(pool, &key).await?;
    let session = create_session(pool, &user.id, state.session_ttl, stored_hash).await?;
    let max_age = state.session_ttl.as_secs() as i64;
    let jar = jar
        .add(session_cookie(
            &session.raw_token,
            max_age,
            state.cookie_secure,
        ))
        .add(csrf_cookie(
            &session.csrf_token,
            max_age,
            state.cookie_secure,
        ));
    let body = Json(MeResponse {
        id: user.id.clone(),
        username: user.username.clone(),
        role: user.role,
    });
    Ok((StatusCode::OK, jar, body).into_response())
}

pub async fn logout(
    State(state): State<AppState>,
    user: AuthUser,
    jar: CookieJar,
) -> Result<Response, AppError> {
    let pool = require_pool(&state.database)?;
    revoke_session(pool, &user.session_id).await?;
    let mut jar = jar;
    for cookie in clear_session_cookies(state.cookie_secure) {
        jar = jar.add(cookie);
    }
    Ok((StatusCode::NO_CONTENT, jar).into_response())
}

pub async fn me(user: AuthUser) -> Json<MeResponse> {
    Json(MeResponse {
        id: user.id,
        username: user.username,
        role: user.role,
    })
}

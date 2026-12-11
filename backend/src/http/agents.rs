//! Agents and their chats (lane BE-B, 12 Dec 2026). People with
//! `agents_manage` shape agents and the chat settings; the jobs the settings
//! allow (the owner always) chat. Each person sees only their own chats.
use axum::body::Bytes;
use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::domain::agents::{
    self, Agent, AgentList, AgentSettings, AgentWrite, Chat, ChatFilter, ChatPage, ChatStart,
    ChatWithMessages, MessageWrite, SettingsWrite, VersionOnly,
};
use crate::error::AppError;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/agents", get(list).post(create))
        .route("/api/agents/{id}/update", post(update))
        .route("/api/agents/{id}/archive", post(archive))
        .route("/api/agents/{id}/restore", post(restore))
        .route("/api/agent-settings", get(settings).put(set_settings))
        .route("/api/agent-chats", get(chats).post(start_chat))
        .route("/api/agent-chats/clear", post(clear))
        .route("/api/agent-chats/{id}", get(open_chat))
        .route("/api/agent-chats/{id}/messages", post(add_message))
        .route("/api/agent-chats/{id}/favourite", post(favourite))
}

fn unreadable() -> AppError {
    AppError::validation("This request could not be read. Reload and try again.")
}

fn body<T>(request: Result<Json<T>, JsonRejection>) -> Result<T, AppError> {
    request.map(|Json(value)| value).map_err(|_| unreadable())
}

/// Managers of agents and people who may chat see the list; others `403`.
async fn may_read(user: &AuthUser, pool: &sqlx::PgPool) -> Result<bool, AppError> {
    let can_manage = user.can(Capability::AgentsManage);
    if can_manage {
        return Ok(true);
    }
    let settings = agents::load_settings(pool).await?;
    if agents::may_chat(user.role, user.job, &settings) {
        Ok(false)
    } else {
        Err(AppError::forbidden())
    }
}

async fn require_chat(user: &AuthUser, pool: &sqlx::PgPool) -> Result<(), AppError> {
    let settings = agents::load_settings(pool).await?;
    if agents::may_chat(user.role, user.job, &settings) {
        Ok(())
    } else {
        Err(AppError::forbidden())
    }
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<AgentList>, AppError> {
    let pool = user.tenant_pool(&state)?;
    let can_manage = may_read(&user, &pool).await?;
    Ok(Json(agents::list(&pool, can_manage).await?))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<AgentWrite>, JsonRejection>,
) -> Result<(StatusCode, Json<Agent>), AppError> {
    user.require_capability(Capability::AgentsManage)?;
    let pool = user.tenant_pool(&state)?;
    let (agent, created) = agents::create(&pool, &user.id, body(request)?).await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(agent)))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<AgentWrite>, JsonRejection>,
) -> Result<Json<Agent>, AppError> {
    user.require_capability(Capability::AgentsManage)?;
    let pool = user.tenant_pool(&state)?;
    let write = body(request)?;
    if write.idempotency_key.is_some() {
        return Err(AppError::validation(
            "A change needs expected_version, not a key.",
        ));
    }
    Ok(Json(agents::update(&pool, &user.id, &id, write).await?))
}

pub async fn archive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<VersionOnly>, JsonRejection>,
) -> Result<Json<Agent>, AppError> {
    user.require_capability(Capability::AgentsManage)?;
    let pool = user.tenant_pool(&state)?;
    let write = body(request)?;
    Ok(Json(
        agents::archive(&pool, &user.id, &id, write.expected_version).await?,
    ))
}

pub async fn restore(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<VersionOnly>, JsonRejection>,
) -> Result<Json<Agent>, AppError> {
    user.require_capability(Capability::AgentsManage)?;
    let pool = user.tenant_pool(&state)?;
    let write = body(request)?;
    Ok(Json(
        agents::restore(&pool, &user.id, &id, write.expected_version).await?,
    ))
}

pub async fn settings(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<AgentSettings>, AppError> {
    let pool = user.tenant_pool(&state)?;
    may_read(&user, &pool).await?;
    Ok(Json(agents::load_settings(&pool).await?))
}

pub async fn set_settings(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<SettingsWrite>, JsonRejection>,
) -> Result<Json<AgentSettings>, AppError> {
    user.require_capability(Capability::AgentsManage)?;
    let pool = user.tenant_pool(&state)?;
    Ok(Json(
        agents::set_settings(&pool, &user.id, body(request)?).await?,
    ))
}

pub async fn chats(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<ChatFilter>, QueryRejection>,
) -> Result<Json<ChatPage>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let Query(filter) = query.map_err(|_| unreadable())?;
    Ok(Json(agents::list_chats(&pool, &user.id, filter).await?))
}

pub async fn start_chat(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<ChatStart>, JsonRejection>,
) -> Result<(StatusCode, Json<ChatWithMessages>), AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let (chat, created) = agents::start_chat(&pool, &user.id, body(request)?).await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(chat)))
}

pub async fn open_chat(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<ChatWithMessages>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    Ok(Json(agents::open_chat(&pool, &user.id, &id).await?))
}

pub async fn add_message(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<MessageWrite>, JsonRejection>,
) -> Result<Json<ChatWithMessages>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    Ok(Json(
        agents::add_message(&pool, &user.id, &id, body(request)?).await?,
    ))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct FavouriteWrite {
    favourite: Option<bool>,
}

/// `{favourite: bool}` sets it; an empty body turns it the other way.
pub async fn favourite(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    raw: Bytes,
) -> Result<Json<Chat>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let wanted = if raw.iter().all(u8::is_ascii_whitespace) {
        None
    } else {
        serde_json::from_slice::<FavouriteWrite>(&raw)
            .map_err(|_| unreadable())?
            .favourite
    };
    Ok(Json(
        agents::set_favourite(&pool, &user.id, &id, wanted).await?,
    ))
}

pub async fn clear(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, AppError> {
    user.require_capability(Capability::AgentsManage)?;
    let pool = user.tenant_pool(&state)?;
    // An empty object or no body at all.
    if let Ok(Json(value)) = &request
        && value.as_object().is_none_or(|object| !object.is_empty())
    {
        return Err(unreadable());
    }
    let cleared = agents::clear_all(&pool, &user.id).await?;
    Ok(Json(json!({ "cleared": cleared })))
}

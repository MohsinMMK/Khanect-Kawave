//! Agents and their chats (lane BE-B, 12 Dec 2026). People with
//! `agents_manage` shape agents and the chat settings; the jobs the settings
//! allow (the owner always) chat. Each person sees only their own chats.
use std::convert::Infallible;
use std::time::Duration;

use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::{StatusCode, header::CACHE_CONTROL};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{StreamExt, stream};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::AppState;
use crate::ai::run::{self, Question, Reader};
use crate::auth::capabilities::Capability;
use crate::auth::extract::AuthUser;
use crate::domain::agents::{
    self, Agent, AgentList, AgentSettings, AgentWrite, Chat, ChatFilter, ChatPage, ChatStart,
    ChatWithMessages, MessageWrite, Outcome, Person, SettingsWrite, VersionOnly,
};
use crate::error::AppError;
use crate::live::LiveStream;
use crate::money::{current_book, with_book};

/// How often an open answer asks whether its reader may still read it.
const ACCESS_CHECK: Duration = Duration::from_secs(10);
/// How often the saved state is read when another task holds the question.
const STATE_CHECK: Duration = Duration::from_secs(1);
/// How long stopping waits for the answer to be saved or given back.
const STOP_WAIT: Duration = Duration::from_secs(10);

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
        .route("/api/agent-chats/{id}/answer/{question_id}", get(answer))
        .route(
            "/api/agent-chats/{id}/answer/{question_id}/retry",
            post(retry),
        )
        .route(
            "/api/agent-chats/{id}/answer/{question_id}/stop",
            post(stop),
        )
}

fn unreadable() -> AppError {
    AppError::validation("This request could not be read. Reload and try again.")
}

fn body<T>(request: Result<Json<T>, JsonRejection>) -> Result<T, AppError> {
    request.map(|Json(value)| value).map_err(|_| unreadable())
}

/// Only a readable empty object.
fn nothing(request: &Result<Json<Value>, JsonRejection>) -> Result<(), AppError> {
    match request {
        Ok(Json(Value::Object(object))) if object.is_empty() => Ok(()),
        _ => Err(unreadable()),
    }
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
    if filter.searches() {
        state.ai.admit_search(&user)?;
    }
    Ok(Json(agents::list_chats(&pool, &user.id, filter).await?))
}

/// Runs to its end even when the browser goes away, so a question that was
/// taken is always answered or given back.
async fn to_the_end<T: Send + 'static>(
    work: impl Future<Output = Result<T, AppError>> + Send + 'static,
) -> Result<T, AppError> {
    tokio::spawn(with_book(current_book(), work))
        .await
        .unwrap_or_else(|_| Err(AppError::internal()))
}

fn write_answer(state: &AppState, user: AuthUser, pool: sqlx::PgPool, question: Question) {
    run::start(
        &state.answers,
        state.ai.clone(),
        user,
        pool,
        current_book(),
        question,
    );
}

pub async fn start_chat(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<ChatStart>, JsonRejection>,
) -> Result<Response, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let start = body(request)?;
    state.ai.admit(&user)?;
    to_the_end(async move {
        let (chat, question) =
            agents::start_chat(&pool, &state.ai, Person::of(&user), start).await?;
        let status = if question.is_some() {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        };
        if let Some(question) = question {
            write_answer(&state, user, pool, question);
        }
        Ok((status, Json(chat)).into_response())
    })
    .await
}

async fn open_chat(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<ChatWithMessages>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    Ok(Json(
        agents::open_chat(&pool, Person::of(&user), &id).await?,
    ))
}

async fn add_message(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<MessageWrite>, JsonRejection>,
) -> Result<Json<ChatWithMessages>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let write = body(request)?;
    state.ai.admit(&user)?;
    to_the_end(async move {
        let (chat, question) =
            agents::add_message(&pool, &state.ai, Person::of(&user), &id, write).await?;
        if let Some(question) = question {
            write_answer(&state, user, pool, question);
        }
        Ok(Json(chat))
    })
    .await
}

/// `POST .../retry`: the same saved question again.
async fn retry(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, question_id)): Path<(String, String)>,
    request: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    nothing(&request)?;
    state.ai.admit(&user)?;
    to_the_end(async move {
        let (answer, question) =
            agents::retry(&pool, &state.ai, Person::of(&user), &id, &question_id).await?;
        if let Some(question) = question {
            write_answer(&state, user, pool, question);
        }
        Ok(Json(json!({ "answer": answer })))
    })
    .await
}

/// `POST .../stop`: waits until the answer is saved or given back. One that
/// is over already stays as it is.
async fn stop(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, question_id)): Path<(String, String)>,
    request: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    nothing(&request)?;
    let person = Person::of(&user);
    agents::answer_state(&pool, person, &id, &question_id).await?;
    if let Some(mut reader) = state.answers.stop(&user, &question_id) {
        let over = async { while reader.next().await.is_some() {} };
        let _ = tokio::time::timeout(STOP_WAIT, over).await;
    }
    let answer = agents::answer_state(&pool, person, &id, &question_id).await?;
    Ok(Json(json!({ "answer": answer })))
}

/// Who reads an answer, and how long they may.
struct Reading {
    state: AppState,
    user: AuthUser,
    pool: sqlx::PgPool,
    chat_id: String,
    question_id: String,
    live: LiveStream,
    /// `None` while no task of this process writes the question.
    reader: Option<Reader>,
    check: tokio::time::Interval,
    over: bool,
}

impl Reading {
    async fn next(&mut self) -> Option<run::Event> {
        loop {
            if self.over {
                return None;
            }
            let event = tokio::select! {
                biased;
                // Other shop changes come this way too and mean nothing here.
                ended = self.live.next() => {
                    ended?;
                    continue;
                }
                _ = self.check.tick() => {
                    if !self.may_read().await {
                        return None;
                    }
                    continue;
                }
                event = Self::event(
                    &self.state, &self.user, &self.pool, &self.chat_id, &self.question_id,
                    &mut self.reader,
                ) => event?,
            };
            self.over = matches!(event, run::Event::Over(_));
            return Some(event);
        }
    }

    /// `None` when it cannot go on; the screen then connects again.
    async fn event(
        state: &AppState,
        user: &AuthUser,
        pool: &sqlx::PgPool,
        chat_id: &str,
        question_id: &str,
        reader: &mut Option<Reader>,
    ) -> Option<run::Event> {
        loop {
            if reader.is_none() {
                *reader = state.answers.listen(user, question_id);
            }
            if let Some(reader) = reader {
                return reader.next().await;
            }
            let mut conn = pool.acquire().await.ok()?;
            let saved = agents::outcome(&mut conn, Person::of(user), chat_id, question_id).await;
            drop(conn);
            match saved.ok()? {
                Outcome::Writing => {}
                over => return Some(run::Event::Over(over)),
            }
            // Just taken and not listed yet, or left by a server that is gone.
            tokio::time::sleep(STATE_CHECK).await;
        }
    }

    async fn may_read(&self) -> bool {
        let Ok(mut conn) = self.pool.acquire().await else {
            return false;
        };
        agents::still_may_chat(&mut conn, &self.user.id)
            .await
            .unwrap_or(false)
    }
}

fn sent(event: &run::Event) -> Event {
    let (name, data) = match event {
        run::Event::LookUp { id, name, running } => (
            "lookup",
            json!({
                "id": id.to_string(),
                "name": name,
                "state": if *running { "running" } else { "done" },
            }),
        ),
        run::Event::Text(text) => ("text", json!({ "text": text })),
        run::Event::Over(Outcome::Done(done)) => ("done", json!(done)),
        run::Event::Over(Outcome::Failed(code)) => ("failed", json!({ "code": code.as_str() })),
        run::Event::Over(Outcome::Writing) => (
            "failed",
            json!({ "code": crate::ai::StopCode::Interrupted.as_str() }),
        ),
    };
    Event::default().event(name).data(data.to_string())
}

/// `GET .../answer/{question_id}`: server-sent events of one answer, from
/// its beginning. Holds no database connection.
async fn answer(
    State(state): State<AppState>,
    user: AuthUser,
    Path((id, question_id)): Path<(String, String)>,
) -> Result<impl IntoResponse, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let live = state.live.listen(&user).ok_or_else(|| {
        AppError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "live_streams_full",
            "Too many screens are open. Try again in a moment.",
        )
    })?;
    // Before anything slow, so an answer that ends meanwhile is still heard.
    let reader = state.answers.listen(&user, &question_id);
    // The question is this person's own, in this chat, or nothing is read.
    agents::answer_state(&pool, Person::of(&user), &id, &question_id).await?;
    let mut check =
        tokio::time::interval_at(tokio::time::Instant::now() + ACCESS_CHECK, ACCESS_CHECK);
    check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let reading = Reading {
        state,
        user,
        pool,
        chat_id: id,
        question_id,
        live,
        reader,
        check,
        over: false,
    };
    // The first event opens the stream through the proxy at once.
    let opened =
        stream::once(async { Ok::<_, Infallible>(Event::default().event("ready").data("{}")) });
    let events = stream::unfold(reading, |mut reading| async move {
        let event = reading.next().await?;
        Some((Ok(sent(&event)), reading))
    });
    Ok((
        // `no-transform`: a proxy that compresses would hold messages back.
        [(CACHE_CONTROL, "no-cache, no-transform")],
        Sse::new(opened.chain(events)).keep_alive(KeepAlive::default()),
    ))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FavouriteWrite {
    pub favourite: bool,
}

/// `{favourite: bool}` sets it, so a retried request lands the same way;
/// there is no toggle.
pub async fn favourite(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<FavouriteWrite>, JsonRejection>,
) -> Result<Json<Chat>, AppError> {
    let pool = user.tenant_pool(&state)?;
    require_chat(&user, &pool).await?;
    let wanted = body(request)?.favourite;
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
    // A body that cannot be read must not clear every chat in the shop.
    nothing(&request)?;
    let cleared = agents::clear_all(&pool, &user.id).await?;
    state.answers.stop_shop(&user);
    Ok(Json(json!({ "cleared": cleared })))
}

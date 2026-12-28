//! Agents (12 Dec 2026, migration 0137): the shop's named helpers, who may
//! chat with them, and each person's saved chats (`docs/specs/ai.md`).
//!
//! A question is saved and taken in one transaction; its answer is written
//! by `crate::ai::run` and saved here together with the count. Nothing here
//! reads or changes money or stock. Agents are archived and chats are
//! cleared, never deleted.
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};

use crate::ai::ledger::{self as questions, Low, QuestionState, Spent};
use crate::ai::run::{Question, Said};
use crate::ai::{AiConfig, StopCode};
use crate::auth::extract::{AuthUser, Role};
use crate::auth::job::Job;
use crate::error::AppError;
use crate::ids::new_id;

/// Every reply from before agents were connected. Still shown, never sent.
const OLD_REPLY: &str = "The Shop helper isn't connected yet. Your message is saved.";
pub const MODELS: [&str; 3] = ["fast", "balanced", "thorough"];
pub const TONES: [&str; 3] = ["friendly", "short", "formal"];
pub const READ_AREAS: [&str; 5] = ["sales", "stock", "purchases", "money", "team"];
const NAME_MAX: usize = 60;
const JOB_MAX: usize = 120;
const INSTRUCTIONS_MAX: usize = 4000;
const ALWAYS_KNOW_MAX: usize = 2000;
const TEXT_MAX: usize = 4000;
const TITLE_MAX: usize = 80;
const CHAT_PAGE: i64 = 30;
/// Earlier messages sent with a question.
const EARLIER: i64 = 10;
const QUERY_MAX: usize = 100;
/// Messages in one chat, questions and answers together, so a chat is always
/// read whole. A new chat starts for free: the AI reads only `EARLIER` of them.
pub(crate) const CHAT_MESSAGES_MAX: i32 = 200;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Agent {
    pub id: String,
    pub name: String,
    pub job: String,
    pub colour: String,
    pub model: String,
    pub tone: String,
    pub can_read: Vec<String>,
    pub instructions: String,
    pub always_know: String,
    pub enabled: bool,
    pub is_default: bool,
    pub position: i32,
    pub version: i32,
    pub archived_at: Option<DateTime<Utc>>,
}

macro_rules! agent_columns {
    () => {
        "id, name, job, colour, model, tone, can_read, instructions, \
         always_know, enabled, is_default, position, version, archived_at"
    };
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AgentSettings {
    pub keep_days: Option<i32>,
    #[sqlx(rename = "allowed_jobs")]
    pub allowed_roles: Vec<String>,
    pub version: i32,
}

#[derive(Debug, Serialize)]
pub struct AgentList {
    /// Each `Agent`; without `instructions` and `always_know` for a person
    /// who may chat but not manage agents (setup stays with managers).
    pub agents: Vec<Value>,
    pub settings: AgentSettings,
    pub can_manage: bool,
}

/// Create or change an agent. A create needs `idempotency_key`; a change
/// needs `expected_version`. Fields left out keep their value (or default).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentWrite {
    pub name: Option<String>,
    pub job: Option<String>,
    pub colour: Option<String>,
    pub model: Option<String>,
    pub tone: Option<String>,
    pub can_read: Option<Vec<String>>,
    pub instructions: Option<String>,
    pub always_know: Option<String>,
    pub enabled: Option<bool>,
    pub is_default: Option<bool>,
    pub position: Option<i32>,
    pub idempotency_key: Option<String>,
    pub expected_version: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VersionOnly {
    pub expected_version: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettingsWrite {
    pub keep_days: Option<i32>,
    pub allowed_roles: Vec<String>,
    pub expected_version: i32,
}

/// Whether this person may chat: the owner always, others by job.
pub fn may_chat(role: Role, job: Job, settings: &AgentSettings) -> bool {
    role == Role::Owner
        || settings
            .allowed_roles
            .iter()
            .any(|item| item == job.as_str())
}

pub async fn load_settings(executor: impl sqlx::PgExecutor<'_>) -> Result<AgentSettings, AppError> {
    Ok(sqlx::query_as(
        "SELECT keep_days, allowed_jobs, version FROM agent_settings WHERE singleton",
    )
    .fetch_one(executor)
    .await?)
}

pub async fn list(pool: &PgPool, can_manage: bool) -> Result<AgentList, AppError> {
    let agents: Vec<Agent> = sqlx::query_as(concat!(
        "SELECT ",
        agent_columns!(),
        " FROM agents
         WHERE archived_at IS NULL AND ($1 OR enabled)
         ORDER BY position, lower(name), id"
    ))
    .bind(can_manage)
    .fetch_all(pool)
    .await?;
    let agents = agents
        .into_iter()
        .map(|agent| {
            let mut value = serde_json::to_value(agent).map_err(|_| AppError::internal())?;
            if !can_manage && let Some(fields) = value.as_object_mut() {
                fields.remove("instructions");
                fields.remove("always_know");
            }
            Ok(value)
        })
        .collect::<Result<Vec<Value>, AppError>>()?;
    Ok(AgentList {
        agents,
        settings: load_settings(pool).await?,
        can_manage,
    })
}

fn text_field(value: Option<String>, max: usize, label: &str) -> Result<Option<String>, AppError> {
    match value {
        None => Ok(None),
        Some(value) => {
            let value = value.trim().to_owned();
            if value.chars().count() > max {
                return Err(AppError::validation(format!(
                    "{label} can be at most {max} characters."
                )));
            }
            Ok(Some(value))
        }
    }
}

fn one_of(
    value: Option<String>,
    allowed: &[&str],
    message: &str,
) -> Result<Option<String>, AppError> {
    match value {
        None => Ok(None),
        Some(value) if allowed.contains(&value.as_str()) => Ok(Some(value)),
        Some(_) => Err(AppError::validation(message)),
    }
}

/// The checked, normalized fields of a write; `None` keeps the current value.
struct Checked {
    name: Option<String>,
    job: Option<String>,
    colour: Option<String>,
    model: Option<String>,
    tone: Option<String>,
    can_read: Option<Vec<String>>,
    instructions: Option<String>,
    always_know: Option<String>,
    enabled: Option<bool>,
    is_default: Option<bool>,
    position: Option<i32>,
}

fn check(write: &AgentWrite) -> Result<Checked, AppError> {
    let name = text_field(write.name.clone(), NAME_MAX, "A name")?;
    if name.as_deref() == Some("") {
        return Err(AppError::validation("Give the agent a name."));
    }
    let colour = match &write.colour {
        None => None,
        Some(colour) => {
            let colour = colour.trim().to_ascii_lowercase();
            let hex = colour.strip_prefix('#').unwrap_or("");
            if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
                return Err(AppError::validation("Choose a colour."));
            }
            Some(colour)
        }
    };
    let can_read = match &write.can_read {
        None => None,
        Some(areas) => {
            if let Some(unknown) = areas
                .iter()
                .find(|area| !READ_AREAS.contains(&area.as_str()))
            {
                return Err(AppError::validation(format!(
                    "An agent cannot read \"{unknown}\"."
                )));
            }
            Some(
                READ_AREAS
                    .iter()
                    .filter(|area| areas.iter().any(|item| item == *area))
                    .map(|area| (*area).to_owned())
                    .collect(),
            )
        }
    };
    if write
        .position
        .is_some_and(|position| !(0..=10_000).contains(&position))
    {
        return Err(AppError::validation("Choose a place in the list."));
    }
    Ok(Checked {
        name,
        job: text_field(write.job.clone(), JOB_MAX, "A job")?,
        colour,
        model: one_of(
            write.model.clone(),
            &MODELS,
            "Choose Fast, Balanced or Thorough.",
        )?,
        tone: one_of(
            write.tone.clone(),
            &TONES,
            "Choose Friendly, Short or Formal.",
        )?,
        can_read,
        instructions: text_field(write.instructions.clone(), INSTRUCTIONS_MAX, "Instructions")?,
        always_know: text_field(write.always_know.clone(), ALWAYS_KNOW_MAX, "Always know")?,
        enabled: write.enabled,
        is_default: write.is_default,
        position: write.position,
    })
}

async fn lock_agents(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    super::business_lock::lock_business_key(tx, "agents").await
}

async fn fetch(executor: impl sqlx::PgExecutor<'_>, id: &str) -> Result<Option<Agent>, AppError> {
    Ok(sqlx::query_as(concat!(
        "SELECT ",
        agent_columns!(),
        " FROM agents WHERE id = $1"
    ))
    .bind(id)
    .fetch_optional(executor)
    .await?)
}

async fn name_taken(
    tx: &mut Transaction<'_, Postgres>,
    name: &str,
    except: &str,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM agents
                        WHERE archived_at IS NULL AND lower(name) = lower($1) AND id <> $2)",
    )
    .bind(name)
    .bind(except)
    .fetch_one(&mut **tx)
    .await?)
}

/// Make `id` the only default: every other default loses the mark.
async fn take_default(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
    id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE agents SET is_default = FALSE, version = version + 1,
                updated_by_user_id = $2, updated_at = clock_timestamp()
         WHERE is_default AND id <> $1",
    )
    .bind(id)
    .bind(actor)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn audit(
    tx: &mut Transaction<'_, Postgres>,
    actor: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    payload: serde_json::Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(new_id())
    .bind(actor)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub async fn create(
    pool: &PgPool,
    actor: &str,
    write: AgentWrite,
) -> Result<(Agent, bool), AppError> {
    let key = write.idempotency_key.clone().unwrap_or_default();
    super::ledger::require_idempotency_key(&key)?;
    if write.expected_version.is_some() {
        return Err(AppError::validation("A new agent has no version yet."));
    }
    let checked = check(&write)?;
    let name = checked
        .name
        .clone()
        .ok_or_else(|| AppError::validation("Give the agent a name."))?;
    let colour = checked
        .colour
        .clone()
        .ok_or_else(|| AppError::validation("Choose a colour."))?;
    let hash = super::ledger::hash_payload(&json!({
        "name": name, "job": checked.job, "colour": colour, "model": checked.model,
        "tone": checked.tone, "can_read": checked.can_read, "instructions": checked.instructions,
        "always_know": checked.always_know, "enabled": checked.enabled,
        "is_default": checked.is_default, "position": checked.position,
    }));
    let mut tx = pool.begin().await?;
    super::business_lock::lock_business_key(&mut tx, &format!("agent:{actor}:{key}")).await?;
    let replay: Option<(String, String)> = sqlx::query_as(
        "SELECT id, request_hash FROM agents WHERE created_by_user_id = $1 AND idempotency_key = $2",
    )
    .bind(actor)
    .bind(&key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, stored)) = replay {
        if stored != hash {
            return Err(AppError::idempotency_mismatch());
        }
        let agent = fetch(&mut *tx, &id).await?.ok_or_else(AppError::internal)?;
        return Ok((agent, false));
    }
    lock_agents(&mut tx).await?;
    if name_taken(&mut tx, &name, "").await? {
        return Err(AppError::conflict(format!(
            "Another agent is already called {name}."
        )));
    }
    let (live, next_position): (i64, i32) = sqlx::query_as(
        "SELECT count(*), COALESCE(max(position) + 1, 0) FROM agents WHERE archived_at IS NULL",
    )
    .fetch_one(&mut *tx)
    .await?;
    // The first agent is the default.
    let is_default = checked.is_default.unwrap_or(false) || live == 0;
    let enabled = checked.enabled.unwrap_or(true);
    if is_default && !enabled {
        return Err(AppError::validation("The default agent stays switched on."));
    }
    let id = new_id();
    if is_default {
        take_default(&mut tx, actor, &id).await?;
    }
    sqlx::query(
        "INSERT INTO agents (id, name, job, colour, model, tone, can_read, instructions,
                             always_know, enabled, is_default, position,
                             created_by_user_id, updated_by_user_id, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, $14, $15)",
    )
    .bind(&id)
    .bind(&name)
    .bind(checked.job.unwrap_or_default())
    .bind(&colour)
    .bind(checked.model.unwrap_or_else(|| "balanced".into()))
    .bind(checked.tone.unwrap_or_else(|| "friendly".into()))
    .bind(checked.can_read.unwrap_or_default())
    .bind(checked.instructions.unwrap_or_default())
    .bind(checked.always_know.unwrap_or_default())
    .bind(enabled)
    .bind(is_default)
    .bind(checked.position.unwrap_or(next_position))
    .bind(actor)
    .bind(&key)
    .bind(&hash)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor,
        "agent.create",
        "agent",
        &id,
        json!({"name": name}),
    )
    .await?;
    let agent = fetch(&mut *tx, &id).await?.ok_or_else(AppError::internal)?;
    tx.commit().await?;
    Ok((agent, true))
}

pub async fn update(
    pool: &PgPool,
    actor: &str,
    id: &str,
    write: AgentWrite,
) -> Result<Agent, AppError> {
    let expected = write
        .expected_version
        .ok_or_else(|| AppError::validation("Reload the agent and try again."))?;
    let checked = check(&write)?;
    let mut tx = pool.begin().await?;
    lock_agents(&mut tx).await?;
    let before = fetch(&mut *tx, id)
        .await?
        .filter(|agent| agent.archived_at.is_none())
        .ok_or_else(|| AppError::not_found("Agent not found."))?;
    if before.version != expected {
        return Err(AppError::version_conflict(before.version));
    }
    let name = checked.name.unwrap_or_else(|| before.name.clone());
    if name_taken(&mut tx, &name, id).await? {
        return Err(AppError::conflict(format!(
            "Another agent is already called {name}."
        )));
    }
    let is_default = checked.is_default.unwrap_or(before.is_default);
    let enabled = checked.enabled.unwrap_or(before.enabled);
    if before.is_default && !is_default {
        return Err(AppError::conflict("Make another agent the default first."));
    }
    if is_default && !enabled {
        return Err(AppError::conflict(
            "The default agent stays switched on. Make another agent the default first.",
        ));
    }
    if is_default && !before.is_default {
        take_default(&mut tx, actor, id).await?;
    }
    let changed: Vec<&str> = [
        ("name", checked_name_changed(&before.name, &name)),
        (
            "job",
            checked.job.as_ref().is_some_and(|v| *v != before.job),
        ),
        (
            "colour",
            checked.colour.as_ref().is_some_and(|v| *v != before.colour),
        ),
        (
            "model",
            checked.model.as_ref().is_some_and(|v| *v != before.model),
        ),
        (
            "tone",
            checked.tone.as_ref().is_some_and(|v| *v != before.tone),
        ),
        (
            "can_read",
            checked
                .can_read
                .as_ref()
                .is_some_and(|v| *v != before.can_read),
        ),
        (
            "instructions",
            checked
                .instructions
                .as_ref()
                .is_some_and(|v| *v != before.instructions),
        ),
        (
            "always_know",
            checked
                .always_know
                .as_ref()
                .is_some_and(|v| *v != before.always_know),
        ),
        ("enabled", enabled != before.enabled),
        ("is_default", is_default != before.is_default),
        (
            "position",
            checked.position.is_some_and(|v| v != before.position),
        ),
    ]
    .into_iter()
    .filter_map(|(field, changed)| changed.then_some(field))
    .collect();
    if changed.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE agents SET name = $2, job = $3, colour = $4, model = $5, tone = $6, can_read = $7,
                instructions = $8, always_know = $9, enabled = $10, is_default = $11,
                position = $12, version = version + 1, updated_by_user_id = $13,
                updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&name)
    .bind(checked.job.unwrap_or(before.job))
    .bind(checked.colour.unwrap_or(before.colour))
    .bind(checked.model.unwrap_or(before.model))
    .bind(checked.tone.unwrap_or(before.tone))
    .bind(checked.can_read.unwrap_or(before.can_read))
    .bind(checked.instructions.unwrap_or(before.instructions))
    .bind(checked.always_know.unwrap_or(before.always_know))
    .bind(enabled)
    .bind(is_default)
    .bind(checked.position.unwrap_or(before.position))
    .bind(actor)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor,
        "agent.update",
        "agent",
        id,
        json!({"name": name, "changed": changed}),
    )
    .await?;
    let agent = fetch(&mut *tx, id).await?.ok_or_else(AppError::internal)?;
    tx.commit().await?;
    Ok(agent)
}

fn checked_name_changed(before: &str, after: &str) -> bool {
    before != after
}

pub async fn archive(
    pool: &PgPool,
    actor: &str,
    id: &str,
    expected: i32,
) -> Result<Agent, AppError> {
    let mut tx = pool.begin().await?;
    lock_agents(&mut tx).await?;
    let before = fetch(&mut *tx, id)
        .await?
        .filter(|agent| agent.archived_at.is_none())
        .ok_or_else(|| AppError::not_found("Agent not found."))?;
    if before.version != expected {
        return Err(AppError::version_conflict(before.version));
    }
    if before.is_default {
        let others: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM agents WHERE archived_at IS NULL AND id <> $1",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if others > 0 {
            return Err(AppError::conflict("Make another agent the default first."));
        }
    }
    sqlx::query(
        "UPDATE agents SET is_default = FALSE, archived_at = clock_timestamp(),
                archived_by_user_id = $2, version = version + 1,
                updated_by_user_id = $2, updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor,
        "agent.archive",
        "agent",
        id,
        json!({"name": before.name}),
    )
    .await?;
    let agent = fetch(&mut *tx, id).await?.ok_or_else(AppError::internal)?;
    tx.commit().await?;
    Ok(agent)
}

pub async fn restore(
    pool: &PgPool,
    actor: &str,
    id: &str,
    expected: i32,
) -> Result<Agent, AppError> {
    let mut tx = pool.begin().await?;
    lock_agents(&mut tx).await?;
    let before = fetch(&mut *tx, id)
        .await?
        .ok_or_else(|| AppError::not_found("Agent not found."))?;
    if before.archived_at.is_none() {
        return Err(AppError::conflict("This agent is not in the trash."));
    }
    if before.version != expected {
        return Err(AppError::version_conflict(before.version));
    }
    if name_taken(&mut tx, &before.name, id).await? {
        return Err(AppError::conflict(format!(
            "Another agent is already called {}. Rename it first.",
            before.name
        )));
    }
    // Back as an ordinary agent; the first live one is the default again.
    let live: i64 = sqlx::query_scalar("SELECT count(*) FROM agents WHERE archived_at IS NULL")
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query(
        "UPDATE agents SET archived_at = NULL, archived_by_user_id = NULL,
                is_default = $3, enabled = enabled OR $3, version = version + 1,
                updated_by_user_id = $2, updated_at = clock_timestamp()
         WHERE id = $1",
    )
    .bind(id)
    .bind(actor)
    .bind(live == 0)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor,
        "agent.restore",
        "agent",
        id,
        json!({"name": before.name}),
    )
    .await?;
    let agent = fetch(&mut *tx, id).await?.ok_or_else(AppError::internal)?;
    tx.commit().await?;
    Ok(agent)
}

pub async fn set_settings(
    pool: &PgPool,
    actor: &str,
    write: SettingsWrite,
) -> Result<AgentSettings, AppError> {
    if write.keep_days.is_some_and(|days| days != 30 && days != 90) {
        return Err(AppError::validation(
            "Keep chats for 30 days, 90 days or always.",
        ));
    }
    let mut jobs = vec!["owner".to_owned()];
    for role in &write.allowed_roles {
        let job = Job::parse(role).ok_or_else(|| {
            AppError::validation(format!("\"{role}\" is not a job in this shop."))
        })?;
        if !jobs.iter().any(|item| item == job.as_str()) {
            jobs.push(job.as_str().to_owned());
        }
    }
    jobs.sort_by_key(|job| Job::parse(job));
    let mut tx = pool.begin().await?;
    lock_agents(&mut tx).await?;
    let before = load_settings(&mut *tx).await?;
    if before.keep_days == write.keep_days && before.allowed_roles == jobs {
        return Ok(before);
    }
    if before.version != write.expected_version {
        return Err(AppError::version_conflict(before.version));
    }
    sqlx::query(
        "UPDATE agent_settings SET keep_days = $1, allowed_jobs = $2, version = version + 1,
                updated_by_user_id = $3, updated_at = clock_timestamp()
         WHERE singleton",
    )
    .bind(write.keep_days)
    .bind(&jobs)
    .bind(actor)
    .execute(&mut *tx)
    .await?;
    audit(
        &mut tx,
        actor,
        "agent_settings.update",
        "agent_settings",
        "agents",
        json!({"keep_days": write.keep_days, "allowed_roles": jobs}),
    )
    .await?;
    let settings = load_settings(&mut *tx).await?;
    tx.commit().await?;
    Ok(settings)
}

// ---- Chats -------------------------------------------------------------

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Chat {
    pub id: String,
    pub agent_id: String,
    pub title: String,
    pub last_message_at: DateTime<Utc>,
    pub message_count: i32,
    pub favourite: bool,
}

macro_rules! chat_columns {
    () => {
        "id, agent_id, title, last_message_at, message_count, favourite"
    };
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Message {
    pub id: String,
    pub role: String,
    pub text: String,
    pub created_at: DateTime<Utc>,
    /// Only for a reply: what it looked up.
    #[sqlx(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lookups: Option<Vec<String>>,
}

/// The chat's last question, while it has no answer.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum AnswerState {
    Writing {
        question_id: String,
    },
    Failed {
        question_id: String,
        code: &'static str,
    },
}

/// A saved answer, as the answer stream ends with it.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Answered {
    pub(crate) message: Message,
    pub(crate) chat: Chat,
    pub(crate) low: Option<Low>,
}

#[derive(Debug, Clone)]
pub(crate) enum Outcome {
    Writing,
    Done(Box<Answered>),
    Failed(StopCode),
}

/// The person asking, as the chat rules see them.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Person<'a> {
    pub(crate) id: &'a str,
    pub(crate) is_owner: bool,
}

impl<'a> Person<'a> {
    pub(crate) fn of(user: &'a AuthUser) -> Self {
        Self {
            id: &user.id,
            is_owner: user.role == Role::Owner,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ChatPage {
    pub chats: Vec<Chat>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct ChatWithMessages {
    chat: Chat,
    messages: Vec<Message>,
    answer: Option<AnswerState>,
    low: Option<Low>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChatStart {
    pub agent_id: String,
    pub text: String,
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessageWrite {
    pub text: String,
    pub idempotency_key: String,
}

#[derive(Debug, Default, Deserialize)]
pub struct ChatFilter {
    pub agent: Option<String>,
    pub q: Option<String>,
    pub cursor: Option<String>,
}

impl ChatFilter {
    /// Whether it looks through messages, not only the list.
    pub fn searches(&self) -> bool {
        self.q.as_deref().is_some_and(|q| !q.trim().is_empty())
    }
}

fn message_text(text: &str) -> Result<String, AppError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(AppError::validation("Write a message first."));
    }
    if text.chars().count() > TEXT_MAX {
        return Err(AppError::validation(format!(
            "A message can be at most {TEXT_MAX} characters."
        )));
    }
    Ok(text.to_owned())
}

fn title_for(text: &str) -> String {
    let line = text.lines().next().unwrap_or(text).trim();
    let mut title: String = line.chars().take(TITLE_MAX).collect();
    if title.is_empty() {
        title = "Chat".into();
    }
    title
}

/// Clears chats whose last message is older than `keep_days`. Runs before
/// chats are read or written, so an expired chat is never shown again.
async fn expire(executor: impl sqlx::PgExecutor<'_>) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE agent_chats c SET cleared_at = clock_timestamp()
         FROM agent_settings s
         WHERE s.singleton AND s.keep_days IS NOT NULL AND c.cleared_at IS NULL
           AND c.last_message_at < clock_timestamp() - make_interval(days => s.keep_days)",
    )
    .execute(executor)
    .await?;
    Ok(())
}

pub async fn list_chats(
    pool: &PgPool,
    user_id: &str,
    filter: ChatFilter,
) -> Result<ChatPage, AppError> {
    expire(pool).await?;
    let q = filter.q.as_deref().map(str::trim).filter(|q| !q.is_empty());
    if q.is_some_and(|q| q.chars().count() > QUERY_MAX) {
        return Err(AppError::validation("Search for at most 100 characters."));
    }
    let pattern = q.map(|q| {
        format!(
            "%{}%",
            q.replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        )
    });
    let after = super::settings_data::parse_cursor(filter.cursor.as_deref())?;
    let mut tx = pool.begin().await?;
    // A search reads the words of every message this person has.
    sqlx::query("SET LOCAL statement_timeout = '3s'")
        .execute(&mut *tx)
        .await?;
    let mut chats: Vec<Chat> = sqlx::query_as(concat!(
        "SELECT ",
        chat_columns!(),
        " FROM agent_chats c
         WHERE c.user_id = $1 AND c.cleared_at IS NULL
           AND ($2::TEXT IS NULL OR c.agent_id = $2)
           AND ($3::TEXT IS NULL OR c.title ILIKE $3
                OR EXISTS (SELECT 1 FROM agent_messages m
                           WHERE m.chat_id = c.id AND m.text ILIKE $3))
           AND ($4::TIMESTAMPTZ IS NULL OR (c.last_message_at, c.id) < ($4, $5))
         ORDER BY c.last_message_at DESC, c.id DESC
         LIMIT $6"
    ))
    .bind(user_id)
    .bind(filter.agent.as_deref().filter(|agent| !agent.is_empty()))
    .bind(pattern)
    .bind(after.as_ref().map(|(at, _)| *at))
    .bind(after.as_ref().map(|(_, id)| id.clone()).unwrap_or_default())
    .bind(CHAT_PAGE + 1)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let next_cursor = if chats.len() as i64 > CHAT_PAGE {
        chats.truncate(CHAT_PAGE as usize);
        chats
            .last()
            .map(|chat| format!("{}.{}", chat.last_message_at.timestamp_micros(), chat.id))
    } else {
        None
    };
    Ok(ChatPage { chats, next_cursor })
}

async fn find_chat(
    executor: impl sqlx::PgExecutor<'_>,
    user_id: &str,
    id: &str,
    lock: bool,
) -> Result<Option<Chat>, AppError> {
    const PLAIN: &str = concat!(
        "SELECT ",
        chat_columns!(),
        " FROM agent_chats WHERE id = $1 AND user_id = $2 AND cleared_at IS NULL"
    );
    const LOCKED: &str = concat!(
        "SELECT ",
        chat_columns!(),
        " FROM agent_chats WHERE id = $1 AND user_id = $2 AND cleared_at IS NULL FOR UPDATE"
    );
    Ok(sqlx::query_as::<_, Chat>(if lock { LOCKED } else { PLAIN })
        .bind(id)
        .bind(user_id)
        .fetch_optional(executor)
        .await?)
}

async fn own_chat(
    executor: impl sqlx::PgExecutor<'_>,
    user_id: &str,
    id: &str,
    lock: bool,
) -> Result<Chat, AppError> {
    find_chat(executor, user_id, id, lock)
        .await?
        .ok_or_else(|| AppError::not_found("Chat not found."))
}

/// Messages from one place in the chat on, at most `limit`, each reply with
/// its look-ups. A reply always comes right after its question.
async fn messages(
    conn: &mut PgConnection,
    chat_id: &str,
    from_sequence: i32,
    limit: Option<i64>,
) -> Result<Vec<Message>, AppError> {
    let mut messages: Vec<Message> = sqlx::query_as(
        "SELECT id, role, text, created_at FROM agent_messages
         WHERE chat_id = $1 AND sequence >= $2 ORDER BY sequence LIMIT $3",
    )
    .bind(chat_id)
    .bind(from_sequence)
    .bind(limit)
    .fetch_all(&mut *conn)
    .await?;
    let question_of: Vec<Option<String>> = messages
        .iter()
        .enumerate()
        .map(|(at, message)| {
            let before = at.checked_sub(1).map(|at| &messages[at])?;
            (message.role == "assistant" && before.role == "user").then(|| before.id.clone())
        })
        .collect();
    let asked: Vec<String> = question_of.iter().flatten().cloned().collect();
    if asked.is_empty() {
        return Ok(messages);
    }
    let mut lookups = questions::lookups_of(conn, &asked).await?;
    for (message, question) in messages.iter_mut().zip(question_of) {
        if let Some(question) = question {
            message.lookups = Some(lookups.remove(&question).unwrap_or_default());
        }
    }
    Ok(messages)
}

/// The state of the chat's last question; `None` when it has its answer.
async fn last_answer(
    conn: &mut PgConnection,
    chat_id: &str,
) -> Result<Option<AnswerState>, AppError> {
    let last: Option<(String, String)> = sqlx::query_as(
        "SELECT id, role FROM agent_messages WHERE chat_id = $1 ORDER BY sequence DESC LIMIT 1",
    )
    .bind(chat_id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some((question_id, _)) = last.filter(|(_, role)| role == "user") else {
        return Ok(None);
    };
    Ok(
        match questions::state_of_question(conn, &question_id).await? {
            Some(QuestionState::Writing) => Some(AnswerState::Writing { question_id }),
            Some(QuestionState::Failed(code)) => Some(AnswerState::Failed {
                question_id,
                code: code.as_str(),
            }),
            Some(QuestionState::Answered) | None => None,
        },
    )
}

async fn with_answer(
    conn: &mut PgConnection,
    person: Person<'_>,
    chat: Chat,
    messages: Vec<Message>,
) -> Result<ChatWithMessages, AppError> {
    Ok(ChatWithMessages {
        answer: last_answer(conn, &chat.id).await?,
        low: questions::low_for(conn, person.is_owner).await?,
        chat,
        messages,
    })
}

/// One moment of the shop, so an answer saved meanwhile is either all there
/// or not there yet.
async fn one_moment(pool: &PgPool) -> Result<Transaction<'static, Postgres>, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

pub(crate) async fn open_chat(
    pool: &PgPool,
    person: Person<'_>,
    id: &str,
) -> Result<ChatWithMessages, AppError> {
    expire(pool).await?;
    let mut tx = one_moment(pool).await?;
    let chat = own_chat(&mut *tx, person.id, id, false).await?;
    // A chat from before the limit may be longer: its newest messages.
    let from = (chat.message_count - CHAT_MESSAGES_MAX).max(0) + 1;
    let mut messages = messages(&mut tx, id, from, None).await?;
    if from > 1
        && messages
            .first()
            .is_some_and(|first| first.role == "assistant")
    {
        // An answer whose question is not shown says nothing.
        messages.remove(0);
    }
    let opened = with_answer(&mut tx, person, chat, messages).await?;
    tx.commit().await?;
    Ok(opened)
}

async fn usable_agent(
    tx: &mut Transaction<'_, Postgres>,
    agent_id: &str,
) -> Result<Agent, AppError> {
    let agent = fetch(&mut **tx, agent_id)
        .await?
        .ok_or_else(|| AppError::not_found("Agent not found."))?;
    if agent.enabled && agent.archived_at.is_none() {
        Ok(agent)
    } else {
        Err(AppError::conflict("This agent is switched off."))
    }
}

/// A question to take, already saved in the open transaction. The chat row
/// is locked, or new.
struct Asked {
    agent: Agent,
    chat_id: String,
    question_id: String,
    sequence: i32,
    text: String,
}

/// Takes the question, or refuses; a refusal undoes the whole transaction,
/// so neither the question nor a new chat is kept.
async fn take(
    tx: &mut Transaction<'_, Postgres>,
    config: &AiConfig,
    person: Person<'_>,
    asked: Asked,
) -> Result<Question, AppError> {
    let (held, place) = questions::take(
        tx,
        config,
        questions::Asker {
            user_id: person.id,
            is_owner: person.is_owner,
            agent_id: &asked.agent.id,
            chat_id: &asked.chat_id,
            question_id: &asked.question_id,
        },
    )
    .await?;
    let mut earlier: Vec<(String, String)> = sqlx::query_as(
        "SELECT role, text FROM agent_messages
         WHERE chat_id = $1 AND sequence < $2 AND NOT (role = 'assistant' AND text = $3)
         ORDER BY sequence DESC LIMIT $4",
    )
    .bind(&asked.chat_id)
    .bind(asked.sequence)
    .bind(OLD_REPLY)
    .bind(EARLIER)
    .fetch_all(&mut **tx)
    .await?;
    earlier.reverse();
    Ok(Question {
        held,
        _place: place,
        agent: asked.agent,
        chat_id: asked.chat_id,
        id: asked.question_id,
        text: asked.text,
        earlier: earlier
            .into_iter()
            .map(|(role, text)| Said {
                by_person: role == "user",
                text,
            })
            .collect(),
    })
}

/// A new chat with its first question. The second value is the question to
/// answer now; `None` for a repeat of an earlier request.
pub(crate) async fn start_chat(
    pool: &PgPool,
    config: &AiConfig,
    person: Person<'_>,
    start: ChatStart,
) -> Result<(ChatWithMessages, Option<Question>), AppError> {
    let text = message_text(&start.text)?;
    let key = start.idempotency_key.as_str();
    super::ledger::require_idempotency_key(key)?;
    let hash = super::ledger::hash_payload(&json!({"agent_id": start.agent_id, "text": text}));
    let mut tx = pool.begin().await?;
    expire(&mut *tx).await?;
    super::business_lock::lock_business_key(&mut tx, &format!("agent-chat:{}:{key}", person.id))
        .await?;
    let replay: Option<(String, String)> = sqlx::query_as(
        "SELECT id, request_hash FROM agent_chats WHERE user_id = $1 AND idempotency_key = $2",
    )
    .bind(person.id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, stored)) = replay {
        if stored != hash {
            return Err(AppError::idempotency_mismatch());
        }
        tx.commit().await?;
        return Ok((open_chat(pool, person, &id).await?, None));
    }
    let agent = usable_agent(&mut tx, &start.agent_id).await?;
    let id = new_id();
    sqlx::query(
        "INSERT INTO agent_chats (id, agent_id, user_id, title, message_count, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, 1, $5, $6)",
    )
    .bind(&id)
    .bind(&start.agent_id)
    .bind(person.id)
    .bind(title_for(&text))
    .bind(key)
    .bind(&hash)
    .execute(&mut *tx)
    .await?;
    let question_id = save_message(&mut tx, &id, 1, "user", &text, None).await?;
    let question = take(
        &mut tx,
        config,
        person,
        Asked {
            agent,
            chat_id: id.clone(),
            question_id,
            sequence: 1,
            text,
        },
    )
    .await?;
    let chat = own_chat(&mut *tx, person.id, &id, false).await?;
    let messages = messages(&mut tx, &id, 1, None).await?;
    let opened = with_answer(&mut tx, person, chat, messages).await?;
    tx.commit().await?;
    Ok((opened, Some(question)))
}

async fn save_message(
    tx: &mut Transaction<'_, Postgres>,
    chat_id: &str,
    sequence: i32,
    role: &str,
    text: &str,
    key: Option<(&str, &str)>,
) -> Result<String, AppError> {
    let id = new_id();
    sqlx::query(
        "INSERT INTO agent_messages (id, chat_id, sequence, role, text, idempotency_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(&id)
    .bind(chat_id)
    .bind(sequence)
    .bind(role)
    .bind(text)
    .bind(key.map(|(key, _)| key))
    .bind(key.map(|(_, hash)| hash))
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

async fn count_message(
    tx: &mut Transaction<'_, Postgres>,
    chat_id: &str,
) -> Result<Chat, AppError> {
    Ok(sqlx::query_as(concat!(
        "UPDATE agent_chats SET message_count = message_count + 1,
                last_message_at = clock_timestamp()
         WHERE id = $1 RETURNING ",
        chat_columns!()
    ))
    .bind(chat_id)
    .fetch_one(&mut **tx)
    .await?)
}

/// The next question of a chat. As [`start_chat`] for repeats.
pub(crate) async fn add_message(
    pool: &PgPool,
    config: &AiConfig,
    person: Person<'_>,
    chat_id: &str,
    write: MessageWrite,
) -> Result<(ChatWithMessages, Option<Question>), AppError> {
    let text = message_text(&write.text)?;
    let key = write.idempotency_key.as_str();
    super::ledger::require_idempotency_key(key)?;
    let hash = super::ledger::hash_payload(&json!({"text": text}));
    let mut tx = pool.begin().await?;
    expire(&mut *tx).await?;
    let chat = own_chat(&mut *tx, person.id, chat_id, true).await?;
    let replay: Option<(i32, String)> = sqlx::query_as(
        "SELECT sequence, request_hash FROM agent_messages
         WHERE chat_id = $1 AND idempotency_key = $2",
    )
    .bind(chat_id)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((sequence, stored)) = replay {
        if stored != hash {
            return Err(AppError::idempotency_mismatch());
        }
        let mut pair = messages(&mut tx, chat_id, sequence, Some(2)).await?;
        // After a question that failed comes the next question, not an answer.
        if pair.get(1).is_some_and(|next| next.role == "user") {
            pair.truncate(1);
        }
        let opened = with_answer(&mut tx, person, chat, pair).await?;
        tx.commit().await?;
        return Ok((opened, None));
    }
    // Room for the question and its answer.
    if chat.message_count + 2 > CHAT_MESSAGES_MAX {
        return Err(AppError::new(
            StatusCode::CONFLICT,
            "chat_full",
            "This chat is full. Start a new chat to go on.",
        ));
    }
    let agent = usable_agent(&mut tx, &chat.agent_id).await?;
    let sequence = chat.message_count + 1;
    let question_id = save_message(
        &mut tx,
        chat_id,
        sequence,
        "user",
        &text,
        Some((key, &hash)),
    )
    .await?;
    let question = take(
        &mut tx,
        config,
        person,
        Asked {
            agent,
            chat_id: chat_id.to_owned(),
            question_id,
            sequence,
            text,
        },
    )
    .await?;
    let chat = count_message(&mut tx, chat_id).await?;
    let messages = messages(&mut tx, chat_id, sequence, None).await?;
    let opened = with_answer(&mut tx, person, chat, messages).await?;
    tx.commit().await?;
    Ok((opened, Some(question)))
}

/// Asks the chat's last question again. `None` when it is being answered
/// already, so pressing twice asks once.
pub(crate) async fn retry(
    pool: &PgPool,
    config: &AiConfig,
    person: Person<'_>,
    chat_id: &str,
    question_id: &str,
) -> Result<(Option<AnswerState>, Option<Question>), AppError> {
    let mut tx = pool.begin().await?;
    expire(&mut *tx).await?;
    let chat = own_chat(&mut *tx, person.id, chat_id, true).await?;
    let last: Option<(String, String, i32, String)> = sqlx::query_as(
        "SELECT id, role, sequence, text FROM agent_messages
         WHERE chat_id = $1 ORDER BY sequence DESC LIMIT 1",
    )
    .bind(chat_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((_, _, sequence, text)) =
        last.filter(|(id, role, ..)| id == question_id && role == "user")
    else {
        own_question(&mut tx, chat_id, question_id).await?;
        return Err(AppError::conflict(
            "Only the last question of a chat can be asked again. Open the chat again.",
        ));
    };
    let question = match questions::state_of_question(&mut tx, question_id).await? {
        Some(QuestionState::Writing) => None,
        _ => {
            let agent = usable_agent(&mut tx, &chat.agent_id).await?;
            Some(
                take(
                    &mut tx,
                    config,
                    person,
                    Asked {
                        agent,
                        chat_id: chat_id.to_owned(),
                        question_id: question_id.to_owned(),
                        sequence,
                        text,
                    },
                )
                .await?,
            )
        }
    };
    let answer = last_answer(&mut tx, chat_id).await?;
    tx.commit().await?;
    Ok((answer, question))
}

async fn own_question(
    conn: &mut PgConnection,
    chat_id: &str,
    question_id: &str,
) -> Result<i32, AppError> {
    sqlx::query_scalar(
        "SELECT sequence FROM agent_messages WHERE id = $1 AND chat_id = $2 AND role = 'user'",
    )
    .bind(question_id)
    .bind(chat_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(|| AppError::not_found("Question not found."))
}

/// What became of one question of this person's own chat.
pub(crate) async fn outcome(
    conn: &mut PgConnection,
    person: Person<'_>,
    chat_id: &str,
    question_id: &str,
) -> Result<Outcome, AppError> {
    let chat = own_chat(&mut *conn, person.id, chat_id, false).await?;
    let sequence = own_question(conn, chat_id, question_id).await?;
    let state = questions::state_of_question(conn, question_id).await?;
    let pair = messages(conn, chat_id, sequence, Some(2)).await?;
    if let Some(message) = pair.into_iter().find(|message| message.role == "assistant") {
        let low = questions::low_for(conn, person.is_owner).await?;
        return Ok(Outcome::Done(Box::new(Answered { message, chat, low })));
    }
    Ok(match state {
        Some(QuestionState::Writing) => Outcome::Writing,
        Some(QuestionState::Failed(code)) => Outcome::Failed(code),
        // Answered between the two reads, or never taken.
        Some(QuestionState::Answered) | None => Outcome::Failed(StopCode::Interrupted),
    })
}

/// The state of a chat's last question, for the answer of stop.
pub(crate) async fn answer_state(
    pool: &PgPool,
    person: Person<'_>,
    chat_id: &str,
    question_id: &str,
) -> Result<Option<AnswerState>, AppError> {
    let mut tx = one_moment(pool).await?;
    own_chat(&mut *tx, person.id, chat_id, false).await?;
    own_question(&mut tx, chat_id, question_id).await?;
    let answer = last_answer(&mut tx, chat_id).await?;
    tx.commit().await?;
    Ok(answer)
}

/// Whether this person still works here and may still chat.
pub(crate) async fn still_may_chat(
    conn: &mut PgConnection,
    user_id: &str,
) -> Result<bool, AppError> {
    let job: Option<String> = sqlx::query_scalar(concat!(
        "SELECT job FROM (SELECT is_active, ",
        crate::job_sql!("job", "role"),
        " FROM users WHERE id = $1) person WHERE is_active"
    ))
    .bind(user_id)
    .fetch_optional(&mut *conn)
    .await?;
    let Some(job) = job.as_deref().and_then(Job::parse) else {
        return Ok(false);
    };
    Ok(may_chat(job.role(), job, &load_settings(conn).await?))
}

/// Saves an answer and counts its question, together or not at all. An
/// answer whose chat was cleared, or whose person may not chat any more, is
/// thrown away and its question given back.
pub(crate) async fn save_answer(
    pool: &PgPool,
    user: &AuthUser,
    question: &Question,
    text: &str,
    spent: &Spent,
) -> Result<Outcome, AppError> {
    let person = Person::of(user);
    let mut tx = pool.begin().await?;
    let Some(chat) = find_chat(&mut *tx, person.id, &question.chat_id, true).await? else {
        return throw_away(tx, question, spent).await;
    };
    if !still_may_chat(&mut tx, person.id).await? {
        return throw_away(tx, question, spent).await;
    }
    if !questions::finish(&mut tx, &question.held.id, spent).await? {
        tx.rollback().await?;
        let mut tx = one_moment(pool).await?;
        return outcome(&mut tx, person, &question.chat_id, &question.id).await;
    }
    save_message(
        &mut tx,
        &chat.id,
        chat.message_count + 1,
        "assistant",
        text,
        None,
    )
    .await?;
    count_message(&mut tx, &chat.id).await?;
    let done = outcome(&mut tx, person, &question.chat_id, &question.id).await?;
    tx.commit().await?;
    Ok(done)
}

async fn throw_away(
    mut tx: Transaction<'_, Postgres>,
    question: &Question,
    spent: &Spent,
) -> Result<Outcome, AppError> {
    questions::release(&mut tx, &question.held.id, StopCode::Stopped, spent).await?;
    tx.commit().await?;
    Ok(Outcome::Failed(StopCode::Stopped))
}

pub async fn set_favourite(
    pool: &PgPool,
    user_id: &str,
    chat_id: &str,
    favourite: bool,
) -> Result<Chat, AppError> {
    let mut tx = pool.begin().await?;
    own_chat(&mut *tx, user_id, chat_id, true).await?;
    sqlx::query("UPDATE agent_chats SET favourite = $2 WHERE id = $1")
        .bind(chat_id)
        .bind(favourite)
        .execute(&mut *tx)
        .await?;
    let chat = own_chat(&mut *tx, user_id, chat_id, false).await?;
    tx.commit().await?;
    Ok(chat)
}

/// Clears every saved chat, for everyone. Messages stay stored but are never
/// read again.
pub async fn clear_all(pool: &PgPool, actor: &str) -> Result<i64, AppError> {
    let mut tx = pool.begin().await?;
    lock_agents(&mut tx).await?;
    let cleared = sqlx::query(
        "UPDATE agent_chats SET cleared_at = clock_timestamp(), cleared_by_user_id = $1
         WHERE cleared_at IS NULL",
    )
    .bind(actor)
    .execute(&mut *tx)
    .await?
    .rows_affected() as i64;
    audit(
        &mut tx,
        actor,
        "agent_chats.clear",
        "agent_settings",
        "agents",
        json!({"cleared": cleared}),
    )
    .await?;
    tx.commit().await?;
    Ok(cleared)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_take_the_first_line_and_texts_are_checked() {
        assert_eq!(title_for("Who owes us?\nAnd since when"), "Who owes us?");
        assert_eq!(title_for(&"a".repeat(200)).chars().count(), TITLE_MAX);
        assert!(message_text("   ").is_err());
        assert!(message_text(&"x".repeat(TEXT_MAX + 1)).is_err());
        assert_eq!(message_text("  hi ").unwrap(), "hi");
    }

    #[test]
    fn writes_are_checked_and_reads_keep_their_order() {
        let write = AgentWrite {
            name: Some(" Stock helper ".into()),
            job: None,
            colour: Some("#2A9BBF".into()),
            model: Some("fast".into()),
            tone: None,
            can_read: Some(vec!["money".into(), "sales".into(), "money".into()]),
            instructions: None,
            always_know: None,
            enabled: None,
            is_default: None,
            position: None,
            idempotency_key: None,
            expected_version: None,
        };
        let checked = check(&write).unwrap();
        assert_eq!(checked.name.as_deref(), Some("Stock helper"));
        assert_eq!(checked.colour.as_deref(), Some("#2a9bbf"));
        assert_eq!(checked.can_read.unwrap(), vec!["sales", "money"]);
        let bad = AgentWrite {
            model: Some("genius".into()),
            ..write
        };
        assert!(check(&bad).is_err());
    }

    #[test]
    fn the_owner_always_chats_and_others_by_job() {
        let settings = AgentSettings {
            keep_days: Some(90),
            allowed_roles: vec!["owner".into(), "manager".into()],
            version: 1,
        };
        assert!(may_chat(Role::Owner, Job::Owner, &settings));
        assert!(may_chat(Role::Accountant, Job::Manager, &settings));
        assert!(!may_chat(Role::Accountant, Job::Accountant, &settings));
        assert!(!may_chat(Role::Cashier, Job::Cashier, &settings));
    }
}

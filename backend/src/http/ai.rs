//! Settings › AI (`docs/specs/ai.md`, Owner settings): who pays for AI
//! answers, limits, requests to pay and the shop's own key. The owner alone
//! reads and changes them, and every change answers with the whole page.
use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use super::settings_data::job_authority;
use crate::AppState;
use crate::ai::models::{KeyTry, try_key};
use crate::ai::settings::{self, Choices, Page};
use crate::ai::{Payer, Provider, SecretKey, keys, plans};
use crate::auth::extract::{AuthUser, Role};
use crate::auth::rate_limit::reserve_ai_key_try;
use crate::domain::job_permissions::Authority;
use crate::error::AppError;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/ai", get(read))
        .route("/api/ai/settings", put(update))
        .route("/api/ai/requests", post(ask_to_pay))
        .route("/api/ai/requests/{id}/cancel", post(cancel_request))
        .route("/api/ai/key", put(save_key))
        .route("/api/ai/key/check", post(check_key))
        .route("/api/ai/key/remove", post(remove_key))
}

/// The body, or one plain refusal: a parser's own words could repeat what
/// was typed.
fn body<T>(request: Result<Json<T>, JsonRejection>) -> Result<T, AppError> {
    request
        .map(|Json(value)| value)
        .map_err(|_| AppError::validation("This request could not be read. Reload and try again."))
}

fn owner_pool(state: &AppState, user: &AuthUser) -> Result<sqlx::PgPool, AppError> {
    user.require_role(&[Role::Owner])?;
    user.tenant_pool(state)
}

async fn page(state: &AppState, pool: &sqlx::PgPool) -> Result<Json<Page>, AppError> {
    Ok(Json(settings::page(pool, &state.ai).await?))
}

/// The owner's proof. Its fields print nothing, like the key's.
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proof {
    #[serde(default)]
    current_password: Option<String>,
    #[serde(default)]
    google_confirmation: Option<String>,
}

impl Proof {
    async fn prove(&self, user: &AuthUser, pool: &sqlx::PgPool) -> Result<Authority, AppError> {
        job_authority(
            user,
            pool,
            self.current_password.as_deref().unwrap_or_default(),
            self.google_confirmation.as_deref(),
        )
        .await
    }
}

async fn read(State(state): State<AppState>, user: AuthUser) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    page(&state, &pool).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SettingsWrite {
    payer: Payer,
    person_limit: Option<i32>,
    month_limit: Option<i32>,
    expected_version: i32,
    #[serde(default)]
    current_password: Option<String>,
    #[serde(default)]
    google_confirmation: Option<String>,
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<SettingsWrite>, JsonRejection>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = body(request)?;
    let choices = Choices {
        payer: write.payer,
        person_limit: write.person_limit,
        month_limit: write.month_limit,
        expected_version: write.expected_version,
    };
    choices.check()?;
    let authority = if settings::payer_now(&pool).await? == choices.payer {
        None
    } else {
        let proof = Proof {
            current_password: write.current_password,
            google_confirmation: write.google_confirmation,
        };
        Some(proof.prove(&user, &pool).await?)
    };
    settings::update(&pool, &state.ai, &user.id, &choices, authority.as_ref()).await?;
    page(&state, &pool).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestWrite {
    plan_id: String,
    months: i32,
    idempotency_key: String,
}

/// `POST /api/ai/requests`: 201, or 200 for a repeat of the same request.
async fn ask_to_pay(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<RequestWrite>, JsonRejection>,
) -> Result<(StatusCode, Json<Page>), AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = body(request)?;
    let mut tx = pool.begin().await?;
    let business_id = settings::shop_of(&mut tx).await?;
    let created = plans::create_request(
        &mut tx,
        &business_id,
        &user.id,
        &write.plan_id,
        write.months,
        &write.idempotency_key,
    )
    .await?;
    tx.commit().await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, page(&state, &pool).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

async fn cancel_request(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Result<Json<Nothing>, JsonRejection>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let Nothing {} = body(request)?;
    let mut tx = pool.begin().await?;
    let business_id = settings::shop_of(&mut tx).await?;
    plans::cancel_request(&mut tx, &business_id, &user.id, &id).await?;
    tx.commit().await?;
    page(&state, &pool).await
}

/// No `Debug`: the key goes to the provider and the sealed row only.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyWrite {
    provider: String,
    key: String,
    #[serde(default)]
    current_password: Option<String>,
    #[serde(default)]
    google_confirmation: Option<String>,
}

fn unreachable() -> AppError {
    AppError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "ai_key_unreachable",
        "The AI service did not answer, so nothing was changed. Try again later.",
    )
}

async fn shop_id(pool: &sqlx::PgPool) -> Result<String, AppError> {
    let mut conn = pool.acquire().await?;
    settings::shop_of(&mut conn).await
}

async fn save_key(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<KeyWrite>, JsonRejection>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = body(request)?;
    let provider = Provider::parse(&write.provider)
        .ok_or_else(|| AppError::validation("Choose a provider from the list."))?;
    let key = SecretKey::parse(&write.key)
        .ok_or_else(|| AppError::validation("Paste the whole key, with no spaces in it."))?;
    if state.ai.own_key_seal(provider).is_none() {
        return Err(settings::own_key_unavailable());
    }
    let business_id = shop_id(&pool).await?;
    let proof = Proof {
        current_password: write.current_password,
        google_confirmation: write.google_confirmation,
    };
    let authority = proof.prove(&user, &pool).await?;
    reserve_ai_key_try(&pool, &business_id).await?;
    let refused = |code, message| {
        Err(AppError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            code,
            message,
        ))
    };
    match try_key(&state.ai, provider, &key).await {
        KeyTry::Works => {}
        KeyTry::Refused => {
            return refused(
                "ai_key_refused",
                "This key was refused. Check it and paste it again.",
            );
        }
        KeyTry::NoCredit => {
            return refused(
                "ai_key_no_credit",
                "This key works but its account has no credit left.",
            );
        }
        KeyTry::Unreachable => return Err(unreachable()),
    }
    settings::save_key(&pool, &state.ai, &user.id, provider, &key, &authority).await?;
    page(&state, &pool).await
}

/// `POST /api/ai/key/check`: a refused key answers 200 with its new status;
/// only a provider that did not answer is an error.
async fn check_key(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<Nothing>, JsonRejection>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let Nothing {} = body(request)?;
    let (business_id, saved) = {
        let mut conn = pool.acquire().await?;
        let business_id = settings::shop_of(&mut conn).await?;
        let saved = keys::saved(&mut conn, &business_id)
            .await?
            .ok_or_else(settings::no_key)?;
        (business_id, saved)
    };
    let Some(provider) =
        Provider::parse(&saved.provider).filter(|one| state.ai.own_key_seal(*one).is_some())
    else {
        return Err(settings::own_key_unavailable());
    };
    // Sealed under another sealing key: the page reads refused, and the row
    // stays as it is, so the right sealing key brings it back.
    let Some((_, key)) = keys::open(&state.ai, &business_id, &saved) else {
        return page(&state, &pool).await;
    };
    reserve_ai_key_try(&pool, &business_id).await?;
    let status = match try_key(&state.ai, provider, &key).await {
        KeyTry::Works => "ok",
        KeyTry::Refused => "refused",
        KeyTry::NoCredit => "no_credit",
        KeyTry::Unreachable => return Err(unreachable()),
    };
    let mut tx = pool.begin().await?;
    keys::mark(&mut tx, &saved.key_id, status).await?;
    settings::audit(
        &mut tx,
        &user.id,
        "ai_key.check",
        "ai_key",
        "ai",
        json!({ "provider": provider.as_str(), "status": status }),
    )
    .await?;
    tx.commit().await?;
    page(&state, &pool).await
}

async fn remove_key(
    State(state): State<AppState>,
    user: AuthUser,
    request: Result<Json<Proof>, JsonRejection>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let authority = body(request)?.prove(&user, &pool).await?;
    settings::remove_key(&pool, &user.id, &authority).await?;
    page(&state, &pool).await
}

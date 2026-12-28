//! Settings › Integrations (`docs/specs/integrations.md`): the owner lets
//! outside apps in, changes what they may do and stops them. A secret is in
//! the one answer that made it and nowhere else.
use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use super::settings_data::{Proof, json_body};
use crate::AppState;
use crate::ai::settings::shop_of;
use crate::auth::extract::{AuthUser, Role};
use crate::error::AppError;
use crate::integrations::apps::{self, AppKind, AppRow, NewApp};
use crate::integrations::checked_scopes;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/integrations", get(read))
        .route("/api/integrations/apps", post(create_app))
        .route("/api/integrations/apps/{id}/update", post(update_app))
        .route("/api/integrations/apps/{id}/new-secret", post(new_secret))
        .route("/api/integrations/apps/{id}/remove", post(remove_app))
}

fn owner_pool(state: &AppState, user: &AuthUser) -> Result<sqlx::PgPool, AppError> {
    user.require_role(&[Role::Owner])?;
    user.tenant_pool(state)
}

#[derive(Serialize)]
struct Page {
    apps: Vec<AppRow>,
    /// Where an app finds the API.
    api_url: String,
    /// Whether webhooks can be used on this Kawave.
    webhooks_ready: bool,
}

async fn page(state: &AppState, pool: &sqlx::PgPool) -> Result<Page, AppError> {
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    Ok(Page {
        apps: apps::list(&mut conn, &business_id).await?,
        api_url: format!(
            "{}{}",
            state.integrations.origin(),
            crate::integrations::api::BASE
        ),
        webhooks_ready: state.integrations.can_seal(),
    })
}

async fn read(State(state): State<AppState>, user: AuthUser) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    page(&state, &pool).await.map(Json)
}

/// An app and its new secret, shown once.
#[derive(Serialize)]
struct Made {
    app: AppRow,
    secret: String,
}

type Sent<T> = Result<Json<T>, JsonRejection>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AppCreate {
    kind: String,
    name: String,
    scopes: Vec<String>,
    #[serde(default)]
    redirect_uris: Vec<String>,
    expires_in_days: Option<i32>,
    #[serde(default)]
    proof: Proof,
}

async fn create_app(
    State(state): State<AppState>,
    user: AuthUser,
    request: Sent<AppCreate>,
) -> Result<(StatusCode, Json<Made>), AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let kind = AppKind::parse(&write.kind)
        .ok_or_else(|| AppError::validation("Choose an API key or a client ID and secret."))?;
    let new = NewApp {
        kind,
        name: apps::checked_name(&write.name)?,
        scopes: checked_scopes(&write.scopes)?,
        redirect_uris: apps::checked_redirects(kind, &write.redirect_uris)?,
        expires_in_days: write.expires_in_days,
    };
    let authority = write.proof.prove(&user, &pool).await?;
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let (app, secret) = apps::create(&mut tx, &business_id, &user.id, &new).await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(Made {
            app,
            secret: secret.expose().to_string(),
        }),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AppUpdate {
    name: String,
    scopes: Vec<String>,
    #[serde(default)]
    redirect_uris: Vec<String>,
    #[serde(default)]
    proof: Proof,
}

/// Renaming and taking access away need no proof; giving more does.
async fn update_app(
    State(state): State<AppState>,
    user: AuthUser,
    Path(app_id): Path<String>,
    request: Sent<AppUpdate>,
) -> Result<Json<AppRow>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let scopes = checked_scopes(&write.scopes)?;
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    let before = apps::read(&mut conn, &business_id, &app_id).await?;
    drop(conn);
    let kind = AppKind::parse(&before.kind).ok_or_else(apps::gone)?;
    let redirects = apps::checked_redirects(kind, &write.redirect_uris)?;
    let gives_more = apps::gives_more(&before, &scopes, &redirects);
    let authority = if gives_more {
        Some(write.proof.prove(&user, &pool).await?)
    } else {
        None
    };
    let mut tx = pool.begin().await?;
    if let Some(authority) = &authority {
        authority.recheck_tx(&mut tx).await?;
    }
    // Another screen may have taken access away since it was read above.
    let now = apps::lock(&mut tx, &business_id, &app_id).await?;
    if authority.is_none() && apps::gives_more(&now, &scopes, &redirects) {
        return Err(AppError::conflict(
            "This app was changed on another screen. Reload and try again.",
        ));
    }
    let app = apps::update(
        &mut tx,
        &user.id,
        &business_id,
        &now,
        &write.name,
        &scopes,
        &redirects,
    )
    .await?;
    tx.commit().await?;
    state.integrations.known.forget_app(&app_id);
    Ok(Json(app))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SecretReplace {
    /// Let the earlier one work for one more day.
    #[serde(default)]
    keep_earlier: bool,
    #[serde(default)]
    proof: Proof,
}

async fn new_secret(
    State(state): State<AppState>,
    user: AuthUser,
    Path(app_id): Path<String>,
    request: Sent<SecretReplace>,
) -> Result<Json<Made>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let authority = write.proof.prove(&user, &pool).await?;
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let (app, secret) =
        apps::replace_secret(&mut tx, &business_id, &user.id, &app_id, write.keep_earlier).await?;
    tx.commit().await?;
    state.integrations.known.forget_app(&app_id);
    Ok(Json(Made {
        app,
        secret: secret.expose().to_string(),
    }))
}

/// Stopping an app is always one step.
async fn remove_app(
    State(state): State<AppState>,
    user: AuthUser,
    Path(app_id): Path<String>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    apps::remove(&mut tx, &business_id, &user.id, &app_id).await?;
    tx.commit().await?;
    state.integrations.known.forget_app(&app_id);
    page(&state, &pool).await.map(Json)
}

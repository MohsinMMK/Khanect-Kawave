//! Settings › Integrations (`docs/specs/integrations.md`): the owner lets
//! outside apps in, changes what they may do and stops them. A secret is in
//! the one answer that made it and nowhere else.
use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Path, Query, State};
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
use crate::integrations::events::{Event, checked_events};
use crate::integrations::incoming::{
    self, Check, HookRow, IncomingEvent, IncomingEventBody, Wanted,
};
use crate::integrations::oauth::{self, Asked, Question};
use crate::integrations::webhooks::{
    self, By, Change, DeliveryDetail, DeliveryRow, EndpointRow, HeaderWrite, NewEndpoint,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/integrations", get(read))
        .route("/api/integrations/apps", post(create_app))
        .route("/api/integrations/apps/{id}/update", post(update_app))
        .route("/api/integrations/apps/{id}/new-secret", post(new_secret))
        .route("/api/integrations/apps/{id}/remove", post(remove_app))
        .route("/api/integrations/connect", get(asked).post(answer))
        .route("/api/integrations/webhooks", post(create_webhook))
        .route(
            "/api/integrations/webhooks/{id}/update",
            post(update_webhook),
        )
        .route("/api/integrations/webhooks/{id}/turn", post(turn_webhook))
        .route(
            "/api/integrations/webhooks/{id}/new-secret",
            post(new_webhook_secret),
        )
        .route(
            "/api/integrations/webhooks/{id}/remove",
            post(remove_webhook),
        )
        .route("/api/integrations/webhooks/{id}/test", post(test_webhook))
        .route(
            "/api/integrations/webhooks/{id}/deliveries",
            get(list_deliveries),
        )
        .route("/api/integrations/deliveries/{id}", get(read_delivery))
        .route(
            "/api/integrations/deliveries/{id}/send-again",
            post(send_again),
        )
        .route("/api/integrations/incoming", post(create_incoming))
        .route(
            "/api/integrations/incoming/{id}/update",
            post(update_incoming),
        )
        .route("/api/integrations/incoming/{id}/turn", post(turn_incoming))
        .route(
            "/api/integrations/incoming/{id}/new-address",
            post(new_incoming_address),
        )
        .route(
            "/api/integrations/incoming/{id}/remove",
            post(remove_incoming),
        )
        .route(
            "/api/integrations/incoming/{id}/events",
            get(list_incoming_events),
        )
        .route(
            "/api/integrations/incoming-events/{id}",
            get(read_incoming_event),
        )
}

fn owner_pool(state: &AppState, user: &AuthUser) -> Result<sqlx::PgPool, AppError> {
    user.require_role(&[Role::Owner])?;
    user.tenant_pool(state)
}

#[derive(Serialize)]
struct Page {
    apps: Vec<AppRow>,
    webhooks: Vec<EndpointRow>,
    incoming: Vec<HookRow>,
    /// What can be announced, in the order to show it.
    events: Vec<EventChoice>,
    /// Where an app finds the API.
    api_url: String,
    /// Whether webhooks, both ways, can be used on this Kawave.
    webhooks_ready: bool,
}

#[derive(Serialize)]
struct EventChoice {
    name: &'static str,
    /// The access an app needs to be told of it.
    access: &'static str,
}

async fn page(state: &AppState, pool: &sqlx::PgPool) -> Result<Page, AppError> {
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    Ok(Page {
        apps: apps::list(&mut conn, &business_id).await?,
        webhooks: webhooks::list(&mut conn, &business_id, None).await?,
        incoming: incoming::list(&mut conn, &business_id).await?,
        events: Event::ALL
            .into_iter()
            .map(|event| EventChoice {
                name: event.as_str(),
                access: event.needs().as_str(),
            })
            .collect(),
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

// ---- webhooks ----

/// A webhook and its new signing secret, shown once.
#[derive(Serialize)]
struct MadeWebhook {
    webhook: EndpointRow,
    secret: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WebhookCreate {
    name: String,
    url: String,
    events: Vec<String>,
    #[serde(default)]
    headers: Vec<HeaderWrite>,
    #[serde(default)]
    proof: Proof,
}

async fn create_webhook(
    State(state): State<AppState>,
    user: AuthUser,
    request: Sent<WebhookCreate>,
) -> Result<(StatusCode, Json<MadeWebhook>), AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    // Told before the password is asked for.
    state.integrations.reach().checked(&write.url)?;
    let new = NewEndpoint {
        name: apps::checked_name(&write.name)?,
        url: write.url,
        events: checked_events(&write.events)?,
        headers: write.headers,
    };
    let authority = write.proof.prove(&user, &pool).await?;
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let (webhook, secret) = webhooks::create(
        &mut tx,
        &state.integrations,
        &business_id,
        By::Owner(&user.id),
        &new,
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(MadeWebhook { webhook, secret })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WebhookUpdate {
    name: String,
    url: String,
    events: Vec<String>,
    /// Left out: the headers stay as they are.
    headers: Option<Vec<HeaderWrite>>,
    #[serde(default)]
    proof: Proof,
}

/// Renaming and choosing fewer events need no proof; sending more, or
/// somewhere else, does.
async fn update_webhook(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<WebhookUpdate>,
) -> Result<Json<EndpointRow>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let change = Change {
        name: write.name,
        url: write.url,
        events: checked_events(&write.events)?,
        headers: write.headers,
    };
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    let before = webhooks::read(&mut conn, &business_id, &id).await?;
    drop(conn);
    let authority = if change.gives_more(&before) {
        Some(write.proof.prove(&user, &pool).await?)
    } else {
        None
    };
    let mut tx = pool.begin().await?;
    if let Some(authority) = &authority {
        authority.recheck_tx(&mut tx).await?;
    }
    let now = webhooks::lock(&mut tx, &business_id, &id).await?;
    if authority.is_none() && change.gives_more(&now) {
        return Err(AppError::conflict(
            "This webhook was changed on another screen. Reload and try again.",
        ));
    }
    let webhook = webhooks::update(
        &mut tx,
        &state.integrations,
        &business_id,
        &user.id,
        &now,
        &change,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(webhook))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Turn {
    on: bool,
}

async fn turn_webhook(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<Turn>,
) -> Result<Json<EndpointRow>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let webhook = webhooks::switch(&mut tx, &business_id, &user.id, &id, write.on).await?;
    tx.commit().await?;
    Ok(Json(webhook))
}

async fn new_webhook_secret(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<SecretReplace>,
) -> Result<Json<MadeWebhook>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let authority = write.proof.prove(&user, &pool).await?;
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let (webhook, secret) = webhooks::replace_secret(
        &mut tx,
        &state.integrations,
        &business_id,
        &user.id,
        &id,
        write.keep_earlier,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(MadeWebhook { webhook, secret }))
}

async fn remove_webhook(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    webhooks::remove(&mut tx, &business_id, By::Owner(&user.id), &id).await?;
    tx.commit().await?;
    page(&state, &pool).await.map(Json)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Test {
    /// The webhook's first event when left out.
    event: Option<String>,
}

async fn test_webhook(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<Test>,
) -> Result<Json<DeliveryDetail>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let event = write
        .event
        .map(|name| checked_events(&[name]).map(|events| events[0]))
        .transpose()?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let sent = webhooks::send_test(&mut tx, &business_id, &id, event).await?;
    tx.commit().await?;
    Ok(Json(sent))
}

async fn list_deliveries(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<DeliveryRow>>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    webhooks::deliveries(&mut conn, &business_id, &id)
        .await
        .map(Json)
}

async fn read_delivery(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<DeliveryDetail>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    webhooks::delivery(&mut conn, &business_id, &id)
        .await
        .map(Json)
}

async fn send_again(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<DeliveryDetail>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let sent = webhooks::send_again(&mut tx, &business_id, &id).await?;
    tx.commit().await?;
    Ok(Json(sent))
}

// ---- incoming webhooks ----

/// An incoming address, shown whole once.
#[derive(Serialize)]
struct MadeIncoming {
    incoming: HookRow,
    address: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IncomingWrite {
    name: String,
    check: Check,
    /// Left out: added later, or kept as it is.
    secret: Option<String>,
    #[serde(default)]
    proof: Proof,
}

impl IncomingWrite {
    fn parts(self) -> Result<(Wanted, Proof), AppError> {
        let wanted = Wanted {
            name: self.name,
            check: self.check.checked()?,
            secret: self.secret.filter(|secret| !secret.trim().is_empty()),
        };
        Ok((wanted, self.proof))
    }
}

async fn create_incoming(
    State(state): State<AppState>,
    user: AuthUser,
    request: Sent<IncomingWrite>,
) -> Result<(StatusCode, Json<MadeIncoming>), AppError> {
    let pool = owner_pool(&state, &user)?;
    let (wanted, proof) = json_body(request)?.parts()?;
    let authority = proof.prove(&user, &pool).await?;
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let (incoming, address) = incoming::create(
        &mut tx,
        &state.integrations,
        &business_id,
        &user.id,
        &wanted,
    )
    .await?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(MadeIncoming { incoming, address }),
    ))
}

/// Renaming needs no proof; what is believed does.
async fn update_incoming(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<IncomingWrite>,
) -> Result<Json<HookRow>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let (wanted, proof) = json_body(request)?.parts()?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let before = incoming::lock(&mut tx, &business_id, &id).await?;
    let other = |row: &HookRow| row.believes_other(&wanted.check, wanted.secret.as_deref());
    // Proving may ask Google, so nothing is held meanwhile.
    let (mut tx, before) = if other(&before) {
        tx.rollback().await?;
        let authority = proof.prove(&user, &pool).await?;
        let mut tx = pool.begin().await?;
        authority.recheck_tx(&mut tx).await?;
        let before = incoming::lock(&mut tx, &business_id, &id).await?;
        (tx, before)
    } else {
        (tx, before)
    };
    let incoming = incoming::update(
        &mut tx,
        &state.integrations,
        &business_id,
        &user.id,
        &before,
        &wanted,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(incoming))
}

async fn turn_incoming(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<Turn>,
) -> Result<Json<HookRow>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let incoming = incoming::switch(&mut tx, &business_id, &user.id, &id, write.on).await?;
    tx.commit().await?;
    Ok(Json(incoming))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AddressReplace {
    #[serde(default)]
    proof: Proof,
}

async fn new_incoming_address(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    request: Sent<AddressReplace>,
) -> Result<Json<MadeIncoming>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let write = json_body(request)?;
    let authority = write.proof.prove(&user, &pool).await?;
    let mut tx = pool.begin().await?;
    authority.recheck_tx(&mut tx).await?;
    let business_id = shop_of(&mut tx).await?;
    let (incoming, address) =
        incoming::replace_address(&mut tx, &state.integrations, &business_id, &user.id, &id)
            .await?;
    tx.commit().await?;
    Ok(Json(MadeIncoming { incoming, address }))
}

async fn remove_incoming(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Page>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    incoming::remove(&mut tx, &business_id, &user.id, &id).await?;
    tx.commit().await?;
    page(&state, &pool).await.map(Json)
}

async fn list_incoming_events(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<IncomingEvent>>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    incoming::newest(&mut conn, &business_id, &id)
        .await
        .map(Json)
}

async fn read_incoming_event(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<IncomingEventBody>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let mut conn = pool.acquire().await?;
    let business_id = shop_of(&mut conn).await?;
    incoming::event(&mut conn, &business_id, &id)
        .await
        .map(Json)
}

// ---- signing in with the browser ----

/// What an app that opened `/connect` asks this shop's owner for.
async fn asked(
    State(state): State<AppState>,
    user: AuthUser,
    asked: Result<Query<Asked>, QueryRejection>,
) -> Result<Json<Question>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let Query(asked) = asked.map_err(|_| {
        AppError::validation("This address is not complete. Open it again from the app.")
    })?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let app = oauth::asking_app(&mut tx, &business_id, &asked).await?;
    let shop = sqlx::query_scalar("SELECT shop_name FROM shop_settings WHERE id = 1")
        .fetch_one(&mut *tx)
        .await?;
    oauth::checked(&state, app, asked)?
        .question(&state, shop)
        .map(Json)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    allow: bool,
    asked: Asked,
}

#[derive(Serialize)]
struct Onward {
    /// Where the browser goes with the answer.
    address: String,
}

/// The access and the return address were proven when they were saved, so
/// allowing the app to use them takes the owner's session only.
async fn answer(
    State(state): State<AppState>,
    user: AuthUser,
    request: Sent<Reply>,
) -> Result<Json<Onward>, AppError> {
    let pool = owner_pool(&state, &user)?;
    let Reply { allow, asked } = json_body(request)?;
    let mut tx = pool.begin().await?;
    let business_id = shop_of(&mut tx).await?;
    let app = oauth::asking_app(&mut tx, &business_id, &asked).await?;
    let checked = oauth::checked(&state, app, asked)?;
    let address = if allow {
        checked.allowed(&mut tx, &state, &user.id).await?
    } else {
        checked.declined(&state)?
    };
    tx.commit().await?;
    Ok(Json(Onward { address }))
}

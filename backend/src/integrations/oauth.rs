//! OAuth 2 for apps with a client ID and secret (RFC 6749): `/token` with
//! `client_credentials`, `authorization_code` (PKCE, RFC 7636) and
//! `refresh_token`, `/revoke` (RFC 7009), what the owner allows on
//! `/connect`, and discovery (RFC 8414, RFC 9728).
//!
//! Every app has a secret, so a refresh token is only good together with it.
//! It therefore stays the same: a new one at each use would cut off a tool
//! that runs two jobs at once.
use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use subtle::ConstantTimeEq;

use super::apps::{self, AppRow};
use super::credentials::{Fresh, Kind, kind_of};
use super::{Scope, api, mcp};
use crate::AppState;
use crate::auth::session::hash_token;
use crate::error::AppError;

const TOKEN_PATH: &str = "/api/oauth/token";
const REVOKE_PATH: &str = "/api/oauth/revoke";
/// The page where the owner allows an app.
const CONNECT_PATH: &str = "/connect";
const SERVER_METADATA: &str = "/.well-known/oauth-authorization-server";
const RESOURCE_METADATA: &str = "/.well-known/oauth-protected-resource/api/mcp";

const ACCESS_SECONDS: i64 = 60 * 60;
const CODE_SECONDS: i64 = 5 * 60;
/// From its last use.
const REFRESH_SECONDS: i64 = 60 * 24 * 60 * 60;
const MAX_FORM_BYTES: usize = 16 * 1024;

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    let mut router = Router::new()
        .route(TOKEN_PATH, post(token))
        .route(REVOKE_PATH, post(revoke))
        .layer(axum::extract::DefaultBodyLimit::max(MAX_FORM_BYTES));
    if state.integrations.discovery() {
        router = router
            .route(SERVER_METADATA, get(server_metadata))
            .route(RESOURCE_METADATA, get(resource_metadata));
    }
    router.layer(middleware::from_fn(api::private_headers))
}

// ---- what a refusal says ----

/// A refusal in the words of RFC 6749 §5.2.
#[derive(Debug)]
struct Refusal {
    status: StatusCode,
    code: &'static str,
    about: &'static str,
    retry_after: Option<u64>,
}

const fn refusal(code: &'static str, about: &'static str) -> Refusal {
    Refusal {
        status: StatusCode::BAD_REQUEST,
        code,
        about,
        retry_after: None,
    }
}

const NOT_THIS_CLIENT: Refusal = Refusal {
    status: StatusCode::UNAUTHORIZED,
    ..refusal(
        "invalid_client",
        "The client ID or secret is wrong, or the app was removed.",
    )
};
const NOT_THIS_GRANT: Refusal = refusal(
    "invalid_grant",
    "This code or refresh token is wrong, used or no longer works. Connect again.",
);

impl From<sqlx::Error> for Refusal {
    fn from(error: sqlx::Error) -> Self {
        AppError::from(error).into()
    }
}

impl From<AppError> for Refusal {
    fn from(error: AppError) -> Self {
        Self {
            status: error.status,
            ..refusal("temporarily_unavailable", "Try again in a moment.")
        }
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let body = Json(json!({ "error": self.code, "error_description": self.about }));
        let mut response = (self.status, body).into_response();
        let headers = response.headers_mut();
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        if self.status == StatusCode::UNAUTHORIZED {
            headers.insert(
                header::WWW_AUTHENTICATE,
                HeaderValue::from_static("Basic realm=\"Kawave\""),
            );
        }
        if let Some(seconds) = self.retry_after {
            headers.insert(header::RETRY_AFTER, seconds.into());
        }
        response
    }
}

// ---- who asks ----

/// The form fields; an empty one counts as not sent.
struct Form(HashMap<String, String>);

impl Form {
    fn read(body: &[u8]) -> Result<Self, Refusal> {
        let mut fields = HashMap::new();
        for (name, value) in url::form_urlencoded::parse(body) {
            if value.is_empty() {
                continue;
            }
            if fields
                .insert(name.into_owned(), value.into_owned())
                .is_some()
            {
                return Err(refusal("invalid_request", "A field was sent twice."));
            }
        }
        Ok(Self(fields))
    }

    fn get(&self, name: &str) -> Option<&str> {
        self.0.get(name).map(String::as_str)
    }

    fn need(&self, name: &str) -> Result<&str, Refusal> {
        self.get(name).ok_or(refusal(
            "invalid_request",
            "A field that this request needs is missing.",
        ))
    }
}

/// The client ID and secret, by Basic header or in the form.
fn client_of(headers: &HeaderMap, form: &Form) -> Result<(String, String), Refusal> {
    let Some(sent) = headers.get(header::AUTHORIZATION) else {
        return match (form.get("client_id"), form.get("client_secret")) {
            (Some(id), Some(secret)) => Ok((id.into(), secret.into())),
            _ => Err(NOT_THIS_CLIENT),
        };
    };
    let plain = sent
        .to_str()
        .ok()
        .and_then(|value| value.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("basic"))
        .and_then(|(_, rest)| STANDARD.decode(rest.trim()).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .ok_or(NOT_THIS_CLIENT)?;
    // Our IDs and secrets have no letter that form encoding would change.
    let (id, secret) = plain.split_once(':').ok_or(NOT_THIS_CLIENT)?;
    if form.get("client_id").is_some_and(|other| other != id) {
        return Err(refusal(
            "invalid_request",
            "The header and the form name different apps.",
        ));
    }
    Ok((id.into(), secret.into()))
}

#[derive(sqlx::FromRow)]
struct Client {
    app_id: String,
    secret_hash: String,
    scopes: Vec<String>,
    paused: bool,
}

/// The app these belong to, while its shop is open.
async fn sign_in(control: &PgPool, id: &str, secret: &str) -> Result<Client, Refusal> {
    if kind_of(secret) != Some(Kind::ClientSecret) {
        return Err(NOT_THIS_CLIENT);
    }
    let client: Client = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT a.app_id, s.secret_hash, a.scopes, b.suspended_at IS NOT NULL AS paused
           FROM kawave_control.integration_secrets s
           JOIN kawave_control.integration_apps a ON a.app_id = s.app_id AND a.kind = 'client'
           LEFT JOIN kawave_control.businesses b ON b.business_id = a.business_id
          WHERE s.secret_hash = $1 AND a.app_id = $2 AND a.revoked_at IS NULL
            AND (s.ends_at IS NULL OR s.ends_at > clock_timestamp())
            AND (a.expires_at IS NULL OR a.expires_at > clock_timestamp())
            AND ({})",
        super::shop_open_sql!("a.business_id")
    )))
    .bind(hash_token(secret))
    .bind(id)
    .fetch_optional(control)
    .await?
    .ok_or(NOT_THIS_CLIENT)?;
    if client.paused {
        return Err(refusal(
            "unauthorized_client",
            "This shop is paused. Its owner can contact Kawave.",
        ));
    }
    Ok(client)
}

/// The app a form comes from, counted against its minute.
async fn known_client(
    state: &AppState,
    request: Request,
) -> Result<(Client, Form, PgPool), Refusal> {
    let (mut parts, body) = request.into_parts();
    let from = super::caller::network_address(&mut parts, state).await;
    let held = &state.integrations;
    let now = std::time::Instant::now();
    let slow_down = |seconds| Refusal {
        status: StatusCode::TOO_MANY_REQUESTS,
        retry_after: Some(seconds),
        ..refusal("slow_down", "Too many requests. Wait, then try again.")
    };
    let body: Bytes = axum::body::to_bytes(body, MAX_FORM_BYTES)
        .await
        .map_err(|_| refusal("invalid_request", "The form could not be read."))?;
    let form = Form::read(&body)?;
    let control = crate::db::require_pool(&state.control)?.clone();
    let signed_in = async {
        let (id, secret) = client_of(&parts.headers, &form)?;
        sign_in(&control, &id, &secret).await
    }
    .await;
    let client = signed_in.map_err(|refused| {
        if refused.status == StatusCode::UNAUTHORIZED
            && let Err(seconds) = held.refusals.count(&from, now)
        {
            return slow_down(seconds);
        }
        refused
    })?;
    held.requests
        .count(&client.app_id, now)
        .map_err(slow_down)?;
    Ok((client, form, control))
}

// ---- scopes and resource ----

/// What is asked for that the app has. A tool often asks for every scope it
/// read about; it gets what the owner chose and is told which that was.
fn granted(asked: Option<&str>, has: &[String]) -> Option<Vec<String>> {
    let has = has.iter().filter_map(|scope| Scope::parse(scope));
    let Some(asked) = asked else {
        return Some(has.map(|scope| scope.as_str().to_string()).collect());
    };
    let asked: Vec<Scope> = asked.split_whitespace().filter_map(Scope::parse).collect();
    let has: Vec<Scope> = has.collect();
    let given: Vec<String> = Scope::ALL
        .into_iter()
        .filter(|scope| asked.contains(scope) && has.iter().any(|held| held.opens(*scope)))
        .map(|scope| scope.as_str().to_string())
        .collect();
    (!given.is_empty()).then_some(given)
}

/// A token opens this Kawave only, so it may be asked for nothing else.
fn is_ours(state: &AppState, resource: Option<&str>) -> bool {
    let own = url::Url::parse(state.integrations.origin()).map(|url| url.origin());
    resource.is_none_or(|resource| {
        own.is_ok_and(|own| url::Url::parse(resource).is_ok_and(|url| url.origin() == own))
    })
}

const NOT_THIS_ACCESS: Refusal = refusal(
    "invalid_scope",
    "The app does not have the access it asked for.",
);
const NOT_THIS_RESOURCE: Refusal = refusal("invalid_target", "This is not an address of Kawave.");

// ---- tokens ----

struct Kept<'a> {
    kind: Kind,
    app_id: &'a str,
    family: &'a str,
    scopes: &'a [String],
    seconds: i64,
    redirect_uri: Option<&'a str>,
    code_challenge: Option<&'a str>,
}

async fn keep(conn: &mut PgConnection, new: Kept<'_>) -> Result<Fresh, sqlx::Error> {
    let fresh = Fresh::new(new.kind);
    let kind = match new.kind {
        Kind::RefreshToken => "refresh",
        Kind::Code => "code",
        _ => "access",
    };
    sqlx::query(
        "INSERT INTO kawave_control.integration_tokens
             (token_hash, kind, app_id, family_id, scopes, expires_at, redirect_uri, code_challenge)
         VALUES ($1, $2, $3, $4, $5, clock_timestamp() + make_interval(secs => $6), $7, $8)",
    )
    .bind(fresh.hash())
    .bind(kind)
    .bind(new.app_id)
    .bind(new.family)
    .bind(new.scopes)
    .bind(new.seconds as f64)
    .bind(new.redirect_uri)
    .bind(new.code_challenge)
    .execute(conn)
    .await?;
    Ok(fresh)
}

#[derive(Serialize)]
struct Tokens {
    access_token: String,
    token_type: &'static str,
    expires_in: i64,
    scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh_token: Option<String>,
}

async fn access(
    conn: &mut PgConnection,
    app_id: &str,
    family: &str,
    scopes: &[String],
    refresh_token: Option<String>,
) -> Result<Tokens, Refusal> {
    let fresh = keep(
        conn,
        Kept {
            kind: Kind::AccessToken,
            app_id,
            family,
            scopes,
            seconds: ACCESS_SECONDS,
            redirect_uri: None,
            code_challenge: None,
        },
    )
    .await?;
    Ok(Tokens {
        access_token: fresh.expose().to_string(),
        token_type: "Bearer",
        expires_in: ACCESS_SECONDS,
        scope: scopes.join(" "),
        refresh_token,
    })
}

async fn token(State(state): State<AppState>, request: Request) -> Result<Response, Refusal> {
    let (client, form, control) = known_client(&state, request).await?;
    if !is_ours(&state, form.get("resource")) {
        return Err(NOT_THIS_RESOURCE);
    }
    let mut tx = control.begin().await?;
    // Removing or changing the app waits for this, or this for that.
    let scopes: Vec<String> = sqlx::query_scalar(
        "SELECT scopes FROM kawave_control.integration_apps
          WHERE app_id = $1 AND revoked_at IS NULL FOR SHARE",
    )
    .bind(&client.app_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(NOT_THIS_CLIENT)?;
    // The secret may have been replaced while this waited for the app.
    let still: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM kawave_control.integration_secrets
          WHERE secret_hash = $1 AND app_id = $2
            AND (ends_at IS NULL OR ends_at > clock_timestamp()))",
    )
    .bind(&client.secret_hash)
    .bind(&client.app_id)
    .fetch_one(&mut *tx)
    .await?;
    if !still {
        return Err(NOT_THIS_CLIENT);
    }
    let client = Client { scopes, ..client };
    let given = match form.need("grant_type")? {
        "client_credentials" => {
            let scopes = granted(form.get("scope"), &client.scopes).ok_or(NOT_THIS_ACCESS)?;
            let family = uuid::Uuid::new_v4().to_string();
            access(&mut tx, &client.app_id, &family, &scopes, None).await
        }
        "authorization_code" => from_code(&mut tx, &client, &form).await,
        "refresh_token" => from_refresh(&mut tx, &client, &form).await,
        _ => Err(refusal(
            "unsupported_grant_type",
            "Use client_credentials, authorization_code or refresh_token.",
        )),
    };
    // A refusal may have ended something, which must last.
    tx.commit().await?;
    let mut response = Json(given?).into_response();
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    Ok(response)
}

#[derive(sqlx::FromRow)]
struct Code {
    family_id: String,
    scopes: Vec<String>,
    redirect_uri: Option<String>,
    code_challenge: Option<String>,
    was_used: bool,
    live: bool,
}

fn proves(verifier: &str, challenge: &str) -> bool {
    let made = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (43..=128).contains(&verifier.len()) && bool::from(made.as_bytes().ct_eq(challenge.as_bytes()))
}

async fn from_code(
    conn: &mut PgConnection,
    client: &Client,
    form: &Form,
) -> Result<Tokens, Refusal> {
    // Taken by the first request that names it, right or wrong.
    let code: Code = sqlx::query_as(
        "UPDATE kawave_control.integration_tokens t SET used_at = clock_timestamp()
           FROM (SELECT token_hash, used_at FROM kawave_control.integration_tokens
                  WHERE token_hash = $1 AND app_id = $2 AND kind = 'code' FOR UPDATE) held
          WHERE t.token_hash = held.token_hash
         RETURNING t.family_id, t.scopes, t.redirect_uri, t.code_challenge,
                   held.used_at IS NOT NULL AS was_used,
                   t.revoked_at IS NULL AND t.expires_at > clock_timestamp() AS live",
    )
    .bind(hash_token(form.need("code")?))
    .bind(&client.app_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(NOT_THIS_GRANT)?;
    if code.was_used {
        // Somebody else has a copy: what it gave ends too.
        end_family(conn, &code.family_id).await?;
        return Err(NOT_THIS_GRANT);
    }
    let same_address = form
        .get("redirect_uri")
        .is_none_or(|sent| Some(sent) == code.redirect_uri.as_deref());
    let proven = match (&code.code_challenge, form.get("code_verifier")) {
        (Some(challenge), Some(verifier)) => proves(verifier, challenge),
        (None, None) => true,
        // Left out, or added to a code asked for without one.
        _ => false,
    };
    if !code.live || !same_address || !proven {
        return Err(NOT_THIS_GRANT);
    }
    let refresh = keep(
        conn,
        Kept {
            kind: Kind::RefreshToken,
            app_id: &client.app_id,
            family: &code.family_id,
            scopes: &code.scopes,
            seconds: REFRESH_SECONDS,
            redirect_uri: None,
            code_challenge: None,
        },
    )
    .await?;
    let refresh = Some(refresh.expose().to_string());
    access(conn, &client.app_id, &code.family_id, &code.scopes, refresh).await
}

async fn from_refresh(
    conn: &mut PgConnection,
    client: &Client,
    form: &Form,
) -> Result<Tokens, Refusal> {
    let sent = form.need("refresh_token")?;
    let (family, scopes): (String, Vec<String>) = sqlx::query_as(
        "UPDATE kawave_control.integration_tokens
            SET used_at = clock_timestamp(),
                expires_at = clock_timestamp() + make_interval(secs => $3)
          WHERE token_hash = $1 AND app_id = $2 AND kind = 'refresh'
            AND revoked_at IS NULL AND expires_at > clock_timestamp()
         RETURNING family_id, scopes",
    )
    .bind(hash_token(sent))
    .bind(&client.app_id)
    .bind(REFRESH_SECONDS as f64)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(NOT_THIS_GRANT)?;
    let scopes = granted(form.get("scope"), &scopes).ok_or(NOT_THIS_ACCESS)?;
    // Sent back as it is: some tools keep only what the last answer had.
    access(conn, &client.app_id, &family, &scopes, Some(sent.into())).await
}

async fn end_family(conn: &mut PgConnection, family: &str) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE kawave_control.integration_tokens SET revoked_at = clock_timestamp()
          WHERE family_id = $1 AND revoked_at IS NULL",
    )
    .bind(family)
    .execute(conn)
    .await
    .map(drop)
}

/// End a connection from the app's side. An unknown token is already ended.
async fn revoke(State(state): State<AppState>, request: Request) -> Result<StatusCode, Refusal> {
    let (client, form, control) = known_client(&state, request).await?;
    let mut tx = control.begin().await?;
    let family: Option<String> = sqlx::query_scalar(
        "SELECT family_id FROM kawave_control.integration_tokens
          WHERE token_hash = $1 AND app_id = $2",
    )
    .bind(hash_token(form.need("token")?))
    .bind(&client.app_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(family) = family {
        end_family(&mut tx, &family).await?;
    }
    tx.commit().await?;
    state.integrations.known.forget_app(&client.app_id);
    Ok(StatusCode::OK)
}

// ---- the owner allows an app on /connect ----

/// What an app put in the address of `/connect`.
#[derive(Debug, Deserialize)]
pub(crate) struct Asked {
    client_id: String,
    redirect_uri: Option<String>,
    response_type: Option<String>,
    scope: Option<String>,
    state: Option<String>,
    code_challenge: Option<String>,
    code_challenge_method: Option<String>,
    resource: Option<String>,
}

/// What the owner is asked.
#[derive(Debug, Serialize)]
pub(crate) struct Question {
    pub(crate) name: String,
    /// The shop it would be let into.
    pub(crate) shop: String,
    pub(crate) scopes: Vec<String>,
    /// The site the browser goes back to.
    pub(crate) returns_to: String,
    /// Set when the app asked for something that cannot be: go there at once.
    pub(crate) refused: Option<String>,
}

/// A request to connect whose app and return address are right.
#[derive(Debug)]
pub(crate) struct Checked {
    app_id: String,
    name: String,
    asked: Asked,
    redirect_uri: String,
    scopes: Result<Vec<String>, &'static str>,
}

/// The same address; for this computer any port, as a tool picks a free one
/// (RFC 8252 §7.3).
fn same_return(registered: &str, sent: &str) -> bool {
    if registered == sent {
        return true;
    }
    let (Ok(mut registered), Ok(mut sent)) = (url::Url::parse(registered), url::Url::parse(sent))
    else {
        return false;
    };
    let here = |url: &url::Url| {
        url.scheme() == "http"
            && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
    };
    here(&registered)
        && here(&sent)
        && registered.set_port(None).is_ok()
        && sent.set_port(None).is_ok()
        && registered == sent
}

/// A mistake in the app or its return address stays on the page: sending the
/// browser anywhere then would let a stranger use us to send people there.
pub(crate) fn checked(state: &AppState, app: AppRow, asked: Asked) -> Result<Checked, AppError> {
    let redirect_uri = match (&asked.redirect_uri, app.redirect_uris.as_slice()) {
        (None, [only]) => Some(only.clone()),
        (Some(sent), registered) => registered
            .iter()
            .any(|one| same_return(one, sent))
            .then(|| sent.clone()),
        _ => None,
    }
    .ok_or_else(|| {
        AppError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "integration_return_address",
            "The return address this app sent is not one of its saved addresses.",
        )
    })?;
    let challenged = match (
        &asked.code_challenge,
        asked.code_challenge_method.as_deref(),
    ) {
        (None, None) => true,
        (Some(challenge), Some("S256")) => challenge.len() == 43,
        _ => false,
    };
    let scopes = if asked.response_type.as_deref() != Some("code") {
        Err("unsupported_response_type")
    } else if !challenged {
        Err("invalid_request")
    } else if !is_ours(state, asked.resource.as_deref()) {
        Err("invalid_target")
    } else {
        granted(asked.scope.as_deref(), &app.scopes).ok_or("invalid_scope")
    };
    Ok(Checked {
        app_id: app.app_id,
        name: app.name,
        asked,
        redirect_uri,
        scopes,
    })
}

impl Checked {
    /// The return address with an answer added to it.
    fn back(&self, state: &AppState, name: &str, value: &str) -> Result<String, AppError> {
        let mut url = url::Url::parse(&self.redirect_uri).map_err(|_| AppError::internal())?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair(name, value);
            if let Some(given) = &self.asked.state {
                query.append_pair("state", given);
            }
            let issuer = state.integrations.origin();
            if !issuer.is_empty() {
                query.append_pair("iss", issuer);
            }
        }
        Ok(url.into())
    }

    pub(crate) fn question(&self, state: &AppState, shop: String) -> Result<Question, AppError> {
        let host = url::Url::parse(&self.redirect_uri)
            .ok()
            .and_then(|url| url.host_str().map(str::to_string));
        Ok(Question {
            name: self.name.clone(),
            shop,
            scopes: self.scopes.clone().unwrap_or_default(),
            returns_to: host.unwrap_or_default(),
            refused: self
                .scopes
                .as_ref()
                .err()
                .map(|code| self.back(state, "error", code))
                .transpose()?,
        })
    }

    pub(crate) fn declined(&self, state: &AppState) -> Result<String, AppError> {
        self.back(state, "error", "access_denied")
    }

    /// Give the app a code to exchange, and answer where the browser goes.
    pub(crate) async fn allowed(
        &self,
        conn: &mut PgConnection,
        state: &AppState,
        user_id: &str,
    ) -> Result<String, AppError> {
        let scopes = match &self.scopes {
            Ok(scopes) => scopes,
            Err(code) => return self.back(state, "error", code),
        };
        let family = uuid::Uuid::new_v4().to_string();
        let code = keep(
            conn,
            Kept {
                kind: Kind::Code,
                app_id: &self.app_id,
                family: &family,
                scopes,
                seconds: CODE_SECONDS,
                redirect_uri: Some(&self.redirect_uri),
                code_challenge: self.asked.code_challenge.as_deref(),
            },
        )
        .await?;
        crate::ai::settings::audit(
            conn,
            user_id,
            "integration_app.allow",
            "integration_app",
            &self.app_id,
            json!({ "name": self.name, "scopes": scopes }),
        )
        .await?;
        self.back(state, "code", code.expose())
    }
}

/// The app named in the address, in this shop.
pub(crate) async fn asking_app(
    conn: &mut PgConnection,
    business_id: &str,
    asked: &Asked,
) -> Result<AppRow, AppError> {
    let app = apps::lock(conn, business_id, &asked.client_id).await?;
    if app.kind != "client" {
        return Err(apps::gone());
    }
    Ok(app)
}

// ---- discovery ----

/// Where a tool without a token is told to look.
pub(super) fn challenge(origin: &str) -> String {
    format!("Bearer resource_metadata=\"{origin}{RESOURCE_METADATA}\"")
}

fn every_scope() -> Vec<&'static str> {
    Scope::ALL.into_iter().map(Scope::as_str).collect()
}

async fn server_metadata(State(state): State<AppState>) -> Json<Value> {
    let origin = state.integrations.origin();
    let ways = ["client_secret_basic", "client_secret_post"];
    Json(json!({
        "issuer": origin,
        "authorization_endpoint": format!("{origin}{CONNECT_PATH}"),
        "token_endpoint": format!("{origin}{TOKEN_PATH}"),
        "revocation_endpoint": format!("{origin}{REVOKE_PATH}"),
        "scopes_supported": every_scope(),
        "response_types_supported": ["code"],
        "response_modes_supported": ["query"],
        "grant_types_supported": ["authorization_code", "refresh_token", "client_credentials"],
        "token_endpoint_auth_methods_supported": ways,
        "revocation_endpoint_auth_methods_supported": ways,
        "code_challenge_methods_supported": ["S256"],
        "authorization_response_iss_parameter_supported": true
    }))
}

async fn resource_metadata(State(state): State<AppState>) -> Json<Value> {
    let origin = state.integrations.origin();
    Json(json!({
        "resource": format!("{origin}{}", mcp::PATH),
        "resource_name": "Kawave",
        "authorization_servers": [origin],
        "scopes_supported": every_scope(),
        "bearer_methods_supported": ["header"]
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn form(text: &str) -> Form {
        Form::read(text.as_bytes()).unwrap()
    }

    #[test]
    fn the_client_is_read_from_the_header_or_the_form() {
        let mut headers = HeaderMap::new();
        let pair = ("kwv_app_1".to_string(), "kwv_secret_1".to_string());
        let sent = form("client_id=kwv_app_1&client_secret=kwv_secret_1");
        assert_eq!(client_of(&headers, &sent).unwrap(), pair);
        assert_eq!(
            client_of(&headers, &form("client_id=kwv_app_1"))
                .unwrap_err()
                .code,
            "invalid_client"
        );
        let basic = format!("Basic {}", STANDARD.encode("kwv_app_1:kwv_secret_1"));
        headers.insert(header::AUTHORIZATION, basic.parse().unwrap());
        // Several tools send both.
        for text in ["", "client_id=kwv_app_1&client_secret=kwv_secret_1"] {
            assert_eq!(client_of(&headers, &form(text)).unwrap(), pair);
        }
        assert_eq!(
            client_of(&headers, &form("client_id=other"))
                .unwrap_err()
                .code,
            "invalid_request"
        );
        assert!(Form::read(b"scope=a&scope=b").is_err());
        assert!(form("scope=").get("scope").is_none());
    }

    #[test]
    fn the_published_pkce_example_holds() {
        // RFC 7636, appendix B.
        let challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert!(proves(
            "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
            challenge
        ));
        assert!(!proves(
            "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXx",
            challenge
        ));
        assert!(!proves("short", challenge));
    }

    #[test]
    fn an_app_gets_no_more_than_the_owner_chose() {
        let has = ["sales.read", "customers.write"].map(str::to_string);
        let of = |asked| granted(asked, &has);
        assert_eq!(of(None).unwrap(), has);
        assert_eq!(
            of(Some("sales.read stock.read offline_access")).unwrap(),
            ["sales.read"]
        );
        // Writing includes reading, so reading alone may be asked for.
        assert_eq!(of(Some("customers.read")).unwrap(), ["customers.read"]);
        assert_eq!(of(Some("stock.read")), None);
    }

    #[test]
    fn a_return_address_is_exact_except_the_port_on_this_computer() {
        for (saved, sent, same) in [
            ("https://a.example/cb", "https://a.example/cb", true),
            ("https://a.example/cb", "https://a.example/cb/", false),
            ("https://a.example/cb", "https://a.example/cb?x=1", false),
            ("https://a.example/cb", "https://a.example:8443/cb", false),
            (
                "http://localhost/callback",
                "http://localhost:3118/callback",
                true,
            ),
            ("http://127.0.0.1:1/cb", "http://127.0.0.1:2/cb", true),
            (
                "http://localhost/callback",
                "http://localhost:3118/other",
                false,
            ),
            (
                "http://localhost/callback",
                "https://localhost:3118/callback",
                false,
            ),
            (
                "http://localhost/cb",
                "http://localhost:80@evil.example/cb",
                false,
            ),
        ] {
            assert_eq!(same_return(saved, sent), same, "{saved} {sent}");
        }
    }
}

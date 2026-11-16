//! Sign in with Google routes (owner decision 17 Oct 2026).
//!
//! * `POST /api/auth/google/start` — pre-auth: sign in, sign up or accept an
//!   invite. Returns Google's authorization URL; the page navigates there.
//! * `POST /api/auth/google/link` / `confirm` — signed in (CSRF): connect
//!   Google from Profile, or confirm a sensitive change with Google. The
//!   page opens the URL in a popup.
//! * `GET /api/auth/google/callback` — Google returns here. Always answers
//!   with a `303` to a fixed app page, carrying at most `?google=<code>`.
//! * `POST /api/auth/google/unlink` — disconnect Google; ends every session.
//! * `POST /api/auth/password-set` — first password for a Google-only
//!   account; ends every other session and keeps this browser signed in.
//!
//! Contracts: `docs/api.md` and `docs/specs/platform.md`.

use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum_extra::extract::CookieJar;
use axum_extra::extract::cookie::{Cookie, SameSite};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::extract::{AllowAccessPending, AllowPasswordPending, AuthUser, ClientIp};
use crate::auth::google::{
    BINDING_COOKIE, BINDING_COOKIE_MAX_AGE_SECS, BINDING_COOKIE_PATH, ConsumedFlow, Failure,
    FlowRequest, GoogleConfig, GoogleError, Purpose, is_binding_value, new_binding_value,
};
use crate::auth::google_account::{FirstPasswordProof, UnlinkProof};
use crate::auth::lifecycle::GoogleSignup;
use crate::auth::managed::{google_login, managed_session_cookies};
use crate::auth::rate_limit::throttle_public_route;
use crate::auth::session::{clear_session_cookies, hash_token};
use crate::db::require_pool;
use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct StartRequest {
    pub purpose: String,
    #[serde(default)]
    pub business_name: Option<String>,
    #[serde(default)]
    pub invite_token: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct StartResponse {
    pub authorization_url: String,
}

/// A small-window start (link or confirm). `window` comes back on the done
/// page, so the opener ignores results meant for another tab.
#[derive(Debug, Serialize)]
pub struct WindowStartResponse {
    pub authorization_url: String,
    pub window: String,
}

#[derive(Debug, Serialize)]
pub struct ConfirmResponse {
    pub authorization_url: String,
    pub window: String,
    /// Sent back as `google_confirmation` once the popup reports success.
    pub confirmation: String,
}

#[derive(Debug, Deserialize)]
pub struct LinkRequest {
    pub current_password: String,
}

#[derive(Debug, Deserialize)]
pub struct UnlinkRequest {
    #[serde(default)]
    pub current_password: Option<String>,
    #[serde(default)]
    pub google_confirmation: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PasswordSetRequest {
    pub new_password: String,
    /// Needed only when this session's Google sign-in is no longer fresh.
    #[serde(default)]
    pub google_confirmation: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SignedOutResponse {
    pub signed_out: bool,
}

#[derive(Debug, Deserialize)]
pub struct CallbackQuery {
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

fn google_config(state: &AppState) -> Result<&GoogleConfig, AppError> {
    state.lifecycle.google.as_ref().ok_or_else(|| {
        AppError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "google_unavailable",
            "Google sign-in is not available right now.",
        )
    })
}

/// Reuse the browser's binding value when it has one, so two tabs signing
/// in at once both complete; otherwise mint one. The cookie is re-sent
/// each time to refresh its lifetime. `Lax` so Google's top-level redirect
/// back carries it.
fn binding_for(jar: CookieJar, secure: bool) -> (CookieJar, String) {
    let binding = jar
        .get(BINDING_COOKIE)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| is_binding_value(value))
        .unwrap_or_else(new_binding_value);
    let cookie = Cookie::build((BINDING_COOKIE, binding.clone()))
        .path(BINDING_COOKIE_PATH)
        .same_site(SameSite::Lax)
        .http_only(true)
        .secure(secure)
        .max_age(time::Duration::seconds(BINDING_COOKIE_MAX_AGE_SECS))
        .build();
    (jar.add(cookie), binding)
}

fn base_connect_options(state: &AppState) -> Result<sqlx::postgres::PgConnectOptions, AppError> {
    state
        .connect_options
        .clone()
        .ok_or_else(AppError::unavailable)
}

fn managed_business(user: &AuthUser) -> Result<&str, AppError> {
    match &user.tenant {
        crate::tenancy::TenantSelection::Managed(context) => Ok(&context.business_id),
        crate::tenancy::TenantSelection::Legacy => Err(AppError::forbidden()),
    }
}

fn managed_identity(user: &AuthUser) -> Result<&str, AppError> {
    match &user.tenant {
        crate::tenancy::TenantSelection::Managed(_) => user
            .identity_id
            .as_deref()
            .ok_or_else(AppError::unauthenticated),
        crate::tenancy::TenantSelection::Legacy => Err(AppError::forbidden()),
    }
}

/// Pre-auth start for sign in, sign up and invite acceptance.
pub async fn start(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Json(body): Json<StartRequest>,
) -> Result<Response, AppError> {
    throttle_public_route(&state, ip).await?;
    let config = google_config(&state)?;
    let control = require_pool(&state.control)?;
    let purpose = match Purpose::parse(&body.purpose) {
        Some(purpose @ (Purpose::SignIn | Purpose::SignUp | Purpose::Invite)) => purpose,
        _ => return Err(AppError::validation("Choose how to continue with Google.")),
    };
    let mut business_name: Option<String> = None;
    let mut invitation_token_hash: Option<String> = None;
    let mut login_hint: Option<String> = None;
    match purpose {
        Purpose::SignUp => {
            if !state.lifecycle.registration_enabled
                || !crate::auth::console::settings::current(&state)
                    .await
                    .google_signup_open
            {
                return Err(AppError::new(
                    StatusCode::FORBIDDEN,
                    "signup_closed",
                    "New shops cannot sign up right now.",
                ));
            }
            // The shop is named during onboarding; older clients may still
            // send a name, which is kept.
            let name = match body.business_name.as_deref().unwrap_or_default().trim() {
                "" => crate::auth::lifecycle::PLACEHOLDER_SHOP_NAME,
                named => named,
            };
            crate::domain::settings::normalize_shop_name(name)?;
            business_name = Some(name.to_string());
        }
        Purpose::Invite => {
            let token = body.invite_token.as_deref().unwrap_or_default().trim();
            if !crate::domain::business_access::is_invite_token(token) {
                return Err(AppError::unauthenticated());
            }
            let token_hash = hash_token(token);
            // The invited email preselects the right Google account. A dead
            // invitation still starts the flow; the callback reports expired.
            login_hint = sqlx::query_scalar(
                "SELECT email_normalized FROM kawave_control.invitations
                  WHERE token_hash = $1 AND status = 'pending' AND expires_at > clock_timestamp()",
            )
            .bind(&token_hash)
            .fetch_optional(control)
            .await?;
            invitation_token_hash = Some(token_hash);
        }
        _ => {}
    }
    let (jar, binding) = binding_for(jar, state.cookie_secure);
    let started = crate::auth::google::start_flow(
        control,
        config,
        &binding,
        purpose,
        FlowRequest {
            business_name: business_name.as_deref(),
            invitation_token_hash: invitation_token_hash.as_deref(),
            login_hint: login_hint.as_deref(),
            ..FlowRequest::default()
        },
    )
    .await?;
    Ok((
        StatusCode::OK,
        jar,
        Json(StartResponse {
            authorization_url: started.authorization_url,
        }),
    )
        .into_response())
}

/// Connect Google from Profile. The current password proves the person
/// first; only accounts with a password are offered this.
pub async fn link(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    jar: CookieJar,
    Json(body): Json<LinkRequest>,
) -> Result<Response, AppError> {
    let config = google_config(&state)?;
    let control = require_pool(&state.control)?;
    let identity_id = managed_identity(&user)?;
    if crate::auth::google::has_google_link(control, identity_id).await? {
        return Err(AppError::conflict("Google is already connected."));
    }
    crate::auth::google_account::verify_password_for_link(
        control,
        identity_id,
        &body.current_password,
    )
    .await?;
    let email: String = sqlx::query_scalar(
        "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity_id)
    .fetch_one(control)
    .await?;
    let (jar, binding) = binding_for(jar, state.cookie_secure);
    let started = crate::auth::google::start_flow(
        control,
        config,
        &binding,
        Purpose::Link,
        FlowRequest {
            session_id: Some(&user.session_id),
            identity_id: Some(identity_id),
            login_hint: Some(&email),
            ..FlowRequest::default()
        },
    )
    .await?;
    Ok((
        StatusCode::OK,
        jar,
        Json(WindowStartResponse {
            authorization_url: started.authorization_url,
            window: window_tag(&started.flow_id),
        }),
    )
        .into_response())
}

/// Confirm a sensitive change with Google instead of a password. The
/// returned confirmation works once, for this session, for five minutes
/// after Google answers.
pub async fn confirm(
    State(state): State<AppState>,
    AllowPasswordPending(user): AllowPasswordPending,
    jar: CookieJar,
) -> Result<Response, AppError> {
    let config = google_config(&state)?;
    let control = require_pool(&state.control)?;
    let identity_id = managed_identity(&user)?;
    if !crate::auth::google::has_google_link(control, identity_id).await? {
        return Err(AppError::conflict(
            "Google is not connected to this account.",
        ));
    }
    let email: String = sqlx::query_scalar(
        "SELECT email_normalized FROM kawave_control.identities WHERE identity_id = $1",
    )
    .bind(identity_id)
    .fetch_one(control)
    .await?;
    let (jar, binding) = binding_for(jar, state.cookie_secure);
    let started = crate::auth::google::start_flow(
        control,
        config,
        &binding,
        Purpose::Confirm,
        FlowRequest {
            session_id: Some(&user.session_id),
            identity_id: Some(identity_id),
            login_hint: Some(&email),
            ..FlowRequest::default()
        },
    )
    .await?;
    Ok((
        StatusCode::OK,
        jar,
        Json(ConfirmResponse {
            authorization_url: started.authorization_url,
            window: window_tag(&started.flow_id),
            confirmation: started.flow_id,
        }),
    )
        .into_response())
}

/// The fixed app page each purpose returns to.
fn return_page(purpose: Option<Purpose>) -> &'static str {
    match purpose {
        Some(Purpose::SignUp) => "/signup",
        Some(Purpose::Invite) => "/invite",
        Some(Purpose::Link | Purpose::Confirm) => "/auth/google/done",
        Some(Purpose::SignIn) | None => "/login",
    }
}

fn redirect(jar: CookieJar, location: &str) -> Response {
    let mut response = (StatusCode::SEE_OTHER, jar).into_response();
    let headers = response.headers_mut();
    if let Ok(value) = HeaderValue::from_str(location) {
        headers.insert(header::LOCATION, value);
    }
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

/// Names one small Google window on its done page. Derived from the flow id
/// so nothing is stored, and one-way so it never reveals the confirmation.
fn window_tag(flow_id: &str) -> String {
    hash_token(&format!("google-window:{flow_id}"))[..16].to_string()
}

fn failure_redirect(jar: CookieJar, purpose: Option<Purpose>, failure: Failure) -> Response {
    tagged_failure_redirect(jar, purpose, failure, None)
}

fn tagged_failure_redirect(
    jar: CookieJar,
    purpose: Option<Purpose>,
    failure: Failure,
    window: Option<&str>,
) -> Response {
    let mut location = format!("{}?google={}", return_page(purpose), failure.code());
    if let Some(window) = window {
        location.push_str("&window=");
        location.push_str(window);
    }
    redirect(jar, &location)
}

/// Google's redirect back. Never returns an error body: every outcome is a
/// redirect to an app page that explains it in plain words.
pub async fn callback(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    jar: CookieJar,
    Query(query): Query<CallbackQuery>,
) -> Response {
    match callback_inner(&state, ip, jar.clone(), query).await {
        Ok(response) => response,
        Err(error) => {
            tracing::warn!(code = error.code, "google sign-in callback failed");
            failure_redirect(jar, None, Failure::Unavailable)
        }
    }
}

async fn callback_inner(
    state: &AppState,
    ip: Option<std::net::IpAddr>,
    jar: CookieJar,
    query: CallbackQuery,
) -> Result<Response, AppError> {
    if throttle_public_route(state, ip).await.is_err() {
        return Ok(failure_redirect(jar, None, Failure::Unavailable));
    }
    let Some(config) = state.lifecycle.google.as_ref() else {
        return Ok(failure_redirect(jar, None, Failure::Unavailable));
    };
    let control = require_pool(&state.control)?;
    let binding = jar
        .get(BINDING_COOKIE)
        .map(|cookie| cookie.value().to_string());
    // Consume first, so a cancelled or failed round trip cannot be replayed.
    let flow = match crate::auth::google::consume_flow(
        control,
        query.state.as_deref().unwrap_or_default(),
        binding.as_deref(),
    )
    .await?
    {
        Ok(flow) => flow,
        Err(unusable) => {
            let window = unusable
                .flow_id
                .as_deref()
                .and_then(|flow_id| popup_window(unusable.purpose, flow_id));
            return Ok(tagged_failure_redirect(
                jar,
                unusable.purpose,
                Failure::Expired,
                window.as_deref(),
            ));
        }
    };
    // From here the flow is spent: an unexpected error still goes back to
    // the purpose's page, so a small Google window reports it.
    let purpose = Some(flow.purpose);
    let window = popup_window(purpose, &flow.flow_id);
    match finish_callback(state, jar.clone(), config, &flow, &query).await {
        Ok(response) => Ok(response),
        Err(error) => {
            tracing::warn!(code = error.code, "google sign-in callback failed");
            Ok(tagged_failure_redirect(
                jar,
                purpose,
                unexpected_failure(&error),
                window.as_deref(),
            ))
        }
    }
}

/// The page's code for an error after Google answered. A paused or closed
/// shop is named, because Google worked; anything else stays `unavailable`.
fn unexpected_failure(error: &AppError) -> Failure {
    if error.code == AppError::shop_suspended().code {
        Failure::ShopSuspended
    } else {
        Failure::Unavailable
    }
}

/// The tag for a small Google window's done page; full-page purposes have none.
fn popup_window(purpose: Option<Purpose>, flow_id: &str) -> Option<String> {
    matches!(purpose, Some(Purpose::Link | Purpose::Confirm)).then(|| window_tag(flow_id))
}

async fn finish_callback(
    state: &AppState,
    jar: CookieJar,
    config: &crate::auth::google::GoogleConfig,
    flow: &crate::auth::google::ConsumedFlow,
    query: &CallbackQuery,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?;
    let purpose = Some(flow.purpose);
    let window = popup_window(purpose, &flow.flow_id);
    let window = window.as_deref();
    if let Some(error) = query.error.as_deref() {
        let failure = if error == "access_denied" {
            Failure::Cancelled
        } else {
            Failure::Unavailable
        };
        return Ok(tagged_failure_redirect(jar, purpose, failure, window));
    }
    let code = query.code.as_deref().unwrap_or_default();
    let google = match config.exchange_and_verify(flow, code).await {
        Ok(google) => google,
        Err(error) => {
            tracing::warn!(reason = error.reason(), "google sign-in was not verified");
            let failure = match error {
                GoogleError::Unavailable(_) => Failure::Unavailable,
                GoogleError::Rejected(_) => Failure::Expired,
            };
            return Ok(tagged_failure_redirect(jar, purpose, failure, window));
        }
    };
    crate::auth::google::mark_verified(control, &flow.flow_id, &google.subject).await?;
    let outcome = match flow.purpose {
        Purpose::SignIn => sign_in(state, &google).await?,
        Purpose::SignUp => sign_up(state, flow, &google).await?,
        Purpose::Invite => accept_invite(state, flow, &google).await?,
        Purpose::Link => {
            return Ok(
                match crate::auth::google_account::complete_link(control, flow, &google).await? {
                    Ok(()) => redirect(
                        jar,
                        &format!(
                            "/auth/google/done?result=linked&window={}",
                            window_tag(&flow.flow_id)
                        ),
                    ),
                    Err(failure) => tagged_failure_redirect(jar, purpose, failure, window),
                },
            );
        }
        Purpose::Confirm => {
            return Ok(
                match crate::auth::google_account::check_confirmation_subject(
                    control, flow, &google,
                )
                .await?
                {
                    Ok(()) => redirect(
                        jar,
                        &format!(
                            "/auth/google/done?result=confirmed&window={}",
                            window_tag(&flow.flow_id)
                        ),
                    ),
                    Err(failure) => tagged_failure_redirect(jar, purpose, failure, window),
                },
            );
        }
    };
    Ok(match outcome {
        Ok(session) => {
            // Lets a Google-only account create its first password from this
            // session without a second Google round trip. Best effort: the
            // password step falls back to a Google confirmation.
            if let Err(error) = crate::auth::google::bind_sign_in_session(
                control,
                &flow.flow_id,
                &session.session_id,
            )
            .await
            {
                tracing::warn!(code = error.code, "google sign-in session was not recorded");
            }
            // Sign-in lands where the password form does: `/choose-shop`
            // lets a person with more than one shop pick one, and opens the
            // only shop (or the first-password step) otherwise.
            let landing = if matches!(flow.purpose, Purpose::SignIn) {
                "/choose-shop"
            } else {
                "/"
            };
            redirect(with_session_cookies(state, jar, &session), landing)
        }
        Err(failure) => failure_redirect(jar, purpose, failure),
    })
}

fn with_session_cookies(
    state: &AppState,
    jar: CookieJar,
    session: &crate::auth::session::NewSession,
) -> CookieJar {
    let max_age = state.session_ttl.as_secs() as i64;
    let mut jar = jar;
    for cookie in managed_session_cookies(
        &session.raw_token,
        &session.csrf_token,
        max_age,
        state.cookie_secure,
    ) {
        jar = jar.add(cookie);
    }
    jar
}

type SessionOutcome = Result<crate::auth::session::NewSession, Failure>;

async fn issue_session(
    state: &AppState,
    subject: &str,
    business_id: Option<&str>,
    missing: Failure,
) -> Result<SessionOutcome, AppError> {
    let control = require_pool(&state.control)?;
    let base = base_connect_options(state)?;
    match google_login(
        control,
        &state.tenants,
        &base,
        subject,
        business_id,
        state.session_ttl,
    )
    .await
    {
        Ok(Some((session, _target))) => Ok(Ok(session)),
        Ok(None) => Ok(Err(missing)),
        Err(error) if error.is_auth_failure() => Ok(Err(Failure::Expired)),
        Err(error) => Err(error),
    }
}

async fn sign_in(
    state: &AppState,
    google: &crate::auth::google::GoogleIdentity,
) -> Result<SessionOutcome, AppError> {
    let control = require_pool(&state.control)?;
    match crate::auth::lifecycle::google_sign_in_identity(control, google).await? {
        Ok(_) => issue_session(state, &google.subject, None, Failure::NoAccount).await,
        Err(failure) => Ok(Err(failure)),
    }
}

async fn sign_up(
    state: &AppState,
    flow: &ConsumedFlow,
    google: &crate::auth::google::GoogleIdentity,
) -> Result<SessionOutcome, AppError> {
    // Registration may have closed while the person was at Google.
    let settings = crate::auth::console::settings::current(state).await;
    if !state.lifecycle.registration_enabled || !settings.google_signup_open {
        return Ok(Err(Failure::SignupClosed));
    }
    if settings.blocks_email(&google.email) {
        return Ok(Err(Failure::EmailBlocked));
    }
    let Some(business_name) = flow.business_name.as_deref() else {
        return Ok(Err(Failure::Expired));
    };
    let control = require_pool(&state.control)?;
    let base = base_connect_options(state)?;
    match crate::auth::lifecycle::google_signup(
        control,
        &state.tenants,
        &base,
        google,
        business_name,
    )
    .await?
    {
        Ok(GoogleSignup::Existing { .. }) => {
            issue_session(state, &google.subject, None, Failure::NoAccount).await
        }
        Ok(GoogleSignup::Created { business_id, .. }) => {
            issue_session(
                state,
                &google.subject,
                Some(&business_id),
                Failure::Unavailable,
            )
            .await
        }
        Err(failure) => Ok(Err(failure)),
    }
}

async fn accept_invite(
    state: &AppState,
    flow: &ConsumedFlow,
    google: &crate::auth::google::GoogleIdentity,
) -> Result<SessionOutcome, AppError> {
    let Some(token_hash) = flow.invitation_token_hash.as_deref() else {
        return Ok(Err(Failure::Expired));
    };
    match crate::domain::business_access::accept_invitation_with_google(state, token_hash, google)
        .await?
    {
        Ok(business_id) => {
            issue_session(state, &google.subject, Some(&business_id), Failure::Expired).await
        }
        Err(failure) => Ok(Err(failure)),
    }
}

fn signed_out(state: &AppState, jar: CookieJar) -> Response {
    let mut jar = jar;
    for cookie in clear_session_cookies(state.cookie_secure) {
        jar = jar.add(cookie);
    }
    (
        StatusCode::OK,
        jar,
        Json(SignedOutResponse { signed_out: true }),
    )
        .into_response()
}

/// Disconnect Google. Needs the current password or a Google confirmation,
/// and a password to fall back on. Signs the person out everywhere.
pub async fn unlink(
    State(state): State<AppState>,
    AllowAccessPending(user): AllowAccessPending,
    jar: CookieJar,
    Json(body): Json<UnlinkRequest>,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?;
    let identity_id = managed_identity(&user)?;
    let password = body.current_password.filter(|value| !value.is_empty());
    let confirmation = body.google_confirmation.filter(|value| !value.is_empty());
    let proof = match (password, confirmation) {
        (Some(password), None) => UnlinkProof::Password(password),
        (None, Some(confirmation)) => UnlinkProof::Google(confirmation),
        _ => {
            return Err(AppError::validation(
                "Enter your current password or confirm with Google.",
            ));
        }
    };
    crate::auth::google_account::unlink_google(control, identity_id, &user.session_id, proof)
        .await?;
    Ok(signed_out(&state, jar))
}

/// First password for a Google-only account. A fresh Google sign-in on
/// this session proves it is the person (the required step right after a
/// Google sign-up); otherwise a Google confirmation does. Every session
/// ends, then this browser is signed in again at the new credential version.
pub async fn password_set(
    State(state): State<AppState>,
    AllowPasswordPending(user): AllowPasswordPending,
    jar: CookieJar,
    Json(body): Json<PasswordSetRequest>,
) -> Result<Response, AppError> {
    let control = require_pool(&state.control)?;
    let identity_id = managed_identity(&user)?;
    let business_id = managed_business(&user)?;
    if body.new_password.is_empty() {
        return Err(AppError::validation("Enter a new password."));
    }
    crate::auth::credentials::validate_managed_password(&body.new_password)?;
    let proof = match body
        .google_confirmation
        .as_deref()
        .filter(|value| !value.is_empty())
    {
        Some(confirmation) => FirstPasswordProof::Google(confirmation),
        None => FirstPasswordProof::FreshSignIn,
    };
    let notice = match state.lifecycle.resolve_mail() {
        crate::auth::lifecycle::LifecycleMail::Ready(ctx) => {
            let row: Option<(String, String)> = sqlx::query_as(
                "SELECT email_normalized, display_name
                 FROM kawave_control.identities WHERE identity_id = $1",
            )
            .bind(identity_id)
            .fetch_optional(control)
            .await?;
            row.map(
                |(email, display_name)| crate::auth::credentials::PasswordNotice {
                    key: ctx.key,
                    from: ctx.from.clone(),
                    email,
                    display_name,
                },
            )
        }
        _ => None,
    };
    let subject = crate::auth::google_account::set_first_password(
        control,
        identity_id,
        &user.session_id,
        &body.new_password,
        proof,
        notice.as_ref(),
    )
    .await?;
    // The password is saved. If signing this browser in again fails, the
    // person signs in with the new password.
    let base = base_connect_options(&state)?;
    match google_login(
        control,
        &state.tenants,
        &base,
        &subject,
        Some(business_id),
        state.session_ttl,
    )
    .await
    {
        Ok(Some((session, _target))) => Ok((
            StatusCode::OK,
            with_session_cookies(&state, jar, &session),
            Json(SignedOutResponse { signed_out: false }),
        )
            .into_response()),
        Ok(None) => Ok(signed_out(&state, jar)),
        Err(error) => {
            tracing::warn!(
                code = error.code,
                "session after first password was not issued"
            );
            Ok(signed_out(&state, jar))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_paused_shop_is_named_after_google_answered() {
        assert_eq!(
            unexpected_failure(&AppError::shop_suspended()),
            Failure::ShopSuspended
        );
        for other in [
            AppError::unavailable(),
            AppError::internal(),
            AppError::forbidden(),
            AppError::saturated(),
        ] {
            assert_eq!(unexpected_failure(&other), Failure::Unavailable);
        }
    }
}

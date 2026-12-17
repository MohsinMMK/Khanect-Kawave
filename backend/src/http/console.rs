//! Console routes (`docs/specs/platform.md`, Approved Console contract).
//! Thin handlers: sessions, checks and queries live in `auth::console`.
//!
//! Every signed-in route takes `ConsoleSession`, which answers `404
//! not_found` without a live Console session (a shop session included) and
//! `403` for a write without the Console CSRF token. The public sign-in and
//! setup routes answer `404` while the Console is off.
use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use axum_extra::extract::CookieJar;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::auth::console::account::{
    self, Me, NewAuthenticator, Notifications, NotificationsPatch, ProfilePatch, SecurityView,
    SetupView,
};
use crate::auth::console::announcements::{self, Announcement, AnnouncementWrite};
use crate::auth::console::audit::{TableAction, parse_idempotency_key};
use crate::auth::console::overview::{
    self, ActivityFilter, ActivityPage, OperatorOption, Overview, SignInWatch,
};
use crate::auth::console::people::{
    self, EmailChangeRequest as PersonEmailRequest, MakeOwnerRequest, PermissionsRequest,
    RoleRequest, VersionedAction,
};
use crate::auth::console::plans::{self, PlanView, PlanWrite};
use crate::auth::console::session::{
    self, ConsoleSession, MaybeConsoleSession, RequestFacts, with_cookies, without_cookies,
};
use crate::auth::console::settings::{self, SettingsView, SettingsWrite};
use crate::auth::console::shop_actions::{self, ShopNote};
use crate::auth::console::support::{self as support_requests, InboxRequest};
use crate::auth::console::system::{self, EmailView, SystemView};
use crate::auth::console::team::{self, TeamMember};
use crate::auth::console::{self, ShopDetail, ShopRow};
use crate::{AppState, error::AppError};

#[derive(Serialize)]
pub struct SummaryResponse {
    pub waiting: i64,
}

#[derive(Serialize)]
pub struct ShopsResponse {
    pub shops: Vec<ShopRow>,
}

/// How many shops wait for approval.
pub async fn summary(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<SummaryResponse>, AppError> {
    Ok(Json(SummaryResponse {
        waiting: console::waiting_count(&state).await?,
    }))
}

/// Every shop, waiting ones first.
pub async fn shops(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<ShopsResponse>, AppError> {
    Ok(Json(ShopsResponse {
        shops: console::list_shops(&state).await?,
    }))
}

/// One shop: setup details and people.
pub async fn shop(
    State(state): State<AppState>,
    _session: ConsoleSession,
    Path(business_id): Path<String>,
) -> Result<Json<ShopDetail>, AppError> {
    Ok(Json(console::shop_detail(&state, &business_id).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TableActionRequest {
    pub reason: String,
    pub idempotency_key: String,
}

/// Let a waiting shop in. Needs a code within the last 10 minutes.
pub async fn approve(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<TableActionRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        console::approve_shop(&state, &session, &business_id, &action).await?,
    ))
}

macro_rules! table_action_handler {
    ($name:ident, $action:path, $doc:literal) => {
        #[doc = $doc]
        pub async fn $name(
            State(state): State<AppState>,
            session: ConsoleSession,
            Path(business_id): Path<String>,
            Json(body): Json<TableActionRequest>,
        ) -> Result<Json<Value>, AppError> {
            let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
            Ok(Json(
                $action(&state, &session, &business_id, &action).await?,
            ))
        }
    };
}

table_action_handler!(
    decline,
    shop_actions::decline_shop,
    "Turn a waiting shop down with a reason. Needs a code."
);
table_action_handler!(
    ask_details,
    shop_actions::ask_for_details,
    "Email the owner of a waiting shop a question (the reason)."
);
table_action_handler!(
    resend_approver,
    shop_actions::resend_approver_email,
    "Send the approver a new link and code."
);
table_action_handler!(
    suspend,
    shop_actions::suspend_shop,
    "Pause a shop and end its sessions. Needs a code."
);
table_action_handler!(
    sign_out_shop,
    overview::sign_out_shop,
    "End every open session in one shop. Needs a code."
);
table_action_handler!(
    reactivate,
    shop_actions::reactivate_shop,
    "Clear a shop's suspension. Needs a code."
);
table_action_handler!(
    offer_export,
    shop_actions::offer_export,
    "Email the shop's owners to download their records (the reason)."
);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CloseRequest {
    pub confirm_name: String,
    pub reason: String,
    pub idempotency_key: String,
}

/// Close a shop for good; its records are kept. Needs a code and the
/// shop's name typed again.
pub async fn close(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<CloseRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        shop_actions::close_shop(&state, &session, &business_id, &body.confirm_name, &action)
            .await?,
    ))
}

#[derive(Deserialize)]
pub struct SupportQuery {
    #[serde(default)]
    pub show: String,
}

/// The support inbox: open requests unless `show` is `done` or `all`.
pub async fn support_inbox(
    State(state): State<AppState>,
    _session: ConsoleSession,
    Query(query): Query<SupportQuery>,
) -> Result<Json<Value>, AppError> {
    let requests: Vec<InboxRequest> = support_requests::inbox(&state, &query.show).await?;
    Ok(Json(serde_json::json!({ "requests": requests })))
}

/// Mark a support request answered; no reason.
pub async fn support_done(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(request_id): Path<String>,
    Json(body): Json<KeyRequest>,
) -> Result<Json<Value>, AppError> {
    let key = parse_idempotency_key(&body.idempotency_key)?;
    Ok(Json(
        support_requests::mark_done(&state, &session, &request_id, &key).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KeyRequest {
    pub idempotency_key: String,
}

/// Rerun creation for a failed shop; no reason.
pub async fn retry_creation(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<KeyRequest>,
) -> Result<Json<Value>, AppError> {
    let key = parse_idempotency_key(&body.idempotency_key)?;
    Ok(Json(
        shop_actions::retry_creation(&state, &session, &business_id, &key).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InternalRequest {
    pub internal: bool,
    pub reason: String,
    pub idempotency_key: String,
}

/// Tag or untag the owner's own test shop.
pub async fn set_internal(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<InternalRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        shop_actions::set_internal(&state, &session, &business_id, body.internal, &action).await?,
    ))
}

#[derive(Serialize)]
pub struct NotesResponse {
    pub notes: Vec<ShopNote>,
}

pub async fn notes(
    State(state): State<AppState>,
    _session: ConsoleSession,
    Path(business_id): Path<String>,
) -> Result<Json<NotesResponse>, AppError> {
    Ok(Json(NotesResponse {
        notes: shop_actions::list_notes(&state, &business_id).await?,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoteRequest {
    pub body: String,
    pub idempotency_key: String,
}

pub async fn add_note(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(business_id): Path<String>,
    Json(body): Json<NoteRequest>,
) -> Result<Json<Value>, AppError> {
    let key = parse_idempotency_key(&body.idempotency_key)?;
    Ok(Json(
        shop_actions::add_note(&state, &session, &business_id, &body.body, &key).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PinRequest {
    pub pinned: bool,
    pub idempotency_key: String,
}

pub async fn pin_note(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, note_id)): Path<(String, String)>,
    Json(body): Json<PinRequest>,
) -> Result<Json<Value>, AppError> {
    let key = parse_idempotency_key(&body.idempotency_key)?;
    Ok(Json(
        shop_actions::pin_note(&state, &session, &business_id, &note_id, body.pinned, &key).await?,
    ))
}

// ---------------------------------------------------------------------------
// People and invitations (CON-4)

macro_rules! person_action_handler {
    ($name:ident, $action:path, $doc:literal) => {
        #[doc = $doc]
        pub async fn $name(
            State(state): State<AppState>,
            session: ConsoleSession,
            Path(identity_id): Path<String>,
            Json(body): Json<TableActionRequest>,
        ) -> Result<Json<Value>, AppError> {
            let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
            Ok(Json(
                $action(&state, &session, &identity_id, &action).await?,
            ))
        }
    };
}

person_action_handler!(
    person_reset_password,
    people::reset_password,
    "Email the person a password reset link."
);
person_action_handler!(
    person_resend_setup,
    people::resend_setup,
    "Send a fresh setup link for an unfinished signup."
);
person_action_handler!(
    person_unlock,
    people::unlock,
    "Clear wrong password and authenticator tries."
);
person_action_handler!(
    person_sign_out,
    people::sign_out,
    "End every session the person has."
);
person_action_handler!(
    person_reset_authenticator,
    people::reset_authenticator,
    "Turn the person's authenticator off. Needs a code."
);
person_action_handler!(
    person_suspend,
    people::suspend,
    "Pause the whole account. Needs a code."
);
person_action_handler!(
    person_reactivate,
    people::reactivate,
    "Let a paused account sign in again. Needs a code."
);

/// Move the account to a new email once the new inbox confirms. Needs a code.
pub async fn person_email(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(identity_id): Path<String>,
    Json(body): Json<PersonEmailRequest>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::change_email(&state, &session, &identity_id, body).await?,
    ))
}

/// A person's role in one shop. Needs a code.
pub async fn member_role(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, identity_id)): Path<(String, String)>,
    Json(body): Json<RoleRequest>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::change_role(&state, &session, &business_id, &identity_id, body).await?,
    ))
}

/// A person's permission adjustments in one shop. Needs a code.
pub async fn member_permissions(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, identity_id)): Path<(String, String)>,
    Json(body): Json<PermissionsRequest>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::set_permissions(&state, &session, &business_id, &identity_id, body).await?,
    ))
}

/// Take a person out of one shop. Needs a code.
pub async fn member_remove(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, identity_id)): Path<(String, String)>,
    Json(body): Json<VersionedAction>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::remove(&state, &session, &business_id, &identity_id, body).await?,
    ))
}

/// Make a person an owner of one shop. Needs a code.
pub async fn member_make_owner(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, identity_id)): Path<(String, String)>,
    Json(body): Json<MakeOwnerRequest>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::make_owner(&state, &session, &business_id, &identity_id, body).await?,
    ))
}

/// Send a pending invitation again.
pub async fn invitation_resend(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, invitation_id)): Path<(String, String)>,
    Json(body): Json<VersionedAction>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::resend_invitation(&state, &session, &business_id, &invitation_id, body).await?,
    ))
}

/// Cancel a pending invitation.
pub async fn invitation_revoke(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, invitation_id)): Path<(String, String)>,
    Json(body): Json<VersionedAction>,
) -> Result<Json<Value>, AppError> {
    Ok(Json(
        people::revoke_invitation(&state, &session, &business_id, &invitation_id, body).await?,
    ))
}

// ---------------------------------------------------------------------------
// Sign-in and the operator's own account

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SignInRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub code: Option<String>,
}

#[derive(Serialize)]
pub struct MeResponse {
    pub operator: Me,
}

pub async fn sign_in(
    State(state): State<AppState>,
    facts: RequestFacts,
    jar: CookieJar,
    Json(body): Json<SignInRequest>,
) -> Result<Response, AppError> {
    if body.email.trim().is_empty() || body.password.is_empty() {
        return Err(AppError::validation("Enter your email and password."));
    }
    let issued = account::sign_in(
        &state,
        &facts,
        &body.email,
        &body.password,
        body.code.as_deref(),
    )
    .await?;
    let jar = with_cookies(jar, &issued, state.cookie_secure);
    Ok((jar, StatusCode::NO_CONTENT).into_response())
}

pub async fn sign_out(
    State(state): State<AppState>,
    MaybeConsoleSession(session): MaybeConsoleSession,
    jar: CookieJar,
) -> Result<Response, AppError> {
    account::sign_out(&state, session.as_ref()).await?;
    Ok((
        without_cookies(jar, state.cookie_secure),
        StatusCode::NO_CONTENT,
    )
        .into_response())
}

/// The signed-in operator, or `401 unauthenticated` (the sign-in page shows).
pub async fn me(
    State(state): State<AppState>,
    MaybeConsoleSession(session): MaybeConsoleSession,
) -> Result<Json<MeResponse>, AppError> {
    session::console_key(&state)?;
    let session = session.ok_or_else(AppError::unauthenticated)?;
    Ok(Json(MeResponse {
        operator: account::me(&state, &session).await?,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CodeRequest {
    pub code: String,
}

#[derive(Serialize)]
pub struct StepUpResponse {
    pub stepped_up_until: Option<chrono::DateTime<chrono::Utc>>,
}

pub async fn step_up(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<CodeRequest>,
) -> Result<Json<StepUpResponse>, AppError> {
    Ok(Json(StepUpResponse {
        stepped_up_until: account::step_up(&state, &session, &body.code).await?,
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TokenRequest {
    pub token: String,
}

pub async fn setup_inspect(
    State(state): State<AppState>,
    facts: RequestFacts,
    Json(body): Json<TokenRequest>,
) -> Result<Json<SetupView>, AppError> {
    Ok(Json(
        account::inspect_setup(&state, &facts, &body.token).await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetupPasswordRequest {
    pub token: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub current_password: Option<String>,
}

pub async fn setup_password(
    State(state): State<AppState>,
    facts: RequestFacts,
    Json(body): Json<SetupPasswordRequest>,
) -> Result<Json<NewAuthenticator>, AppError> {
    Ok(Json(
        account::setup_password(
            &state,
            &facts,
            &body.token,
            body.password.as_deref(),
            body.current_password.as_deref(),
        )
        .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetupFinishRequest {
    pub token: String,
    pub code: String,
}

#[derive(Serialize)]
pub struct RecoveryCodesResponse {
    pub recovery_codes: Vec<String>,
}

pub async fn setup_finish(
    State(state): State<AppState>,
    facts: RequestFacts,
    Json(body): Json<SetupFinishRequest>,
) -> Result<Json<RecoveryCodesResponse>, AppError> {
    Ok(Json(RecoveryCodesResponse {
        recovery_codes: account::setup_finish(&state, &facts, &body.token, &body.code).await?,
    }))
}

pub async fn confirm_email(
    State(state): State<AppState>,
    facts: RequestFacts,
    Json(body): Json<TokenRequest>,
) -> Result<StatusCode, AppError> {
    account::confirm_email_change(&state, &facts, &body.token).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn update_notifications(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<NotificationsPatch>,
) -> Result<Json<Notifications>, AppError> {
    Ok(Json(
        account::set_notifications(&state, &session, body).await?,
    ))
}

pub async fn update_profile(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<ProfilePatch>,
) -> Result<StatusCode, AppError> {
    account::update_profile(&state, &session, body).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn photo(
    State(state): State<AppState>,
    session: ConsoleSession,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    super::catalog_media::binary_response(account::photo(&state, &session).await?, &headers)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhotoRequest {
    pub bytes_base64: String,
    pub mime: String,
}

pub async fn set_photo(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<PhotoRequest>,
) -> Result<StatusCode, AppError> {
    account::set_photo(&state, &session, &body.bytes_base64, &body.mime).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove_photo(
    State(state): State<AppState>,
    session: ConsoleSession,
) -> Result<StatusCode, AppError> {
    account::remove_photo(&state, &session).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmailChangeRequest {
    pub new_email: String,
    pub current_password: String,
}

pub async fn change_email(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<EmailChangeRequest>,
) -> Result<StatusCode, AppError> {
    account::start_email_change(&state, &session, &body.new_email, &body.current_password).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn security(
    State(state): State<AppState>,
    session: ConsoleSession,
) -> Result<Json<SecurityView>, AppError> {
    Ok(Json(account::security(&state, &session).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PasswordChangeRequest {
    pub current_password: String,
    pub new_password: String,
}

/// Every session ends, this one too, so the cookies are cleared.
pub async fn change_password(
    State(state): State<AppState>,
    session: ConsoleSession,
    jar: CookieJar,
    Json(body): Json<PasswordChangeRequest>,
) -> Result<Response, AppError> {
    account::change_password(&state, &session, &body.current_password, &body.new_password).await?;
    Ok((
        without_cookies(jar, state.cookie_secure),
        StatusCode::NO_CONTENT,
    )
        .into_response())
}

pub async fn authenticator_start(
    State(state): State<AppState>,
    session: ConsoleSession,
) -> Result<Json<NewAuthenticator>, AppError> {
    Ok(Json(
        account::start_authenticator_replace(&state, &session).await?,
    ))
}

/// Every session ends, this one too, so the cookies are cleared.
pub async fn authenticator_confirm(
    State(state): State<AppState>,
    session: ConsoleSession,
    jar: CookieJar,
    Json(body): Json<CodeRequest>,
) -> Result<Response, AppError> {
    account::confirm_authenticator_replace(&state, &session, &body.code).await?;
    Ok((
        without_cookies(jar, state.cookie_secure),
        StatusCode::NO_CONTENT,
    )
        .into_response())
}

pub async fn recovery_codes(
    State(state): State<AppState>,
    session: ConsoleSession,
) -> Result<Json<RecoveryCodesResponse>, AppError> {
    Ok(Json(RecoveryCodesResponse {
        recovery_codes: account::replace_recovery_codes(&state, &session).await?,
    }))
}

pub async fn revoke_session(
    State(state): State<AppState>,
    session: ConsoleSession,
    jar: CookieJar,
    Path(session_id): Path<String>,
) -> Result<Response, AppError> {
    let was_current = account::revoke_session(&state, &session, &session_id).await?;
    if was_current {
        return Ok((
            without_cookies(jar, state.cookie_secure),
            StatusCode::NO_CONTENT,
        )
            .into_response());
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Serialize)]
pub struct SessionsEndedResponse {
    pub ended: u64,
}

pub async fn revoke_other_sessions(
    State(state): State<AppState>,
    session: ConsoleSession,
) -> Result<Json<SessionsEndedResponse>, AppError> {
    Ok(Json(SessionsEndedResponse {
        ended: account::revoke_other_sessions(&state, &session).await?,
    }))
}

pub async fn plan_list(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<Value>, AppError> {
    let plans: Vec<PlanView> = plans::list_plans(&state).await?;
    Ok(Json(serde_json::json!({ "plans": plans })))
}

/// A plan as the Console sends it: every limit, null for no limit.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanRequest {
    pub name: String,
    pub max_members: Option<i32>,
    pub max_owners: Option<i32>,
    pub max_accountants: Option<i32>,
    pub max_cashiers: Option<i32>,
    pub max_locations: Option<i32>,
    pub max_products: Option<i32>,
    pub max_document_emails_per_day: Option<i32>,
    /// 0 is none. Always sent, so an old page cannot clear it unseen.
    pub ai_questions_per_month: i32,
    pub features: Vec<String>,
    pub is_default: bool,
    /// The plan version the change was made from; edits only.
    pub expected_version: Option<i32>,
    pub reason: String,
    pub idempotency_key: String,
}

impl PlanRequest {
    fn write(&self) -> PlanWrite {
        PlanWrite {
            name: self.name.clone(),
            limits: crate::domain::plan_limits::PlanLimits {
                max_members: self.max_members,
                max_owners: self.max_owners,
                max_accountants: self.max_accountants,
                max_cashiers: self.max_cashiers,
                max_locations: self.max_locations,
                max_products: self.max_products,
                max_document_emails_per_day: self.max_document_emails_per_day,
            },
            ai_questions_per_month: self.ai_questions_per_month,
            features: self.features.clone(),
            is_default: self.is_default,
        }
    }
}

pub async fn plan_create(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<PlanRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        plans::create_plan(&state, &session, &body.write(), &action).await?,
    ))
}

pub async fn plan_update(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(plan_id): Path<String>,
    Json(body): Json<PlanRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    let expected_version = body
        .expected_version
        .ok_or_else(|| AppError::validation("Reload the plan and try again."))?;
    Ok(Json(
        plans::update_plan(
            &state,
            &session,
            &plan_id,
            &body.write(),
            expected_version,
            &action,
        )
        .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanAssignRequest {
    pub business_ids: Vec<String>,
    pub trial_ends_at: Option<chrono::DateTime<chrono::Utc>>,
    pub reason: String,
    pub idempotency_key: String,
}

/// Move shops to this plan, with an optional trial end.
pub async fn plan_assign(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(plan_id): Path<String>,
    Json(body): Json<PlanAssignRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        plans::set_shop_plans(
            &state,
            &session,
            &body.business_ids,
            &plan_id,
            body.trial_ends_at,
            &action,
        )
        .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AllowanceRequest {
    /// None removes the shop's extra for this limit.
    pub extra: Option<i32>,
    pub ends_at: Option<chrono::DateTime<chrono::Utc>>,
    pub reason: String,
    pub idempotency_key: String,
}

/// Give one shop extra room on one limit, or remove it.
pub async fn shop_allowance(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path((business_id, limit)): Path<(String, String)>,
    Json(body): Json<AllowanceRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        plans::set_allowance(
            &state,
            &session,
            &business_id,
            &limit,
            body.extra,
            body.ends_at,
            &action,
        )
        .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OverviewQuery {
    pub days: Option<i32>,
}

/// What needs someone, counts and trends (30 or 90 days).
pub async fn overview(
    State(state): State<AppState>,
    _session: ConsoleSession,
    Query(query): Query<OverviewQuery>,
) -> Result<Json<Overview>, AppError> {
    Ok(Json(
        overview::overview(&state, query.days.unwrap_or(30)).await?,
    ))
}

/// One page of the Activity log, newest first.
pub async fn activity(
    State(state): State<AppState>,
    session: ConsoleSession,
    Query(filter): Query<ActivityFilter>,
) -> Result<Json<ActivityPage>, AppError> {
    Ok(Json(overview::activity(&state, &session, &filter).await?))
}

/// The filtered Activity log as a CSV file.
pub async fn activity_export(
    State(state): State<AppState>,
    session: ConsoleSession,
    Query(filter): Query<ActivityFilter>,
) -> Result<Response, AppError> {
    let body = overview::activity_csv(&state, &session, &filter).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"console-activity.csv\"",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        body,
    )
        .into_response())
}

#[derive(Serialize)]
pub struct OperatorsResponse {
    pub operators: Vec<OperatorOption>,
}

/// Console accounts, for the Activity log's filter.
pub async fn operators(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<OperatorsResponse>, AppError> {
    Ok(Json(OperatorsResponse {
        operators: overview::list_operators(&state).await?,
    }))
}

/// Locked people and shops with people signed in now.
pub async fn sign_ins(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<SignInWatch>, AppError> {
    Ok(Json(overview::sign_ins(&state).await?))
}

/// The Email page: delivery, quota and the emails that could not be sent.
pub async fn email(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<EmailView>, AppError> {
    Ok(Json(system::email(&state).await?))
}

/// Send a test email to the signed-in operator.
pub async fn email_test(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<KeyRequest>,
) -> Result<Json<Value>, AppError> {
    let key = parse_idempotency_key(&body.idempotency_key)?;
    Ok(Json(system::send_test(&state, &session, &key).await?))
}

/// The System page: release, data versions, jobs, services and backups.
pub async fn system_view(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<SystemView>, AppError> {
    Ok(Json(system::system(&state).await?))
}

// ---------------------------------------------------------------------------
// Sign-up and access, announcements and the team (CON-8)

/// Sign-up and access settings with what the server allows.
pub async fn settings_view(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<SettingsView>, AppError> {
    Ok(Json(settings::view(&state).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettingsRequest {
    pub signup_open: bool,
    pub google_signup_open: bool,
    pub approval_required: bool,
    /// Null: every country.
    pub allowed_countries: Option<Vec<String>>,
    pub blocked_email_domains: Vec<String>,
    pub maintenance_starts_at: Option<chrono::DateTime<chrono::Utc>>,
    pub maintenance_ends_at: Option<chrono::DateTime<chrono::Utc>>,
    pub expected_version: i32,
    pub reason: String,
    pub idempotency_key: String,
}

/// Change the sign-up and access settings. Needs a code within the last
/// 10 minutes.
pub async fn settings_update(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<SettingsRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    let write = SettingsWrite {
        signup_open: body.signup_open,
        google_signup_open: body.google_signup_open,
        approval_required: body.approval_required,
        allowed_countries: body.allowed_countries,
        blocked_email_domains: body.blocked_email_domains,
        maintenance_starts_at: body.maintenance_starts_at,
        maintenance_ends_at: body.maintenance_ends_at,
    };
    Ok(Json(
        settings::update(&state, &session, &write, body.expected_version, &action).await?,
    ))
}

pub async fn announcement_list(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<Value>, AppError> {
    let announcements: Vec<Announcement> = announcements::list(&state).await?;
    Ok(Json(serde_json::json!({ "announcements": announcements })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AnnouncementRequest {
    pub kind: String,
    pub audience: String,
    #[serde(default)]
    pub business_ids: Vec<String>,
    pub country_code: Option<String>,
    pub title_en: String,
    #[serde(default)]
    pub body_en: String,
    #[serde(default)]
    pub title_ar: String,
    #[serde(default)]
    pub body_ar: String,
    pub starts_at: Option<chrono::DateTime<chrono::Utc>>,
    pub ends_at: Option<chrono::DateTime<chrono::Utc>>,
    pub dismissible: bool,
    pub reason: String,
    pub idempotency_key: String,
}

/// Post an announcement to shops. Needs a code within the last 10 minutes.
pub async fn announcement_create(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<AnnouncementRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    let write = AnnouncementWrite {
        kind: body.kind,
        audience: body.audience,
        business_ids: body.business_ids,
        country_code: body.country_code,
        title_en: body.title_en,
        body_en: body.body_en,
        title_ar: body.title_ar,
        body_ar: body.body_ar,
        starts_at: body.starts_at,
        ends_at: body.ends_at,
        dismissible: body.dismissible,
    };
    Ok(Json(
        announcements::create(&state, &session, &write, &action).await?,
    ))
}

/// End an announcement now; it stays in the list.
pub async fn announcement_end(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(announcement_id): Path<String>,
    Json(body): Json<TableActionRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        announcements::end(&state, &session, &announcement_id, &action).await?,
    ))
}

pub async fn team_list(
    State(state): State<AppState>,
    _session: ConsoleSession,
) -> Result<Json<Value>, AppError> {
    let members: Vec<TeamMember> = team::list(&state).await?;
    Ok(Json(serde_json::json!({ "members": members })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TeamInviteRequest {
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub reason: String,
    pub idempotency_key: String,
}

/// Invite an operator; they get a setup link by email.
pub async fn team_invite(
    State(state): State<AppState>,
    session: ConsoleSession,
    Json(body): Json<TeamInviteRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        team::invite(
            &state,
            &session,
            &body.email,
            &body.display_name,
            &body.role,
            &action,
        )
        .await?,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TeamRoleRequest {
    pub role: String,
    pub reason: String,
    pub idempotency_key: String,
}

pub async fn team_role(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(operator_id): Path<String>,
    Json(body): Json<TeamRoleRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        team::set_role(&state, &session, &operator_id, &body.role, &action).await?,
    ))
}

pub async fn team_disable(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(operator_id): Path<String>,
    Json(body): Json<TableActionRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        team::disable(&state, &session, &operator_id, &action).await?,
    ))
}

pub async fn team_enable(
    State(state): State<AppState>,
    session: ConsoleSession,
    Path(operator_id): Path<String>,
    Json(body): Json<TableActionRequest>,
) -> Result<Json<Value>, AppError> {
    let action = TableAction::parse(&body.reason, &body.idempotency_key)?;
    Ok(Json(
        team::enable(&state, &session, &operator_id, &action).await?,
    ))
}

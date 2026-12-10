use crate::auth::capabilities::Capability;
use crate::domain::business_access::{
    self, InviteAcceptance, InviteMutation, InviteRequest, LeaveRequest, ManagedActor, MemberPatch,
    TeamView,
};
use crate::{AppState, auth::extract::AuthUser, error::AppError};
use axum::{
    Json,
    extract::{Path, State},
};

fn mail(state: &AppState) -> Result<crate::auth::lifecycle::MailCtx, AppError> {
    match state.lifecycle.resolve_mail() {
        crate::auth::lifecycle::LifecycleMail::Ready(mail) => Ok(mail),
        _ => Err(AppError::delivery_unavailable()),
    }
}
pub async fn team(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<TeamView>, AppError> {
    user.require_capability(Capability::MemberManage)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_access::list_team(&ManagedActor::from_user(&user)?).await?,
    ))
}
pub async fn patch_member(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<MemberPatch>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::MemberManage)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_access::patch_member(&ManagedActor::from_user(&user)?, &id, body, false).await?,
    ))
}
pub async fn leave(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<LeaveRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let _pool = user.tenant_pool(&state)?;
    let actor = ManagedActor::from_user(&user)?;
    let patch = MemberPatch {
        role: None,
        job: None,
        status: Some("revoked".into()),
        expected_membership_version: body.expected_membership_version,
        idempotency_key: body.idempotency_key,
        current_password: body.current_password,
        google_confirmation: body.google_confirmation,
    };
    Ok(Json(
        business_access::patch_member(&actor, &user.id, patch, true).await?,
    ))
}
pub async fn invite(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<InviteRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::MemberManage)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_access::create_invitation(&ManagedActor::from_user(&user)?, &mail(&state)?, body)
            .await?,
    ))
}
pub async fn resend(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<InviteMutation>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::MemberManage)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_access::mutate_invitation(
            &ManagedActor::from_user(&user)?,
            Some(&mail(&state)?),
            &id,
            body,
            true,
        )
        .await?,
    ))
}
pub async fn revoke(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<InviteMutation>,
) -> Result<Json<serde_json::Value>, AppError> {
    user.require_capability(Capability::MemberManage)?;
    let _pool = user.tenant_pool(&state)?;
    Ok(Json(
        business_access::mutate_invitation(
            &ManagedActor::from_user(&user)?,
            None,
            &id,
            body,
            false,
        )
        .await?,
    ))
}
pub async fn accept(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Json(body): Json<InviteAcceptance>,
) -> Result<Json<serde_json::Value>, AppError> {
    let control = crate::db::require_pool(&state.control)?;
    let key = format!(
        "invitation-accept:{}",
        ip.map_or_else(|| "unknown".into(), |ip| ip.to_string())
    );
    if !crate::auth::lifecycle::check_and_set_cooldown(control, &key, 2).await? {
        return Err(AppError::cooldown_limited());
    }
    // Pre-auth capability endpoint; write Origin middleware still applies.
    // Sender email/token/password are never logged or echoed.
    Ok(Json(
        business_access::accept_invitation(&state, body).await?,
    ))
}

#[derive(serde::Deserialize)]
pub struct InvitationInspect {
    pub token: String,
}
pub async fn inspect(
    State(state): State<AppState>,
    crate::auth::extract::ClientIp(ip): crate::auth::extract::ClientIp,
    Json(body): Json<InvitationInspect>,
) -> Result<Json<serde_json::Value>, AppError> {
    let control = crate::db::require_pool(&state.control)?;
    let key = format!(
        "invitation-inspect:{}",
        ip.map_or_else(|| "unknown".into(), |ip| ip.to_string())
    );
    if !crate::auth::lifecycle::check_and_set_cooldown(control, &key, 2).await? {
        return Err(AppError::cooldown_limited());
    }
    Ok(Json(
        business_access::inspect_invitation(&state, &body.token).await?,
    ))
}

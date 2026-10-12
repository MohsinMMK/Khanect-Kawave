use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::capabilities::Capability;
use crate::auth::extract::{AuthUser, Role};
use crate::domain::ledger::{DocumentSummary, list_party_documents};
use crate::domain::party::{
    ArchivePartyRequest, Party, PartyWrite, archive_party, create_party, get_party, list_parties,
    restore_party, update_party,
};
use crate::error::AppError;

// Descriptive legal/address/contact profile fields stay visible to staff.
// Books-only credit controls retain the existing cashier redaction and write guard.
pub(crate) fn redact_credit_for_role(mut party: Party, role: Role) -> Party {
    if role == Role::Cashier {
        party.customer_credit_limit = None;
        party.customer_group_credit_limit = None;
        party.effective_customer_credit_limit = None;
    }
    party
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<Party>>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = &__tenant_pool;
    Ok(Json(
        list_parties(pool)
            .await?
            .into_iter()
            .map(|party| redact_credit_for_role(party, user.role))
            .collect(),
    ))
}

pub async fn get(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Party>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let pool = &__tenant_pool;
    Ok(Json(redact_credit_for_role(
        get_party(pool, &id).await?,
        user.role,
    )))
}

pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<PartyWrite>,
) -> Result<(StatusCode, Json<Party>), AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    let pool = &__tenant_pool;
    Ok((
        StatusCode::CREATED,
        Json(redact_credit_for_role(
            create_party(
                pool,
                &user.id,
                body,
                matches!(user.role, Role::Owner | Role::Accountant),
            )
            .await?,
            user.role,
        )),
    ))
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<PartyWrite>,
) -> Result<Json<Party>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    user.require_capability(Capability::PartyWrite)?;
    let pool = &__tenant_pool;
    Ok(Json(redact_credit_for_role(
        update_party(
            pool,
            &user.id,
            &id,
            body,
            matches!(user.role, Role::Owner | Role::Accountant),
        )
        .await?,
        user.role,
    )))
}

pub async fn archive(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Json(body): Json<ArchivePartyRequest>,
) -> Result<Json<Party>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    Ok(Json(archive_party(pool, &user.id, &id, body).await?))
}

pub async fn restore(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Party>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner])?;
    let pool = &__tenant_pool;
    Ok(Json(restore_party(pool, &user.id, &id).await?))
}

#[derive(Debug, Deserialize)]
pub struct PartyActivityQuery {
    offset: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct PartyActivityPage {
    rows: Vec<DocumentSummary>,
    has_more: bool,
}

pub async fn activity(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    Query(query): Query<PartyActivityQuery>,
) -> Result<Json<PartyActivityPage>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant, Role::Cashier])?;
    let offset = query.offset.unwrap_or(0);
    if !(0..=100_000).contains(&offset) {
        return Err(AppError::validation(
            "The list could not be loaded further. Reload and try again.",
        ));
    }
    let pool = &__tenant_pool;
    get_party(pool, &id).await?;
    let mut rows = list_party_documents(pool, &id, user.role == Role::Cashier, 21, offset).await?;
    let has_more = rows.len() > 20;
    rows.truncate(20);
    Ok(Json(PartyActivityPage { rows, has_more }))
}

pub async fn preview_import(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<crate::domain::party_import::PreviewRequest>,
) -> Result<Json<crate::domain::party_import::ImportPreview>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    user.require_capability(Capability::PartyWrite)?;
    Ok(Json(
        crate::domain::party_import::preview(&__tenant_pool, body).await?,
    ))
}
pub async fn commit_import(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<crate::domain::party_import::CommitRequest>,
) -> Result<Json<crate::domain::party_import::ImportResult>, AppError> {
    let __tenant_pool = user.tenant_pool(&state)?;
    user.require_role(&[Role::Owner, Role::Accountant])?;
    user.require_capability(Capability::PartyWrite)?;
    Ok(Json(
        crate::domain::party_import::commit(&__tenant_pool, &user.id, body).await?,
    ))
}
